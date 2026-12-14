#!/bin/bash
# AI 플러그인의 채팅(agent 모드)에 Quetta 브리지 도구를 넣는다. ai_quetta.sh 와 같은 방식.
#
#   ./patch-ai-plugin.sh --user-copy "<Quetta Office.app>"   앱 번들은 그대로 두고, 사용자 플러그인 폴더에
#                                                           고친 사본을 둔다(버전을 하나 올려 번들본을 대신한다).
#                                                           재서명이 필요 없다. 되돌리기: 그 폴더를 지운다.
#   ./patch-ai-plugin.sh "<Quetta Office.app>"               앱 번들 안의 플러그인을 직접 고친다. 서명 전에 돌린다.
#   ./patch-ai-plugin.sh "<AI 플러그인 폴더>"                  폴더를 직접 고친다.
#
# 여러 번 돌려도 결과가 같다. 고칠 자리를 정확히 한 곳씩 찾지 못하면 아무것도 쓰지 않고 멈춘다.
set -euo pipefail
GUID="{9DC93CDB-B576-4F0C-B55E-FCC9C48DD007}"
HERE="$(cd "$(dirname "$0")" && pwd)"
MODE="in-place"
if [ "${1:-}" = "--user-copy" ]; then MODE="user-copy"; shift; fi
TARGET="${1:?usage: patch-ai-plugin.sh [--user-copy] <Quetta Office.app | AI plugin folder>}"

if [ -d "$TARGET/Contents/Resources/editors/sdkjs-plugins/$GUID" ]; then
  PLUGIN="$TARGET/Contents/Resources/editors/sdkjs-plugins/$GUID"
else
  PLUGIN="$TARGET"
fi
[ -f "$PLUGIN/scripts/engine/register.js" ] && [ -f "$PLUGIN/config.json" ] || { echo "AI plugin not found: $PLUGIN" >&2; exit 1; }

if [ "$MODE" = "user-copy" ]; then
  DATA="${QUETTA_OFFICE_DATA_DIR:-$HOME/Library/Application Support/asc.onlyoffice.ONLYOFFICE/data}"
  [ -d "$DATA/sdkjs-plugins" ] || { echo "user plugin folder not found: $DATA/sdkjs-plugins" >&2; exit 1; }
  DEST="$DATA/sdkjs-plugins/$GUID"
  if [ -e "$DEST" ]; then
    # 플러그인 폴더 안에 두면 앱이 그것도 플러그인으로 읽으므로 밖으로 옮긴다.
    KEEP="$DATA/sdkjs-plugins-replaced/$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$KEEP"
    mv "$DEST" "$KEEP/"
    echo "moved the previous copy to $KEEP"
  fi
  cp -R "$PLUGIN" "$DEST"
  python3 "$HERE/patch_ai_plugin.py" "$DEST" "$HERE/quettaBridge.js" bump
  echo "Documents opened from now on use the patched AI plugin."
else
  python3 "$HERE/patch_ai_plugin.py" "$PLUGIN" "$HERE/quettaBridge.js"
fi
