#!/usr/bin/env node
/*
 * Starts the MCP server the way an AI client does (stdio child), runs the tool
 * calls given as a JSON array, prints the results and exits.
 *   node mcp-call.mjs [--wait-docs N] '[{"name":"list_documents"}]'
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(here, '..', 'server', 'quetta-office-mcp.mjs');

export class McpSession {
	constructor(env = {}) {
		this.child = spawn(process.execPath, [serverPath], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
		this.stderr = '';
		this.child.stderr.on('data', (d) => { this.stderr += d.toString(); });
		this.pending = new Map();
		this.nextId = 1;
		let buffered = '';
		this.child.stdout.on('data', (d) => {
			buffered += d.toString();
			let nl;
			while ((nl = buffered.indexOf('\n')) >= 0) {
				const line = buffered.slice(0, nl);
				buffered = buffered.slice(nl + 1);
				if (!line.trim()) continue;
				const msg = JSON.parse(line);
				const waiter = this.pending.get(msg.id);
				if (waiter) {
					this.pending.delete(msg.id);
					waiter(msg);
				}
			}
		});
	}

	request(method, params) {
		const id = this.nextId++;
		return new Promise((resolve) => {
			this.pending.set(id, resolve);
			this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
		});
	}

	async start() {
		const init = await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-call', version: '0' } });
		this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
		return init.result;
	}

	async call(name, args = {}) {
		const res = await this.request('tools/call', { name, arguments: args });
		if (res.error) return { rpcError: res.error };
		const body = JSON.parse(res.result.content[0].text);
		return res.result.isError ? { toolError: body } : body;
	}

	async waitForDocuments(count, timeoutMs = 20000) {
		const until = Date.now() + timeoutMs;
		for (;;) {
			const listed = await this.call('list_documents');
			if (listed.documents && listed.documents.length >= count) return listed.documents;
			if (Date.now() > until) throw new Error('only ' + (listed.documents ? listed.documents.length : 0) + ' document(s) attached after ' + timeoutMs + ' ms\n' + this.stderr);
			await new Promise((r) => setTimeout(r, 500));
		}
	}

	stop() {
		return new Promise((resolve) => {
			this.child.on('exit', resolve);
			this.child.stdin.end();
		});
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const argv = process.argv.slice(2);
	let waitDocs = 0;
	if (argv[0] === '--wait-docs') {
		waitDocs = parseInt(argv[1], 10);
		argv.splice(0, 2);
	}
	const calls = JSON.parse(argv[0] || '[]');
	const session = new McpSession();
	const out = { init: await session.start(), results: [] };
	if (waitDocs) out.attached = await session.waitForDocuments(waitDocs);
	for (const c of calls) out.results.push({ call: c.name, result: await session.call(c.name, c.arguments || {}) });
	await session.stop();
	out.stderr = session.stderr.trim().split('\n');
	process.stdout.write(JSON.stringify(out, null, 1) + '\n');
}
