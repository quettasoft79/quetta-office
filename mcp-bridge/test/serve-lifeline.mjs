// The app bundle starts "serve" with a pipe on stdin; closing it must stop the bridge,
// otherwise a crashed app leaves the bridge holding the cloud port.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'server', 'quetta-office-mcp.mjs');

function run(env) {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-lifeline-'));
	const child = spawn(process.execPath, [script, 'serve'], {
		env: { ...process.env, HOME: home, LOCALAPPDATA: home, QUETTA_OFFICE_CLOUD_PORT: '0', ...env },
		stdio: ['pipe', 'pipe', 'pipe'],
	});
	let out = '';
	child.stdout.on('data', (d) => (out += d));
	child.stderr.on('data', (d) => (out += d));
	const listening = new Promise((resolve, reject) => {
		const check = () => (/listening on/.test(out) ? resolve() : null);
		child.stdout.on('data', check);
		child.stderr.on('data', check);
		child.on('exit', () => reject(new Error('exited before listening: ' + out)));
	});
	const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
	return { child, listening, exited, home };
}

async function exitsWithin(promise, ms) {
	let timer;
	const timeout = new Promise((resolve) => (timer = setTimeout(() => resolve('still running'), ms)));
	const result = await Promise.race([promise, timeout]);
	clearTimeout(timer);
	return result;
}

{
	const a = run({ QUETTA_OFFICE_STOP_WITH_PARENT: '1' });
	await a.listening;
	a.child.stdin.end();
	assert.equal(await exitsWithin(a.exited, 5000), 0, 'bridge must exit when the app side of the pipe closes');
	fs.rmSync(a.home, { recursive: true, force: true });
}
{
	const b = run({});
	await b.listening;
	b.child.stdin.end();
	assert.equal(await exitsWithin(b.exited, 1500), 'still running', 'without the flag, serve ignores stdin (LaunchAgent use)');
	b.child.kill('SIGTERM');
	await b.exited;
	fs.rmSync(b.home, { recursive: true, force: true });
}
{
	const net = await import('node:net');
	const holder = net.createServer();
	await new Promise((resolve) => holder.listen(0, '127.0.0.1', resolve));
	const c = run({ QUETTA_OFFICE_STOP_WITH_PARENT: '1', QUETTA_OFFICE_CLOUD_PORT: String(holder.address().port) });
	c.listening.catch(() => {});
	assert.equal(await exitsWithin(c.exited, 5000), 0, 'an app-started bridge leaves when another bridge already serves the cloud port');
	holder.close();
	fs.rmSync(c.home, { recursive: true, force: true });
}
console.log('serve-lifeline: 3 passed');
