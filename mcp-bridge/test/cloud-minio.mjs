// MinIO flow against an in-memory S3 stand-in (signature correctness is covered by cloud-sigv4.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bootCloud, fakeZip, waitFor } from './cloud-helpers.mjs';
import { startFakeS3 } from './fake-s3.mjs';

const AK = 'TESTACCESSKEY';
const SK = 'test-secret-key-value-1234';
const s3 = await startFakeS3({ accessKey: AK });
const objects = s3.objects;
const c = await bootCloud();
let passed = 0;
const ok = (name) => {
	passed++;
	console.log('ok ' + passed + ' - ' + name);
};

try {
	let r = await c.call('GET', '/minio/config');
	assert.equal(r.data.configured, false);
	ok('starts unconfigured');

	r = await c.call('POST', '/minio/config', { endpoint: s3.url, accessKey: 'WRONG', secretKey: 'x', bucket: 'docs' });
	assert.equal(r.status, 403);
	assert.match(r.data.message, /bad key/);
	ok('wrong credentials are refused with the server message');

	r = await c.call('POST', '/minio/config', { endpoint: s3.url, accessKey: AK, secretKey: '', bucket: 'docs' });
	assert.equal(r.status, 400);
	assert.match(r.data.message, /시크릿 키/);
	ok('no secret key, no connection');

	r = await c.call('POST', '/minio/buckets', { endpoint: s3.url, accessKey: AK, secretKey: SK });
	assert.deepEqual(r.data.buckets, ['docs', 'other']);
	ok('bucket list for choosing the save location');

	r = await c.call('POST', '/minio/config', { endpoint: s3.url, accessKey: AK, secretKey: SK, sessionToken: 'sess-token-xyz', bucket: 'docs', prefix: '팀 문서' });
	assert.equal(r.status, 200, JSON.stringify(r.data));
	assert.equal(r.data.prefix, '팀 문서/');
	assert.equal(r.data.hasSecret, true);
	const cfgText = JSON.stringify(r.data) + JSON.stringify((await c.call('GET', '/minio/config')).data);
	assert.ok(!cfgText.includes(SK) && !cfgText.includes('sess-token-xyz'), 'secrets must not come back');
	const mode = fs.statSync(c.dataDir + '/quetta-cloud.json').mode & 0o777;
	assert.equal(mode, 0o600);
	ok('saves config (0600) and never returns secret or session token');

	r = await c.call('POST', '/minio/config', { endpoint: s3.url, accessKey: AK, secretKey: '', bucket: 'docs', prefix: '팀 문서/' });
	assert.equal(r.status, 200, 'empty secret keeps the stored one');
	ok('empty secret field keeps the stored secret');

	r = await c.call('POST', '/minio/mkdir', { prefix: '팀 문서/', name: '보고서' });
	assert.equal(r.data.prefix, '팀 문서/보고서/');
	const doc = fakeZip('v1');
	r = await c.call('POST', '/minio/upload?prefix=' + encodeURIComponent('팀 문서/보고서/') + '&name=' + encodeURIComponent('주간 보고.docx'), null, doc);
	assert.equal(r.status, 200, JSON.stringify(r.data));
	assert.ok(objects.get('팀 문서/보고서/주간 보고.docx').equals(doc));
	r = await c.call('POST', '/minio/upload?prefix=' + encodeURIComponent('팀 문서/보고서/') + '&name=' + encodeURIComponent('스캔.pdf'), null, Buffer.from('%PDF-1.4'));
	ok('new folder and upload into it');

	r = await c.call('GET', '/minio/list?prefix=' + encodeURIComponent('팀 문서/'));
	assert.deepEqual(r.data.folders, ['팀 문서/보고서/']);
	r = await c.call('GET', '/minio/list?prefix=' + encodeURIComponent('팀 문서/보고서/'));
	assert.deepEqual(r.data.files.map((f) => [f.name, f.openable]).sort(), [['스캔.pdf', true], ['주간 보고.docx', true]]);
	ok('lists folders and files with Korean names');

	r = await c.call('POST', '/minio/open', { key: '팀 문서/보고서/주간 보고.docx' });
	assert.equal(r.status, 200, JSON.stringify(r.data));
	const local = r.data.local;
	assert.equal(r.data.writable, true);
	assert.deepEqual(c.opened, [local]);
	assert.ok(fs.readFileSync(local).equals(doc));
	assert.ok(local.startsWith(fs.realpathSync(c.dataDir)));
	ok('open downloads into the cache and launches the app');

	const v2 = fakeZip('v2-edited');
	fs.writeFileSync(local, v2.subarray(0, 5));
	await new Promise((res) => setTimeout(res, 400));
	assert.ok(objects.get('팀 문서/보고서/주간 보고.docx').equals(doc), 'half-written zip must not be uploaded');
	fs.writeFileSync(local, v2);
	await waitFor(async () => objects.get('팀 문서/보고서/주간 보고.docx').equals(v2), 'upload of v2');
	await waitFor(async () => (await c.call('GET', '/files')).data.files.find((f) => f.local === local).status === 'synced', 'synced status');
	ok('saving the file uploads it (and skips a half-written zip)');

	objects.set('팀 문서/보고서/주간 보고.docx', fakeZip('someone-else'));
	const v3 = fakeZip('v3-mine');
	fs.writeFileSync(local, v3);
	await waitFor(async () => (await c.call('GET', '/files')).data.files.find((f) => f.local === local).status === 'conflict', 'conflict status');
	assert.ok(objects.get('팀 문서/보고서/주간 보고.docx').equals(fakeZip('someone-else')), 'remote change kept');
	const conflictKey = [...objects.keys()].find((k) => k.includes('(Quetta 충돌 '));
	assert.ok(conflictKey && conflictKey.startsWith('팀 문서/보고서/주간 보고 (Quetta 충돌 ') && conflictKey.endsWith(').docx'), conflictKey);
	assert.ok(objects.get(conflictKey).equals(v3));
	ok('remote changed meanwhile: no overwrite, conflict copy uploaded next to it');

	s3.ctl.failPut = true;
	fs.writeFileSync(local, fakeZip('v4-offline'));
	await waitFor(async () => (await c.call('GET', '/files')).data.files.find((f) => f.local === local).status === 'error', 'error status');
	r = await c.call('POST', '/minio/open', { key: '팀 문서/보고서/주간 보고.docx' });
	assert.equal(r.data.kept, true);
	assert.ok(fs.readFileSync(local).equals(fakeZip('v4-offline')), 'unsent local edits survive reopening');
	s3.ctl.failPut = false;
	ok('failed upload is reported and the unsent edit is never overwritten');

	r = await c.call('POST', '/minio/open', { key: '팀 문서/보고서/스캔.pdf' });
	assert.equal(r.data.writable, false);
	assert.equal(fs.statSync(r.data.local).mode & 0o222, 0);
	ok('pdf opens read-only');

	r = await c.call('POST', '/minio/save-as', { local, prefix: '팀 문서/', name: '주간 보고 최종.docx' });
	assert.equal(r.status, 200, JSON.stringify(r.data));
	assert.ok(objects.get('팀 문서/주간 보고 최종.docx').equals(fakeZip('v4-offline')));
	const v5 = fakeZip('v5-after-save-as');
	fs.writeFileSync(local, v5);
	await waitFor(async () => objects.get('팀 문서/주간 보고 최종.docx').equals(v5), 'upload to the new location');
	ok('save-as uploads to the chosen folder and later saves follow it');

	r = await c.call('POST', '/minio/default-folder', { prefix: '팀 문서/보고서' });
	assert.equal(r.data.prefix, '팀 문서/보고서/');
	r = await c.call('POST', '/minio/default-folder', { prefix: '../etc' });
	assert.equal(r.status, 400);
	ok('default save folder is stored; .. is rejected');

	r = await c.call('POST', '/files/forget', { local });
	assert.equal(r.data.ok, true);
	assert.equal(fs.existsSync(local), false);
	ok('forget removes the local copy');

	const logText = c.logs.join('\n');
	assert.ok(!logText.includes(SK) && !logText.includes('sess-token-xyz'));
	ok('no secret in logs');
} finally {
	await c.close();
	s3.server.close();
}
console.log('cloud-minio: ' + passed + ' passed');
