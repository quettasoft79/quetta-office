/*
 * Quetta bridge tools for the AI chat (added to the AI plugin by patch-ai-plugin.sh).
 *
 * Lets the chat model work on every document that is open in Quetta Office, not only
 * the one in this window. The tools, their schemas and the list of open documents come
 * from the local bridge server; this file only passes them to the model and passes the
 * model's tool calls back. It talks to the "Quetta MCP Bridge" plugin in the same tab
 * over a MessageChannel and holds no secret.
 *
 * 2026-12-09 measured in Quetta Office 9.6.5: this frame's origin is onlyoffice://plugin.
 * From it, reading the endpoint file fails (file:// and onlyoffice://plugin/file://
 * both "Failed to fetch") and the editor frame is cross-origin, so it cannot connect to
 * the bridge server itself. The bridge plugin (file:// origin) can, and relays.
 *
 * Every entry point resolves to null or throws a ToolError; nothing here may break a
 * chat when the bridge is not installed or not running.
 */
(function (window) {
	'use strict';

	var PROTOCOL_VERSION = 1;
	var HELLO_TIMEOUT_MS = 400;
	var TOOLS_TIMEOUT_MS = 8000;
	var CALL_TIMEOUT_MS = 110000;
	var WARM_UP_DELAY_MS = 6000;
	var SECTION_BEGIN = '\n\n<quetta-bridge>\n';
	var SECTION_END = '\n</quetta-bridge>';

	var port = null;
	var pending = {};
	var seq = 0;
	var owned = {};

	function dropPort() {
		if (port) {
			try { port.close(); } catch (e) { /* already closed */ }
		}
		port = null;
		var waiting = pending;
		pending = {};
		for (var id in waiting) waiting[id]({ ok: false, code: 'bridge_closed', error: 'the bridge plugin went away' });
	}

	// The bridge plugin is another iframe of the editor page. Its window cannot be told
	// apart from here, so every sibling gets the greeting; only the bridge answers it.
	function findBridge() {
		return new Promise(function (resolve) {
			var done = false;
			var ports = [];
			var finish = function (winner) {
				if (done) return;
				done = true;
				for (var i = 0; i < ports.length; i++)
					if (ports[i] !== winner) ports[i].close();
				resolve(winner);
			};
			var frames;
			try {
				frames = window.parent.frames;
			} catch (e) {
				finish(null);
				return;
			}
			var listen = function (mine) {
				mine.onmessage = function (event) {
					if (event.data && event.data.t === 'ready' && event.data.v === PROTOCOL_VERSION) finish(mine);
				};
			};
			for (var i = 0; i < frames.length; i++) {
				if (frames[i] === window) continue;
				try {
					var channel = new MessageChannel();
					listen(channel.port1);
					ports.push(channel.port1);
					frames[i].postMessage({ quettaBridge: PROTOCOL_VERSION, t: 'hello' }, '*', [channel.port2]);
				} catch (e) {
					// a frame that cannot take messages is not the bridge
				}
			}
			window.setTimeout(function () { finish(null); }, HELLO_TIMEOUT_MS);
		});
	}

	function ensurePort() {
		if (port) return Promise.resolve(port);
		return findBridge().then(function (found) {
			if (!found) return null;
			port = found;
			port.onmessage = function (event) {
				var m = event.data;
				if (!m || typeof m.id !== 'number' || !pending[m.id]) return;
				var resolve = pending[m.id];
				delete pending[m.id];
				resolve(m);
			};
			return port;
		});
	}

	function ask(message, timeoutMs) {
		return ensurePort().then(function (p) {
			if (!p) return { ok: false, code: 'no_bridge', error: 'the bridge plugin is not loaded in this window' };
			return new Promise(function (resolve) {
				var id = ++seq;
				var timer = window.setTimeout(function () {
					if (!pending[id]) return;
					// A port whose other end was reloaded never answers again.
					dropPort();
					resolve({ ok: false, code: 'timeout', error: 'the bridge did not answer in time' });
				}, timeoutMs);
				pending[id] = function (answer) {
					window.clearTimeout(timer);
					resolve(answer);
				};
				message.id = id;
				p.postMessage(message);
			});
		});
	}

	// Resolves { tools: [{name, description, parameters}], context: string } or null.
	function prepare() {
		return ask({ t: 'tools' }, TOOLS_TIMEOUT_MS).then(function (answer) {
			if (!answer.ok || !answer.data || !answer.data.tools || !answer.data.tools.length) return null;
			owned = {};
			for (var i = 0; i < answer.data.tools.length; i++) owned[answer.data.tools[i].name] = true;
			return { tools: answer.data.tools, context: String(answer.data.context || ''), selfCheck: answer.data.selfCheck };
		}).catch(function () { return null; });
	}

	function owns(name) {
		return owned[name] === true;
	}

	function call(name, args) {
		return ask({ t: 'tool', name: name, args: args || {} }, CALL_TIMEOUT_MS).then(function (answer) {
			if (answer.ok) return answer.data;
			// The chat loop only shows the model the text of a ToolError.
			var Failure = (window.AgentState && window.AgentState.ToolError) || Error;
			throw new Failure((answer.code || 'error') + ': ' + (answer.error || 'the tool failed'));
		});
	}

	function mergeTools(own, prepared) {
		if (!prepared) return own;
		return (own || []).concat(prepared.tools);
	}

	// The document list changes between messages, so the section is replaced each time
	// instead of being added once like the plugin's own system prompt.
	function addContext(messages, prepared) {
		if (!prepared || !prepared.context) return;
		var section = SECTION_BEGIN + prepared.context + SECTION_END;
		if (messages.length && messages[0].role === 'system' && typeof messages[0].content === 'string') {
			var text = messages[0].content;
			var at = text.indexOf(SECTION_BEGIN);
			if (at >= 0) text = text.slice(0, at);
			messages[0].content = text + section;
		} else {
			messages.unshift({ role: 'system', content: section.replace(/^\n+/, '') });
		}
	}

	// Finds the bridge once before the first chat message, so that message does not wait
	// for the greeting. The bridge plugin starts after this one; hence the delay.
	function warmUp() {
		prepare().then(function (prepared) {
			if (prepared && prepared.selfCheck && owns(prepared.selfCheck)) call(prepared.selfCheck, {}).catch(function () {});
		});
	}
	if (window.setTimeout && window.addEventListener) window.setTimeout(warmUp, WARM_UP_DELAY_MS);

	window.QuettaBridge = { prepare: prepare, owns: owns, call: call, mergeTools: mergeTools, addContext: addContext };
})(typeof window !== 'undefined' ? window : globalThis);
