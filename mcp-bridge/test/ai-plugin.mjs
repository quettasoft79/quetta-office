#!/usr/bin/env node
/*
 * Checks the AI-plugin side of the in-app chat path without the app: the bridge client
 * (ai-plugin/quettaBridge.js) against a stand-in for the bridge plugin frame, and the
 * patch script against a copy of the installed AI plugin.
 *   node ai-plugin.mjs [--app "/path/Quetta Office.app"]
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const aiSource = path.join(here, '..', 'ai-plugin');
const argv = process.argv.slice(2);
const app = argv.indexOf('--app') >= 0 ? argv[argv.indexOf('--app') + 1] : path.join(os.homedir(), 'Applications/Quetta Office.app');
const GUID = '{9DC93CDB-B576-4F0C-B55E-FCC9C48DD007}';

let passed = 0;
async function step(name, fn) {
	try {
		await fn();
		passed++;
		process.stdout.write('PASS ' + name + '\n');
	} catch (e) {
		process.stdout.write('FAIL ' + name + '\n' + (e && e.stack ? e.stack : String(e)) + '\n');
		process.exitCode = 1;
	}
}

// Objects made inside the vm context have that context's prototypes; compare by value.
const plain = (value) => JSON.parse(JSON.stringify(value));
const names = (list) => Array.from(list, (item) => item.name);

class ToolError extends Error {
	constructor(message) {
		super(message);
		this.name = 'ToolError';
	}
}

// A window as the AI plugin frame sees it. No addEventListener, so the client's own
// warm-up timer stays off and each step decides when the bridge is contacted.
function loadClient(frames) {
	const window = { parent: { frames }, setTimeout, clearTimeout, AgentState: { ToolError } };
	frames.push(window);
	vm.runInNewContext(fs.readFileSync(path.join(aiSource, 'quettaBridge.js'), 'utf8'), { window, MessageChannel });
	return window.QuettaBridge;
}

// What bridge.js does with a greeting, with the server replaced by a function.
function bridgeFrame(answer, seen) {
	return {
		postMessage(data, targetOrigin, transfer) {
			seen.push({ data, targetOrigin });
			const port = transfer[0];
			port.onmessage = (event) => port.postMessage({ id: event.data.id, ...answer(event.data) });
			port.postMessage({ t: 'ready', v: 1 });
		}
	};
}

const TOOLS = [
	{ name: 'quetta_list_documents', description: 'list', parameters: { type: 'object', properties: {} } },
	{ name: 'quetta_insert_paragraph', description: 'insert', parameters: { type: 'object', properties: { text: { type: 'string' } } } }
];

await step('without a bridge the chat gets nothing extra, quickly, and no exception', async () => {
	const deaf = { postMessage() {} };
	const hostile = { postMessage() { throw new Error('cross-origin'); } };
	const client = loadClient([deaf, hostile]);
	const started = Date.now();
	assert.equal(await client.prepare(), null);
	assert.ok(Date.now() - started < 1500, 'waited ' + (Date.now() - started) + ' ms');
	const own = [{ name: 'insertPage' }];
	assert.equal(client.mergeTools(own, null), own);
	const messages = [{ role: 'system', content: 'base' }];
	client.addContext(messages, null);
	assert.deepEqual(messages, [{ role: 'system', content: 'base' }]);
	assert.equal(client.owns('quetta_insert_paragraph'), false);
	await assert.rejects(client.call('quetta_insert_paragraph', {}), (e) => e.name === 'ToolError' && /no_bridge/.test(e.message));
});

await step('with a bridge: tools are merged after the plugin tools and calls are routed by name', async () => {
	const seen = [];
	const calls = [];
	const client = loadClient([{ postMessage() {} }, bridgeFrame((m) => {
		calls.push(m);
		if (m.t === 'tools') return { ok: true, data: { tools: TOOLS, context: 'Documents open right now:\n- doc1 "A.docx"' } };
		if (m.name === 'quetta_insert_paragraph') return { ok: true, data: { index: 3, total: 4 } };
		return { ok: false, code: 'document_not_found', error: 'no open document matches "x"' };
	}, seen)]);
	const prepared = await client.prepare();
	assert.deepEqual(names(prepared.tools), names(TOOLS));
	assert.deepEqual(plain(seen[0].data), { quettaBridge: 1, t: 'hello' });
	assert.deepEqual(names(client.mergeTools([{ name: 'insertPage' }], prepared)), ['insertPage', 'quetta_list_documents', 'quetta_insert_paragraph']);
	assert.deepEqual(names(client.mergeTools(null, prepared)), names(TOOLS));
	assert.equal(client.owns('quetta_insert_paragraph'), true);
	assert.equal(client.owns('insertPage'), false);
	assert.equal(client.owns('toString'), false);
	assert.deepEqual(plain(await client.call('quetta_insert_paragraph', { text: '가' })), { index: 3, total: 4 });
	assert.deepEqual(plain(calls[1]), { t: 'tool', name: 'quetta_insert_paragraph', args: { text: '가' }, id: calls[1].id });
	await assert.rejects(client.call('quetta_list_documents', {}), (e) => e.name === 'ToolError' && e.message === 'document_not_found: no open document matches "x"');
	// the greeting happens once; later requests reuse the channel
	await client.prepare();
	assert.equal(seen.length, 1);
});

await step('the document list in the system prompt is replaced on every message, not stacked', async () => {
	const client = loadClient([]);
	const messages = [{ role: 'system', content: 'You are an AI assistant.' }, { role: 'user', content: 'hi' }];
	client.addContext(messages, { tools: TOOLS, context: 'first list' });
	client.addContext(messages, { tools: TOOLS, context: 'second list' });
	assert.equal(messages.length, 2);
	assert.equal(messages[0].content, 'You are an AI assistant.\n\n<quetta-bridge>\nsecond list\n</quetta-bridge>');
	const bare = [{ role: 'user', content: 'hi' }];
	client.addContext(bare, { tools: TOOLS, context: 'only list' });
	assert.deepEqual(plain(bare[0]), { role: 'system', content: '<quetta-bridge>\nonly list\n</quetta-bridge>' });
});

const installed = path.join(app, 'Contents/Resources/editors/sdkjs-plugins', GUID);
if (!fs.existsSync(installed)) {
	process.stdout.write('SKIP patch checks: no AI plugin at ' + installed + '\n');
} else {
	const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
	const work = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-mcp-aipatch-'));
	const copy = path.join(work, GUID);
	fs.cpSync(installed, copy, { recursive: true });
	const patch = () => execFileSync(path.join(aiSource, 'patch-ai-plugin.sh'), [copy], { encoding: 'utf8' });
	await step('patch-ai-plugin.sh patches a copy of the installed AI plugin, twice with the same result, and leaves the app alone', async () => {
		const before = sha(path.join(installed, 'scripts/engine/register.js'));
		patch();
		const once = sha(path.join(copy, 'scripts/engine/register.js')) + sha(path.join(copy, 'index.html'));
		patch();
		assert.equal(sha(path.join(copy, 'scripts/engine/register.js')) + sha(path.join(copy, 'index.html')), once);
		const register = fs.readFileSync(path.join(copy, 'scripts/engine/register.js'), 'utf8');
		assert.equal(register.split('QUETTA-BRIDGE').length - 1, 3);
		assert.ok(fs.readFileSync(path.join(copy, 'index.html'), 'utf8').includes('scripts/helpers/quettaBridge.js'));
		assert.equal(sha(path.join(copy, 'scripts/helpers/quettaBridge.js')), sha(path.join(aiSource, 'quettaBridge.js')));
		execFileSync(process.execPath, ['--check', path.join(copy, 'scripts/engine/register.js')]);
		assert.equal(sha(path.join(installed, 'scripts/engine/register.js')), before);
		assert.equal(JSON.parse(fs.readFileSync(path.join(copy, 'config.json'), 'utf8')).version, JSON.parse(fs.readFileSync(path.join(installed, 'config.json'), 'utf8')).version);
	});
	await step('patch-ai-plugin.sh stops without writing when the code it expects is not there', async () => {
		const register = path.join(copy, 'scripts/engine/register.js');
		fs.copyFileSync(path.join(installed, 'scripts/engine/register.js'), register);
		fs.copyFileSync(path.join(installed, 'index.html'), path.join(copy, 'index.html'));
		fs.writeFileSync(register, fs.readFileSync(register, 'utf8').replace('names2funcs[funcName].call(argsObj)', 'names2funcs[funcName].invoke(argsObj)'));
		const broken = sha(register);
		assert.throws(patch, /expected exactly one place to patch/);
		assert.equal(sha(register), broken);
		assert.ok(!fs.readFileSync(path.join(copy, 'index.html'), 'utf8').includes('quettaBridge.js'));
	});
	fs.rmSync(work, { recursive: true, force: true });
}

process.stdout.write('\n' + passed + ' steps passed\n');
process.exit(process.exitCode || 0);
