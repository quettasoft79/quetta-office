// Microsoft Graph client for SharePoint Online: OAuth 2.0 authorization code + PKCE
// as a public client (no client secret), refresh-token renewal, and the drive calls
// the cloud UI needs.
import crypto from 'node:crypto';

export const SP_SCOPES = 'offline_access User.Read Files.ReadWrite.All Sites.Read.All';
const PENDING_LOGIN_MS = 10 * 60 * 1000;
const SIMPLE_UPLOAD_MAX = 250 * 1024 * 1024;

export class GraphError extends Error {
	constructor(status, code, message) {
		super(message || code || 'HTTP ' + status);
		this.status = status;
		this.code = code || 'HTTP' + status;
	}
}

function b64url(buf) {
	return Buffer.from(buf).toString('base64url');
}

export class GraphClient {
	// store: { get(): {clientId, tenant, refreshToken, user}, set(patch) } persisted by the caller.
	constructor({ store, authority, graphBase, redirectUri }) {
		this.store = store;
		this.authority = (authority || 'https://login.microsoftonline.com').replace(/\/+$/, '');
		this.graphBase = (graphBase || 'https://graph.microsoft.com/v1.0').replace(/\/+$/, '');
		this.redirectUri = redirectUri;
		this.pending = new Map();
		this.accessToken = '';
		this.accessExpires = 0;
	}

	settings() {
		const s = this.store.get();
		return { clientId: s.clientId || '', tenant: s.tenant || 'organizations' };
	}

	beginLogin() {
		const { clientId, tenant } = this.settings();
		if (!clientId) throw new GraphError(0, 'NoClientId', 'Microsoft 365 앱 등록의 클라이언트 ID 가 설정되지 않았습니다');
		const now = Date.now();
		for (const [k, v] of this.pending) if (now - v.created > PENDING_LOGIN_MS) this.pending.delete(k);
		const state = b64url(crypto.randomBytes(24));
		const verifier = b64url(crypto.randomBytes(48));
		const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
		this.pending.set(state, { verifier, created: now, clientId, tenant });
		const u = new URL(this.authority + '/' + encodeURIComponent(tenant) + '/oauth2/v2.0/authorize');
		u.search = new URLSearchParams({
			client_id: clientId,
			response_type: 'code',
			redirect_uri: this.redirectUri,
			response_mode: 'query',
			scope: SP_SCOPES,
			state,
			code_challenge: challenge,
			code_challenge_method: 'S256',
			prompt: 'select_account'
		}).toString();
		return u.toString();
	}

