// Local web app behind the start page's "MinIO" and "SharePoint" cloud entries.
// providers/<name>/config.json points the app at http://127.0.0.1:PORT/cloud/<name>/.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { S3Client, S3Error, normalizeEndpoint } from './s3.mjs';
import { GraphClient, GraphError } from './graph.mjs';
import { FileSync, canOpen, conflictName, sanitizeName } from './sync.mjs';
import { renderPage } from './ui.mjs';

export const DEFAULT_CLOUD_PORT = 47321;
// Filled in once the company registers its Entra app (public client, loopback redirect).
// Until then the SharePoint page asks for a client ID.
const DEFAULT_SP_CLIENT_ID = '';
const DEFAULT_BUNDLE_ID = 'asc.onlyoffice.ONLYOFFICE';
const JSON_LIMIT = 1024 * 1024;
const UPLOAD_LIMIT = 250 * 1024 * 1024;
const CONFIG_FILE = 'quetta-cloud.json';
const STATE_FILE = 'quetta-cloud-state.json';
const CACHE_DIR = 'quetta-cloud-cache';
const READ_LIMIT = 8 * 1024 * 1024;
// SharePoint Online hosts the web-login mode may talk to (commercial, GCC High/DoD, China).
const SP_WEB_HOST = /^[a-z0-9][a-z0-9-]*\.(sharepoint\.com|sharepoint\.us|sharepoint-mil\.us|sharepoint\.cn)$/;

class HttpError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

function readJsonFile(file) {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch (e) {
		return {};
	}
}

function writePrivate(file, data) {
	const tmp = file + '.' + process.pid + '.tmp';
	fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
	fs.renameSync(tmp, file);
}

function defaultLaunch(log) {
	return (file) =>
		new Promise((resolve) => {
			const mode = process.env.QUETTA_OFFICE_CLOUD_OPEN;
			if (mode === 'none') return resolve();
			let cmd;
			let args;
			if (process.platform === 'darwin') {
				cmd = 'open';
				args = ['-b', process.env.QUETTA_OFFICE_BUNDLE_ID || DEFAULT_BUNDLE_ID, file];
			} else if (process.platform === 'win32') {
				if (process.env.QUETTA_OFFICE_EXE) {
					cmd = process.env.QUETTA_OFFICE_EXE;
					args = [file];
				} else {
					// Not through cmd.exe: file names come from the bucket or SharePoint, and a name
					// with & or ^ would run as a command there. explorer.exe takes the path as data.
					cmd = 'explorer.exe';
					args = [file];
				}
			} else {
				cmd = 'xdg-open';
				args = [file];
			}
			const child = spawn(cmd, args, { stdio: 'ignore', detached: process.platform !== 'win32', windowsHide: true });
			child.on('error', (e) => {
				log('cloud: opening the document failed:', e.message);
				resolve();
			});
			child.on('spawn', () => {
				child.unref();
				resolve();
			});
		});
}

function openBrowser(url, log) {
	if (process.env.QUETTA_OFFICE_CLOUD_OPEN === 'none') return;
	const [cmd, args] =
		process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
	const child = spawn(cmd, args, { stdio: 'ignore', detached: process.platform !== 'win32', windowsHide: true });
	child.on('error', (e) => log('cloud: opening the browser failed:', e.message));
	child.unref();
}

