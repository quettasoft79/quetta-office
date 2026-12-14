// SharePoint web-login mode: the page downloads through the app (session cookies) and hands
// the temp file to the bridge, which may only touch files under the app's work_temp folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bootCloud, fakeZip } from './cloud-helpers.mjs';

const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-spdl-'));
process.env.QUETTA_OFFICE_SP_DOWNLOADS = downloads;
process.env.QUETTA_OFFICE_CLOUD_OPEN = 'none';
const c = await bootCloud();
const workTemp = path.join(c.dataDir, 'cache', 'work_temp');
fs.mkdirSync(workTemp, { recursive: true });
let n = 0;
const temp = (data) => {
	const p = path.join(workTemp, 'IMG_' + ++n);
	fs.writeFileSync(p, data);
	return p;
};
let passed = 0;
const ok = (name) => console.log('ok ' + ++passed + ' - ' + name);

try {
	let r = await c.call('POST', '/spw/site', { site: 'https://contoso.sharepoint.com/sites/%ED%8C%80/Shared%20Documents/Forms/AllItems.aspx?id=x' });
	assert.equal(r.status, 200);
	assert.equal(r.data.site, 'https://contoso.sharepoint.com/sites/팀');
	assert.equal(r.data.downloads, downloads);
	for (const bad of ['http://contoso.sharepoint.com/sites/a', 'https://evil.example/sites/a', 'https://contoso.sharepoint.com.evil.example/', 'https://u:p@contoso.sharepoint.com/', 'https://contoso.sharepoint.com:8443/', 'file:///etc/passwd', 'https://contoso.sharepoint.com/%zz']) {
		r = await c.call('POST', '/spw/site', { site: bad });
		assert.equal(r.status, 400, bad);
	}
	assert.equal((await c.call('GET', '/spw/status')).data.site, 'https://contoso.sharepoint.com/sites/팀');
	ok('site URL: only https SharePoint Online hosts, page parts stripped');

	const feed = temp('<feed><entry/></feed>');
	r = await c.call('POST', '/spw/read', { path: feed });
	assert.equal(r.status, 200);
	assert.equal(r.data.text, '<feed><entry/></feed>');
	assert.equal(fs.existsSync(feed), false);
	ok('read returns the downloaded text and removes the temp file');

	const outside = path.join(c.dataDir, 'quetta-cloud.json');
	const link = path.join(workTemp, 'IMG_link');
	fs.symlinkSync(outside, link);
	for (const p of [outside, link, path.join(workTemp, '..', 'quetta-cloud.json'), workTemp, '/etc/passwd', '']) {
		r = await c.call('POST', '/spw/read', { path: p });
		assert.equal(r.status, 400, p);
	}
	assert.ok(fs.existsSync(outside));
	ok('read refuses anything outside work_temp, symlinks out of it, and the folder itself');

	const doc = fakeZip('v1');
	r = await c.call('POST', '/spw/open', { path: temp(doc), name: '보고서.docx', folder: '문서/팀/../2026' });
	assert.equal(r.status, 200);
	const first = path.join(downloads, '문서', '팀', '2026', '보고서.docx');
	assert.equal(r.data.local, first);
	assert.equal(r.data.kept, false);
	assert.deepEqual(fs.readFileSync(first), doc);
	assert.deepEqual(c.opened.slice(-1), [first]);
	ok('open saves under Downloads/SharePoint/<library path> (no ..) and launches it');

	r = await c.call('POST', '/spw/open', { path: temp(doc), name: '보고서.docx', folder: '문서/팀/2026' });
	assert.equal(r.data.local, first);
	fs.writeFileSync(first, fakeZip('edited locally'));
	r = await c.call('POST', '/spw/open', { path: temp(doc), name: '보고서.docx', folder: '문서/팀/2026' });
	assert.equal(r.data.kept, true);
	assert.notEqual(r.data.local, first);
	assert.match(path.basename(r.data.local), /^보고서 \(Quetta 충돌 \d{8}-\d{6}\)\.docx$/);
	assert.deepEqual(fs.readFileSync(first), fakeZip('edited locally'));
	ok('a local copy that was changed is never overwritten');

	r = await c.call('POST', '/spw/open', { path: temp('<!DOCTYPE html><html>sign in</html>'), name: 'x.docx', folder: '' });
	assert.equal(r.status, 409);
	r = await c.call('POST', '/spw/open', { path: temp('a,b'), name: 'run.exe', folder: '' });
	assert.equal(r.status, 415);
	r = await c.call('POST', '/spw/open', { path: temp('a,b'), name: '../../evil.csv', folder: '../..' });
	assert.equal(r.status, 200);
	assert.equal(path.dirname(r.data.local), downloads);
	assert.equal(fs.readdirSync(workTemp).filter((f) => f.startsWith('IMG_') && f !== 'IMG_link').length, 0);
	ok('login pages and unsupported types are refused; names cannot climb; temp files are always removed');
} finally {
	await c.close();
}
console.log('cloud-spweb: ' + passed + ' passed');
