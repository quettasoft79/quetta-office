// SharePoint Online flow against a stand-in for the Microsoft identity platform and Graph.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { bootCloud, fakeZip, listen, readAll, waitFor } from './cloud-helpers.mjs';

const CLIENT_ID = '11111111-2222-3333-4444-555555555555';
let challenge = '';
let issued = 0;
let refreshes = 0;
const codes = new Map();
const items = new Map([
	['root', { id: 'root', folder: true, children: ['f1'] }],
	['f1', { id: 'f1', name: '기획', folder: true, children: ['d1', 'p1'], parent: 'root' }],
	['d1', { id: 'd1', name: '회의록.docx', body: fakeZip('sp-v1'), etag: '"e1"', parent: 'f1' }],
	['p1', { id: 'p1', name: '도면.pdf', body: Buffer.from('%PDF'), etag: '"p1"', parent: 'f1' }]
]);
let seq = 2;
const graphHits = [];

const idp = await listen(async (req, res) => {
	const u = new URL(req.url, 'http://x');
	const body = new URLSearchParams((await readAll(req)).toString());
	const json = (s, o) => {
		res.writeHead(s, { 'content-type': 'application/json' });
		res.end(JSON.stringify(o));
	};
	if (u.pathname !== '/organizations/oauth2/v2.0/token') return json(404, {});
	if (body.get('client_id') !== CLIENT_ID || body.get('client_secret')) return json(400, { error: 'invalid_client' });
	if (body.get('grant_type') === 'authorization_code') {
		const c = codes.get(body.get('code'));
		const verifierHash = crypto.createHash('sha256').update(body.get('code_verifier') || '').digest('base64url');
		if (!c || verifierHash !== c || body.get('redirect_uri') !== redirectUri) return json(400, { error: 'invalid_grant', error_description: 'AADSTS: bad code or verifier' });
		codes.delete(body.get('code'));
	} else if (body.get('grant_type') === 'refresh_token') {
		if (body.get('refresh_token') !== 'rt-' + issued) return json(400, { error: 'invalid_grant' });
		refreshes++;
	} else return json(400, { error: 'unsupported_grant_type' });
	issued++;
	// expires_in 1: every Graph call has to go through the refresh path again.
	json(200, { access_token: 'at-' + issued, refresh_token: 'rt-' + issued, expires_in: 1 });
});

