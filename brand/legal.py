"""Add visible attribution and an offline copy of the license to the start page."""
from html import escape
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
res = Path(sys.argv[1])
page = res / "login" / "index.html"
text = page.read_text(encoding="utf-8")
license_text = (root / "LICENSE").read_text(encoding="utf-8")
notice = (root / "NOTICE.md").read_text(encoding="utf-8")
marker = "<!-- quetta-legal -->"
if text.count(marker) == 2:
    start, _, end = text.split(marker)
    text = start + end
if marker in text or "</body>" not in text:
    sys.exit("Unexpected start page layout")
dest = res / "license"
dest.mkdir(exist_ok=True)
for name, content in [("LICENSE", license_text), ("NOTICE.md", notice)]:
    (dest / name).write_text(content, encoding="utf-8")
block = f'''{marker}<details style="position:fixed;right:8px;bottom:6px;z-index:9999;
background:white;color:#172033;font:13px/1.5 sans-serif;padding:6px 10px;
max-height:70vh;max-width:80vw;overflow:auto;border:1px solid #bbb">
<summary style="cursor:pointer">ONLYOFFICE 기반 수정판 · 라이선스 / Legal notices</summary>
<pre style="white-space:pre-wrap;overflow-wrap:anywhere">{escape(notice)}
{escape(license_text)}</pre></details>{marker}'''
pos = text.rindex("</body>")
page.write_text(text[:pos] + block + text[pos:], encoding="utf-8")
