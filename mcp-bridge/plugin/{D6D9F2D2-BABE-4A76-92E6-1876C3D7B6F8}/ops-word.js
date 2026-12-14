/*
 * Runs inside the editor frame, not in the plugin frame: Asc.plugin.callCommand
 * sends this function as source text, so it must be self-contained. The editor
 * evaluates it in a sandbox (sdkjs common/macros.js _safePluginEval) where window,
 * document and AscDesktopEditor are empty objects, so only Api and Asc.scope work.
 * The file path is therefore read in bridge.js, not here.
 *
 * 2026-12-09: only the documented builder API (Api.GetDocument() ...) is used.
 * The shipped sdk-all.js is closure-compiled, so internal model members such as
 * paragraph.Paragraph.GetOutlineLvl are renamed and break on the release build
 * even though they work against the unminified source.
 */
(function (window) {
	'use strict';

	window.QuettaWordOps = function () {
		var s = Asc.scope;
		var a = s.args || {};
		var out = { callId: s.callId, ok: true, data: null };

		function fail(code, message) {
			var e = new Error(message);
			e.code = code;
			throw e;
		}

		try {
			var doc = Api.GetDocument();
			var total = doc.GetElementsCount();

			var cleanText = function (t) {
				return String(t === undefined || t === null ? '' : t).replace(/[\r\n]+$/, '');
			};
			var paragraphText = function (p) {
				return cleanText(p.GetText({ Numbering: true, Math: true, NewLineSeparator: '\n', TabSymbol: '\t' }));
			};
			var tableRows = function (t) {
				var rows = [];
				var rowCount = t.GetRowsCount();
				for (var r = 0; r < rowCount; r++) {
					var row = t.GetRow(r);
					var cells = [];
					var cellCount = row.GetCellsCount();
					for (var c = 0; c < cellCount; c++) {
						var content = row.GetCell(c).GetContent();
						var parts = [];
						var n = content.GetElementsCount();
						for (var k = 0; k < n; k++) {
							var el = content.GetElement(k);
							// the last paragraph of a cell reports the cell mark as a trailing tab
							if (el && el.GetClassType() === 'paragraph')
								parts.push(paragraphText(el).replace(/\t+$/, ''));
							else if (el && el.GetClassType() === 'table')
								parts.push('[nested table]');
						}
						cells.push(parts.join(' / '));
					}
					rows.push(cells);
				}
				return rows;
			};
			var styleName = function (p) {
				var st = p.GetParaPr().GetStyle();
				return st ? st.GetName() : '';
			};
			var headingLevel = function (name) {
				// "Heading 2 (copy)" is what import_content names a heading style that collided.
				var m = /^heading (\d)(?: \(copy(?: \d+)?\))?$/i.exec(name || '');
				return m ? parseInt(m[1], 10) : 0;
			};
			var describe = function (index, withText) {
				var el = doc.GetElement(index);
				var type = el ? el.GetClassType() : 'unknown';
				var item = { index: index, type: type };
				if (type === 'paragraph') {
					var name = styleName(el);
					var text = paragraphText(el);
					if (name) item.style = name;
					var level = headingLevel(name);
					if (level) item.heading = level;
					item.text = withText ? text : text.slice(0, a.preview || 80);
					item.length = text.length;
				} else if (type === 'table') {
					var rows = tableRows(el);
					item.rows = rows.length;
					item.cols = rows.length ? rows[0].length : 0;
					if (withText) item.cells = rows;
					else item.text = rows.length ? rows[0].join(' | ').slice(0, a.preview || 80) : '';
				} else if (type === 'blockLvlSdt') {
					var inner = cleanText(el.GetContent().GetText());
					item.text = withText ? inner : inner.slice(0, a.preview || 80);
				}
				return item;
			};
			var insertPosition = function (index) {
				if (index === undefined || index === null || index === -1) return total;
				if (typeof index !== 'number' || index < 0 || index > total || Math.floor(index) !== index)
					fail('index_out_of_range', 'index must be an integer 0..' + total + ' (or -1 to append); got ' + index);
				return index;
			};
			var existingIndex = function (index) {
				if (typeof index !== 'number' || index < 0 || index >= total || Math.floor(index) !== index)
					fail('index_out_of_range', 'index must be an integer 0..' + (total - 1) + '; got ' + index);
				return index;
			};
			var range = function () {
				var start = a.start === undefined || a.start === null ? 0 : a.start;
				var end = a.end === undefined || a.end === null ? total : a.end;
				if (start < 0) start = 0;
				if (end > total) end = total;
				return [start, end];
			};
			var documentInfo = function () {
				var info = { elements: total, title: '' };
				if (Api.asc_getDocumentName) info.title = String(Api.asc_getDocumentName() || '');
				if (Api.isDocumentModified) info.modified = !!Api.isDocumentModified();
				return info;
			};

			switch (s.op) {
				case 'info': {
					out.data = documentInfo();
					break;
				}
				case 'get_structure': {
					var r1 = range();
					var items = [];
					for (var i = r1[0]; i < r1[1]; i++) items.push(describe(i, false));
					out.data = { total: total, start: r1[0], end: r1[1], elements: items };
					break;
				}
				case 'get_text': {
					var r2 = range();
					var lines = [];
					for (var j = r2[0]; j < r2[1]; j++) {
						var d = describe(j, true);
						if (d.type === 'table') {
							var rowLines = [];
							for (var q = 0; q < d.cells.length; q++) rowLines.push(d.cells[q].join(' | '));
							lines.push({ index: j, type: d.type, text: rowLines.join('\n') });
						} else {
							lines.push({ index: j, type: d.type, text: d.text || '' });
						}
					}
					out.data = { total: total, start: r2[0], end: r2[1], elements: lines };
					break;
				}
				case 'insert_paragraph': {
					var pos = insertPosition(a.index);
					var style = null;
					if (a.style) {
						style = doc.GetStyle(a.style);
						if (!style) fail('style_not_found', 'no paragraph style named "' + a.style + '" in this document');
					}
					var p = Api.CreateParagraph();
					p.AddText(String(a.text));
					if (style) p.SetStyle(style);
					doc.AddElement(pos, p);
					out.data = { index: pos, total: total + 1 };
					break;
				}
				case 'delete_paragraph': {
					var del = existingIndex(a.index);
					var target = doc.GetElement(del);
					var kind = target.GetClassType();
					if (kind !== 'paragraph')
						fail('not_a_paragraph', 'element ' + del + ' is a ' + kind + ', not a paragraph');
					if (total <= 1)
						fail('last_element', 'the document body must keep at least one element');
					var before = paragraphText(target);
					if (a.expect_text !== undefined && a.expect_text !== null && before.indexOf(String(a.expect_text)) !== 0)
						fail('text_mismatch', 'paragraph ' + del + ' starts with "' + before.slice(0, 60) + '", not with expect_text; read the structure again');
					doc.RemoveElement(del);
					out.data = { index: del, deleted_text: before, total: total - 1 };
					break;
				}
				case 'replace_text': {
					var find = String(a.find);
					var matchCase = a.match_case !== false;
					var hits = doc.Search(find, matchCase);
					var count = hits ? hits.length : 0;
					if (count > 0)
						doc.SearchAndReplace({ 'searchString': find, 'replaceString': String(a.replace), 'matchCase': matchCase });
					out.data = { replaced: count };
					break;
				}
				case 'add_table': {
					var at = insertPosition(a.index);
					// 2026-12-09: the argument order is (rows, cols) in this 9.4-based sdk
					// (word/apiBuilder.js Api.CreateTable) but (cols, rows) in older ONLYOFFICE
					// documentation; the first test run here produced a 3x2 table for 2x3.
					var table = Api.CreateTable(a.rows, a.cols);
					if (table.GetRowsCount() !== a.rows) table = Api.CreateTable(a.cols, a.rows);
					table.SetWidth('percent', 100);
					var grid = doc.GetStyle('Table Grid');
					if (grid) table.SetStyle(grid);
					var cells = a.data || [];
					for (var tr = 0; tr < a.rows && tr < cells.length; tr++) {
						var line = cells[tr] || [];
						for (var tc = 0; tc < a.cols && tc < line.length; tc++) {
							var value = line[tc];
							if (value === undefined || value === null || value === '') continue;
							var cellParagraph = table.GetCell(tr, tc).GetContent().GetElement(0);
							cellParagraph.AddText(String(value));
							if (a.header && tr === 0) cellParagraph.SetBold(true);
						}
					}
					doc.AddElement(at, table);
					out.data = { index: at, rows: a.rows, cols: a.cols, styled: !!grid, total: total + 1 };
					break;
				}
				case 'export_content': {
					var from = a.start;
					var to = a.end;
					if (typeof from !== 'number' || typeof to !== 'number' || Math.floor(from) !== from || Math.floor(to) !== to || from < 0 || to <= from || to > total)
						fail('index_out_of_range', 'start/end must satisfy 0 <= start < end <= ' + total + '; got ' + from + '..' + to);
					if (to - from > a.max_elements)
						fail('range_too_large', 'the range has ' + (to - from) + ' elements; at most ' + a.max_elements + ' can be copied in one call');
					// 2026-12-09: one "document" package instead of one JSON per element. The reader
					// (word/fromToJSON.js ReaderFromJSON) maps style and numbering ids once per
					// Api.FromJSON call, so a numbered list copied element by element would restart
					// at every paragraph. Element JSON is keyed by the source document's own ids,
					// which makes merging the per-element style and numbering tables safe.
					var pack = { 'type': 'document', 'content': [], 'styles': {}, 'numbering': { 'abstractNum': {}, 'num': {}, 'type': 'numbering' } };
					var counts = { paragraph: 0, table: 0, blockLvlSdt: 0 };
					var sectionBreaks = 0;
					var key;
					for (var x = from; x < to; x++) {
						var src = doc.GetElement(x);
						var srcType = src ? src.GetClassType() : 'unknown';
						if (counts[srcType] === undefined || !src.ToJSON)
							fail('unsupported_element', 'element ' + x + ' is a ' + srcType + ' and cannot be copied');
						var one = JSON.parse(src.ToJSON(true, true));
						if (one['styles']) for (key in one['styles']) pack['styles'][key] = one['styles'][key];
						if (one['numbering']) {
							for (key in one['numbering']['abstractNum']) pack['numbering']['abstractNum'][key] = one['numbering']['abstractNum'][key];
							for (key in one['numbering']['num']) pack['numbering']['num'][key] = one['numbering']['num'][key];
						}
						delete one['styles'];
						delete one['numbering'];
						// A paragraph that ends a section carries the page setup of that section;
						// importing it would change page size, margins and headers in the target.
						if (one['pPr'] && one['pPr']['sectPr']) {
							delete one['pPr']['sectPr'];
							sectionBreaks++;
						}
						pack['content'].push(one);
						counts[srcType]++;
					}
					var packed = JSON.stringify(pack);
					if (packed.length > a.max_chars)
						fail('content_too_large', 'the range serializes to ' + packed.length + ' characters (images included); the limit is ' + a.max_chars + '. Copy a smaller range');
					var firstItem = describe(from, false);
					var lastItem = describe(to - 1, false);
					out.data = {
						json: packed,
						elements: to - from,
						paragraphs: counts.paragraph,
						tables: counts.table,
						content_controls: counts.blockLvlSdt,
						section_breaks_dropped: sectionBreaks,
						first: { type: firstItem.type, text: firstItem.text || '' },
						last: { type: lastItem.type, text: lastItem.text || '' }
					};
					break;
				}
				case 'import_content': {
					var dest = insertPosition(a.index);
					var incomingPack = JSON.parse(String(a.json));
					var incomingStyles = incomingPack['styles'] || {};
					// 2026-12-09 measured: when a source style shares its name with a target style
					// but is defined differently (docx "Heading 1" purple vs the built-in one), the
					// reader adds a second style under the same name (word/fromToJSON.js
					// StyleFromJSON; the saved styles.xml then had three "Heading 1"). Its equality
					// test also compares basedOn/next/link ids, which differ between documents, so
					// only a byte-identical definition is reused. Everything else that collides
					// gets a unique name here, before the reader sees it.
					// Api.GetDocument().GetAllStyles() cannot be used to tidy up afterwards: it
					// skips styles created after load, whose ids ("1_2") are not array indexes.
					var comparable = function (styleJson) {
						var copy = JSON.parse(JSON.stringify(styleJson));
						delete copy['name'];
						return JSON.stringify(copy);
					};
					var named = function (name) {
						var found = doc.GetStyle(name);
						return found && String(found.GetName()) === name ? found : null;
					};
					var taken = {};
					var addedStyles = [];
					var renamedStyles = [];
					for (var sid in incomingStyles) {
						var incomingStyle = incomingStyles[sid];
						var wanted = String(incomingStyle['name']);
						var current = named(wanted);
						if (current && !taken[wanted] && comparable(JSON.parse(current.ToJSON())) === comparable(incomingStyle)) continue;
						var finalName = wanted;
						var serial = 1;
						while (taken[finalName] || named(finalName)) finalName = wanted + ' (copy' + (serial > 1 ? ' ' + serial : '') + ')', serial++;
						taken[finalName] = true;
						addedStyles.push(finalName);
						if (finalName !== wanted) {
							incomingStyle['name'] = finalName;
							renamedStyles.push(finalName);
						}
					}
					var incoming = Api.FromJSON(JSON.stringify(incomingPack));
					if (!incoming || !incoming.length)
						fail('nothing_to_insert', 'the copied range produced no elements in this document');
					var added = 0;
					for (var y = 0; y < incoming.length; y++)
						if (doc.AddElement(dest + added, incoming[y])) added++;
					// 2026-12-09 measured: adding a table at the very end makes the editor append an
					// empty paragraph (a body cannot end with a table). When the copy itself ends
					// with a paragraph that extra one is left over after the copy; drop it.
					var count = doc.GetElementsCount();
					if (count === total + added + 1 && dest === total && added > 0 && incoming[incoming.length - 1].GetClassType() === 'paragraph') {
						var tail = doc.GetElement(count - 1);
						if (tail && tail.GetClassType() === 'paragraph' && paragraphText(tail) === '') {
							doc.RemoveElement(count - 1);
							count--;
						}
					}
					out.data = { index: dest, inserted: added, total: count, styles_added: addedStyles, styles_renamed: renamedStyles };
					break;
				}
				default:
					fail('unknown_op', 'unknown operation ' + s.op);
			}
		} catch (e) {
			out.ok = false;
			out.code = e && e.code ? e.code : 'editor_error';
			out.error = String(e && e.message ? e.message : e);
		}
		return JSON.stringify(out);
	};
})(window);
