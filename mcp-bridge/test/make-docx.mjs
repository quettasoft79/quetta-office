#!/usr/bin/env node
/*
 * Writes a small docx with known formatting for the copy_content checks: a heading,
 * a paragraph with a bold run, a bordered table with a bold header row, a paragraph
 * in a custom style and a two-item numbered list. Hand-written XML so the test knows
 * exactly which formatting went in. Needs the zip command (macOS, Linux).
 *   node make-docx.mjs /path/out.docx
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const FIXTURE = {
	first: 'A 문서 첫 문단',
	heading: '복사할 제목',
	bold: '굵은 글씨',
	plain: ' 보통 글씨 ',
	italic: '기울임 빨강',
	table: [['항목', '값', '비고'], ['가', '1', 'alpha'], ['나', '2', 'beta']],
	styled: '사용자 스타일 문단',
	list: ['번호 하나', '번호 둘'],
	last: 'A 문서 끝 문단',
	customStyle: 'Quetta Note'
};

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const run = (text, rPr = '') => '<w:r>' + (rPr ? '<w:rPr>' + rPr + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + text + '</w:t></w:r>';
const para = (inner, pPr = '') => '<w:p>' + (pPr ? '<w:pPr>' + pPr + '</w:pPr>' : '') + inner + '</w:p>';

function tableXml(rows) {
	const border = (side) => '<w:' + side + ' w:val="single" w:sz="8" w:space="0" w:color="1F3864"/>';
	const cols = rows[0].length;
	let xml = '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('') + '</w:tblBorders></w:tblPr><w:tblGrid>' + '<w:gridCol w:w="3000"/>'.repeat(cols) + '</w:tblGrid>';
	rows.forEach((cells, r) => {
		xml += '<w:tr>' + cells.map((text) => '<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/>' + (r === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="D9E2F3"/>' : '') + '</w:tcPr>' + para(run(text, r === 0 ? '<w:b/>' : '')) + '</w:tc>').join('') + '</w:tr>';
	});
	return xml + '</w:tbl>';
}

export function makeDocx(file) {
	const f = FIXTURE;
	const body =
		para(run(f.first)) +
		para(run(f.heading), '<w:pStyle w:val="Heading1"/>') +
		para(run(f.bold, '<w:b/>') + run(f.plain) + run(f.italic, '<w:i/><w:color w:val="C00000"/>')) +
		tableXml(f.table) +
		para(run(f.styled), '<w:pStyle w:val="QuettaNote"/>') +
		f.list.map((text) => para(run(text), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')).join('') +
		para(run(f.last));
	const files = {
		'[Content_Types].xml':
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>',
		'_rels/.rels':
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
		'word/_rels/document.xml.rels':
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>',
		'word/styles.xml':
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ' + W + '><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>' +
			'<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
			'<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="7030A0"/><w:sz w:val="36"/></w:rPr></w:style>' +
			'<w:style w:type="paragraph" w:customStyle="1" w:styleId="QuettaNote"><w:name w:val="' + f.customStyle + '"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="720"/></w:pPr><w:rPr><w:i/><w:color w:val="00B050"/></w:rPr></w:style>' +
			'</w:styles>',
		'word/numbering.xml':
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ' + W + '><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
		'word/document.xml':
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + W + '><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'
	};
	const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-mcp-docx-'));
	try {
		for (const [name, content] of Object.entries(files)) {
			fs.mkdirSync(path.dirname(path.join(stage, name)), { recursive: true });
			fs.writeFileSync(path.join(stage, name), content);
		}
		fs.rmSync(file, { force: true });
		execFileSync('zip', ['-q', '-X', '-r', file, '[Content_Types].xml', '_rels', 'word'], { cwd: stage });
	} finally {
		fs.rmSync(stage, { recursive: true, force: true });
	}
	return file;
}

// A one-page PDF with one line of ASCII text in a base font, so no font has to be embedded.
export function makePdf(file, text) {
	const stream = 'BT /F1 18 Tf 72 720 Td (' + text.replace(/[\\()]/g, '\\$&') + ') Tj ET';
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		'<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
	];
	let body = '%PDF-1.4\n';
	const offsets = [];
	objects.forEach((object, i) => {
		offsets.push(body.length);
		body += i + 1 + ' 0 obj\n' + object + '\nendobj\n';
	});
	const xref = body.length;
	body += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
	fs.writeFileSync(file, body, 'latin1');
	return file;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	if (!process.argv[2] || !path.isAbsolute(process.argv[2])) {
		process.stderr.write('usage: make-docx.mjs /absolute/out.docx\n');
		process.exit(2);
	}
	process.stdout.write(makeDocx(process.argv[2]) + '\n');
}
