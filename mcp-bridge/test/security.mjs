#!/usr/bin/env node
/*
 * Attacks the bridge listener the way a web page or another local program could.
 * Needs Quetta Office running with at least one document for the impostor test.
 *   node security.mjs
 */
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { McpSession } from './mcp-call.mjs';

const dataDir = process.env.QUETTA_OFFICE_DATA_DIR || path.join(os.homedir(), 'Library/Application Support/asc.onlyoffice.ONLYOFFICE/data');
const registryFile = path.join(dataDir, 'mcp-bridge.json');
const results = [];
const check = (name, pass, detail) => {
	results.push({ name, pass: !!pass, detail });
	process.stdout.write((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '') + '\n');
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readRegistry = () => JSON.parse(fs.readFileSync(registryFile, 'utf8')).endpoints;

function upgrade(port, headers, urlPath = '/bridge') {
	return new Promise((resolve) => {
		const socket = net.connect(port, '127.0.0.1');
		let data = Buffer.alloc(0);
		const base = { Host: '127.0.0.1:' + port, Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'), 'Sec-WebSocket-Version': '13' };
		const all = { ...base, ...headers };
		const lines = Object.entries(all).filter(([, v]) => v !== null).map(([k, v]) => k + ': ' + v);
		socket.on('connect', () => socket.write('GET ' + urlPath + ' HTTP/1.1\r\n' + lines.join('\r\n') + '\r\n\r\n'));
		socket.on('data', (d) => {
			data = Buffer.concat([data, d]);
			const end = data.indexOf('\r\n\r\n');
			if (end < 0) return;
			const status = parseInt(data.toString('latin1', 9, 12), 10);
			resolve({ status, socket, rest: data.subarray(end + 4) });
		});
		socket.on('error', (e) => resolve({ status: 0, error: e.message }));
	});
}

function frame(text) {
	const payload = Buffer.from(text, 'utf8');
	const mask = crypto.randomBytes(4);
	let header;
	if (payload.length < 126) header = Buffer.from([0x81, 0x80 | payload.length]);
	else {
		header = Buffer.alloc(4);
		header[0] = 0x81;
		header[1] = 0x80 | 126;
		header.writeUInt16BE(payload.length, 2);
	}
	const masked = Buffer.from(payload);
	for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i & 3];
	return Buffer.concat([header, mask, masked]);
}

// Collects server frames until the socket closes; returns text messages and the close code.
function collect(socket, initial) {
	return new Promise((resolve) => {
		let buf = initial || Buffer.alloc(0);
		const messages = [];
		let closeCode = null;
		const parse = () => {
			while (buf.length >= 2) {
				const opcode = buf[0] & 0x0f;
				let len = buf[1] & 0x7f;
				let off = 2;
				if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
				if (buf.length < off + len) return;
				const payload = buf.subarray(off, off + len);
				buf = buf.subarray(off + len);
				if (opcode === 1) messages.push(JSON.parse(payload.toString('utf8')));
				if (opcode === 8) closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
			}
		};
		parse();
		socket.on('data', (d) => { buf = Buffer.concat([buf, d]); parse(); });
		socket.on('close', () => resolve({ messages, closeCode }));
		socket.on('error', () => resolve({ messages, closeCode }));
	});
}

const session = new McpSession({ QUETTA_OFFICE_MCP_TEST_TOOLS: '1' });
await session.start();
const docsBefore = await session.waitForDocuments(1);
const mine = readRegistry().find((e) => e.pid === session.child.pid);
check('registry lists this server', !!mine, mine ? 'port ' + mine.port : 'missing');
const port = mine.port;

const mode = (fs.statSync(registryFile).mode & 0o777).toString(8);
check('registry file is private (0600)', mode === '600', mode);

const listen = execFileSync('lsof', ['-nP', '-a', '-p', String(session.child.pid), '-iTCP', '-sTCP:LISTEN'], { encoding: 'utf8' });
const bound = listen.split('\n').filter((l) => l.includes('LISTEN')).map((l) => l.trim().split(/\s+/).slice(-2)[0]);
check('listens on 127.0.0.1 only', bound.length === 1 && bound[0] === '127.0.0.1:' + port, bound.join(','));

for (const [name, headers, expected] of [
	['web page origin is refused', { Origin: 'https://evil.example' }, 403],
	['"null" origin (sandboxed iframe) is refused', { Origin: 'null' }, 403],
	['missing origin is refused', { Origin: null }, 403],
	['http://localhost origin is refused', { Origin: 'http://localhost:3000' }, 403],
	['the AI plugin frame origin is refused (it has to go through the bridge plugin)', { Origin: 'onlyoffice://plugin' }, 403],
	['DNS-rebinding host name is refused', { Origin: 'file://', Host: 'evil.example:' + port }, 403]
]) {
	const r = await upgrade(port, headers);
	check(name, r.status === expected, 'HTTP ' + r.status);
	if (r.socket) r.socket.destroy();
}
{
	const r = await upgrade(port, { Origin: 'file://' }, '/other');
	check('unknown path is refused', r.status === 404, 'HTTP ' + r.status);
	if (r.socket) r.socket.destroy();
}
{
	const status = await new Promise((resolve) => http.get({ host: '127.0.0.1', port, path: '/bridge' }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', () => resolve(0)));
	check('plain HTTP request gets nothing', status === 404, 'HTTP ' + status);
}
{
	// right Origin (a local program can send any header) but no knowledge of the secret
	const r = await upgrade(port, { Origin: 'file://' });
	const done = collect(r.socket, r.rest);
	const cnonce = crypto.randomBytes(16).toString('hex');
	r.socket.write(frame(JSON.stringify({ t: 'hello', v: 1, cnonce })));
	await sleep(300);
	r.socket.write(frame(JSON.stringify({ t: 'auth', proof: 'a'.repeat(64), doc: { title: 'forged.docx', editorType: 'word' } })));
	const { messages, closeCode } = await done;
	const listed = await session.call('list_documents');
	check('forged client without the secret is closed', r.status === 101 && closeCode === 1008 && messages.length === 1 && messages[0].t === 'challenge', 'close ' + closeCode);
	check('forged document never appears in list_documents', !listed.documents.some((d) => d.title === 'forged.docx'), listed.documents.map((d) => d.title).join(','));
}
{
	const r = await upgrade(port, { Origin: 'file://' });
	const started = Date.now();
	const { closeCode } = await collect(r.socket, r.rest);
	const took = Date.now() - started;
	check('silent socket is dropped by the auth deadline', closeCode === 1008 && took > 4000 && took < 7000, 'close ' + closeCode + ' after ' + took + ' ms');
}
{
	const r = await upgrade(port, { Origin: 'file://' });
	const done = collect(r.socket, r.rest);
	r.socket.write(frame(JSON.stringify({ t: 'hello', v: 1, cnonce: 'x'.repeat(8000) })));
	const { closeCode } = await done;
	check('oversized frame before auth is refused', closeCode === 1009, 'close ' + closeCode);
}
{
	const sockets = [];
	const statuses = [];
	for (let i = 0; i < 10; i++) {
		const r = await upgrade(port, { Origin: 'file://' });
		statuses.push(r.status);
		if (r.socket) sockets.push(r.socket);
	}
	check('unauthenticated sockets are capped', statuses.slice(0, 8).every((s) => s === 101) && statuses.slice(8).every((s) => s === 503), statuses.join(','));
	for (const s of sockets) s.destroy();
	await sleep(300);
	const again = await session.call('list_documents');
	check('real documents still work after the flood', again.documents.length === docsBefore.length, again.documents.length + ' document(s)');
}
{
	// An impostor on a port taken from a stale entry: the plugin must not answer its challenge.
	const seen = [];
	const fake = http.createServer();
	fake.on('upgrade', (req, socket) => {
		const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
		socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
		let buf = Buffer.alloc(0);
		socket.on('data', (d) => {
			buf = Buffer.concat([buf, d]);
			while (buf.length >= 6) {
				const opcode = buf[0] & 0x0f;
				let len = buf[1] & 0x7f;
				let off = 2;
				if (len === 126) { len = buf.readUInt16BE(2); off = 4; }
				if (buf.length < off + 4 + len) return;
				const mask = buf.subarray(off, off + 4);
				const payload = Buffer.from(buf.subarray(off + 4, off + 4 + len));
				for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
				buf = buf.subarray(off + 4 + len);
				if (opcode === 8) { seen.push({ t: '(close)' }); continue; }
				if (opcode !== 1) continue;
				const msg = JSON.parse(payload.toString('utf8'));
				seen.push(msg);
				if (msg.t === 'hello') {
					const body = Buffer.from(JSON.stringify({ t: 'challenge', snonce: crypto.randomBytes(16).toString('hex'), proof: 'b'.repeat(64) }));
					const header = Buffer.alloc(4);
					header[0] = 0x81;
					header[1] = 126;
					header.writeUInt16BE(body.length, 2);
					socket.write(Buffer.concat([header, body]));
				}
			}
		});
		socket.on('error', () => {});
	});
	await new Promise((r) => fake.listen(0, '127.0.0.1', r));
	const registry = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
	registry.endpoints.push({ port: fake.address().port, secret: crypto.randomBytes(32).toString('base64url'), pid: process.pid, started: new Date().toISOString() });
	fs.writeFileSync(registryFile, JSON.stringify(registry));
	await sleep(8000);
	const hello = seen.filter((m) => m.t === 'hello').length;
	const auth = seen.filter((m) => m.t === 'auth').length;
	// One hello per open tab and no second try: a wrong proof parks the endpoint for minutes.
	check('plugin greets an impostor once per tab and never authenticates to it', hello === docsBefore.length && auth === 0, 'tabs ' + docsBefore.length + ', hello ' + hello + ', auth ' + auth + ', closes ' + seen.filter((m) => m.t === '(close)').length);
	const cleaned = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
	cleaned.endpoints = cleaned.endpoints.filter((e) => e.pid !== process.pid);
	fs.writeFileSync(registryFile, JSON.stringify(cleaned));
	fake.close();
	fake.closeAllConnections();
}
{
	// A second AI session at the same time gets its own endpoint and the same documents.
	const second = new McpSession();
	await second.start();
	const docs2 = await second.waitForDocuments(docsBefore.length);
	const still = await session.call('list_documents');
	check('two servers serve the same documents at once', docs2.length === docsBefore.length && still.documents.length === docsBefore.length, readRegistry().length + ' endpoints');
	// SIGKILL leaves the entry behind, as a crashed client would.
	second.child.kill('SIGKILL');
	await sleep(500);
	const stale = readRegistry().some((e) => e.pid === second.child.pid);
	const third = new McpSession();
	await third.start();
	await third.waitForDocuments(1);
	const pruned = !readRegistry().some((e) => e.pid === second.child.pid);
	check('a crashed server entry is pruned by the next server', stale && pruned, 'stale before: ' + stale + ', after: ' + !pruned);
	await third.stop();
}
{
	// read_file is the one tool that takes a path, so the path is the attack surface.
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qo-mcp-sec-')));
	const good = path.join(dir, 'note.txt');
	fs.writeFileSync(good, '읽어도 되는 파일\n');
	fs.mkdirSync(path.join(dir, 'folder.docx'));
	fs.writeFileSync(path.join(dir, 'secret.key'), 'not a document\n');
	fs.symlinkSync(path.join(dir, 'secret.key'), path.join(dir, 'link.txt'));
	const refusal = async (args) => {
		const r = await session.call('read_file', args);
		return r.toolError ? r.toolError.error : 'accepted';
	};
	for (const [name, args, expected] of [
		['read_file refuses a relative path', { path: 'note.txt' }, 'bad_arguments'],
		['read_file refuses a path that climbs with a relative prefix', { path: '../../etc/hosts.txt' }, 'bad_arguments'],
		['read_file refuses a directory', { path: path.join(dir, 'folder.docx') }, 'not_a_file'],
		['read_file refuses a missing file', { path: path.join(dir, 'missing.docx') }, 'file_not_found'],
		['read_file refuses a file type that is not a document', { path: path.join(dir, 'secret.key') }, 'unsupported_format'],
		['read_file refuses a link that points at another file type', { path: path.join(dir, 'link.txt') }, 'unsupported_format']
	]) {
		const got = await refusal(args);
		check(name, got === expected, got);
	}
	const before = fs.statSync(good);
	const read = await session.call('read_file', { path: good });
	const after = fs.statSync(good);
	check('read_file returns the text and leaves the file and its folder as they were', read.text === '읽어도 되는 파일' && after.mtimeMs === before.mtimeMs && after.size === before.size && fs.readdirSync(dir).length === 4, JSON.stringify(read.text ?? read));
	fs.rmSync(dir, { recursive: true, force: true });
}
{
	// In-app AI chat: its requests arrive on a bridge plugin's authenticated socket.
	const r = await upgrade(port, { Origin: 'file://' });
	const done = collect(r.socket, r.rest);
	r.socket.write(frame(JSON.stringify({ t: 'agent', id: 1, req: 'tool', name: 'quetta_list_documents', args: {} })));
	const { messages, closeCode } = await done;
	check('an in-app AI request on a socket that has not authenticated is closed unanswered', closeCode === 1008 && messages.length === 0, 'close ' + closeCode + ', ' + messages.length + ' message(s)');

	const doc = docsBefore[0].id;
	const fromWindow = async (request, name, args) => (await session.call('test_agent', { document: doc, request, name, arguments: args })).answer || {};
	const listed = await fromWindow('tools');
	const names = (listed.data ? listed.data.tools : []).map((t) => t.name);
	check('in-app AI gets document tools only: no test tools, no read_file', names.length > 0 && names.every((n) => n.startsWith('quetta_') && !n.startsWith('quetta_test_')) && !names.includes('quetta_read_file'), names.length + ' tools');
	const codes = [];
	for (const name of ['quetta_test_undo', 'quetta_test_agent', 'quetta_read_file', 'quetta___proto__', 'list_documents', 'quetta_']) codes.push((await fromWindow('tool', name, { path: '/etc/hosts' })).code);
	check('in-app AI cannot call test tools, read_file or anything outside its list', codes.join(',') === 'unknown_tool,unknown_tool,unknown_tool,unknown_tool,bad_request,unknown_tool', codes.join(','));
	const odd = await fromWindow('tool', 'quetta_list_documents', ['not', 'an', 'object']);
	check('in-app AI arguments that are not an object are dropped, not passed on', odd.ok === true && Array.isArray(odd.data.documents), JSON.stringify(odd).slice(0, 80));
	const burst = await Promise.all(Array.from({ length: 12 }, () => fromWindow('tools')));
	const busy = burst.filter((a) => a.code === 'busy').length;
	const calm = await fromWindow('tools');
	check('in-app AI calls from one window are capped while in flight and recover', busy >= 1 && burst.every((a) => a.ok || a.code === 'busy') && calm.ok === true, busy + ' of 12 refused as busy');
	const foreign = await session.call('test_foreign_hello', { document: doc });
	check('the bridge plugin opens its relay only for the AI plugin frame origin', foreign.answered === false && foreign.origin !== 'onlyoffice://plugin', JSON.stringify(foreign));

	const optIn = new McpSession({ QUETTA_OFFICE_MCP_TEST_TOOLS: '1', QUETTA_OFFICE_AGENT_READ_FILE: '1' });
	await optIn.start();
	const docs = await optIn.waitForDocuments(docsBefore.length);
	const withRead = (await optIn.call('test_agent', { document: docs[0].id, request: 'tools' })).answer;
	check('read_file reaches the in-app AI only when QUETTA_OFFICE_AGENT_READ_FILE=1', !!withRead.data && withRead.data.tools.some((t) => t.name === 'quetta_read_file'), withRead.data ? withRead.data.tools.length + ' tools' : JSON.stringify(withRead));
	await optIn.stop();
}
{
	// "serve": a bridge for the in-app AI chat when no AI client holds stdin open.
	const serverPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'quetta-office-mcp.mjs');
	const child = spawn(process.execPath, [serverPath, 'serve'], { stdio: ['ignore', 'ignore', 'pipe'] });
	let stderr = '';
	child.stderr.on('data', (d) => { stderr += d.toString(); });
	const until = Date.now() + 20000;
	while (!stderr.includes('document attached') && Date.now() < until) await sleep(250);
	const listedInRegistry = readRegistry().some((e) => e.pid === child.pid);
	const exited = new Promise((resolve) => child.on('exit', resolve));
	child.kill('SIGTERM');
	const code = await exited;
	check('serve runs without stdin, attaches documents and withdraws its endpoint on SIGTERM', listedInRegistry && stderr.includes('document attached') && code === 0 && !readRegistry().some((e) => e.pid === child.pid), 'exit ' + code + ', listed ' + listedInRegistry);
}
await session.stop();
await sleep(300);
const left = fs.existsSync(registryFile) ? readRegistry().filter((e) => e.pid === session.child.pid).length : 0;
check('server withdraws its endpoint on exit', left === 0, left + ' left');

const failed = results.filter((r) => !r.pass);
process.stdout.write('\n' + (results.length - failed.length) + '/' + results.length + ' passed\n');
process.exit(failed.length ? 1 : 0);
