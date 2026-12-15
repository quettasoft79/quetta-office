/* Quetta Office: remove entries from the start page's "Recent folders" list (2026-12-10).
 * The list is derived from recent files (utils.fn.parseRecent(..., 'folders')), so there is no
 * native record to delete. A hidden folder is kept in localStorage with the time it was hidden and
 * comes back only when a file in it is opened again after that time. */
(function () {
	'use strict';
	if (!window.utils || !utils.fn || typeof utils.fn.parseRecent !== 'function') return;
	var KEY = 'quettaHiddenFolders';
	/* The start page follows the app's language, not navigator.language (English in this CEF build). */
	var ko = /[가-힣]/.test((utils.Lang && utils.Lang.btnBrowse) || '');
	var T = {
		remove: ko ? '목록에서 지우기' : 'Remove from list',
		clear: ko ? '목록 비우기' : 'Clear list',
		confirmClear: ko ? '한 번 더 누르면 고정하지 않은 폴더를 목록에서 지웁니다 (파일은 그대로)' : 'Click again to remove unpinned folders from the list (files stay)'
	};
	var uidToPath = {};

	function load() {
		try { var v = JSON.parse(localStorage.getItem(KEY) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
		catch (e) { return {}; }
	}
	function save(v) { localStorage.setItem(KEY, JSON.stringify(v)); }

	/* Recent entries carry "modifyed" as the app formats it (seen: "09.12.2026 17:31"). */
	function parseDate(s) {
		var m = /^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})/.exec(String(s || ''));
		return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]).getTime() : 0;
	}
	function dirOf(p) {
		var i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
		return i > 0 ? p.slice(0, i) : '';
	}

	var original = utils.fn.parseRecent;
	utils.fn.parseRecent = function (arr, out) {
		// Hide temporary MCP test workspaces in both views without deleting history.
		if (Array.isArray(arr)) {
			arr = arr.filter(function (entry) {
				return !entry || !/(?:^|[\\/])(?:\.tmp|tmp|Temp)[\\/]qo-mcp-(?:aichat|e2e)-[^\\/]+[\\/]/.test(entry.path || '');
			});
		}
		var result = original.call(this, arr, out);
		if (out !== 'folders' || !Array.isArray(result)) return result;
		var hidden = load(), changed = false, latest = {};
		(arr || []).forEach(function (f) {
			if (!f || typeof f.path !== 'string') return;
			var d = dirOf(f.path), t = parseDate(f.modifyed);
			if (d && t > (latest[d] || 0)) latest[d] = t;
		});
		Object.keys(hidden).forEach(function (p) {
			if ((latest[p] || 0) > hidden[p]) { delete hidden[p]; changed = true; }
		});
		if (changed) save(hidden);
		uidToPath = {};
		return result.filter(function (dir) {
			uidToPath[dir.uid] = dir.full;
			/* Cloud documents open from the bridge's cache; its hashed folders mean nothing to the user. */
			if (/[\/\\]quetta-cloud-cache[\/\\]/.test(String(dir.full))) return false;
			return dir.pinned || !Object.prototype.hasOwnProperty.call(hidden, dir.full);
		});
	};

	function hide(paths) {
		var hidden = load(), now = Date.now();
		paths.forEach(function (p) { hidden[p] = now; });
		save(hidden);
	}

	function pathOfRow(row) {
		var pin = row.querySelector('.col-pin .btn-quick[id$="-pin-btn"]');
		return pin ? uidToPath[pin.id.slice(0, -'-pin-btn'.length)] : undefined;
	}

	function decorate(body) {
		Array.prototype.forEach.call(body.querySelectorAll('.row'), function (row) {
			if (row.querySelector('.quetta-folder-remove')) return;
			var path = pathOfRow(row);
			if (!path) return;
			var btn = document.createElement('button');
			btn.className = 'btn-quick quetta-folder-remove';
			btn.title = T.remove;
			btn.setAttribute('aria-label', T.remove);
			btn.textContent = '×';
			btn.addEventListener('click', function (e) {
				e.preventDefault();
				e.stopPropagation();
				hide([path]);
				if (row.parentNode) row.parentNode.removeChild(row);
			});
			row.querySelector('.col-pin').appendChild(btn);
		});
	}

	function install(panel) {
		var body = panel.querySelector('.file-list-body');
		if (!body || body.dataset.quettaRemove) return;
		body.dataset.quettaRemove = '1';
		new MutationObserver(function () { decorate(body); }).observe(body, { childList: true });
		decorate(body);
		var acts = panel.querySelector('#box-open-acts');
		if (acts && !acts.querySelector('.quetta-folder-clear')) {
			var clear = document.createElement('button');
			clear.className = 'btn quetta-folder-clear';
			clear.textContent = T.clear;
			/* The start page's browser shows no window.confirm dialog, so the button asks for a second click instead. */
			var armed = false;
			function disarm() { armed = false; clear.textContent = T.clear; }
			document.addEventListener('click', function (e) { if (armed && e.target !== clear) disarm(); }, true);
			clear.addEventListener('click', function () {
				if (!armed) { armed = true; clear.textContent = T.confirmClear; return; }
				disarm();
				var rows = Array.prototype.slice.call(body.querySelectorAll('.row:not(.pinned)'));
				hide(rows.map(pathOfRow).filter(Boolean));
				rows.forEach(function (row) { row.parentNode.removeChild(row); });
			});
			acts.appendChild(clear);
		}
	}

	var style = document.createElement('style');
	style.textContent = '.file-list-body .row .col-pin .quetta-folder-remove{font-size:18px;line-height:1;margin-left:6px;color:var(--text-normal)}' +
		'button.btn.quetta-folder-clear{margin-left:8px;background-color:transparent;border:1px solid var(--border-regular-control);color:var(--text-normal)}' +
		'button.btn.quetta-folder-clear:hover:not(:disabled){background-color:var(--highlight-button-hover)}';
	document.head.appendChild(style);

	function scan() {
		var panel = document.querySelector('.action-panel.open');
		if (panel) install(panel);
	}
	new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
	scan();
})();