const graph = await listen(async (req, res) => {
	const u = new URL(req.url, 'http://x');
	const p = decodeURIComponent(u.pathname.replace(/^\/v1\.0/, ''));
	const body = await readAll(req);
	const json = (s, o, h = {}) => {
		res.writeHead(s, { 'content-type': 'application/json', ...h });
		res.end(JSON.stringify(o));
	};
	if (u.pathname.startsWith('/download/')) {
		const it = items.get(u.pathname.slice(10));
		if (req.headers.authorization) return json(400, { error: { code: 'leak', message: 'bearer token followed the redirect' } });
		res.writeHead(200);
		return res.end(it.body);
	}
	if (!/^Bearer at-\d+$/.test(String(req.headers.authorization || ''))) return json(401, { error: { code: 'InvalidAuthenticationToken', message: 'no token' } });
	graphHits.push(req.method + ' ' + p);
	const view = (it) => ({ id: it.id, name: it.name, eTag: it.etag, size: it.body ? it.body.length : 0, ...(it.folder ? { folder: {} } : { file: {} }), parentReference: { id: it.parent } });
	let m;
	if (p === '/me') return json(200, { displayName: '홍길동', userPrincipalName: 'hong@contoso.example' });
	if (p === '/me/followedSites') return json(200, { value: [{ id: 'site1', displayName: '연구본부', webUrl: 'https://contoso.sharepoint.com/sites/lab' }] });
	if (p === '/sites' && u.searchParams.get('search') === '연구') return json(200, { value: [{ id: 'site1', displayName: '연구본부', webUrl: 'https://contoso.sharepoint.com/sites/lab' }] });
	if (p === '/sites/site1/drives') return json(200, { value: [{ id: 'drv', name: '문서', driveType: 'documentLibrary' }] });
	if ((m = /^\/drives\/drv\/(?:root|items\/([^/:]+))\/children$/.exec(p)) && req.method === 'GET') {
		const it = items.get(m[1] || 'root');
		return json(200, { value: it.children.map((id) => view(items.get(id))) });
	}
	if ((m = /^\/drives\/drv\/(?:root|items\/([^/:]+))\/children$/.exec(p)) && req.method === 'POST') {
		const parent = m[1] || 'root';
		const d = JSON.parse(body.toString());
		const id = 'n' + seq++;
		items.set(id, { id, name: d.name, folder: true, children: [], parent });
		items.get(parent).children.push(id);
		return json(201, view(items.get(id)));
	}
	if ((m = /^\/drives\/drv\/items\/([^/:]+)$/.exec(p))) return json(200, view(items.get(m[1])));
	if ((m = /^\/drives\/drv\/items\/([^/:]+)\/content$/.exec(p)) && req.method === 'GET') {
		res.writeHead(302, { location: graph.url + '/download/' + m[1] });
		return res.end();
	}
	if ((m = /^\/drives\/drv\/items\/([^/:]+)\/content$/.exec(p)) && req.method === 'PUT') {
		const it = items.get(m[1]);
		if (req.headers['if-match'] && req.headers['if-match'] !== it.etag) return json(412, { error: { code: 'resourceModified', message: 'ETag does not match' } });
		it.body = body;
		it.etag = '"e' + seq++ + '"';
		return json(200, view(it));
	}
	if ((m = /^\/drives\/drv\/(?:root|items\/([^/:]+)):\/(.+):\/content$/.exec(p)) && req.method === 'PUT') {
		const parent = m[1] || 'root';
		const name = m[2];
		if (items.get(parent).children.some((id) => items.get(id).name === name)) return json(409, { error: { code: 'nameAlreadyExists', message: 'exists' } });
		const id = 'n' + seq++;
		items.set(id, { id, name, body, etag: '"e' + seq++ + '"', parent });
		items.get(parent).children.push(id);
		return json(201, view(items.get(id)));
	}
	json(404, { error: { code: 'itemNotFound', message: p } });
});

process.env.QUETTA_OFFICE_SP_AUTHORITY = idp.url;
process.env.QUETTA_OFFICE_GRAPH_BASE = graph.url + '/v1.0';
process.env.QUETTA_OFFICE_CLOUD_OPEN = 'none';
const c = await bootCloud();
const redirectUri = c.base + '/cloud/sharepoint/callback';
let passed = 0;
const ok = (name) => {
	passed++;
	console.log('ok ' + passed + ' - ' + name);
};