	async tokenRequest(tenant, params) {
		let res;
		try {
			res = await fetch(this.authority + '/' + encodeURIComponent(tenant) + '/oauth2/v2.0/token', {
				method: 'POST',
				headers: { 'content-type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams(params).toString()
			});
		} catch (e) {
			throw new GraphError(0, 'NetworkError', 'Microsoft 로그인 서버에 연결하지 못했습니다');
		}
		const data = await res.json().catch(() => ({}));
		if (!res.ok || !data.access_token) {
			const desc = typeof data.error_description === 'string' ? data.error_description.split('\n')[0].slice(0, 300) : '';
			throw new GraphError(res.status, data.error || 'TokenError', desc || '토큰을 받지 못했습니다');
		}
		this.accessToken = data.access_token;
		const lifetime = (Number(data.expires_in) || 3600) * 1000;
		this.accessExpires = Date.now() + (lifetime > 120000 ? lifetime - 60000 : lifetime / 2);
		const patch = {};
		if (data.refresh_token) patch.refreshToken = data.refresh_token;
		return patch;
	}

	async completeLogin(state, code) {
		const p = this.pending.get(state);
		this.pending.delete(state);
		if (!p || Date.now() - p.created > PENDING_LOGIN_MS) throw new GraphError(400, 'InvalidState', '로그인 요청이 만료되었거나 이 앱이 시작한 요청이 아닙니다. 다시 로그인하세요.');
		if (!code) throw new GraphError(400, 'NoCode', '로그인 응답에 인가 코드가 없습니다');
		const patch = await this.tokenRequest(p.tenant, {
			client_id: p.clientId,
			grant_type: 'authorization_code',
			code,
			redirect_uri: this.redirectUri,
			code_verifier: p.verifier,
			scope: SP_SCOPES
		});
		this.store.set(patch);
		const me = await this.api('/me?$select=displayName,userPrincipalName');
		const user = { name: me.displayName || '', upn: me.userPrincipalName || '' };
		this.store.set({ user });
		return user;
	}

	logout() {
		this.accessToken = '';
		this.accessExpires = 0;
		this.store.set({ refreshToken: '', user: null });
	}

	async token() {
		if (this.accessToken && Date.now() < this.accessExpires) return this.accessToken;
		const s = this.store.get();
		const { clientId, tenant } = this.settings();
		if (!s.refreshToken || !clientId) throw new GraphError(401, 'NotSignedIn', 'Microsoft 365 에 로그인하세요');
		try {
			const patch = await this.tokenRequest(tenant, { client_id: clientId, grant_type: 'refresh_token', refresh_token: s.refreshToken, scope: SP_SCOPES });
			if (patch.refreshToken) this.store.set(patch);
		} catch (e) {
			if (e.status === 400 || e.status === 401) this.store.set({ refreshToken: '', user: null });
			throw e.status === 400 || e.status === 401 ? new GraphError(401, 'NotSignedIn', '로그인이 만료되었습니다. 다시 로그인하세요.') : e;
		}
		return this.accessToken;
	}

	resolve(pathOrUrl) {
		if (/^https?:/i.test(pathOrUrl)) {
			// @odata.nextLink is absolute; only follow it back to the Graph endpoint we use.
			if (!pathOrUrl.startsWith(this.graphBase + '/')) throw new GraphError(0, 'BadNextLink', 'unexpected paging link');
			return pathOrUrl;
		}
		return this.graphBase + pathOrUrl;
	}

	async raw(pathOrUrl, { method = 'GET', headers = {}, body, redirect = 'follow' } = {}, retried = false) {
		const tok = await this.token();
		let res;
		try {
			res = await fetch(this.resolve(pathOrUrl), { method, headers: { ...headers, authorization: 'Bearer ' + tok }, body, redirect });
		} catch (e) {
			throw new GraphError(0, 'NetworkError', 'Microsoft Graph 에 연결하지 못했습니다');
		}
		if (res.status === 401 && !retried) {
			this.accessToken = '';
			return this.raw(pathOrUrl, { method, headers, body, redirect }, true);
		}
		if (!res.ok && !(redirect === 'manual' && res.status >= 300 && res.status < 400)) {
			const data = await res.json().catch(() => ({}));
			const err = data && data.error ? data.error : {};
			throw new GraphError(res.status, err.code, err.message);
		}
		return res;
	}

	async api(pathOrUrl, opts) {
		const res = await this.raw(pathOrUrl, opts);
		return res.status === 204 ? {} : res.json();
	}

	static itemPath(drive, item) {
		const d = '/drives/' + encodeURIComponent(drive);
		return !item || item === 'root' ? d + '/root' : d + '/items/' + encodeURIComponent(item);
	}

	async sites(query) {
		const sel = '$select=id,displayName,webUrl,name';
		const data = query ? await this.api('/sites?search=' + encodeURIComponent(query) + '&' + sel) : await this.api('/me/followedSites?' + sel);
		return (data.value || []).map((s) => ({ id: s.id, name: s.displayName || s.name || s.webUrl, url: s.webUrl }));
	}

	async drives(site) {
		const data = await this.api('/sites/' + encodeURIComponent(site) + '/drives?$select=id,name,driveType,webUrl');
		return (data.value || []).map((d) => ({ id: d.id, name: d.name, type: d.driveType }));
	}

	async children(drive, item, next) {
		const data = await this.api(next || GraphClient.itemPath(drive, item) + '/children?$top=200&$select=id,name,size,folder,file,eTag,lastModifiedDateTime,parentReference');
		const folders = [];
		const files = [];
		for (const c of data.value || []) {
			const e = { id: c.id, name: c.name, modified: c.lastModifiedDateTime || '' };
			if (c.folder) folders.push(e);
			else if (c.file) files.push({ ...e, size: c.size || 0, etag: c.eTag || '' });
		}
		return { folders, files, next: data['@odata.nextLink'] || '' };
	}

	async item(drive, item) {
		return this.api(GraphClient.itemPath(drive, item) + '?$select=id,name,size,eTag,parentReference,file,folder');
	}

	async download(drive, item) {
		const meta = await this.item(drive, item);
		// The content URL redirects to a pre-authenticated download link; it is fetched
		// without the bearer token, whatever host it points at.
		let res = await this.raw(GraphClient.itemPath(drive, item) + '/content', { redirect: 'manual' });
		if (res.status >= 300 && res.status < 400) {
			const location = res.headers.get('location');
			if (!location || !/^https?:/i.test(location)) throw new GraphError(502, 'BadRedirect', '다운로드 주소를 받지 못했습니다');
			try {
				res = await fetch(location);
			} catch (e) {
				throw new GraphError(0, 'NetworkError', '파일을 내려받지 못했습니다');
			}
			if (!res.ok) throw new GraphError(res.status, 'DownloadFailed', '파일을 내려받지 못했습니다 (HTTP ' + res.status + ')');
		}
		return { meta, body: Buffer.from(await res.arrayBuffer()) };
	}

	async replace(drive, item, body, etag) {
		if (body.length > SIMPLE_UPLOAD_MAX) throw new GraphError(0, 'TooLarge', '250MB 보다 큰 파일은 올릴 수 없습니다');
		const headers = { 'content-type': 'application/octet-stream' };
		if (etag) headers['if-match'] = etag;
		return this.api(GraphClient.itemPath(drive, item) + '/content', { method: 'PUT', headers, body });
	}

	async uploadNew(drive, folder, name, body) {
		if (body.length > SIMPLE_UPLOAD_MAX) throw new GraphError(0, 'TooLarge', '250MB 보다 큰 파일은 올릴 수 없습니다');
		return this.api(GraphClient.itemPath(drive, folder) + ':/' + encodeURIComponent(name) + ':/content?@microsoft.graph.conflictBehavior=fail', {
			method: 'PUT',
			headers: { 'content-type': 'application/octet-stream' },
			body
		});
	}

	async mkdir(drive, folder, name) {
		return this.api(GraphClient.itemPath(drive, folder) + '/children', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' })
		});
	}
}
