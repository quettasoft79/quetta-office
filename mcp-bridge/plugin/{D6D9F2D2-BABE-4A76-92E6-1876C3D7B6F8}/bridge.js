/*
 * Quetta MCP Bridge, plugin side.
 *
 * A page inside CEF cannot listen on a socket, so this plugin is the client: it
 * reads the endpoint list that each local MCP server writes, connects to every
 * endpoint over ws://127.0.0.1 and executes a fixed set of named operations.
 * No code ever arrives over the socket; the server sends {op, args} only.
 */
(function (window) {
	'use strict';

	var PROTOCOL_VERSION = 1;
	var REGISTRY_FILE = 'mcp-bridge.json';

	// 2026-12-09: there is no file-watch API in a page, so the endpoint list is
	// polled. A local file read every 3 s is silent; retrying a WebSocket to a
	// port nobody listens on prints a console error each time, which is why the
	// socket is only opened for endpoints the file lists.
	var REGISTRY_POLL_MS = 3000;
	var RETRY_MIN_MS = 1000;
	var RETRY_MAX_MS = 30000;
	// A server that fails the proof is either stale or an impostor on a reused port.
	var RETRY_AFTER_BAD_PROOF_MS = 300000;
	var COMMAND_TIMEOUT_MS = 60000;
	// 2026-12-09 measured: the AI plugin frame is served through the app's own scheme
	// (config.json "onlyofficeScheme"), so its origin is exactly this string. From that
	// origin it can read neither the endpoint file nor the editor frame, which is why
	// its tool calls are relayed here instead of it holding the shared secret itself.
	var AI_PLUGIN_ORIGIN = 'onlyoffice://plugin';
	var RELAY_TIMEOUT_MS = 100000;

	var instanceId = randomHex(8);
	var endpoints = {};
	var queue = [];
	var running = null;
	var staleReturns = 0;
	var callSeq = 0;
	var registryUrl = null;
	var started = false;
	var lastFocusAt = 0;

	function randomHex(bytes) {
		var buf = new Uint8Array(bytes);
		window.crypto.getRandomValues(buf);
		var s = '';
		for (var i = 0; i < buf.length; i++) s += (256 + buf[i]).toString(16).slice(1);
		return s;
	}

	function hmacHex(secret, message) {
		var enc = new TextEncoder();
		return window.crypto.subtle
			.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
			.then(function (key) { return window.crypto.subtle.sign('HMAC', key, enc.encode(message)); })
			.then(function (sig) {
				var bytes = new Uint8Array(sig);
				var s = '';
				for (var i = 0; i < bytes.length; i++) s += (256 + bytes[i]).toString(16).slice(1);
				return s;
			});
	}

	function desktop() {
		try {
			if (window.AscDesktopEditor) return window.AscDesktopEditor;
			if (window.parent && window.parent.AscDesktopEditor) return window.parent.AscDesktopEditor;
		} catch (e) {
			return null;
		}
		return null;
	}

	function resolveRegistryUrl() {
		// When the plugin ships inside the app bundle its own folder is read-only and
		// unrelated to the user data folder, so ask the desktop where user plugins live.
		var d = desktop();
		if (d && d.GetInstallPlugins) {
			try {
				var list = JSON.parse(d.GetInstallPlugins());
				if (list && list.length > 1 && list[1] && list[1].url)
					return new URL('../' + REGISTRY_FILE, list[1].url).href;
			} catch (e) {
				// fall through to the path relative to this file
			}
		}
		return new URL('../../' + REGISTRY_FILE, window.location.href).href;
	}

	function sourcePath() {
		// 2026-12-09 measured: the desktop keeps the source path per frame
		// (client_renderer_wrapper.cpp m_sLocalFileSrc) and only sets it in the editor
		// frame, so this frame's own AscDesktopEditor always answers "".
		try {
			var d = window.parent && window.parent.AscDesktopEditor;
			if (d && d.LocalFileGetSourcePath) return String(d.LocalFileGetSourcePath() || '');
		} catch (e) {
			return '';
		}
		return '';
	}

	function baseDocInfo() {
		var info = window.Asc.plugin.info || {};
		var path = sourcePath();
		var title = info.documentTitle || '';
		if (path) title = path.replace(/^.*[\\/]/, '');
		return {
			instanceId: instanceId,
			editorType: info.editorSubType === 'pdf' ? 'pdf' : (info.editorType || 'unknown'),
			title: title,
			path: path,
			viewMode: !!info.isViewMode,
			lastFocusAt: lastFocusAt
		};
	}

	// ---- editor command queue -------------------------------------------------

	// Asc.plugin.callCommand keeps one callback slot, so a second call before the
	// first returns would steal its answer. Operations run strictly one at a time.
	function enqueue(op, args, recalc) {
		return new Promise(function (resolve) {
			queue.push({ op: op, args: args, recalc: recalc, resolve: resolve });
			runNext();
		});
	}

	function runNext() {
		if (running || !queue.length) return;
		var job = queue.shift();
		running = job;
		job.callId = instanceId + '-' + (++callSeq);
		window.Asc.scope = { op: job.op, args: job.args, callId: job.callId };
		// The editor drops a command without calling back in some states (observed in
		// sdkjs common/plugins.js: the catch around the eval swallows the error path).
		// Without this the queue would stall for the lifetime of the tab.
		job.timer = window.setTimeout(function () {
			staleReturns++;
			finish(job, { ok: false, code: 'editor_timeout', error: 'the editor did not answer within ' + (COMMAND_TIMEOUT_MS / 1000) + ' s' });
		}, COMMAND_TIMEOUT_MS);
		window.Asc.plugin.callCommand(window.QuettaWordOps, false, job.recalc, onEditorReturn);
	}

	function onEditorReturn(ret) {
		var job = running;
		var parsed = null;
		if (typeof ret === 'string') {
			try { parsed = JSON.parse(ret); } catch (e) { parsed = null; }
		}
		if (parsed && job && parsed.callId !== job.callId) return;
		if (!parsed && staleReturns > 0) { staleReturns--; return; }
		if (!job) return;
		if (!parsed)
			parsed = { ok: false, code: 'editor_rejected', error: 'the editor refused the change (read-only, protected, locked by another user, or busy)' };
		finish(job, parsed);
	}

	function finish(job, result) {
		if (running !== job) return;
		window.clearTimeout(job.timer);
		running = null;
		job.resolve(result);
		runNext();
	}

	var READ_OPS = { info: true, get_structure: true, get_text: true, export_content: true };
	var WRITE_OPS = { insert_paragraph: true, delete_paragraph: true, replace_text: true, add_table: true, import_content: true };

	function editorApi() {
		var p = window.parent;
		return (p.Asc && p.Asc.editor) || p.editor || null;
	}

	// Verification-only operations. They exist so an automated test can prove that an
	// MCP edit lands in the same undo history and save path the user has; the server
	// only sends them when it was started with test tools enabled.
	function runTestOp(op, args, from) {
		// Sends a request the way the AI plugin's relay does, so the relay and the server
		// side of the in-app AI path can be checked without clicking in the chat panel.
		if (op === 'test_agent')
			return relay(from, { t: args.request, name: args.name, args: args.arguments }).then(function (answer) {
				return { ok: true, data: { answer: { ok: !!answer.ok, data: answer.data, code: answer.code, error: answer.error } } };
			});
		// A greeting from this frame's own origin, which is not the AI plugin's: the relay
		// must not open a channel for it. The wait is the test's deadline for "no answer".
		if (op === 'test_foreign_hello')
			return new Promise(function (resolve) {
				var channel = new MessageChannel();
				var answered = false;
				channel.port1.onmessage = function () { answered = true; };
				window.postMessage({ quettaBridge: PROTOCOL_VERSION, t: 'hello' }, '*', [channel.port2]);
				window.setTimeout(function () {
					channel.port1.close();
					resolve({ ok: true, data: { answered: answered, origin: window.location.origin } });
				}, 300);
			});
		var api = editorApi();
		if (!api) return { ok: false, code: 'no_editor_api', error: 'editor API is not reachable from the plugin frame' };
		if (op === 'test_state')
			return { ok: true, data: { modified: !!api.isDocumentModified(), canUndo: !!api.asc_getCanUndo(), path: sourcePath() } };
		if (op === 'test_probe') {
			return { ok: true, data: {
				href: window.location.href,
				origin: window.location.origin,
				registryUrl: registryUrl,
				ownDesktop: !!window.AscDesktopEditor,
				parentDesktop: !!(window.parent && window.parent.AscDesktopEditor),
				visibility: window.document.visibilityState,
				hasFocus: !!(window.parent && window.parent.document.hasFocus()),
				lastFocusAt: lastFocusAt,
				endpoints: Object.keys(endpoints).length
			} };
		}
		if (op === 'test_undo') {
			api.Undo();
			return { ok: true, data: {} };
		}
		if (op === 'test_save') {
			api.asc_Save(false);
			return { ok: true, data: {} };
		}
		return { ok: false, code: 'unknown_op', error: 'unknown operation ' + op };
	}

	function execute(op, args, from) {
		var info = baseDocInfo();
		if (op === 'info' && info.editorType !== 'word')
			return Promise.resolve({ ok: true, data: info });
		if (op.indexOf('test_') === 0) {
			try { return Promise.resolve(runTestOp(op, args || {}, from)); }
			catch (e) { return Promise.resolve({ ok: false, code: 'test_op_failed', error: String(e && e.message ? e.message : e) }); }
		}
		if (info.editorType !== 'word')
			return Promise.resolve({ ok: false, code: 'unsupported_editor', error: 'only text documents are supported; this window is a ' + info.editorType + ' editor' });
		if (!READ_OPS[op] && !WRITE_OPS[op])
			return Promise.resolve({ ok: false, code: 'unknown_op', error: 'unknown operation ' + op });
		return enqueue(op, args || {}, !!WRITE_OPS[op]).then(function (result) {
			if (op === 'info' && result.ok) {
				var merged = baseDocInfo();
				merged.elements = result.data.elements;
				merged.modified = result.data.modified;
				if (!merged.title) merged.title = result.data.title;
				result.data = merged;
			}
			return result;
		});
	}

	// ---- connections -----------------------------------------------------------

	function send(ep, message) {
		if (ep.ws && ep.ws.readyState === 1) ep.ws.send(JSON.stringify(message));
	}

	function connect(ep) {
		var ws;
		try {
			ws = new WebSocket('ws://127.0.0.1:' + ep.port + '/bridge');
		} catch (e) {
			scheduleRetry(ep, false);
			return;
		}
		ep.ws = ws;
		ep.state = 'connecting';
		var cnonce = randomHex(16);
		var snonce = '';

		ws.onopen = function () {
			ep.state = 'hello';
			send(ep, { t: 'hello', v: PROTOCOL_VERSION, cnonce: cnonce });
		};
		ws.onmessage = function (event) {
			var msg;
			try { msg = JSON.parse(event.data); } catch (e) { ws.close(); return; }
			if (ep.state === 'hello' && msg.t === 'challenge') {
				snonce = String(msg.snonce || '');
				hmacHex(ep.secret, 'server|' + cnonce + '|' + snonce).then(function (expected) {
					if (expected !== msg.proof) {
						ep.badProof = true;
						ws.close();
						return null;
					}
					return hmacHex(ep.secret, 'client|' + cnonce + '|' + snonce);
				}).then(function (proof) {
					if (!proof) return;
					ep.state = 'auth';
					send(ep, { t: 'auth', proof: proof, doc: baseDocInfo() });
				});
				return;
			}
			if (ep.state === 'auth' && msg.t === 'ready') {
				ep.state = 'ready';
				ep.retryMs = RETRY_MIN_MS;
				return;
			}
			if (ep.state === 'ready' && msg.t === 'agent_result') {
				var waiting = ep.relays[msg.id];
				if (waiting) {
					delete ep.relays[msg.id];
					waiting(msg);
				}
				return;
			}
			if (ep.state === 'ready' && msg.t === 'call') {
				execute(String(msg.op), msg.args, ep).then(function (result) {
					send(ep, { t: 'result', id: msg.id, ok: !!result.ok, data: result.data, code: result.code, error: result.error });
				});
				return;
			}
			ws.close();
		};
		ws.onclose = function () {
			if (ep.ws !== ws) return;
			ep.ws = null;
			ep.state = 'idle';
			dropRelays(ep);
			scheduleRetry(ep, !!ep.badProof);
		};
	}

	function scheduleRetry(ep, badProof) {
		var wait = badProof ? RETRY_AFTER_BAD_PROOF_MS : ep.retryMs;
		ep.retryAt = Date.now() + wait;
		ep.retryMs = Math.min(ep.retryMs * 2, RETRY_MAX_MS);
	}

	function applyRegistry(list) {
		var seen = {};
		for (var i = 0; i < list.length; i++) {
			var item = list[i];
			if (!item || typeof item.port !== 'number' || typeof item.secret !== 'string') continue;
			var key = item.port + ':' + item.secret;
			seen[key] = true;
			if (!endpoints[key])
				endpoints[key] = { port: item.port, secret: item.secret, ws: null, state: 'idle', retryMs: RETRY_MIN_MS, retryAt: 0, badProof: false, relays: {} };
		}
		var now = Date.now();
		for (var k in endpoints) {
			var ep = endpoints[k];
			if (!seen[k]) {
				if (ep.ws) { var old = ep.ws; ep.ws = null; old.close(); }
				dropRelays(ep);
				delete endpoints[k];
				continue;
			}
			if (!ep.ws && now >= ep.retryAt) connect(ep);
		}
	}

	function pollRegistry() {
		var xhr = new XMLHttpRequest();
		xhr.open('GET', registryUrl + '?t=' + Date.now());
		xhr.onreadystatechange = function () {
			if (xhr.readyState !== 4) return;
			var list = [];
			if (xhr.responseText) {
				try {
					var parsed = JSON.parse(xhr.responseText);
					if (parsed && parsed.version === 1 && parsed.endpoints && parsed.endpoints.length) list = parsed.endpoints;
				} catch (e) {
					// a half-written file reads as "no change this round"
					return;
				}
			}
			applyRegistry(list);
		};
		xhr.onerror = function () { applyRegistry([]); };
		xhr.send();
	}

	// 2026-12-09 measured: document.visibilityState stays "visible" in every tab of
	// the desktop app, so it cannot tell which document the user is looking at.
	// Keyboard focus arriving in the editor frame can.
	function watchFocus() {
		var editorWindow = window.parent;
		var mark = function () {
			lastFocusAt = Date.now();
			broadcast({ t: 'focus', at: lastFocusAt });
		};
		try {
			editorWindow.addEventListener('focus', mark, true);
			if (editorWindow.document.hasFocus()) lastFocusAt = Date.now();
		} catch (e) {
			lastFocusAt = 0;
		}
	}

	function broadcast(message) {
		for (var k in endpoints)
			if (endpoints[k].state === 'ready') send(endpoints[k], message);
	}

	// ---- in-app AI relay -------------------------------------------------------
	//
	// The AI plugin in this tab asks for a private channel; from then on it sends
	// {t: 'tools'} and {t: 'tool', name, args}. Both go to the server over the socket
	// this plugin already authenticated; the server answers with a fixed tool list and
	// runs only tools from that list. Nothing from the AI plugin is evaluated here.

	var relaySeq = 0;

	function dropRelays(ep) {
		var waiting = ep.relays;
		ep.relays = {};
		for (var id in waiting) waiting[id]({ ok: false, code: 'bridge_closed', error: 'the connection to the bridge server closed' });
	}

	function readyEndpoint() {
		for (var k in endpoints)
			if (endpoints[k].state === 'ready') return endpoints[k];
		return null;
	}

	function relay(ep, request) {
		return new Promise(function (resolve) {
			if (!ep || ep.state !== 'ready') {
				resolve({ ok: false, code: 'no_bridge', error: 'no bridge server is running' });
				return;
			}
			var id = ++relaySeq;
			var timer = window.setTimeout(function () {
				if (!ep.relays[id]) return;
				delete ep.relays[id];
				resolve({ ok: false, code: 'timeout', error: 'the bridge server did not answer in time' });
			}, RELAY_TIMEOUT_MS);
			ep.relays[id] = function (answer) {
				window.clearTimeout(timer);
				resolve(answer);
			};
			send(ep, { t: 'agent', id: id, req: request.t, name: request.name, args: request.args });
		});
	}

	function serveAiPlugin(port) {
		// Document ids are per server. A tool call must reach the server whose document
		// list the model was shown, or "doc2" could name a different file; when that
		// server is gone the call fails and the next chat message asks for a new list.
		var listedBy = null;
		port.onmessage = function (event) {
			var m = event.data;
			if (!m || typeof m.id !== 'number' || (m.t !== 'tools' && m.t !== 'tool')) return;
			if (m.t === 'tools') listedBy = readyEndpoint();
			else if (listedBy && listedBy.state !== 'ready') {
				port.postMessage({ id: m.id, ok: false, code: 'bridge_restarted', error: 'the bridge server changed after the document list was sent; nothing was done. Ask again to get the current list.' });
				return;
			}
			relay(listedBy, m).then(function (answer) {
				port.postMessage({ id: m.id, ok: !!answer.ok, data: answer.data, code: answer.code, error: answer.error, details: answer.details });
			});
		};
		port.postMessage({ t: 'ready', v: PROTOCOL_VERSION });
	}

	function watchAiPlugin() {
		window.addEventListener('message', function (event) {
			if (event.origin !== AI_PLUGIN_ORIGIN) return;
			var m = event.data;
			if (!m || m.quettaBridge !== PROTOCOL_VERSION || m.t !== 'hello' || !event.ports || !event.ports[0]) return;
			serveAiPlugin(event.ports[0]);
		});
	}

	window.Asc.plugin.init = function () {
		if (started) return;
		started = true;
		watchAiPlugin();
		registryUrl = resolveRegistryUrl();
		watchFocus();
		pollRegistry();
		window.setInterval(pollRegistry, REGISTRY_POLL_MS);
	};

	window.Asc.plugin.button = function () {};
})(window);
