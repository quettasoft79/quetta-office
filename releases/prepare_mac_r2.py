"""Apply the r2 resource changes to a private build copy of the r1 Mac app."""
import hashlib
from pathlib import Path
import re
import shutil
import subprocess
import sys

repo = Path(__file__).resolve().parents[1]
res = Path(sys.argv[1]) / 'Contents/Resources'
arch = sys.argv[2]
if arch not in ('x86_64', 'arm64'):
    sys.exit('Unknown architecture')
scripts = list(res.rglob('quetta-sentry.js'))
if len(scripts) != (5 if arch == 'x86_64' else 0):
    sys.exit('Unexpected r1 resources')
for script in scripts:
    if hashlib.sha256(script.read_bytes()).hexdigest() != '811b107bc7f39ee45dcedc1af1253054cee711097b093fc90976d46d8411638c':
        sys.exit('Unknown reporter')
    page = script.with_name('index.html')
    content, count = re.subn(rb'<script\b[^>]*src="quetta-sentry\.js"[^>]*>\s*</script>', b'', page.read_bytes())
    if count != 1:
        sys.exit('Unexpected editor entry point')
    page.write_bytes(content)
    script.unlink()
for file in res.rglob('*'):
    if file.name == 'quetta-sentry.js' or (file.suffix in {'.js', '.html'} and b'quetta-sentry.js' in file.read_bytes()):
        sys.exit('Reporter still present')
shutil.copyfile(repo / 'third-party/Node-LICENSE.txt', res / 'quetta-cloud/Node-LICENSE.txt')
subprocess.run([sys.executable, str(repo / 'brand/legal.py'), str(res)], check=True)
print('Prepared', arch, 'removed reporters', len(scripts))
