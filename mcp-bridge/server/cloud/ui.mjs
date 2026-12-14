// HTML for the cloud pages. Everything is inline: the page runs inside the app's tab with a strict CSP.

const STYLE = `
:root{color-scheme:dark;--bg:#2a2a2a;--panel:#333;--line:#454545;--text:#e8e8e8;--sub:#a8a8a8;--accent:#4a7be0;--warn:#e0a84a;--bad:#e05a5a;--ok:#5ab06a}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:13px -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 28px 60px}h1{font-size:20px;margin:0 0 4px}h2{font-size:14px;margin:24px 0 10px;color:var(--sub);font-weight:600}
.sub{color:var(--sub)}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.grow{flex:1}
section.card{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:16px;margin-top:14px}
label{display:block;margin:10px 0 4px;color:var(--sub)}input,select{width:100%;background:#262626;color:var(--text);border:1px solid var(--line);border-radius:5px;padding:7px 9px;font:inherit}
button{background:transparent;color:var(--text);border:1px solid var(--line);border-radius:5px;padding:6px 12px;font:inherit;cursor:pointer}button:hover{background:#3d3d3d}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}button.primary:hover{filter:brightness(1.1)}button.danger{color:var(--bad)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:0 16px}
.crumbs{margin:6px 0 10px}.crumbs a{color:var(--accent);cursor:pointer;text-decoration:none}.crumbs span{color:var(--sub);margin:0 4px}
table{width:100%;border-collapse:collapse}td,th{padding:7px 8px;border-bottom:1px solid var(--line);text-align:left}th{color:var(--sub);font-weight:500}
tr.item{cursor:pointer}tr.item:hover{background:#3a3a3a}tr.off{opacity:.45;cursor:default}
.msg{margin-top:10px;padding:8px 10px;border-radius:5px;display:none}.msg.err{display:block;background:#4a2a2a;color:#f3b3b3}.msg.info{display:block;background:#2a3a4a;color:#b8d4f3}
.badge{font-size:11px;padding:2px 6px;border-radius:9px;border:1px solid var(--line)}.badge.synced{color:var(--ok)}.badge.conflict{color:var(--warn)}.badge.error{color:var(--bad)}
details summary{cursor:pointer;color:var(--sub)}.modal-back{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:10}.modal{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:18px 20px;min-width:380px;max-width:560px}.modal p{margin:0 0 10px;line-height:1.5}code{background:#222;padding:1px 4px;border-radius:3px}ol{padding-left:20px;line-height:1.7}
`;

