// Boundaries of the local cloud web app.
import assert from 'node:assert/strict';
import http from 'node:http';
import { bootCloud } from './cloud-helpers.mjs';

const c = await bootCloud();
let passed = 0;
const ok = (name) => {
	passed++;
	console.log('ok ' + passed + ' - ' + name);
};

function rawRequest(opts, body) {
	return new Promise((resolve, reject) => {
		const req = http.request({ host: '127.0.0.1', port: c.port, ...opts }, (res) => {
			const chunks = [];
			res.on('data', (d) => chunks.push(d));
			res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
		});
		req.on('error', reject);
		req.end(body);
	});
}

try {
	for (const host of ['localhost:' + c.port, 'evil.example:' + c.port, '127.0.0.1', '127.0.0.1:1']) {
		const r = await rawRequest({ path: '/cloud/minio/', headers: { host } });
		assert.equal(r.status, 403, host);
		assert.ok(!r.body.includes(c.token));
	}
	ok('wrong Host header (DNS rebinding) gets 403 and no token');

	let r = await rawRequest({ path: '/cloud/minio//?lang=ko&desktop=true', headers: { host: '127.0.0.1:' + c.port } });
	assert.equal(r.status, 200);
	assert.match(String(r.headers['content-security-policy']), /default-src 'none'/);
	assert.match(String(r.headers['content-security-policy']), /frame-ancestors 'none'/);
	assert.equal(r.headers['access-control-allow-origin'], undefined);
	ok('the app\'s own URL form works; CSP set; no CORS headers');

	r = await rawRequest({ path: '/cloud/api/minio/config', headers: { host: '127.0.0.1:' + c.port } });
	assert.equal(r.status, 403);
	r = await rawRequest({ path: '/cloud/api/minio/config', headers: { host: '127.0.0.1:' + c.port, 'x-quetta-cloud': c.token.slice(0, -1) + 'x' } });
	assert.equal(r.status, 403);
	ok('API without the page token, or with a wrong one, is refused');

	const post = (p, headers, body) => rawRequest({ method: 'POST', path: '/cloud/api' + p, headers: { host: '127.0.0.1:' + c.port, 'x-quetta-cloud': c.token, ...headers } }, body);
	r = await post('/minio/forget', { origin: 'http://evil.example', 'content-type': 'application/json' }, '{}');
	assert.equal(r.status, 403);
	r = await post('/minio/forget', { 'content-type': 'application/json' }, '{}');
	assert.equal(r.status, 403, 'missing Origin');
	r = await post('/minio/forget', { origin: c.base, 'content-type': 'text/plain' }, '{}');
	assert.equal(r.status, 415);
	r = await post('/minio/upload?name=a.docx', { origin: c.base, 'content-type': 'application/json' }, '{}');
	assert.equal(r.status, 415);
	r = await post('/minio/forget', { origin: c.base, 'content-type': 'application/json' }, '[1,2]');
	assert.equal(r.status, 400);
	ok('POST needs our Origin and the right content type; JSON must be an object');

	r = await post('/minio/config', { origin: c.base, 'content-type': 'application/json' }, JSON.stringify({ endpoint: 'file:///etc/passwd', accessKey: 'a', secretKey: 'b' }));
	assert.equal(r.status, 400);
	r = await post('/minio/config', { origin: c.base, 'content-type': 'application/json' }, JSON.stringify({ endpoint: 'https://u:p@minio.example', accessKey: 'a', secretKey: 'b' }));
	assert.equal(r.status, 400);
	ok('endpoint must be http(s) without embedded credentials');

	r = await post('/minio/forget', { origin: c.base, 'content-type': 'application/json' }, 'x'.repeat(2 * 1024 * 1024));
	assert.equal(r.status, 413);
	ok('oversized JSON body is cut off');

	r = await c.call('POST', '/minio/open', { key: 'a/b.exe' });
	assert.equal(r.status, 415, 'non-document types are refused before anything is downloaded');
	const { sanitizeName, canOpen } = await import('../server/cloud/sync.mjs');
	assert.equal(sanitizeName('../../etc/passwd'), 'passwd');
	assert.equal(sanitizeName('..\\..\\x.docx'), 'x.docx');
	assert.equal(sanitizeName('a\x00b:c?.docx'), 'a_b_c_.docx');
	assert.equal(sanitizeName('...'), 'file');
	assert.equal(canOpen('x.exe'), false);
	assert.equal(canOpen('x.app'), false);
	assert.equal(canOpen('x.DOCX'), true);
	ok('file names cannot leave the cache folder; only document types open');

	r = await rawRequest({ path: '/cloud/sharepoint/callback?code=x&state=y', headers: { host: '127.0.0.1:' + c.port } });
	assert.equal(r.status, 400);
	assert.ok(!r.body.includes('<script'));
	r = await rawRequest({ path: '/cloud/sharepoint/callback?error=x&error_description=' + encodeURIComponent('<img src=x onerror=alert(1)>'), headers: { host: '127.0.0.1:' + c.port } });
	assert.ok(!r.body.includes('<img'), 'error text is escaped');
	ok('OAuth callback rejects unknown state and escapes error text');
} finally {
	await c.close();
}
console.log('cloud-security: ' + passed + ' passed');
