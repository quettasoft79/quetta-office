"""Stage local desktop and cloud outputs for the per-user installer."""
from pathlib import Path
import hashlib, json, re, shutil, html, sys, os

base = Path(__file__).resolve().parent
source = Path(sys.argv[1]).resolve()
root = base / 'stage'
repo = base.parent
node = source / '_cloud/pkg/node.exe'
checks = dict(line.split()[::-1] for line in (repo / 'SHASUMS256.txt').read_text().splitlines() if line.strip())
if not node.is_file() or hashlib.sha256(node.read_bytes()).hexdigest() != checks['win-x64/node.exe']:
    sys.exit('Missing or unexpected Node.js 26.14.0 x64. See README.md.')
if root.exists() or (base / 'cloud').exists():
    sys.exit('Use an empty staging directory.')
for name in ('LICENSE', 'NOTICE.md', 'HWP-HELP.txt'):
    shutil.copyfile(repo / name, base / name)
skip = shutil.ignore_patterns('updatesvc.exe', '*.orig', '*.bak*', '*.pdb', '*.log', '*.key', '*.p12', '*.pfx', 'quetta.js', 'quetta-sentry.js', '*.cer', '*.pem', '__pycache__')
shutil.copytree(source / 'build_tools/out/win_64/onlyoffice/desktopeditors', root, ignore=skip)
if not (root / 'app.ico').exists():
    shutil.copyfile(source / 'desktop-apps/win-linux/res/icons/desktopeditors.ico', root / 'app.ico')
cloud = base / 'cloud'
shutil.copytree(repo / 'mcp-bridge/server', cloud / 'server', ignore=skip)
shutil.copyfile(node, cloud / 'node.exe')
shutil.copyfile(repo / 'third-party/Node-LICENSE.txt', cloud / 'Node-LICENSE.txt')
for provider in ('minio', 'sharepoint'):
    dest = root / 'providers' / provider
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(repo / 'mcp-bridge/cloud-providers' / provider, dest, ignore=skip)
(base / 'package.config').write_text('package=exe\n', encoding='ascii')
for path in root.rglob('*/engine/providers/config.json'):
    providers = json.loads(path.read_text(encoding='utf-8-sig'))
    if isinstance(providers, list) and 'quetta' in providers:
        providers.remove('quetta')
        path.write_text(json.dumps(providers), encoding='utf-8')
for p in root.rglob('*.html'):
    raw = p.read_bytes()
    if b'quetta-sentry.js' in raw:
        raw = re.sub(rb'<script\b[^>]*quetta-sentry\.js[^>]*>\s*</script>',b'',raw,flags=re.I)
        if b'quetta-sentry.js' in raw:
            sys.exit('Unexpected telemetry markup: '+str(p.relative_to(root)))
        p.write_bytes(raw)
p = root / 'index.html'
s = p.read_text(encoding='utf-8')
pos = s.rfind('</body>')
if pos < 0:
    sys.exit('Missing start page')
info = '\n'.join((base / f).read_text(encoding='utf-8-sig') for f in ('HWP-HELP.txt','NOTICE.md','LICENSE'))
if info.count("본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.") < 2:
    sys.exit("Missing Hancom HWP notice in help or legal notices")
notice = '<details style="position:fixed;bottom:4px;right:4px;z-index:99999;max-width:80vw;max-height:65vh;overflow:auto;background:white;color:#172335;padding:5px;font:13px/1.5 sans-serif"><summary style="cursor:pointer">HWP 도움말 · Modified ONLYOFFICE · Legal notices / 라이선스</summary><pre style="white-space:pre-wrap">'+html.escape(info)+'</pre></details>'
p.write_text(s[:pos]+notice+s[pos:], encoding='utf-8')
private = [os.fsencode(str(source)).lower(), os.fsencode(str(Path.home())).lower()]
private.extend(item.lower().encode() for item in os.getenv('QUETTA_PRIVATE_MARKERS','').split(',') if item)
for d in (root,base / 'cloud'):
    for f in d.rglob('*'):
        if f.is_file() and f.suffix.lower() in {'.html','.js','.json','.xml','.mjs','.ini','.config','.txt'}:
            raw = f.read_bytes().lower()
            if any(t in raw for t in private):
                sys.exit('Review before packaging: '+str(f.relative_to(d)))
print('Stage ready')