const COMMON_JS = `
const TOKEN = document.querySelector('meta[name=quetta-cloud]').content;
const $ = (s, r) => (r || document).querySelector(s);
function el(tag, attrs, ...kids) {
	const e = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs || {})) {
		if (k === 'on') for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
		else if (k === 'class') e.className = v;
		else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v);
	}
	for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : String(k));
	return e;
}
async function call(method, path, body, raw) {
	const headers = { 'X-Quetta-Cloud': TOKEN };
	let payload;
	if (raw) { headers['Content-Type'] = 'application/octet-stream'; payload = raw; }
	else if (body) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
	const res = await fetch('/cloud/api' + path, { method, headers, body: payload });
	const data = await res.json().catch(() => ({}));
	if (res.status === 403 && data.error === 'token') throw new Error('이 페이지가 오래되었습니다. 탭을 닫고 다시 여세요.');
	if (!res.ok) throw new Error(data.message || data.error || ('HTTP ' + res.status));
	return data;
}
function show(id, text, kind) { const m = $(id); m.textContent = text || ''; m.className = 'msg ' + (text ? kind || 'info' : ''); }
async function guard(id, fn) { show(id, ''); try { return await fn(); } catch (e) { show(id, e.message, 'err'); } }
// The app's embedded browser shows no window.prompt/confirm dialogs (both return at once), so they are drawn in the page.
function modal(message, withInput, initial) {
	return new Promise((resolve) => {
		const input = withInput ? el('input', { value: initial || '' }) : null;
		const done = (v) => { back.remove(); resolve(v); };
		const ok = el('button', { class: 'primary', on: { click: () => done(withInput ? input.value.trim() : true) } }, '확인');
		const back = el('div', { class: 'modal-back' }, el('div', { class: 'modal' }, el('p', {}, message), input || '',
			el('div', { class: 'row', style: 'justify-content:flex-end;margin-top:14px' }, el('button', { on: { click: () => done(null) } }, '취소'), ok)));
		back.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); if (e.key === 'Enter' && !e.isComposing) done(withInput ? input.value.trim() : true); });
		document.body.append(back);
		(input || ok).focus();
	});
}
const askText = (message, initial) => modal(message, true, initial);
const confirmBox = (message) => modal(message, false);
function size(n) { if (!n) return ''; const u = ['B','KB','MB','GB']; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return n.toFixed(i ? 1 : 0) + ' ' + u[i]; }
function when(s) { if (!s) return ''; const d = new Date(s); return isNaN(d) ? '' : d.toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }); }
const STATUS = { opened: '열림', synced: '올림 완료', conflict: '충돌', error: '실패' };
async function renderOpenFiles(provider, saveAsTarget) {
	const box = $('#open-files');
	const { files } = await call('GET', '/files');
	const mine = files.filter((f) => f.provider === provider);
	box.replaceChildren();
	if (!mine.length) { box.append(el('p', { class: 'sub' }, '여기서 연 파일이 없습니다.')); return; }
	const tb = el('tbody');
	for (const f of mine) {
		const actions = el('td', { class: 'row' });
		if (f.writable && saveAsTarget()) actions.append(el('button', { on: { click: () => guard('#msg', async () => {
			const name = await askText('현재 폴더에 저장할 이름', f.name);
			if (!name) return;
			await call('POST', '/' + (provider === 'minio' ? 'minio' : 'sp') + '/save-as', { local: f.local, name, ...saveAsTarget() });
			show('#msg', '"' + name + '" 으로 올렸습니다. 이후 저장은 새 위치로 올라갑니다.');
			await refreshAll();
		}) } }, '현재 폴더에 다른 이름으로'));
		actions.append(el('button', { class: 'danger', on: { click: () => guard('#msg', async () => {
			if (!(await confirmBox('이 파일의 로컬 사본과 추적을 지울까요? 클라우드의 파일은 그대로입니다.'))) return;
			await call('POST', '/files/forget', { local: f.local }); await refreshAll();
		}) } }, '목록에서 지우기'));
		tb.append(el('tr', {}, el('td', {}, f.name, f.writable ? '' : el('span', { class: 'sub' }, ' (읽기 전용: 저장해도 올라가지 않음)')),
			el('td', {}, el('span', { class: 'badge ' + f.status }, STATUS[f.status] || f.status), f.message ? el('div', { class: 'sub' }, f.message) : ''),
			el('td', { class: 'sub' }, when(f.updated)), actions));
	}
	box.append(el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, '파일'), el('th', {}, '상태'), el('th', {}, '마지막 변경'), el('th', {}, ''))), tb));
}
function fileTable(folders, files, onFolder, onFile) {
	const tb = el('tbody');
	for (const f of folders) tb.append(el('tr', { class: 'item', on: { click: () => onFolder(f) } }, el('td', {}, '📁 ' + f.name), el('td', {}), el('td', {})));
	for (const f of files) tb.append(el('tr', { class: 'item' + (f.openable ? '' : ' off'), title: f.openable ? '' : '이 형식은 열 수 없습니다', on: { click: () => f.openable && onFile(f) } },
		el('td', {}, '📄 ' + f.name), el('td', { class: 'sub' }, size(f.size)), el('td', { class: 'sub' }, when(f.modified))));
	if (!folders.length && !files.length) tb.append(el('tr', {}, el('td', { class: 'sub', colspan: '3' }, '비어 있습니다')));
	return el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, '이름'), el('th', {}, '크기'), el('th', {}, '수정'))), tb);
}
function uploadButton(onFile) {
	const input = el('input', { type: 'file', style: 'display:none', on: { change: () => { const f = input.files[0]; input.value = ''; if (f) onFile(f); } } });
	return [input, el('button', { on: { click: () => input.click() } }, '여기로 올리기')];
}
`;