export async function startCloud({ dataDir, log, port = Number(process.env.QUETTA_OFFICE_CLOUD_PORT) || DEFAULT_CLOUD_PORT, launch }) {
	const configFile = path.join(dataDir, CONFIG_FILE);
	let config = readJsonFile(configFile);
	config.minio = config.minio || {};
	config.sharepoint = config.sharepoint || {};
	config.spweb = config.spweb || {};
	const launchFile = launch || defaultLaunch(log);
	// Visible on purpose: in web-login mode the user uploads saved files back through SharePoint's web page.
	const spDownloads = process.env.QUETTA_OFFICE_SP_DOWNLOADS || path.join(os.homedir(), 'Downloads', 'SharePoint');
	const workTemp = path.join(dataDir, 'cache', 'work_temp');
	// Only files the app's downloader just wrote may be read or moved: the page names them by path.
	const workTempFile = (p) => {
		let real;
		let root;
		try {
			real = fs.realpathSync(String(p || ''));
			root = fs.realpathSync(workTemp);
		} catch (e) {
			throw new HttpError(400, '받은 파일을 찾을 수 없습니다');
		}
		if (!real.startsWith(root + path.sep) || !fs.statSync(real).isFile()) throw new HttpError(400, '받은 파일을 찾을 수 없습니다');
		return real;
	};
	const spSite = (v) => {
		let u;
		try {
			u = new URL(String(v || '').trim());
		} catch (e) {
			throw new HttpError(400, 'SharePoint 사이트 주소가 올바르지 않습니다 (예: https://회사.sharepoint.com/sites/팀)');
		}
		if (u.protocol !== 'https:' || u.username || u.password || u.port || !SP_WEB_HOST.test(u.hostname)) {
			throw new HttpError(400, 'SharePoint 사이트 주소가 올바르지 않습니다 (예: https://회사.sharepoint.com/sites/팀)');
		}
		let p;
		try {
			p = decodeURIComponent(u.pathname);
		} catch (e) {
			throw new HttpError(400, 'SharePoint 사이트 주소가 올바르지 않습니다');
		}
		return u.origin + p.replace(/\/(_layouts|Forms|SitePages|Shared Documents)(\/.*)?$/i, '').replace(/\/+$/, '');
	};
	const saveConfig = () => writePrivate(configFile, config);

	const origin = 'http://127.0.0.1:' + port;
	// Kept across restarts (same 0600 file as the keys): a cloud tab left open in the app
	// would otherwise fail every request after the bridge restarts.
	if (typeof config.pageToken !== 'string' || config.pageToken.length < 40) {
		config.pageToken = crypto.randomBytes(32).toString('base64url');
		saveConfig();
	}
	const csrf = config.pageToken;
	const csrfBuf = Buffer.from(csrf);

	const spStore = {
		get: () => ({
			clientId: config.sharepoint.clientId || process.env.QUETTA_OFFICE_SP_CLIENT_ID || DEFAULT_SP_CLIENT_ID,
			tenant: config.sharepoint.tenant || 'organizations',
			refreshToken: config.sharepoint.refreshToken || '',
			user: config.sharepoint.user || null
		}),
		set: (patch) => {
			Object.assign(config.sharepoint, patch);
			saveConfig();
		}
	};
	const graph = new GraphClient({
		store: spStore,
		authority: process.env.QUETTA_OFFICE_SP_AUTHORITY,
		graphBase: process.env.QUETTA_OFFICE_GRAPH_BASE,
		redirectUri: origin + '/cloud/sharepoint/callback'
	});

	const s3 = () => {
		const m = config.minio;
		if (!m.endpoint || !m.accessKey || !m.secretKey) throw new HttpError(409, 'MinIO 설정이 없습니다. 먼저 설정을 저장하세요.');
		return new S3Client(m);
	};
	const bucket = () => {
		if (!config.minio.bucket) throw new HttpError(409, '버킷이 선택되지 않았습니다');
		return config.minio.bucket;
	};

	const uploaders = {
		minio: async (ref, body, etag, conflict) => {
			const c = s3();
			let current = '';
			try {
				current = (await c.head(ref.bucket, ref.key)).etag;
			} catch (e) {
				if (e.code !== 'NoSuchKey' && e.status !== 404) throw e;
			}
			if (current && etag && current !== etag) {
				const dir = ref.key.includes('/') ? ref.key.slice(0, ref.key.lastIndexOf('/') + 1) : '';
				await c.put(ref.bucket, dir + conflict, body);
				return { status: 'conflict', name: conflict };
			}
			return { status: 'ok', etag: (await c.put(ref.bucket, ref.key, body)).etag };
		},
		sharepoint: async (ref, body, etag, conflict) => {
			try {
				const item = await graph.replace(ref.drive, ref.item, body, etag);
				return { status: 'ok', etag: item.eTag || '' };
			} catch (e) {
				if (e.status !== 412) throw e;
				await graph.uploadNew(ref.drive, ref.parent || 'root', conflict, body);
				return { status: 'conflict', name: conflict };
			}
		}
	};

	const files = new FileSync({
		cacheRoot: path.join(dataDir, CACHE_DIR),
		stateFile: path.join(dataDir, STATE_FILE),
		uploaders,
		launch: launchFile,
		log
	});

	// ---- request plumbing ---------------------------------------------------------------

	const readBody = (req, limit) =>
		new Promise((resolve, reject) => {
			const chunks = [];
			let size = 0;
			let over = false;
			req.on('data', (c) => {
				if (over) return;
				size += c.length;
				if (size > limit) {
					// Keep draining instead of destroying the socket so the client still gets the 413.
					over = true;
					chunks.length = 0;
					reject(new HttpError(413, '요청이 너무 큽니다'));
					return;
				}
				chunks.push(c);
			});
			req.on('end', () => {
				if (!over) resolve(Buffer.concat(chunks));
			});
			req.on('error', reject);
		});

	const readJson = async (req) => {
		const raw = await readBody(req, JSON_LIMIT);
		try {
			const v = JSON.parse(raw.toString('utf8') || '{}');
			if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
			return v;
		} catch (e) {
			throw new HttpError(400, '잘못된 JSON 입니다');
		}
	};

	const str = (v, max = 2048) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

	const send = (res, status, body, headers = {}) => {
		const isText = typeof body === 'string';
		res.writeHead(status, {
			'content-type': isText ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
			'cache-control': 'no-store',
			'x-content-type-options': 'nosniff',
			'referrer-policy': 'no-referrer',
			...headers
		});
		res.end(isText ? body : JSON.stringify(body));
	};

	const page = (kind) =>
		renderPage(kind, csrf, {
			'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"
		});

	const minioPublic = () => {
		const m = config.minio;
		return {
			configured: !!(m.endpoint && m.accessKey && m.secretKey),
			endpoint: m.endpoint || '',
			region: m.region || '',
			accessKey: m.accessKey || '',
			hasSecret: !!m.secretKey,
			hasSessionToken: !!m.sessionToken,
			bucket: m.bucket || '',
			prefix: m.prefix || ''
		};
	};

	const formClient = (body) => {
		const m = config.minio;
		const endpoint = normalizeEndpoint(str(body.endpoint) || m.endpoint);
		const accessKey = str(body.accessKey, 256) || m.accessKey;
		// An empty secret/token field means "keep the stored one"; secrets are never sent back to the page.
		const sameAccount = accessKey === m.accessKey && endpoint === m.endpoint;
		const secretKey = str(body.secretKey, 512) || (sameAccount ? m.secretKey : '');
		const sessionToken = body.clearSessionToken ? '' : str(body.sessionToken, 8192) || (sameAccount ? m.sessionToken || '' : '');
		return { endpoint, region: str(body.region, 64) || 'us-east-1', accessKey, secretKey, sessionToken };
	};

	const normPrefix = (p) => {
		let s = str(p, 1024).replace(/\\/g, '/').replace(/^\/+/, '');
		if (s.split('/').some((seg) => seg === '..')) throw new HttpError(400, '경로에 .. 를 쓸 수 없습니다');
		if (s && !s.endsWith('/')) s += '/';
		return s;
	};

	const folderName = (v) => {
		const n = sanitizeName(str(v, 255));
		if (n === 'file' && str(v) !== 'file') throw new HttpError(400, '이름이 올바르지 않습니다');
		return n;
	};

	// ---- API ------------------------------------------------------------------------------

	const api = {
		'GET /files': async () => ({ files: files.list() }),
		'POST /files/forget': async (q, body) => ({ ok: files.forget(str(body.local, 4096)) }),

		'GET /minio/config': async () => minioPublic(),
		'POST /minio/buckets': async (q, body) => ({ buckets: await new S3Client(formClient(body)).listBuckets() }),
		'POST /minio/config': async (q, body) => {
			const c = formClient(body);
			const client = new S3Client(c);
			const b = str(body.bucket, 63);
			if (b) await client.list(b, '', '', 1);
			else await client.listBuckets();
			config.minio = { ...c, bucket: b, prefix: normPrefix(body.prefix) };
			saveConfig();
			return minioPublic();
		},
		'POST /minio/forget': async () => {
			config.minio = {};
			saveConfig();
			return minioPublic();
		},
		'POST /minio/default-folder': async (q, body) => {
			config.minio.prefix = normPrefix(body.prefix);
			saveConfig();
			return minioPublic();
		},
		'GET /minio/list': async (q) => {
			const r = await s3().list(bucket(), normPrefix(q.get('prefix')), str(q.get('next'), 2048));
			return { ...r, files: r.files.map((f) => ({ ...f, name: f.key.slice(f.key.lastIndexOf('/') + 1), openable: canOpen(f.key) })) };
		},
		'POST /minio/open': async (q, body) => {
			const key = str(body.key, 1024);
			if (!key || key.endsWith('/')) throw new HttpError(400, '파일을 고르세요');
			const name = key.slice(key.lastIndexOf('/') + 1);
			if (!canOpen(name)) throw new HttpError(415, '이 형식은 열 수 없습니다');
			const b = bucket();
			const { body: data, etag } = await s3().get(b, key);
			return files.open({ provider: 'minio', ref: { bucket: b, key }, name, body: data, etag });
		},
		'POST /minio/mkdir': async (q, body) => {
			const key = normPrefix(body.prefix) + folderName(body.name) + '/';
			await s3().put(bucket(), key, Buffer.alloc(0));
			return { prefix: key };
		},
		'POST /minio/upload': async (q, body, raw) => {
			const name = folderName(q.get('name'));
			const key = normPrefix(q.get('prefix')) + name;
			await s3().put(bucket(), key, raw);
			return { key };
		},
		'POST /minio/save-as': async (q, body) => {
			const local = str(body.local, 4096);
			const entry = files.entry(local);
			if (!entry) throw new HttpError(404, '추적 중인 파일이 아닙니다');
			const b = bucket();
			const key = normPrefix(body.prefix) + folderName(body.name || entry.name);
			const { etag } = await s3().put(b, key, files.read(local));
			files.retarget(local, { provider: 'minio', ref: { bucket: b, key }, etag });
			return { key };
		},

		'GET /sp/status': async () => {
			const s = spStore.get();
			return { clientId: s.clientId, tenant: s.tenant, signedIn: !!s.refreshToken, user: s.user, redirectUri: origin + '/cloud/sharepoint/callback' };
		},
		'POST /sp/config': async (q, body) => {
			const clientId = str(body.clientId, 64);
			if (clientId && !/^[0-9a-fA-F-]{36}$/.test(clientId)) throw new HttpError(400, '클라이언트 ID 는 GUID 형식이어야 합니다');
			const tenant = str(body.tenant, 128) || 'organizations';
			if (!/^[A-Za-z0-9.-]+$/.test(tenant)) throw new HttpError(400, '테넌트 값이 올바르지 않습니다');
			config.sharepoint = { clientId, tenant };
			graph.logout();
			saveConfig();
			return api['GET /sp/status']();
		},
		'POST /sp/login': async () => {
			const url = graph.beginLogin();
			openBrowser(url, log);
			return { url };
		},
		'POST /sp/logout': async () => {
			graph.logout();
			return api['GET /sp/status']();
		},
		'GET /sp/sites': async (q) => ({ sites: await graph.sites(str(q.get('q'), 200)) }),
		'GET /sp/drives': async (q) => ({ drives: await graph.drives(str(q.get('site'), 512)) }),
		'GET /sp/children': async (q) => {
			const r = await graph.children(str(q.get('drive'), 512), str(q.get('item'), 512) || 'root', str(q.get('next'), 4096));
			return { ...r, files: r.files.map((f) => ({ ...f, openable: canOpen(f.name) })) };
		},
		'POST /sp/open': async (q, body) => {
			const drive = str(body.drive, 512);
			const item = str(body.item, 512);
			const { meta, body: data } = await graph.download(drive, item);
			if (!canOpen(meta.name)) throw new HttpError(415, '이 형식은 열 수 없습니다');
			const parent = meta.parentReference && meta.parentReference.id ? meta.parentReference.id : 'root';
			return files.open({ provider: 'sharepoint', ref: { drive, item, parent }, name: meta.name, body: data, etag: meta.eTag });
		},
		'POST /sp/mkdir': async (q, body) => {
			const r = await graph.mkdir(str(body.drive, 512), str(body.item, 512) || 'root', folderName(body.name));
			return { id: r.id };
		},
		'POST /sp/upload': async (q, body, raw) => {
			const r = await graph.uploadNew(str(q.get('drive'), 512), str(q.get('item'), 512) || 'root', folderName(q.get('name')), raw);
			return { id: r.id };
		},
		'POST /sp/save-as': async (q, body) => {
			const local = str(body.local, 4096);
			const entry = files.entry(local);
			if (!entry) throw new HttpError(404, '추적 중인 파일이 아닙니다');
			const drive = str(body.drive, 512);
			const parent = str(body.item, 512) || 'root';
			const r = await graph.uploadNew(drive, parent, folderName(body.name || entry.name), files.read(local));
			files.retarget(local, { provider: 'sharepoint', ref: { drive, item: r.id, parent }, etag: r.eTag });
			return { id: r.id };
		},

		// Web-login mode: the page signs in to SharePoint in the app's own tab and fetches with
		// AscDesktopEditor.DownloadFiles, which carries that session's cookies (measured 2026-12-10;
		// AscSimpleRequest does not, so nothing can be written back this way). The page hands the
		// downloaded temp file to these routes.
		'GET /spw/status': async () => ({ site: config.spweb.site || '', downloads: spDownloads }),
		'POST /spw/site': async (q, body) => {
			config.spweb = { site: spSite(body.site) };
			saveConfig();
			return api['GET /spw/status']();
		},
		'POST /spw/read': async (q, body) => {
			const file = workTempFile(body.path);
			try {
				if (fs.statSync(file).size > READ_LIMIT) throw new HttpError(413, '응답이 너무 큽니다');
				return { text: fs.readFileSync(file, 'utf8') };
			} finally {
				fs.rmSync(file, { force: true });
			}
		},
		'POST /spw/open': async (q, body) => {
			const file = workTempFile(body.path);
			try {
				const name = folderName(body.name);
				if (!canOpen(name)) throw new HttpError(415, '이 형식은 열 수 없습니다');
				const dir = path.join(spDownloads, ...String(body.folder || '').split(/[\\/]/).filter((s) => s.trim() && s !== '.' && s !== '..').map((s) => sanitizeName(s)));
				fs.mkdirSync(dir, { recursive: true });
				const data = fs.readFileSync(file);
				// Signed out, SharePoint answers with its login or error page instead of the document.
				if (!['txt', 'csv'].includes(name.split('.').pop().toLowerCase()) && /^\s*</.test(data.subarray(0, 64).toString('latin1'))) {
					throw new HttpError(409, 'SharePoint 에 로그인되어 있지 않아 문서를 받지 못했습니다. 다시 로그인하세요.');
				}
				let dest = path.join(dir, name);
				let kept = false;
				if (fs.existsSync(dest) && !fs.readFileSync(dest).equals(data)) {
					dest = path.join(dir, conflictName(name));
					kept = true;
				}
				fs.writeFileSync(dest, data);
				await launchFile(dest);
				return { local: dest, kept };
			} finally {
				fs.rmSync(file, { force: true });
			}
		},
		'POST /spw/reveal': async () => {
			fs.mkdirSync(spDownloads, { recursive: true });
			openBrowser(spDownloads, log);
			return { ok: true };
		}
	};

	const RAW_ROUTES = new Set(['POST /minio/upload', 'POST /sp/upload']);

	const handle = async (req, res) => {
		// 2026-12-10 measured: the app requests the entryPage as "/cloud/minio//?lang=ko&desktop=true".
		const url = new URL(req.url.replace(/\/{2,}/g, '/'), origin);
		if (req.headers.host !== '127.0.0.1:' + port) return send(res, 403, { error: 'host' });
		const p = url.pathname;

		for (const kind of ['minio', 'sharepoint']) {
			if (req.method === 'GET' && (p === '/cloud/' + kind + '/' || p === '/cloud/' + kind)) {
				const pg = page(kind);
				return send(res, 200, pg.html, pg.headers);
			}
		}
		if (req.method === 'GET' && p === '/cloud/sharepoint/callback') {
			const err = url.searchParams.get('error');
			let msg = '로그인했습니다. Quetta Office 로 돌아가 SharePoint 탭을 새로고침하세요.';
			let ok = true;
			if (err) {
				ok = false;
				msg = '로그인하지 못했습니다: ' + str(url.searchParams.get('error_description') || err, 300);
			} else {
				try {
					await graph.completeLogin(url.searchParams.get('state') || '', url.searchParams.get('code') || '');
				} catch (e) {
					ok = false;
					msg = '로그인하지 못했습니다: ' + e.message;
				}
			}
			const doc = renderPage('callback', '', {}, { ok, msg });
			return send(res, ok ? 200 : 400, doc.html, doc.headers);
		}
		if (!p.startsWith('/cloud/api/')) return send(res, 404, { error: 'not found' });

		const given = Buffer.from(String(req.headers['x-quetta-cloud'] || ''));
		if (given.length !== csrfBuf.length || !crypto.timingSafeEqual(given, csrfBuf)) return send(res, 403, { error: 'token' });
		const route = req.method + ' ' + p.slice('/cloud/api'.length);
		const fn = api[route];
		if (!fn) return send(res, 404, { error: 'not found' });
		let body = {};
		let raw = null;
		if (req.method === 'POST') {
			if (req.headers.origin !== origin) return send(res, 403, { error: 'origin' });
			const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
			if (RAW_ROUTES.has(route)) {
				if (type !== 'application/octet-stream') return send(res, 415, { error: 'content-type' });
				raw = await readBody(req, UPLOAD_LIMIT);
			} else {
				if (type !== 'application/json') return send(res, 415, { error: 'content-type' });
				body = await readJson(req);
			}
		}
		return send(res, 200, await fn(url.searchParams, body, raw));
	};

	const server = http.createServer((req, res) => {
		handle(req, res).catch((e) => {
			const status = e instanceof HttpError ? e.status : e instanceof S3Error || e instanceof GraphError ? (e.status >= 400 && e.status < 600 ? e.status : e.code === 'NetworkError' ? 502 : 400) : 500;
			const message = e instanceof HttpError || e instanceof S3Error || e instanceof GraphError ? e.message : '내부 오류';
			if (status === 500) log('cloud request failed:', e && e.stack ? e.stack : String(e));
			if (!res.headersSent) send(res, status, { error: e.code || 'error', message });
			else res.end();
		});
	});
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, '127.0.0.1', () => {
			server.off('error', reject);
			resolve();
		});
	});
	files.start();
	server.on('close', () => files.stop());
	log('cloud UI on ' + origin + '/cloud/minio/ and ' + origin + '/cloud/sharepoint/');
	return { server, files, port, origin };
}
