// Local cache of cloud files opened in Quetta Office, and write-back on save.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Formats the editor saves back into the same file. Others (doc, xls, ppt, hwp, pdf, rtf)
// are converted or saved under a new name, so the watcher would never see the save.
export const WRITABLE_EXTENSIONS = new Set(['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'hwpx', 'txt', 'csv']);
export const READONLY_EXTENSIONS = new Set(['doc', 'xls', 'ppt', 'hwp', 'pdf', 'rtf']);
const ZIP_EXTENSIONS = new Set(['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'hwpx']);

export function extensionOf(name) {
	const m = /\.([A-Za-z0-9]+)$/.exec(name || '');
	return m ? m[1].toLowerCase() : '';
}

export function canOpen(name) {
	const ext = extensionOf(name);
	return WRITABLE_EXTENSIONS.has(ext) || READONLY_EXTENSIONS.has(ext);
}

export function sanitizeName(name) {
	let s = String(name || '')
		.split(/[\\/]/)
		.pop()
		.replace(/[\x00-\x1f\x7f:*?"<>|]/g, '_')
		.replace(/^[\s.]+|[\s.]+$/g, '');
	if (s.length > 200) {
		const ext = extensionOf(s);
		s = s.slice(0, 190 - ext.length) + (ext ? '.' + ext : '');
	}
	return s || 'file';
}

export function conflictName(name, when = new Date()) {
	const p = (n) => String(n).padStart(2, '0');
	const stamp = when.getFullYear() + p(when.getMonth() + 1) + p(when.getDate()) + '-' + p(when.getHours()) + p(when.getMinutes()) + p(when.getSeconds());
	const ext = extensionOf(name);
	const base = ext ? name.slice(0, -(ext.length + 1)) : name;
	return base + ' (Quetta 충돌 ' + stamp + ')' + (ext ? '.' + ext : '');
}

// A zip that is still being written has no end-of-central-directory record yet.
function zipComplete(buf) {
	const from = Math.max(0, buf.length - 65557);
	for (let i = buf.length - 22; i >= from; i--) {
		if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) return true;
	}
	return false;
}

function sha256(buf) {
	return crypto.createHash('sha256').update(buf).digest('hex');
}

export class FileSync {
	// uploaders: { [provider]: async (ref, body, etag, conflictName) => {status:'ok', etag} | {status:'conflict', name} }
	constructor({ cacheRoot, stateFile, uploaders, launch, log }) {
		this.cacheRoot = cacheRoot;
		this.stateFile = stateFile;
		this.uploaders = uploaders;
		this.launch = launch;
		this.log = log;
		this.watchers = new Map();
		this.chains = new Map();
		this.state = { files: {} };
		fs.mkdirSync(cacheRoot, { recursive: true, mode: 0o700 });
		this.cacheReal = fs.realpathSync(cacheRoot);
		try {
			const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
			if (s && s.files && typeof s.files === 'object') this.state = s;
		} catch (e) {
			if (e.code !== 'ENOENT') this.log('cloud state unreadable, starting empty:', e.message);
		}
		// Keys come from page requests; without a null prototype "constructor" or "__proto__"
		// would look like tracked files (2026-12-10 security review).
		this.state.files = Object.assign(Object.create(null), this.state.files);
	}

	save() {
		const tmp = this.stateFile + '.' + process.pid + '.tmp';
		fs.writeFileSync(tmp, JSON.stringify(this.state, null, 1), { mode: 0o600 });
		fs.renameSync(tmp, this.stateFile);
	}

	start() {
		for (const local of Object.keys(this.state.files)) {
			if (!fs.existsSync(local)) continue;
			this.watch(local);
			this.check(local);
		}
	}

	stop() {
		for (const w of this.watchers.values()) w.close();
		this.watchers.clear();
	}

	localFor(provider, ref, name) {
		const id = sha256(provider + '\n' + JSON.stringify(ref)).slice(0, 16);
		const dir = path.join(this.cacheRoot, provider, id);
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
		const local = path.join(fs.realpathSync(dir), sanitizeName(name));
		if (path.dirname(local) !== path.join(this.cacheReal, provider, id)) throw new Error('cache path escaped its directory');
		return local;
	}

	async open({ provider, ref, name, body, etag }) {
		if (!canOpen(name)) throw new Error('이 형식은 열 수 없습니다: ' + name);
		const local = this.localFor(provider, ref, name);
		const writable = WRITABLE_EXTENSIONS.has(extensionOf(name));
		const existing = this.state.files[local];
		let kept = false;
		if (existing && existing.writable && fs.existsSync(local) && sha256(fs.readFileSync(local)) !== existing.sha256) {
			// Saved locally but not uploaded yet (offline, conflict, error): never overwrite the user's edits.
			kept = true;
		} else {
			if (fs.existsSync(local)) fs.chmodSync(local, 0o600);
			fs.writeFileSync(local, body, { mode: 0o600 });
			if (!writable) fs.chmodSync(local, 0o444);
			this.state.files[local] = { provider, ref, name: path.basename(local), etag: etag || '', sha256: sha256(body), writable, status: 'opened', message: '', updated: new Date().toISOString() };
			this.save();
		}
		this.watch(local);
		await this.launch(local);
		return { local, writable, kept };
	}

	watch(local) {
		const dir = path.dirname(local);
		if (this.watchers.has(dir)) return;
		try {
			const w = fs.watch(dir, () => this.check(local));
			w.on('error', (e) => this.log('cloud watch error:', dir, e.message));
			this.watchers.set(dir, w);
		} catch (e) {
			this.log('cloud watch failed:', dir, e.message);
		}
	}

	check(local) {
		const next = (this.chains.get(local) || Promise.resolve()).then(() => this.sync(local)).catch((e) => this.log('cloud sync failed:', path.basename(local), e.message));
		this.chains.set(local, next);
		return next;
	}

	async sync(local) {
		const entry = this.state.files[local];
		if (!entry || !entry.writable) return;
		let buf;
		try {
			buf = fs.readFileSync(local);
		} catch (e) {
			if (e.code === 'ENOENT') return;
			throw e;
		}
		const sum = sha256(buf);
		if (sum === entry.sha256) return;
		if (ZIP_EXTENSIONS.has(extensionOf(local)) && !zipComplete(buf)) return;
		const upload = this.uploaders[entry.provider];
		if (!upload) return;
		let res;
		try {
			res = await upload(entry.ref, buf, entry.etag, conflictName(entry.name));
		} catch (e) {
			entry.status = 'error';
			entry.message = e.message;
			entry.updated = new Date().toISOString();
			this.save();
			return;
		}
		entry.sha256 = sum;
		entry.updated = new Date().toISOString();
		if (res.status === 'ok') {
			entry.etag = res.etag || entry.etag;
			entry.status = 'synced';
			entry.message = '';
		} else {
			entry.status = 'conflict';
			entry.message = '클라우드 파일이 그 사이에 바뀌어 덮어쓰지 않고 "' + res.name + '" 으로 올렸습니다';
		}
		this.save();
	}

	retarget(local, { provider, ref, etag }) {
		const entry = this.state.files[local];
		if (!entry) throw new Error('추적 중인 파일이 아닙니다');
		Object.assign(entry, { provider, ref, etag: etag || '', status: 'synced', message: '', updated: new Date().toISOString() });
		entry.sha256 = sha256(fs.readFileSync(local));
		this.save();
	}

	forget(local) {
		const entry = this.state.files[local];
		if (!entry) return false;
		// Only a folder this cache created (<cache>/<provider>/<id>) is ever removed, whatever
		// the state file says.
		const dir = path.dirname(local);
		const rel = path.relative(this.cacheReal, dir);
		if (!rel || path.isAbsolute(rel) || rel.split(path.sep).length !== 2 || rel.split(path.sep).includes('..')) {
			throw new Error('not a cache folder: ' + dir);
		}
		delete this.state.files[local];
		this.save();
		const w = this.watchers.get(dir);
		if (w) {
			w.close();
			this.watchers.delete(dir);
		}
		fs.rmSync(dir, { recursive: true, force: true });
		return true;
	}

	list() {
		return Object.entries(this.state.files).map(([local, e]) => ({
			local,
			provider: e.provider,
			name: e.name,
			writable: e.writable,
			status: e.status,
			message: e.message,
			updated: e.updated,
			exists: fs.existsSync(local)
		}));
	}

	entry(local) {
		return this.state.files[local];
	}

	read(local) {
		return fs.readFileSync(local);
	}
}
