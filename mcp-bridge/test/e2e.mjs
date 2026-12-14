#!/usr/bin/env node
/*
 * End-to-end check against the real app, without looking at the screen: every
 * tool writes through MCP and the result is read back through MCP, then the
 * saved file is inspected on disk. macOS only (textutil, open, zip).
 *   node e2e.mjs [--app "/path/Quetta Office.app"] [--hwpx /path/to/sample.hwpx]
 * Opens its own throwaway documents and never touches other open documents.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { McpSession } from './mcp-call.mjs';
import { makeDocx, makePdf, FIXTURE as F } from './make-docx.mjs';

const argv = process.argv.slice(2);
const option = (name, fallback) => {
	const i = argv.indexOf(name);
	return i >= 0 ? argv[i + 1] : fallback;
};
const app = option('--app', path.join(os.homedir(), 'Applications/Quetta Office.app'));
const hwpxSource = option('--hwpx', '');

const SEED = ['첫 번째 문단입니다.', '두 번째 문단: alpha beta Alpha.', '세 번째 문단입니다.'];
const workDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qo-mcp-e2e-')));
const docx = path.join(workDir, 'e2e-' + process.pid + '.docx');
fs.writeFileSync(path.join(workDir, 'seed.txt'), SEED.join('\n') + '\n');
execFileSync('textutil', ['-convert', 'docx', path.join(workDir, 'seed.txt'), '-output', docx]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
async function step(name, fn) {
	try {
		await fn();
		passed++;
		process.stdout.write('PASS ' + name + '\n');
	} catch (e) {
		process.stdout.write('FAIL ' + name + '\n' + (e && e.stack ? e.stack : String(e)) + '\n');
		throw e;
	}
}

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
const errorOf = async (name, args) => {
	const r = await session.call(name, args);
	assert.ok(r.toolError, name + ' should have failed: ' + JSON.stringify(r));
	return r.toolError.error;
};
// The editor reports "not modified" as soon as the save starts; the converter
// writes the file a moment later, so the file itself is the completion signal.
async function saveAndWait(document, file) {
	const before = fs.statSync(file).mtimeMs;
	await session.call('test_save', { document });
	const until = Date.now() + 120000;
	for (;;) {
		const state = await session.call('test_state', { document });
		if (state.modified === false && fs.statSync(file).mtimeMs !== before) return;
		if (Date.now() > until) throw new Error('save did not finish: modified=' + state.modified);
		await sleep(1000);
	}
}

try {
	const doc = (await openAndWait(docx)).id;

	await step('list_documents reports the file as a text document', async () => {
		const listed = await session.call('list_documents');
		const me = listed.documents.find((d) => d.id === doc);
		assert.equal(me.editor, 'word');
		assert.equal(me.title, path.basename(docx));
	});
	await step('get_document_text returns the opened content', async () => {
		assert.deepEqual(await texts(doc), SEED);
	});
	await step('insert_paragraph at an index, read back', async () => {
		const r = await session.call('insert_paragraph', { document: doc, text: 'MCP가 넣은 문단', index: 1 });
		assert.equal(r.index, 1);
		assert.deepEqual(await texts(doc), [SEED[0], 'MCP가 넣은 문단', SEED[1], SEED[2]]);
		const state = await session.call('test_state', { document: doc });
		assert.equal(state.modified, true);
		assert.equal(state.canUndo, true);
	});
	await step('the edit is undone by the editor undo and the document is clean again', async () => {
		await session.call('test_undo', { document: doc });
		assert.deepEqual(await texts(doc), SEED);
		const state = await session.call('test_state', { document: doc });
		assert.equal(state.modified, false);
	});
	await step('each tool call is its own undo step', async () => {
		await session.call('insert_paragraph', { document: doc, text: '하나' });
		await session.call('insert_paragraph', { document: doc, text: '둘' });
		await session.call('test_undo', { document: doc });
		assert.deepEqual(await texts(doc), [...SEED, '하나']);
		await session.call('test_undo', { document: doc });
		assert.deepEqual(await texts(doc), SEED);
	});
	await step('insert_heading applies the heading style', async () => {
		await session.call('insert_heading', { document: doc, text: 'MCP 제목', level: 2, index: 0 });
		const first = (await session.call('get_structure', { document: doc })).elements[0];
		assert.equal(first.style, 'Heading 2');
		assert.equal(first.heading, 2);
		assert.equal(first.text, 'MCP 제목');
	});
	await step('replace_text is case sensitive by default and reports the count', async () => {
		const r = await session.call('replace_text', { document: doc, find: 'alpha', replace: 'ALPHA' });
		assert.equal(r.replaced, 1);
		assert.equal((await texts(doc))[2], '두 번째 문단: ALPHA beta Alpha.');
	});
	await step('replace_text with match_case false', async () => {
		const r = await session.call('replace_text', { document: doc, find: 'alpha', replace: 'x', match_case: false });
		assert.equal(r.replaced, 2);
		assert.equal((await texts(doc))[2], '두 번째 문단: x beta x.');
		assert.equal((await session.call('replace_text', { document: doc, find: '없는 말', replace: 'y' })).replaced, 0);
	});
	await step('add_table with cell text, read back', async () => {
		const r = await session.call('add_table', { document: doc, rows: 2, cols: 3, data: [['이름', '수량', '비고'], ['A', '1', 'alpha']], header: true, index: 1 });
		assert.equal(r.index, 1);
		const el = (await session.call('get_structure', { document: doc })).elements[1];
		assert.deepEqual([el.type, el.rows, el.cols], ['table', 2, 3]);
		assert.equal((await texts(doc))[1], '이름 | 수량 | 비고\nA | 1 | alpha');
	});
	await step('delete_paragraph refuses a stale index, a table and a bad index', async () => {
		const before = await texts(doc);
		assert.equal(await errorOf('delete_paragraph', { document: doc, index: 2, expect_text: '틀린 내용' }), 'text_mismatch');
		assert.equal(await errorOf('delete_paragraph', { document: doc, index: 1 }), 'not_a_paragraph');
		assert.equal(await errorOf('delete_paragraph', { document: doc, index: 99 }), 'index_out_of_range');
		assert.deepEqual(await texts(doc), before);
	});
	await step('delete_paragraph removes the checked paragraph', async () => {
		const r = await session.call('delete_paragraph', { document: doc, index: 2, expect_text: '첫 번째' });
		assert.equal(r.deleted_text, SEED[0]);
		assert.deepEqual((await texts(doc)).map((t) => t.split('\n')[0]), ['MCP 제목', '이름 | 수량 | 비고', '두 번째 문단: x beta x.', SEED[2]]);
	});
	await step('bad arguments are refused before the editor is touched', async () => {
		const before = await texts(doc);
		assert.equal(await errorOf('insert_paragraph', { document: doc, text: '줄\n바꿈' }), 'bad_arguments');
		assert.equal(await errorOf('insert_paragraph', { document: doc, text: 'x', style: '없는 스타일' }), 'style_not_found');
		assert.equal(await errorOf('insert_paragraph', { document: doc, text: 'x', index: 99 }), 'index_out_of_range');
		assert.equal(await errorOf('add_table', { document: doc, rows: 1, cols: 1, data: [['a', 'b']] }), 'bad_arguments');
		assert.equal(await errorOf('get_document_text', { document: 'no-such-document' }), 'document_not_found');
		assert.deepEqual(await texts(doc), before);
	});
	await step('saving in the editor writes the MCP edits to the file', async () => {
		await saveAndWait(doc, docx);
		const xml = execFileSync('unzip', ['-p', docx, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
		for (const expected of ['MCP 제목', 'x beta x.', '이름', 'alpha'])
			assert.ok(xml.includes(expected), 'saved file lacks ' + expected);
		assert.ok(!xml.includes(SEED[0]), 'deleted paragraph is still in the saved file');
		assert.ok(xml.includes('<w:tbl>'), 'saved file has no table');
	});

	// ---- documents working together ---------------------------------------------------
	const source = makeDocx(path.join(workDir, 'copy-source-' + process.pid + '.docx'));
	const sdoc = (await openAndWait(source)).id;
	const copied = [F.heading, F.bold + F.plain + F.italic, F.table.map((r) => r.join(' | ')).join('\n'), F.styled];
	const copyRange = { source_document: sdoc, start: 1, end: 5 };
	const unzipText = (file, member) => execFileSync('unzip', ['-p', file, member], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

	await step('copy_content docx -> docx keeps text and table, leaves the source alone, is one undo step', async () => {
		const before = await texts(doc);
		const r = await session.call('copy_content', { ...copyRange, target_document: doc, index: 0 });
		assert.equal(r.inserted, 4, JSON.stringify(r));
		assert.deepEqual([r.copied.paragraphs, r.copied.tables], [3, 1]);
		assert.deepEqual(await texts(doc), [...copied, ...before]);
		const table = (await session.call('get_structure', { document: doc })).elements[2];
		assert.deepEqual([table.type, table.rows, table.cols], ['table', 3, 3]);
		assert.equal((await session.call('test_state', { document: sdoc })).modified, false, 'the source document was changed');
		await session.call('test_undo', { document: doc });
		assert.deepEqual(await texts(doc), before);
		await session.call('copy_content', { ...copyRange, target_document: doc, index: 0 });
	});
	await step('the copied formatting is in the saved docx: bold run, italic colored run, table borders, no duplicate style names', async () => {
		await saveAndWait(doc, docx);
		const xml = unzipText(docx, 'word/document.xml');
		const runWith = (text) => new RegExp('<w:rPr>((?:(?!</w:rPr>).)*)</w:rPr>\\s*<w:t[^>]*>' + text + '</w:t>').exec(xml);
		assert.match(runWith(F.bold)[1], /<w:b\s*\/>/);
		assert.match(runWith(F.italic)[1], /<w:i\s*\/>/);
		assert.match(runWith(F.italic)[1], /<w:color w:val="c00000"/i);
		assert.equal(xml.split('<w:tbl>').length - 1, 2);
		assert.match(xml, /<w:insideH w:val="single" w:color="1f3864"/i);
		assert.match(xml, /<w:shd [^>]*w:fill="d9e2f3"/i);
		const names = [...unzipText(docx, 'word/styles.xml').matchAll(/<w:name w:val="([^"]+)"/g)].map((m) => m[1]);
		assert.equal(new Set(names).size, names.length, 'duplicate style names in the saved file');
		assert.ok(names.includes(F.customStyle), 'the custom paragraph style did not come across');
	});
	await step('copy_content refuses oversized ranges, bad ranges and unknown documents without touching the target', async () => {
		const before = await texts(doc);
		assert.equal(await errorOf('copy_content', { source_document: sdoc, start: 0, end: 501, target_document: doc }), 'range_too_large');
		assert.equal(await errorOf('copy_content', { source_document: sdoc, start: 3, end: 3, target_document: doc }), 'bad_arguments');
		assert.equal(await errorOf('copy_content', { source_document: sdoc, start: 0, end: 99, target_document: doc }), 'index_out_of_range');
		assert.equal(await errorOf('copy_content', { source_document: sdoc, start: 0, end: 1, target_document: doc, index: 999 }), 'index_out_of_range');
		assert.equal(await errorOf('copy_content', { source_document: 'no-such-document', start: 0, end: 1, target_document: doc }), 'document_not_found');
		assert.equal(await errorOf('copy_content', { source_document: sdoc, start: 0, end: 1 }), 'bad_arguments');
		assert.deepEqual(await texts(doc), before);
	});
	await step('read_file reads files that are not open (docx, pdf) and writes nothing next to them', async () => {
		const closed = makeDocx(path.join(workDir, 'closed.docx'));
		const r = await session.call('read_file', { path: closed });
		assert.equal(r.format, 'docx', JSON.stringify(r));
		const lines = r.text.split('\n');
		assert.ok(lines.includes(F.heading) && lines.includes(F.bold + F.plain + F.italic));
		assert.ok(lines.some((l) => F.table[0].every((cell) => l.includes(cell))), 'table row is missing');
		const part = await session.call('read_file', { path: closed, start: 1, end: 2 });
		assert.deepEqual([part.start, part.end, part.text], [1, 2, F.heading]);
		const pdf = makePdf(path.join(workDir, 'closed.pdf'), 'Hello PDF 123');
		assert.equal((await session.call('read_file', { path: pdf })).text.trim(), 'Hello PDF 123');
		assert.deepEqual(fs.readdirSync(workDir).filter((n) => n.startsWith('closed')).sort(), ['closed.docx', 'closed.pdf']);
	});
	await step('read_file on an open document names it and points to get_document_text; from_disk reads the saved file', async () => {
		await session.call('insert_paragraph', { document: sdoc, text: '저장 안 한 문단', index: 0 });
		const refused = await session.call('read_file', { path: source });
		assert.equal(refused.toolError && refused.toolError.error, 'file_is_open', JSON.stringify(refused));
		assert.equal(refused.toolError.document, sdoc);
		assert.match(refused.toolError.message, /get_document_text/);
		const disk = await session.call('read_file', { path: source, from_disk: true });
		assert.equal(disk.open_in_editor.document, sdoc);
		assert.ok(disk.text.includes(F.heading) && !disk.text.includes('저장 안 한 문단'));
		assert.equal((await texts(sdoc))[0], '저장 안 한 문단');
		await session.call('test_undo', { document: sdoc });
	});
	await step('read_file refuses relative paths, directories, missing files and other file types', async () => {
		fs.mkdirSync(path.join(workDir, 'folder.docx'));
		fs.symlinkSync('/etc/hosts', path.join(workDir, 'link.txt'));
		assert.equal(await errorOf('read_file', { path: 'closed.docx' }), 'bad_arguments');
		assert.equal(await errorOf('read_file', { path: path.join(workDir, 'folder.docx') }), 'not_a_file');
		assert.equal(await errorOf('read_file', { path: path.join(workDir, 'missing.docx') }), 'file_not_found');
		assert.equal(await errorOf('read_file', { path: '/etc/hosts' }), 'unsupported_format');
		assert.equal(await errorOf('read_file', { path: path.join(workDir, 'link.txt') }), 'unsupported_format');
	});

	if (hwpxSource) {
		const hwpx = path.join(workDir, 'e2e-' + process.pid + '.hwpx');
		fs.copyFileSync(hwpxSource, hwpx);
		const hdoc = (await openAndWait(hwpx)).id;
		await step('hwpx opens as a text document and takes the same tools', async () => {
			const before = await session.call('get_structure', { document: hdoc, end: 3 });
			assert.ok(before.total > 0);
			await session.call('insert_paragraph', { document: hdoc, text: 'MCP hwpx 문단', index: 1 });
			await session.call('insert_heading', { document: hdoc, text: 'MCP hwpx 제목', level: 1, index: 1 });
			await session.call('add_table', { document: hdoc, rows: 2, cols: 2, data: [['가', '나'], ['다', '라']], index: 1 });
			const after = await session.call('get_structure', { document: hdoc, end: 4 });
			assert.equal(after.total, before.total + 3);
			assert.deepEqual(after.elements.slice(1, 4).map((e) => [e.type, e.text]), [['table', '가 | 나'], ['paragraph', 'MCP hwpx 제목'], ['paragraph', 'MCP hwpx 문단']]);
			assert.equal(after.elements[2].heading, 1);
		});
		await step('copy_content docx -> hwpx: text, table cells, one undo step', async () => {
			const before = await session.call('get_structure', { document: hdoc, end: 1 });
			const r = await session.call('copy_content', { ...copyRange, target_document: hdoc, index: 0 });
			assert.equal(r.inserted, 4, JSON.stringify(r));
			assert.equal(r.target.total, before.total + 4);
			const got = (await session.call('get_document_text', { document: hdoc, end: 4 })).elements;
			assert.deepEqual(got.map((el) => el.text), copied);
			assert.equal(got[2].text.split(/\n| \| /).length, 9);
			await session.call('test_undo', { document: hdoc });
			const undone = await session.call('get_structure', { document: hdoc, end: 1 });
			assert.deepEqual([undone.total, undone.elements[0].text], [before.total, before.elements[0].text]);
			await session.call('copy_content', { ...copyRange, target_document: hdoc, index: 0 });
		});
		await step('copy_content hwpx -> docx brings a table across with the same cells', async () => {
			const table = (await session.call('get_structure', { document: hdoc })).elements.find((el) => el.type === 'table' && el.index > 4);
			const total = (await session.call('get_structure', { document: sdoc, end: 1 })).total;
			const r = await session.call('copy_content', { source_document: hdoc, start: table.index, end: table.index + 1, target_document: sdoc });
			assert.equal(r.copied.tables, 1, JSON.stringify(r));
			const landed = (await session.call('get_structure', { document: sdoc, start: total })).elements[0];
			assert.deepEqual([landed.type, landed.rows, landed.cols], ['table', table.rows, table.cols]);
			const cells = async (document, index) => (await session.call('get_document_text', { document, start: index, end: index + 1 })).elements[0].text;
			assert.equal(await cells(sdoc, total), await cells(hdoc, table.index));
		});
		await step('hwpx saves back as hwpx with the MCP edits', async () => {
			await saveAndWait(hdoc, hwpx);
			const names = execFileSync('unzip', ['-Z1', hwpx], { encoding: 'utf8' }).split('\n').filter((n) => /^Contents\/section\d+\.xml$/.test(n));
			assert.ok(names.length > 0, 'not an hwpx package any more');
			const xml = names.map((n) => execFileSync('unzip', ['-p', hwpx, n], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })).join('');
			for (const expected of ['MCP hwpx 문단', 'MCP hwpx 제목', F.heading, F.styled])
				assert.ok(xml.includes(expected), 'saved hwpx lacks ' + expected);
			// hwpx keeps character formatting in header.xml; a run points at it by id.
			const header = unzipText(hwpx, 'Contents/header.xml');
			const at = xml.indexOf(F.bold);
			const run = [...xml.slice(Math.max(0, at - 300), at).matchAll(/<hp:run charPrIDRef="(\d+)"/g)].pop();
			const charPr = new RegExp('<hh:charPr id="' + run[1] + '"[\\s\\S]*?</hh:charPr>').exec(header);
			assert.ok(charPr && charPr[0].includes('<hh:bold'), 'the bold run is not bold in the saved hwpx');
			const tableAt = xml.lastIndexOf('<hp:tbl', xml.indexOf(F.table[0][0]));
			assert.match(xml.slice(tableAt, tableAt + 600), /rowCnt="3" colCnt="3"/);
		});
	}
	process.stdout.write('\n' + passed + ' steps passed. Test documents are left open in ' + workDir + '\n');
} finally {
	await session.stop();
}