try {
	let r = await c.call('GET', '/sp/status');
	assert.equal(r.data.signedIn, false);
	assert.equal(r.data.clientId, '');
	assert.equal(r.data.redirectUri, redirectUri);
	r = await c.call('POST', '/sp/login', {});
	assert.equal(r.status, 400);
	ok('without a client ID the login is refused with guidance');

	r = await c.call('POST', '/sp/config', { clientId: 'not-a-guid' });
	assert.equal(r.status, 400);
	r = await c.call('POST', '/sp/config', { clientId: CLIENT_ID, tenant: 'organizations' });
	assert.equal(r.data.clientId, CLIENT_ID);
	ok('client ID is validated and stored');

	r = await c.call('POST', '/sp/login', {});
	const auth = new URL(r.data.url);
	assert.equal(auth.origin + auth.pathname, idp.url + '/organizations/oauth2/v2.0/authorize');
	assert.equal(auth.searchParams.get('client_id'), CLIENT_ID);
	assert.equal(auth.searchParams.get('redirect_uri'), redirectUri);
	assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
	assert.match(auth.searchParams.get('scope'), /offline_access/);
	challenge = auth.searchParams.get('code_challenge');
	const state = auth.searchParams.get('state');
	ok('login URL: PKCE S256, loopback redirect, offline_access');

	let cb = await fetch(c.base + '/cloud/sharepoint/callback?code=abc&state=forged');
	assert.equal(cb.status, 400);
	ok('callback with an unknown state is rejected');

	codes.set('the-code', challenge);
	cb = await fetch(c.base + '/cloud/sharepoint/callback?code=the-code&state=' + encodeURIComponent(state));
	assert.equal(cb.status, 200, await cb.text());
	cb = await fetch(c.base + '/cloud/sharepoint/callback?code=the-code&state=' + encodeURIComponent(state));
	assert.equal(cb.status, 400, 'a state is single use');
	r = await c.call('GET', '/sp/status');
	assert.equal(r.data.signedIn, true);
	assert.equal(r.data.user.upn, 'hong@contoso.example');
	assert.ok(!JSON.stringify(r.data).includes('rt-'), 'refresh token never sent to the page');
	ok('code + verifier exchanged; signed in; state single use; token stays server-side');

	await new Promise((res) => setTimeout(res, 700));
	r = await c.call('GET', '/sp/sites');
	assert.equal(r.data.sites[0].name, '연구본부');
	r = await c.call('GET', '/sp/sites?q=' + encodeURIComponent('연구'));
	assert.equal(r.data.sites.length, 1);
	r = await c.call('GET', '/sp/drives?site=site1');
	assert.equal(r.data.drives[0].id, 'drv');
	r = await c.call('GET', '/sp/children?drive=drv&item=root');
	assert.deepEqual(r.data.folders.map((f) => f.name), ['기획']);
	r = await c.call('GET', '/sp/children?drive=drv&item=f1');
	assert.deepEqual(r.data.files.map((f) => f.name).sort(), ['도면.pdf', '회의록.docx']);
	assert.ok(refreshes >= 1, 'expired access token renewed with the refresh token');
	ok('followed sites, search, libraries, folders (with token refresh)');

	r = await c.call('POST', '/sp/open', { drive: 'drv', item: 'd1' });
	assert.equal(r.status, 200, JSON.stringify(r.data));
	const local = r.data.local;
	assert.ok(fs.readFileSync(local).equals(fakeZip('sp-v1')));
	ok('open follows the download redirect without leaking the bearer token');

	const v2 = fakeZip('sp-v2');
	fs.writeFileSync(local, v2);
	await waitFor(async () => items.get('d1').body.equals(v2), 'upload to SharePoint');
	assert.ok(graphHits.includes('PUT /drives/drv/items/d1/content'));
	ok('save uploads with If-Match');

	items.get('d1').etag = '"changed-by-someone"';
	items.get('d1').body = fakeZip('theirs');
	fs.writeFileSync(local, fakeZip('mine'));
	await waitFor(async () => (await c.call('GET', '/files')).data.files.find((f) => f.local === local).status === 'conflict', 'conflict');
	assert.ok(items.get('d1').body.equals(fakeZip('theirs')));
	const conflict = items.get('f1').children.map((id) => items.get(id)).find((it) => it.name.startsWith('회의록 (Quetta 충돌 '));
	assert.ok(conflict && conflict.body.equals(fakeZip('mine')));
	ok('412 from Graph: conflict copy in the same folder, their version kept');

	r = await c.call('POST', '/sp/mkdir', { drive: 'drv', item: 'f1', name: '보관' });
	assert.equal(r.status, 200);
	r = await c.call('POST', '/sp/upload?drive=drv&item=f1&name=' + encodeURIComponent('새 문서.docx'), null, fakeZip('new'));
	assert.equal(r.status, 200);
	r = await c.call('POST', '/sp/upload?drive=drv&item=f1&name=' + encodeURIComponent('새 문서.docx'), null, fakeZip('new'));
	assert.equal(r.status, 409);
	ok('new folder, upload, and no silent overwrite of an existing name');

	r = await c.call('POST', '/sp/open', { drive: 'drv', item: 'p1' });
	assert.equal(r.data.writable, false);
	ok('pdf opens read-only');

	r = await c.call('POST', '/sp/logout', {});
	assert.equal(r.data.signedIn, false);
	r = await c.call('GET', '/sp/sites');
	assert.equal(r.status, 401);
	ok('logout forgets the tokens');

	const saved = fs.readFileSync(c.dataDir + '/quetta-cloud.json', 'utf8');
	assert.ok(!saved.includes('rt-'));
	assert.ok(!c.logs.join('\n').includes('at-'));
	ok('no token on disk after logout, none in logs');
} finally {
	await c.close();
	idp.server.close();
	graph.server.close();
}
console.log('cloud-sharepoint: ' + passed + ' passed');
