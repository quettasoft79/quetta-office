#!/bin/bash
# AI 플러그인에 Quetta(사용자 지정 서버) 프로바이더를 넣는다. ai_quetta.ps1 의 맥판.
# 사용: ./ai_quetta.sh "<Quetta Office.app 경로>"   — 앱 번들을 직접 고치므로 서명 전에 돌린다.
# 키는 넣지 않는다. 사용자가 AI 설정에서 자기 키를 넣는다.
set -euo pipefail
APP="${1:?usage: ai_quetta.sh <Quetta Office.app>}"
DIR="$APP/Contents/Resources/editors/sdkjs-plugins/{9DC93CDB-B576-4F0C-B55E-FCC9C48DD007}/scripts/engine/providers"
[ -f "$DIR/internal/ollama.js" ] || { echo "AI plugin not found: $DIR" >&2; exit 1; }

# ollama.js 를 바탕으로 만든다(AGPL 헤더 유지). 주소 끝의 /v1 은 엔진이 붙인다.
python3 - "$DIR/internal" <<'PYCODE'
import json, os, pathlib, sys
from urllib.parse import urlsplit
root = pathlib.Path(sys.argv[1])
url = os.environ["QUETTA_AI_BASE"].rstrip("/")
parts = urlsplit(url)
if parts.scheme != "https" or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
    sys.exit("Set QUETTA_AI_BASE to an HTTPS endpoint without credentials, query or fragment")
src = (root/"ollama.js").read_text(encoding="utf-8")
before = 'super("Ollama", "http://localhost:11434", "", "v1");'
if src.count(before) != 1:
    sys.exit("Unexpected AI provider source")
(root/"quetta.js").write_text(src.replace(before,'super("Quetta", '+json.dumps(url)+', "", "v1");'),encoding="utf-8")
PYCODE

# config.json 맨 앞에 quetta 를 넣는다(이미 있으면 그대로)
python3 - "$DIR/config.json" <<'PY'
import json, sys
p = sys.argv[1]
lst = json.loads(open(p, encoding="utf-8").read())
if "quetta" not in lst:
    lst.insert(0, "quetta")
open(p, "w", encoding="utf-8").write(json.dumps(lst, indent="\t") + "\n")
print("providers:", ", ".join(lst[:3]), "...")
PY
echo "AI quetta provider: OK"
