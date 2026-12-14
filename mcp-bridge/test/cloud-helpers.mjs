import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { startCloud } from '../server/cloud/cloud.mjs';

export async function freePort() {
	const s = net.createServer();
	await new Promise((r) => s.listen(0, '127.0.0.1', r));
	const port = s.address().port;
	await new Promise((r) => s.close(r));
	return port;
}

export function listen(handler) {
	const server = http.createServer(handler);
	return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, url: 'http://127.0.0.1:' + server.address().port })));
}

export function readAll(req) {
	return new Promise((resolve) => {
		const chunks = [];
		req.on('data', (c) => chunks.push(c));
		req.on('end', () => resolve(Buffer.concat(chunks)));
	});
}

// A buffer that passes the "complete zip" check: some bytes, then an end-of-central-directory record.
export function fakeZip(text) {
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	return Buffer.concat([Buffer.from('PK' + text), eocd]);
}

export async function bootCloud() {
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-cloud-'));
	const port = await freePort();
	const opened = [];
	const logs = [];
	const cloud = await startCloud({ dataDir, port, log: (...a) => logs.push(a.join(' ')), launch: async (f) => opened.push(f) });
	const base = 'http://127.0.0.1:' + port;
	const page = await (await fetch(base + '/cloud/minio/')).text();
	const token = /name="quetta-cloud" content="([^"]+)"/.exec(page)[1];
	const call = async (method, p, body, raw, extraHeaders = {}) => {
		const headers = { 'x-quetta-cloud': token, origin: base, ...extraHeaders };
		let payload;
		if (raw) {
			headers['content-type'] = 'application/octet-stream';
			payload = raw;
		} else if (body) {
			headers['content-type'] = 'application/json';
			payload = JSON.stringify(body);
		}
		const res = await fetch(base + '/cloud/api' + p, { method, headers, body: payload });
		const data = await res.json().catch(() => ({}));
		return { status: res.status, data };
	};
	const close = () => new Promise((r) => cloud.server.close(r));
	return { dataDir, port, base, token, call, opened, logs, cloud, close };
}

export async function waitFor(fn, what, ms = 8000) {
	const end = Date.now() + ms;
	for (;;) {
		const v = await fn();
		if (v) return v;
		if (Date.now() > end) throw new Error('timed out waiting for ' + what);
		await new Promise((r) => setTimeout(r, 100));
	}
}