const MINIO_JS = `
let cfg = null, prefix = '', next = '';
function settingsForm() {
	const f = $('#settings');
	f.replaceChildren(
		el('div', { class: 'grid2' },
			el('div', {}, el('label', {}, '엔드포인트'), el('input', { id: 'endpoint', placeholder: 'https://minio.example.com:9000', value: cfg.endpoint })),
			el('div', {}, el('label', {}, '리전'), el('input', { id: 'region', placeholder: 'us-east-1', value: cfg.region })),
			el('div', {}, el('label', {}, '액세스 키'), el('input', { id: 'accessKey', autocomplete: 'off', value: cfg.accessKey })),
			el('div', {}, el('label', {}, '시크릿 키'), el('input', { id: 'secretKey', type: 'password', autocomplete: 'new-password', placeholder: cfg.hasSecret ? '저장됨 — 바꿀 때만 입력' : '' })),
			el('div', {}, el('label', {}, '세션 토큰 (임시 자격 증명일 때만)'), el('input', { id: 'sessionToken', type: 'password', autocomplete: 'off', placeholder: cfg.hasSessionToken ? '저장됨 — 바꿀 때만 입력' : '선택' })),
			el('div', {}, el('label', {}, '버킷'), el('div', { class: 'row' }, el('input', { id: 'bucket', class: 'grow', list: 'bucket-list', value: cfg.bucket }), el('datalist', { id: 'bucket-list' }),
				el('button', { on: { click: () => guard('#set-msg', async () => {
					const r = await call('POST', '/minio/buckets', form());
					const dl = $('#bucket-list'); dl.replaceChildren(...r.buckets.map((b) => el('option', { value: b })));
					show('#set-msg', r.buckets.length ? '버킷 ' + r.buckets.length + '개: ' + r.buckets.join(', ') : '볼 수 있는 버킷이 없습니다. 이름을 직접 입력하세요.');
				}) } }, '버킷 목록'))),
			el('div', {}, el('label', {}, '기본 저장 폴더 (접두어)'), el('input', { id: 'prefix', placeholder: '예: 문서/팀/', value: cfg.prefix }))),
		el('div', { class: 'row', style: 'margin-top:14px' },
			el('button', { class: 'primary', on: { click: () => guard('#set-msg', async () => {
				cfg = await call('POST', '/minio/config', { ...form(), bucket: $('#bucket').value, prefix: $('#prefix').value });
				show('#set-msg', '연결을 확인하고 저장했습니다.'); prefix = cfg.prefix; next = ''; await refreshAll();
			}) } }, '연결 확인 후 저장'),
			cfg.hasSessionToken ? el('button', { on: { click: () => guard('#set-msg', async () => { cfg = await call('POST', '/minio/config', { ...form(), clearSessionToken: true, bucket: $('#bucket').value, prefix: $('#prefix').value }); show('#set-msg', '세션 토큰을 지웠습니다.'); }) } }, '세션 토큰 지우기') : '',
			el('span', { class: 'grow' }),
			cfg.configured ? el('button', { class: 'danger', on: { click: () => guard('#set-msg', async () => {
				if (!(await confirmBox('저장된 MinIO 설정과 키를 지울까요?'))) return;
				cfg = await call('POST', '/minio/forget', {}); await refreshAll();
			}) } }, '설정 지우기') : ''),
		el('div', { id: 'set-msg', class: 'msg' }));
}
function form() { return { endpoint: $('#endpoint').value, region: $('#region').value, accessKey: $('#accessKey').value, secretKey: $('#secretKey').value, sessionToken: $('#sessionToken').value }; }
async function browse(more) {
	const box = $('#browser');
	if (!cfg.configured || !cfg.bucket) { box.replaceChildren(el('p', { class: 'sub' }, '위 설정에서 엔드포인트·키·버킷을 저장하면 여기서 파일을 볼 수 있습니다.')); return; }
	const r = await call('GET', '/minio/list?prefix=' + encodeURIComponent(prefix) + (more ? '&next=' + encodeURIComponent(next) : ''));
	next = r.next;
	const crumbs = el('div', { class: 'crumbs' }, el('a', { on: { click: () => { prefix = ''; refreshAll(); } } }, cfg.bucket));
	let acc = '';
	for (const part of prefix.split('/').filter(Boolean)) { acc += part + '/'; const to = acc; crumbs.append(el('span', {}, '/'), el('a', { on: { click: () => { prefix = to; refreshAll(); } } }, part)); }
	const folders = r.folders.map((p) => ({ prefix: p, name: p.slice(prefix.length).replace(/[/]$/, '') }));
	box.replaceChildren(
		el('div', { class: 'row' }, crumbs, el('span', { class: 'grow' }),
			el('button', { on: { click: () => guard('#msg', async () => { const name = await askText('새 폴더 이름'); if (!name) return; await call('POST', '/minio/mkdir', { prefix, name }); await refreshAll(); }) } }, '새 폴더'),
			uploadButton((file) => guard('#msg', async () => {
				show('#msg', '"' + file.name + '" 올리는 중…');
				await call('POST', '/minio/upload?prefix=' + encodeURIComponent(prefix) + '&name=' + encodeURIComponent(file.name), null, await file.arrayBuffer());
				show('#msg', '"' + file.name + '" 을 올렸습니다.'); await refreshAll();
			})),
			el('button', { title: '설정의 기본 저장 폴더를 지금 폴더로 바꿉니다', on: { click: () => guard('#msg', async () => { cfg = await call('POST', '/minio/default-folder', { prefix }); show('#msg', '기본 저장 위치: ' + cfg.bucket + '/' + cfg.prefix); settingsForm(); }) } }, '기본 저장 위치로'),
			el('button', { on: { click: () => refreshAll() } }, '새로고침')),
		fileTable(folders, r.files, (f) => { prefix = f.prefix; refreshAll(); }, (f) => guard('#msg', async () => {
			show('#msg', '"' + f.name + '" 내려받는 중…');
			const o = await call('POST', '/minio/open', { key: f.key });
			show('#msg', o.kept ? '아직 올리지 못한 로컬 수정본이 있어 그 사본을 열었습니다.' : o.writable ? '열었습니다. 편집기에서 저장하면 MinIO 로 올라갑니다.' : '읽기 전용으로 열었습니다. 이 형식은 저장해도 MinIO 로 올라가지 않습니다.');
			await renderOpenFiles('minio', () => ({ prefix }));
		})),
		r.next ? el('button', { style: 'margin-top:8px', on: { click: () => guard('#msg', () => browse(true)) } }, '더 보기') : '');
}
async function refreshAll() {
	await guard('#msg', async () => {
		cfg = await call('GET', '/minio/config');
		$('#settings-box').open = !cfg.configured;
		settingsForm();
		await browse(false);
		await renderOpenFiles('minio', () => (cfg.configured && cfg.bucket ? { prefix } : null));
	});
}
(async () => { cfg = await call('GET', '/minio/config'); prefix = cfg.prefix || ''; await refreshAll(); })();
`;

