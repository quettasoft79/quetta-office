"""Inject recent-folders-remove.js into the start page (login/index.html), idempotently."""
import sys
from pathlib import Path

MARK = "<!-- quetta-recent-folders-remove -->"
res = Path(sys.argv[1])
idx = res / "login" / "index.html"
js = (Path(__file__).parent / "recent-folders-remove.js").read_text(encoding="utf-8")
s = idx.read_text(encoding="utf-8")
start = s.find(MARK)
if start >= 0:
    end = s.find(MARK, start + len(MARK)) + len(MARK)
    s = s[:start] + s[end:]
block = MARK + "<script>" + js + "</script>" + MARK
pos = s.rfind("</body>")
if pos < 0:
    sys.exit("index.html has no </body>")
s = s[:pos] + block + s[pos:]
idx.write_text(s, encoding="utf-8")
print("recent-folders patch injected")
