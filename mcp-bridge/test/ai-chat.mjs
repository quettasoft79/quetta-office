#!/usr/bin/env node
/*
 * In-app AI chat path, end to end, without clicking in the chat panel.
 *
 *   node ai-chat.mjs [--app "/path/Quetta Office.app"] [--base https://example.invalid/v1] [--model qwen3.8-27b] [--no-ai-plugin]
 *   QUETTA_AI_KEY=<key>  enables the steps that ask the model; without it they are skipped.
 *
 * What is real: the app, the bridge plugin and its relay, the server, the AI plugin's
 * own tool list and system prompt (read from the installed plugin) and
 * ai-plugin/quettaBridge.js. What is replaced: the chat panel. The loop below is the
 * tool loop of the AI plugin's register.js, and the AI plugin's frame is stood in for
 * by a relay request sent from the bridge plugin of the same window (test_agent).
 * The model is a scripted local endpoint in one step and the real one in the last two.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { McpSession } from './mcp-call.mjs';
import { makeDocx, FIXTURE as F } from './make-docx.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => {
	const i = argv.indexOf(name);
	return i >= 0 ? argv[i + 1] : fallback;
};
const app = option('--app', path.join(os.homedir(), 'Applications/Quetta Office.app'));
const base = option('--base', 'https://example.invalid/v1');
const model = option('--model', 'qwen3.8-27b');
const key = process.env.QUETTA_AI_KEY || '';
const AI_GUID = '{9DC93CDB-B576-4F0C-B55E-FCC9C48DD007}';
const MAX_LOOP_ITERATIONS = 10;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let skipped = 0;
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
const skip = (name, why) => {
	skipped++;
	process.stdout.write('SKIP ' + name + ' (' + why + ')\n');
};

class ToolError extends Error {
	constructor(message) {
		super(message);
		this.name = 'ToolError';
	}
}

const workDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qo-mcp-aichat-')));
const textDoc = (name, lines) => {
	const txt = path.join(workDir, name + '.txt');
	const docx = path.join(workDir, name + '-' + process.pid + '.docx');
	fs.writeFileSync(txt, lines.join('\n') + '\n');
	execFileSync('textutil', ['-convert', 'docx', txt, '-output', docx]);
	return docx;
};
const SOURCE = [
	'3분기 장비 점검 보고',
	'냉각기 2호의 압축기 진동이 9월 둘째 주부터 기준값 0.8 mm/s 를 넘어 1.3 mm/s 까지 올랐다.',
	'원인은 흡입 밸브 마모로 확인했고 9월 21일에 밸브를 교체했다. 교체 뒤 진동은 0.5 mm/s 로 내려갔다.',
	'헬륨 회수율은 91% 로 지난 분기 88% 보다 3%p 높아졌다. 목표는 93% 다.',
	'다음 점검은 12월 첫 주이며 압축기 오일 분석을 함께 진행한다.'
];
const TARGET = ['주간 회의 메모', '안건 1. 장비 상태 공유'];
const sourceDocx = textDoc('장비점검보고', SOURCE);
const targetDocx = textDoc('회의메모', TARGET);
const formattedDocx = path.join(workDir, '서식원본-' + process.pid + '.docx');
makeDocx(formattedDocx);

const session = new McpSession({ QUETTA_OFFICE_MCP_TEST_TOOLS: '1' });
await session.start();

async function openAndWait(file) {
	execFileSync('open', ['-g', '-a', app, file]);
	const until = Date.now() + 90000;
	for (;;) {
		const listed = await session.call('list_documents');
		const found = (listed.documents || []).find((d) => d.path === file);
		if (found) return found;
		if (Date.now() > until) throw new Error('document did not attach: ' + file + '\n' + session.stderr);
		await sleep(1000);
	}
}
const texts = async (document) => (await session.call('get_document_text', { document })).elements.map((e) => e.text);

// One request as the AI chat in the window of "document" would send it.
async function fromWindow(document, request, name, args) {
	const r = await session.call('test_agent', { document, request, name, arguments: args });
	assert.ok(r.answer, 'no relay answer: ' + JSON.stringify(r));
	return r.answer;
}

// ai-plugin/quettaBridge.js as the AI plugin frame loads it, with the bridge plugin's
// message port stood in for by fromWindow().
function loadClient(document) {
	const bridge = {
		postMessage(data, targetOrigin, transfer) {
			const port = transfer[0];
			port.onmessage = async (event) => {
				const m = event.data;
				const answer = await fromWindow(document, m.t, m.name, m.args).catch((e) => ({ ok: false, code: 'test_relay', error: String(e.message) }));
				port.postMessage({ id: m.id, ...answer });
			};
			port.postMessage({ t: 'ready', v: 1 });
		}
	};
	const window = { parent: { frames: [bridge] }, setTimeout, clearTimeout, AgentState: { ToolError } };
	vm.runInNewContext(fs.readFileSync(path.join(here, '..', 'ai-plugin', 'quettaBridge.js'), 'utf8'), { window, MessageChannel });
	return window.QuettaBridge;
}

// The AI plugin's own tools and system prompt for a text document, from the installed plugin.
function pluginTools() {
	const dir = path.join(app, 'Contents/Resources/editors/sdkjs-plugins', AI_GUID, 'scripts/helpers');
	const context = { Asc: { Editor: { getType: () => 'word' }, plugin: { tr: (s) => s } }, AI: {} };
	vm.createContext(context);
	for (const name of ['helperFuncs.js', 'helpers.js']) vm.runInContext(fs.readFileSync(path.join(dir, name), 'utf8'), context, { filename: name });
	return vm.runInContext('(function () { var h = new EditorHelperImpl(); return JSON.stringify({ tools: h.getTools(), prompt: h.getToolsSystemPrompt() }); })()', context);
}

async function complete(endpoint, messages, tools) {
	const res = await fetch(endpoint.base + '/chat/completions', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + endpoint.key },
		// the tool shape is what the plugin's provider.addTools() sends
		body: JSON.stringify({ model: endpoint.model, messages, stream: false, tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) }),
		signal: AbortSignal.timeout(180000)
	});
	if (!res.ok) throw new Error('model request failed: HTTP ' + res.status + ' ' + (await res.text()).slice(0, 300));
	const body = await res.json();
	return body.choices[0].message;
}

// The tool loop of register.js (onChatMessage, tools branch), minus the chat panel.
async function chat(endpoint, client, own, userText) {
	const trace = [];
	const messages = [{ role: 'user', content: userText }];
	const prepared = await client.prepare();
	const tools = client.mergeTools(own.tools, prepared);
	if (own.prompt) messages.unshift({ role: 'system', content: own.prompt });
	if (prepared) client.addContext(messages, prepared);
	for (let iteration = 0; iteration < MAX_LOOP_ITERATIONS; iteration++) {
		const message = await complete(endpoint, messages, tools);
		const calls = message.tool_calls || [];
		if (!calls.length) return { trace, reply: message.content || '', toolCount: tools.length, system: messages[0].content };
		for (const toolCall of calls) {
			const name = toolCall.function.name;
			let args;
			try { args = typeof toolCall.function.arguments === 'string' ? JSON.parse(toolCall.function.arguments) : toolCall.function.arguments; } catch (e) { args = {}; }
			let content;
			let failed = false;
			try {
				// The plugin's own tools drive the editor from the plugin frame; there is no such frame here.
				if (!client.owns(name)) throw new ToolError('not available: this run has no editor window for ' + name);
				const out = await client.call(name, args);
				content = 'Function executed successfully\n' + JSON.stringify(out);
				trace.push({ name, args, ok: true });
			} catch (e) {
				failed = true;
				content = 'Error:\n' + (e.name === 'ToolError' ? '\n' + e.message : '');
				trace.push({ name, args, ok: false, error: e.message });
			}
			messages.push({ role: 'assistant', content: message.content || null, tool_calls: [toolCall] });
			messages.push({ role: 'tool', tool_call_id: toolCall.id, content });
			if (failed) break;
		}
	}
	return { trace, reply: '(stopped after ' + MAX_LOOP_ITERATIONS + ' rounds)', toolCount: tools.length, system: messages[0].content };
}
// An OpenAI-style endpoint that answers request N with script[N](request body).
async function scriptedModel(script) {
	const requests = [];
	const server = http.createServer((req, res) => {
		let raw = '';
		req.on('data', (d) => { raw += d; });
		req.on('end', () => {
			const body = JSON.parse(raw);
			requests.push(body);
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ choices: [{ message: script[requests.length - 1](body) }] }));
		});
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	return { requests, endpoint: { base: 'http://127.0.0.1:' + server.address().port, key: 'scripted', model: 'scripted' }, close: () => { server.close(); server.closeAllConnections(); } };
}
const toolCall = (id, name, args) => ({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

const show = (trace) => trace.map((c) => c.name + '(' + JSON.stringify(c.args).slice(0, 110) + ')' + (c.ok ? '' : ' -> ' + c.error)).join('\n     ');

try {
	const source = await openAndWait(sourceDocx);
	const target = await openAndWait(targetDocx);
	const formatted = await openAndWait(formattedDocx);

	await step('the tool list reaches a window through its bridge plugin: prefixed names, no test tools, no file reading', async () => {
		const answer = await fromWindow(target.id, 'tools');
		assert.equal(answer.ok, true, JSON.stringify(answer));
		const names = answer.data.tools.map((t) => t.name);
		for (const want of ['quetta_list_documents', 'quetta_get_document_text', 'quetta_get_structure', 'quetta_insert_paragraph', 'quetta_copy_content'])
			assert.ok(names.includes(want), 'missing ' + want + ' in ' + names.join(','));
		assert.ok(names.every((n) => n.startsWith('quetta_') && !n.startsWith('quetta_test_')), names.join(','));
		assert.ok(!names.includes('quetta_read_file'));
		for (const tool of answer.data.tools) assert.equal(tool.parameters.type, 'object');
		assert.equal(answer.data.current, target.id);
	});

	await step('the context names every open document and marks the one the chat is in', async () => {
		const fromTarget = (await fromWindow(target.id, 'tools')).data.context;
		const fromSource = (await fromWindow(source.id, 'tools')).data.context;
		for (const doc of [source, target, formatted]) assert.ok(fromTarget.includes(doc.id + ' ' + JSON.stringify(doc.title)), fromTarget);
		assert.ok(fromTarget.split('\n').find((l) => l.includes('<- the document in this window')).includes(target.id));
		assert.ok(fromSource.split('\n').find((l) => l.includes('<- the document in this window')).includes(source.id));
	});

	await step('a call without "document" lands in the chat window; another document is reached by id', async () => {
		const own = await fromWindow(target.id, 'tool', 'quetta_get_document_text', {});
		assert.deepEqual(own.data.elements.map((e) => e.text), TARGET);
		const other = await fromWindow(target.id, 'tool', 'quetta_get_document_text', { document: source.id });
		assert.deepEqual(other.data.elements.map((e) => e.text), SOURCE);
	});

	await step('the relay runs only the listed tools and passes refusals back as text', async () => {
		for (const [name, code] of [['quetta_test_undo', 'unknown_tool'], ['quetta_read_file', 'unknown_tool'], ['quetta_no_such_tool', 'unknown_tool'], ['insert_paragraph', 'bad_request'], ['quetta_constructor', 'unknown_tool']]) {
			const answer = await fromWindow(target.id, 'tool', name, { path: '/etc/hosts' });
			assert.equal(answer.ok, false, name);
			assert.equal(answer.code, code, name + ': ' + JSON.stringify(answer));
		}
		const refused = await fromWindow(target.id, 'tool', 'quetta_insert_paragraph', { document: 'no-such-document', text: 'x' });
		assert.equal(refused.code, 'document_not_found');
		const badArgs = await fromWindow(target.id, 'tool', 'quetta_insert_paragraph', { text: 'x', index: 99999 });
		assert.equal(badArgs.code, 'index_out_of_range');
		assert.deepEqual(await texts(target.id), TARGET);
	});

	if (argv.includes('--no-ai-plugin')) skip('the AI plugin frame in the app reaches the bridge', '--no-ai-plugin');
	else await step('the AI plugin frame in the app reaches the bridge on its own (patched plugin installed)', async () => {
		// With test tools on, the patched AI plugin answers its first tool list with one list_documents call.
		const until = Date.now() + 30000;
		const seen = () => [source, target, formatted].filter((d) => session.stderr.includes('in-app AI call from ' + d.id + ': list_documents'));
		while (seen().length < 3 && Date.now() < until) await sleep(500);
		assert.equal(seen().length, 3, 'windows whose AI plugin called through the bridge: ' + seen().map((d) => d.id).join(',') + '\n' + session.stderr.split('\n').filter((l) => l.includes('in-app')).join('\n'));
	});

	const own = JSON.parse(pluginTools());
	await step('chat loop with a scripted model: the request carries both tool families and the document list; calls change the document; a refusal goes back as text', async () => {
		const SUMMARY = '요약: 냉각기 2호 밸브를 교체했고 진동은 0.5 mm/s 로 내려갔다.';
		const lastTool = (body) => body.messages[body.messages.length - 1];
		const scripted = await scriptedModel([
			() => toolCall('c1', 'quetta_get_document_text', { document: source.id }),
			() => toolCall('c2', 'quetta_insert_paragraph', { text: SUMMARY }),
			() => toolCall('c3', 'quetta_delete_paragraph', { index: 99999 }),
			() => ({ role: 'assistant', content: '넣었습니다.' })
		]);
		try {
			const result = await chat(scripted.endpoint, loadClient(target.id), own, '"' + source.title + '" 문서를 요약해서 이 문서 맨 끝에 넣어줘.');
			const [first, second, third, fourth] = scripted.requests;
			const offered = first.tools.map((tool) => tool.function.name);
			assert.ok(own.tools.length > 0 && own.tools.every((tool) => offered.includes(tool.name)), 'the plugin tools are no longer offered');
			assert.ok(offered.includes('quetta_copy_content') && offered.includes('quetta_get_document_text'));
			assert.equal(offered.length, own.tools.length + offered.filter((n) => n.startsWith('quetta_')).length);
			assert.ok(first.tools.every((tool) => tool.type === 'function' && tool.function.parameters.type === 'object'));
			assert.equal(first.messages[0].role, 'system');
			assert.ok(first.messages[0].content.startsWith(own.prompt), 'the plugin system prompt was changed');
			assert.match(first.messages[0].content, /<quetta-bridge>[\s\S]*<\/quetta-bridge>$/);
			assert.ok(first.messages[0].content.includes(target.id + ' ' + JSON.stringify(target.title) + ' (text document) <- the document in this window'));
			assert.ok(lastTool(second).content.startsWith('Function executed successfully\n') && lastTool(second).content.includes(SOURCE[2]), 'the text of the other document did not reach the model');
			assert.ok(lastTool(third).content.startsWith('Function executed successfully\n'));
			assert.match(lastTool(fourth).content, /^Error:\n\nindex_out_of_range: /);
			assert.equal(result.reply, '넣었습니다.');
			assert.deepEqual(result.trace.map((c) => c.ok), [true, true, false]);
			assert.deepEqual(await texts(target.id), [...TARGET, SUMMARY]);
			assert.deepEqual(await texts(source.id), SOURCE);
			await session.call('test_undo', { document: target.id });
			assert.deepEqual(await texts(target.id), TARGET);
			process.stdout.write('     tools offered: ' + offered.length + ' (' + own.tools.length + ' from the plugin, ' + (offered.length - own.tools.length) + ' from the bridge); system prompt ' + first.messages[0].content.length + ' chars\n');
		} finally {
			scripted.close();
		}
	});

	const real = { base, key, model };
	if (!key) {
		skip('model: summary of another document added to this one', 'QUETTA_AI_KEY not set');
		skip('model: table copied from another document with its formatting', 'QUETTA_AI_KEY not set');
	} else {
		await step('model (' + model + '): "summarise that document into this one" reads the other document, then writes here', async () => {
			const before = await texts(target.id);
			const result = await chat(real, loadClient(target.id), own, '"' + source.title + '" 문서를 요약해서 이 문서 맨 끝에 한 문단으로 넣어줘.');
			process.stdout.write('     tools offered: ' + result.toolCount + ' (' + own.tools.length + ' from the plugin)\n     ' + show(result.trace) + '\n     reply: ' + result.reply.replace(/\s+/g, ' ').slice(0, 200) + '\n');
			const read = result.trace.findIndex((c) => c.ok && c.name === 'quetta_get_document_text' && [source.id, source.title, source.path].includes(c.args.document));
			const wrote = result.trace.findIndex((c) => c.ok && c.name === 'quetta_insert_paragraph');
			assert.ok(read >= 0, 'the source document was not read');
			assert.ok(wrote > read, 'no insert after the read');
			const after = await texts(target.id);
			assert.deepEqual(after.slice(0, before.length), before);
			assert.ok(after.length > before.length, 'nothing was added');
			const added = after.slice(before.length).join(' ');
			process.stdout.write('     added: ' + added.slice(0, 200) + '\n');
			assert.ok(/진동|밸브|헬륨|회수율|압축기/.test(added), 'the added text is not about the source: ' + added);
			assert.deepEqual(await texts(source.id), SOURCE);
		});
		await step('model (' + model + '): "bring that table over as it is" uses copy_content, and the table arrives', async () => {
			const before = await session.call('get_structure', { document: target.id });
			const result = await chat(real, loadClient(target.id), own, '"' + formatted.title + '" 문서에 있는 표를 서식 그대로 이 문서 맨 끝에 가져와줘.');
			process.stdout.write('     ' + show(result.trace) + '\n     reply: ' + result.reply.replace(/\s+/g, ' ').slice(0, 200) + '\n');
			const copy = result.trace.find((c) => c.ok && c.name === 'quetta_copy_content');
			assert.ok(copy, 'copy_content was not used');
			assert.ok(result.trace.findIndex((c) => c.ok && (c.name === 'quetta_get_structure' || c.name === 'quetta_get_document_text')) < result.trace.indexOf(copy), 'copied without looking at the source first');
			const after = await session.call('get_structure', { document: target.id });
			const tables = after.elements.filter((e) => e.type === 'table');
			assert.equal(tables.length, before.elements.filter((e) => e.type === 'table').length + 1);
			const text = (await texts(target.id)).join('\n');
			for (const cell of F.table.flat()) assert.ok(text.includes(cell), 'cell text missing: ' + cell);
		});
	}
} finally {
	await session.stop();
	fs.rmSync(workDir, { recursive: true, force: true });
}

process.stdout.write('\n' + passed + ' steps passed' + (skipped ? ', ' + skipped + ' skipped' : '') + '\n');
process.exit(process.exitCode || 0);