const SP_JS = `
let st = null, site = null, drive = null, path = [], next = '';
function settingsForm() {
	$('#settings').replaceChildren(
		el('div', { class: 'grid2' },
			el('div', {}, el('label', {}, '클라이언트 ID (Entra 앱 등록)'), el('input', { id: 'clientId', placeholder: '00000000-0000-0000-0000-000000000000', value: st.clientId })),
			el('div', {}, el('label', {}, '테넌트 (비우면 organizations)'), el('input', { id: 'tenant', placeholder: 'organizations 또는 회사도메인.onmicrosoft.com', value: st.tenant }))),
		el('div', { class: 'row', style: 'margin-top:12px' }, el('button', { class: 'primary', on: { click: () => guard('#set-msg', async () => {
			st = await call('POST', '/sp/config', { clientId: $('#clientId').value, tenant: $('#tenant').value }); show('#set-msg', '저장했습니다. 다시 로그인하세요.'); await refreshAll();
		}) } }, '저장')),
		el('div', { id: 'set-msg', class: 'msg' }),
		el('details', { style: 'margin-top:12px' }, el('summary', {}, '관리자용: Entra 앱 등록 방법'),
			el('ol', {},
				el('li', {}, 'Microsoft Entra 관리 센터 → 앱 등록 → 새 등록. 지원 계정: 이 조직 디렉터리의 계정만.'),
				el('li', {}, '매니페스트 → replyUrlsWithType 에 추가: ', el('code', {}, '{"url": "http://127.0.0.1/cloud/sharepoint/callback", "type": "InstalledClient"}'), '. 포털의 리디렉션 URI 입력란은 http 루프백 주소를 받지 않아 매니페스트로 넣어야 합니다. 이 PC 의 실제 주소: ', el('code', {}, st.redirectUri)),
				el('li', {}, '클라이언트 비밀은 만들지 않습니다 (공용 클라이언트, PKCE).'),
				el('li', {}, 'API 권한 → Microsoft Graph 위임 권한: User.Read, Files.ReadWrite.All, Sites.Read.All, offline_access. 조직 정책상 필요하면 관리자 동의를 부여합니다.'),
				el('li', {}, '개요의 애플리케이션(클라이언트) ID 를 위 칸에 넣습니다.'))));
}
async function sites(q) {
	const r = await call('GET', '/sp/sites' + (q ? '?q=' + encodeURIComponent(q) : ''));
	const tb = el('tbody');
	for (const s of r.sites) tb.append(el('tr', { class: 'item', on: { click: () => guard('#msg', () => openSite(s)) } }, el('td', {}, '🏢 ' + s.name), el('td', { class: 'sub' }, s.url)));
	if (!r.sites.length) tb.append(el('tr', {}, el('td', { class: 'sub', colspan: '2' }, q ? '검색 결과가 없습니다' : '팔로우한 사이트가 없습니다. 사이트 이름으로 검색하세요.')));
	return el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, q ? '검색 결과' : '팔로우한 사이트'), el('th', {}, '주소'))), tb);
}
async function openSite(s) {
	site = s; drive = null; path = [];
	const r = await call('GET', '/sp/drives?site=' + encodeURIComponent(s.id));
	if (r.drives.length === 1) { drive = r.drives[0]; return browse(false); }
	const tb = el('tbody');
	for (const d of r.drives) tb.append(el('tr', { class: 'item', on: { click: () => { drive = d; path = []; guard('#msg', () => browse(false)); } } }, el('td', {}, '📚 ' + d.name)));
	$('#browser').replaceChildren(crumbs(), el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, '문서 라이브러리'))), tb));
}
function crumbs() {
	const c = el('div', { class: 'crumbs' }, el('a', { on: { click: () => { site = null; drive = null; path = []; guard('#msg', home); } } }, '사이트'));
	if (site) c.append(el('span', {}, '/'), el('a', { on: { click: () => guard('#msg', () => openSite(site)) } }, site.name));
	if (drive) c.append(el('span', {}, '/'), el('a', { on: { click: () => { path = []; guard('#msg', () => browse(false)); } } }, drive.name));
	path.forEach((p, i) => c.append(el('span', {}, '/'), el('a', { on: { click: () => { path = path.slice(0, i + 1); guard('#msg', () => browse(false)); } } }, p.name)));
	return c;
}
const here = () => (path.length ? path[path.length - 1].id : 'root');
async function browse(more) {
	const r = await call('GET', '/sp/children?drive=' + encodeURIComponent(drive.id) + '&item=' + encodeURIComponent(here()) + (more ? '&next=' + encodeURIComponent(next) : ''));
	next = r.next;
	$('#browser').replaceChildren(
		el('div', { class: 'row' }, crumbs(), el('span', { class: 'grow' }),
			el('button', { on: { click: () => guard('#msg', async () => { const name = await askText('새 폴더 이름'); if (!name) return; await call('POST', '/sp/mkdir', { drive: drive.id, item: here(), name }); await browse(false); }) } }, '새 폴더'),
			uploadButton((file) => guard('#msg', async () => {
				show('#msg', '"' + file.name + '" 올리는 중…');
				await call('POST', '/sp/upload?drive=' + encodeURIComponent(drive.id) + '&item=' + encodeURIComponent(here()) + '&name=' + encodeURIComponent(file.name), null, await file.arrayBuffer());
				show('#msg', '"' + file.name + '" 을 올렸습니다.'); await browse(false);
			})),
			el('button', { on: { click: () => guard('#msg', () => browse(false)) } }, '새로고침')),
		fileTable(r.folders, r.files, (f) => { path.push({ id: f.id, name: f.name }); guard('#msg', () => browse(false)); }, (f) => guard('#msg', async () => {
			show('#msg', '"' + f.name + '" 내려받는 중…');
			const o = await call('POST', '/sp/open', { drive: drive.id, item: f.id });
			show('#msg', o.kept ? '아직 올리지 못한 로컬 수정본이 있어 그 사본을 열었습니다.' : o.writable ? '열었습니다. 편집기에서 저장하면 SharePoint 로 올라갑니다.' : '읽기 전용으로 열었습니다. 이 형식은 저장해도 SharePoint 로 올라가지 않습니다.');
			await renderOpenFiles('sharepoint', saveAsTarget);
		})),
		r.next ? el('button', { style: 'margin-top:8px', on: { click: () => guard('#msg', () => browse(true)) } }, '더 보기') : '');
	await renderOpenFiles('sharepoint', saveAsTarget);
}
const saveAsTarget = () => (drive ? { drive: drive.id, item: here() } : null);
async function home() {
	const search = el('input', { placeholder: '사이트 이름으로 검색', on: { keydown: (e) => { if (e.key === 'Enter') guard('#msg', async () => $('#site-list').replaceChildren(await sites(search.value.trim()))); } } });
	$('#browser').replaceChildren(el('div', { class: 'row' }, search, el('button', { on: { click: () => guard('#msg', async () => $('#site-list').replaceChildren(await sites(search.value.trim()))) } }, '검색')), el('div', { id: 'site-list', style: 'margin-top:10px' }, await sites('')));
}
async function refreshAll() {
	await guard('#msg', async () => {
		st = await call('GET', '/sp/status');
		settingsForm();
		$('#settings-box').open = !st.clientId;
		const acct = $('#account');
		if (!st.clientId) { acct.replaceChildren(el('p', { class: 'sub' }, '관리자가 등록한 Microsoft 365 앱의 클라이언트 ID 를 먼저 설정하세요.')); $('#browser').replaceChildren(); return; }
		if (!st.signedIn) {
			acct.replaceChildren(el('div', { class: 'row' },
				el('button', { class: 'primary', on: { click: () => guard('#msg', async () => { await call('POST', '/sp/login', {}); show('#msg', '브라우저에서 Microsoft 365 로그인을 마친 뒤 [로그인 확인] 을 누르세요.'); }) } }, 'Microsoft 365 로그인'),
				el('button', { on: { click: () => refreshAll() } }, '로그인 확인')));
			$('#browser').replaceChildren();
			return;
		}
		acct.replaceChildren(el('div', { class: 'row' }, el('span', {}, '로그인: ' + ((st.user && (st.user.name || st.user.upn)) || '')), el('span', { class: 'sub' }, st.user && st.user.upn ? '(' + st.user.upn + ')' : ''), el('span', { class: 'grow' }),
			el('button', { on: { click: () => guard('#msg', async () => { st = await call('POST', '/sp/logout', {}); await refreshAll(); }) } }, '로그아웃')));
		if (drive) await browse(false); else await home();
		await renderOpenFiles('sharepoint', saveAsTarget);
	});
}

const DNS = 'http://schemas.microsoft.com/ado/2007/08/dataservices';
const OPENABLE = new Set(['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'hwpx', 'txt', 'csv', 'doc', 'xls', 'ppt', 'hwp', 'pdf', 'rtf']);
let spw = null, web = null, lib = null, folder = '';
class NotSignedIn extends Error { constructor() { super('SharePoint 에 로그인되어 있지 않습니다'); this.signin = true; } }
let dlChain = Promise.resolve();
// DownloadFiles keeps one global callback, so downloads run one at a time.
function download(url) {
	const run = () => new Promise((resolve, reject) => {
		const A = window.AscDesktopEditor;
		if (!A || typeof A.DownloadFiles !== 'function') return reject(new Error('Quetta Office 앱 안에서 열어야 합니다'));
		A.DownloadFiles([url], [], (files) => { const p = files && Object.values(files)[0]; if (p) resolve(p); else reject(new NotSignedIn()); });
	});
	const p = dlChain.then(run, run);
	dlChain = p.catch(() => undefined);
	return p;
}
const quote = (s) => encodeURIComponent(String(s).replace(/'/g, "''"));
const siteUrl = () => encodeURI(spw.site);
function ownProp(node, name) {
	for (const e of node.getElementsByTagNameNS(DNS, name)) {
		let a = e.parentNode, nested = false;
		while (a && a !== node) { if (a.localName === 'inline') { nested = true; break; } a = a.parentNode; }
		if (!nested) return e.textContent;
	}
	return '';
}
function inlineProp(node, name) {
	const i = node.getElementsByTagNameNS('*', 'inline')[0];
	const e = i && i.getElementsByTagNameNS(DNS, name)[0];
	return e ? e.textContent : '';
}
function parseFeed(text) {
	const t = text.trim();
	if (t.startsWith('{')) {
		const j = JSON.parse(t);
		const v = j.value || (j.d && (j.d.results || [j.d])) || [j];
		return v.map((o) => ({ get: (k) => (o[k] == null ? '' : String(o[k])), sub: (rel, k) => (o[rel] && o[rel][k] != null ? String(o[rel][k]) : '') }));
	}
	const doc = new DOMParser().parseFromString(t, 'application/xml');
	const root = doc.documentElement;
	if (!root || doc.getElementsByTagName('parsererror').length) throw new NotSignedIn();
	if (root.localName === 'error') {
		const code = (root.getElementsByTagNameNS('*', 'code')[0] || {}).textContent || '';
		if (/Unauthorized|AccessDenied|2147024891/.test(code)) throw new NotSignedIn();
		throw new Error((root.getElementsByTagNameNS('*', 'message')[0] || {}).textContent || 'SharePoint 오류');
	}
	const entries = root.localName === 'entry' ? [root] : Array.from(root.children).filter((e) => e.localName === 'entry');
	return entries.map((e) => ({ get: (k) => ownProp(e, k), sub: (rel, k) => inlineProp(e, k) }));
}
async function rest(q) {
	const local = await download(siteUrl() + '/_api/' + q);
	const r = await call('POST', '/spw/read', { path: local });
	return parseFeed(r.text);
}
async function webGuard(fn) {
	show('#msg', '');
	try { await fn(); } catch (e) { if (e.signin) signInView(); else show('#msg', e.message, 'err'); }
}
function signInView() {
	const back = location.href.split('#')[0];
	$('#browser').replaceChildren(
		el('p', {}, 'SharePoint 에 로그인되어 있지 않습니다.'),
		el('div', { class: 'row' },
			el('button', { class: 'primary', on: { click: () => { location.href = siteUrl() + '/_layouts/15/Authenticate.aspx?Source=' + encodeURIComponent(back); } } }, 'Microsoft 로그인'),
			el('button', { on: { click: () => webHome() } }, '다시 확인')),
		el('p', { class: 'sub' }, '이 탭에 Microsoft 로그인 화면이 열립니다. 로그인한 뒤 이 화면으로 돌아오지 않으면 탭을 닫고 SharePoint 를 다시 여세요.'));
}
function webCrumbs() {
	const c = el('div', { class: 'crumbs' }, el('a', { on: { click: () => webHome() } }, (web && web.title) || '사이트'));
	if (lib) {
		c.append(el('span', {}, '/'), el('a', { on: { click: () => webBrowse(lib.root) } }, lib.name));
		let acc = lib.root;
		for (const s of folder.slice(lib.root.length).split('/').filter(Boolean)) {
			acc += '/' + s;
			const to = acc;
			c.append(el('span', {}, '/'), el('a', { on: { click: () => webBrowse(to) } }, s));
		}
	}
	return c;
}
async function webHome() {
	await webGuard(async () => {
		lib = null; folder = '';
		const w = await rest('web?$select=Title,ServerRelativeUrl');
		if (!w.length) throw new NotSignedIn();
		web = { title: w[0].get('Title'), url: w[0].get('ServerRelativeUrl') };
		const libs = await rest('web/lists?$filter=BaseTemplate%20eq%20101%20and%20Hidden%20eq%20false&$select=Title,RootFolder/ServerRelativeUrl&$expand=RootFolder');
		const tb = el('tbody');
		for (const l of libs) {
			const L = { name: l.get('Title'), root: l.sub('RootFolder', 'ServerRelativeUrl') };
			tb.append(el('tr', { class: 'item', on: { click: () => { lib = L; webBrowse(L.root); } } }, el('td', {}, '📚 ' + L.name)));
		}
		if (!libs.length) tb.append(el('tr', {}, el('td', { class: 'sub' }, '볼 수 있는 문서 라이브러리가 없습니다')));
		$('#browser').replaceChildren(webCrumbs(), el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, '문서 라이브러리'))), tb));
	});
}
function webFolderUrl() {
	return new URL(spw.site).origin + encodeURI(lib.root) + '/Forms/AllItems.aspx?id=' + encodeURIComponent(folder);
}
async function webBrowse(sru) {
	await webGuard(async () => {
		folder = sru;
		const p = "web/GetFolderByServerRelativePath(decodedurl='" + quote(sru) + "')";
		const fo = await rest(p + '/Folders?$select=Name,ServerRelativeUrl');
		const fi = await rest(p + '/Files?$select=Name,ServerRelativeUrl,Length,TimeLastModified');
		const folders = fo.map((f) => ({ name: f.get('Name'), id: f.get('ServerRelativeUrl') })).filter((f) => f.name !== 'Forms');
		const list = fi.map((f) => ({ name: f.get('Name'), id: f.get('ServerRelativeUrl'), size: Number(f.get('Length')) || 0, modified: f.get('TimeLastModified'), openable: OPENABLE.has(f.get('Name').split('.').pop().toLowerCase()) }));
		$('#browser').replaceChildren(
			el('div', { class: 'row' }, webCrumbs(), el('span', { class: 'grow' }),
				el('button', { on: { click: () => { location.href = webFolderUrl(); } } }, 'SharePoint 에서 이 폴더 열기 (올리기)'),
				el('button', { on: { click: () => webBrowse(folder) } }, '새로고침')),
			fileTable(folders, list, (f) => webBrowse(f.id), (f) => webOpen(f)));
	});
}
async function webOpen(f) {
	await webGuard(async () => {
		show('#msg', '"' + f.name + '" 내려받는 중…');
		const local = await download(siteUrl() + "/_api/web/GetFileByServerRelativePath(decodedurl='" + quote(f.id) + "')/$value");
		const rel = lib ? lib.name + '/' + folder.slice(lib.root.length) : '';
		const o = await call('POST', '/spw/open', { path: local, name: f.name, folder: rel });
		show('#msg', (o.kept ? '같은 이름의 받은 파일이 달라서 새 이름으로 받았습니다: ' : '열었습니다: ') + o.local + ' — 저장은 이 PC 에만 됩니다. SharePoint 에 반영하려면 [SharePoint 에서 이 폴더 열기] 에서 파일을 끌어다 놓으세요.');
	});
}
async function webMain() {
	spw = await call('GET', '/spw/status');
	$('#settings-box').open = false;
	settingsForm();
	$('#open-files-title').style.display = 'none';
	$('#account').replaceChildren(
		el('label', {}, 'SharePoint 사이트 주소'),
		el('div', { class: 'row' },
			el('input', { id: 'site', style: 'flex:1;width:auto', placeholder: 'https://회사.sharepoint.com/sites/팀', value: spw.site }),
			el('button', { class: 'primary', on: { click: () => guard('#msg', async () => { spw = await call('POST', '/spw/site', { site: $('#site').value }); $('#site').value = spw.site; await webHome(); }) } }, '연결'),
			el('button', { on: { click: () => guard('#msg', () => call('POST', '/spw/reveal', {})) } }, '받은 문서 폴더')),
		el('p', { class: 'sub' }, '문서를 누르면 ' + spw.downloads + ' 에 내려받아 엽니다. 고친 문서는 [SharePoint 에서 이 폴더 열기] 로 SharePoint 웹 화면을 열고 끌어다 놓아 올립니다.'));
	if (spw.site) await webHome();
	else $('#browser').replaceChildren(el('p', { class: 'sub' }, '사이트 주소를 넣고 [연결] 을 누르세요. 처음 한 번 Microsoft 로그인이 필요합니다.'));
}
(async () => { try { st = await call('GET', '/sp/status'); } catch (e) { show('#msg', e.message, 'err'); return; } if (st.clientId) refreshAll(); else webMain().catch((e) => show('#msg', e.message, 'err')); })();
`;

