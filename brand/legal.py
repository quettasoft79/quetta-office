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
help_text = (root / "HWP-HELP.txt").read_text(encoding="utf-8")
hwp_notice = "본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다."
if hwp_notice not in notice or hwp_notice not in help_text:
    sys.exit("Missing Hancom HWP notice")
marker = "<!-- quetta-legal -->"
if text.count(marker) == 2:
    start, _, end = text.split(marker)
    text = start + end
if marker in text or "</body>" not in text:
    sys.exit("Unexpected start page layout")
dest = res / "license"
dest.mkdir(exist_ok=True)
for name, content in [("LICENSE", license_text), ("NOTICE.md", notice), ("HWP-HELP.txt", help_text)]:
    (dest / name).write_text(content, encoding="utf-8")
# Insert a normal sidebar row so the control never covers a document or date.
button = (root / 'brand/legal-button.html').read_text(encoding='utf-8').strip()
anchor = '<li class="menu-item devider"></li>'
if text.count(anchor) != 1:
    sys.exit('Missing or ambiguous sidebar anchor')
if button not in text:
    text = text.replace(anchor, anchor + button)
if text.count('id="qo-help-button"') != 1:
    sys.exit('Duplicate help button')
panel = (root / 'brand/legal-panel.html').read_text(encoding='utf-8')
block = marker + panel.replace('@HELP@', escape(help_text)).replace(
    '@NOTICE@', escape(notice)).replace('@LICENSE@', escape(license_text)) + marker
pos = text.rindex("</body>")
page.write_text(text[:pos] + block + text[pos:], encoding="utf-8")

# Add the notice to the document editor's existing offline help in every locale.
docs = res / "editors/web-apps/apps/documenteditor/main/resources/help"
for path in docs.glob("*/UsageInstructions/SavePrintDownload.htm"):
    data = path.read_bytes()
    if hwp_notice.encode() in data:
        continue
    end = data.rfind(b"</body>")
    if end < 0:
        sys.exit(f"Unexpected help page layout: {path}")
    note = f'<p lang="ko">Quetta Soft · {escape(hwp_notice)}</p>'
    path.write_bytes(data[:end] + note.encode() + data[end:])
