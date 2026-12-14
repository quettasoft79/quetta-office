// forget() removes a cached file's folder. Its argument comes from the page, so it must only
// ever act on folders this cache created: inherited keys such as "constructor" are not entries,
// and a tampered state file must not point the delete outside the cache.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { FileSync } from '../server/cloud/sync.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-forget-'));
const cacheRoot = path.join(root, 'cache');
const stateFile = path.join(root, 'state.json');
const victim = path.join(root, 'victim');
fs.mkdirSync(victim);
fs.writeFileSync(path.join(victim, 'keep.txt'), 'x');
const cwd = process.cwd();
process.chdir(root);
let passed = 0;
try {
	const mk = () => new FileSync({ cacheRoot, stateFile, uploaders: {}, launch: () => {}, log: () => {} });

	for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
		assert.equal(mk().forget(key), false, key + ' is not a tracked file');
		assert.equal(mk().entry(key), undefined, key + ' has no entry');
	}
	assert.ok(fs.existsSync(path.join(victim, 'keep.txt')), 'nothing outside the cache was removed');
	passed++;

	fs.writeFileSync(stateFile, JSON.stringify({ files: { [path.join(victim, 'keep.txt')]: { provider: 'minio', name: 'keep.txt' } } }));
	assert.throws(() => mk().forget(path.join(victim, 'keep.txt')), /cache/);
	assert.ok(fs.existsSync(path.join(victim, 'keep.txt')), 'a state entry outside the cache is never deleted');
	passed++;

	const real = fs.realpathSync(cacheRoot);
	const inside = path.join(real, 'minio', 'abc123', 'doc.docx');
	fs.mkdirSync(path.dirname(inside), { recursive: true });
	fs.writeFileSync(inside, 'x');
	fs.writeFileSync(stateFile, JSON.stringify({ files: { [inside]: { provider: 'minio', name: 'doc.docx' } } }));
	assert.equal(mk().forget(inside), true);
	assert.ok(!fs.existsSync(path.dirname(inside)), 'a real cache folder is removed');
	passed++;
} finally {
	process.chdir(cwd);
	fs.rmSync(root, { recursive: true, force: true });
}
console.log('cloud-forget: ' + passed + ' passed');