function esc(s) {
	return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function shell(title, sub, token, bodyHtml, script) {
	return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="quetta-cloud" content="' + esc(token) + '"><title>' + esc(title) + '</title><style>' + STYLE + '</style></head><body><main>' +
		'<h1>' + esc(title) + '</h1><div class="sub">' + esc(sub) + '</div>' + bodyHtml + '<div id="msg" class="msg"></div>' +
		'<h2 id="open-files-title">여기서 연 파일</h2><div id="open-files"></div></main><script>' + COMMON_JS + script + '</script></body></html>';
}

export function renderPage(kind, token, headers, extra) {
	if (kind === 'minio') {
		return { headers, html: shell('MinIO', '버킷의 문서를 열고, 편집기에서 저장하면 MinIO 로 다시 올립니다. 키는 이 PC 의 사용자 폴더에만 저장됩니다.', token,
			'<section class="card"><details id="settings-box"><summary>연결 설정</summary><div id="settings"></div></details></section><section class="card"><div id="browser"></div></section>', MINIO_JS) };
	}
	if (kind === 'sharepoint') {
		return { headers, html: shell('SharePoint', '회사 Microsoft 계정으로 로그인해 SharePoint 문서를 열어 봅니다.', token,
			'<section class="card"><div id="account"></div><details id="settings-box" style="margin-top:10px"><summary>고급: Microsoft 앱 등록 (자동 저장)</summary><div id="settings"></div></details></section><section class="card"><div id="browser"></div></section>', SP_JS) };
	}
	const ok = extra && extra.ok;
	return { headers, html: '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>Quetta Office</title><style>' + STYLE + '</style></head><body><main><h1>' + (ok ? '로그인 완료' : '로그인 실패') + '</h1><p>' + esc(extra ? extra.msg : '') + '</p><p class="sub">이 창은 닫아도 됩니다.</p></main></body></html>' };
}
