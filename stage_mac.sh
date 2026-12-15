#!/bin/bash
# Use the app produced by the local Xcode build unless a base is supplied.
set -euo pipefail
ARCH="${1:?arm64 or x86_64}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HERE/work"
MB="$HERE/mcp-bridge"
BRAND="$HERE/brand"
ND="$ROOT/node"
mkdir -p "$ND"
case "$ARCH" in
  arm64)  BIN="$ROOT/macapp_build_arm/Build/Products/Release/ONLYOFFICE.app/Contents/MacOS/ONLYOFFICE"; NARCH=darwin-arm64 ;;
  x86_64) BIN="$ROOT/macapp_build/Build/Products/Release/ONLYOFFICE.app/Contents/MacOS/ONLYOFFICE";     NARCH=darwin-x64 ;;
  *) echo "arch?" >&2; exit 2 ;;
esac

BASE="${2:-${BIN%/Contents/MacOS/ONLYOFFICE}}"
[ -d "$BASE/Contents/Resources/editors" ] || { echo "Missing base editors" >&2; exit 1; }
# A legacy Intel bundle can carry an outbound error reporter.
python3 - "$BASE/Contents/Resources/editors" <<'PYTHON'
from pathlib import Path
import sys
for path in Path(sys.argv[1]).rglob('*'):
    if path.name == 'quetta-sentry.js' or (
        path.suffix.lower() == '.html' and b'quetta-sentry.js' in path.read_bytes()
    ):
        sys.exit('Legacy error reporter detected. Use a clean Xcode app.')
PYTHON
WORK="$(mktemp -d "$ROOT/stage-$ARCH.XXXXXX")"
APP="$WORK/Quetta Office.app"
ditto "$BASE" "$APP"
"$BRAND/apply_brand.sh" "$APP"
if [ -n "${QUETTA_AI_BASE:-}" ]; then "$HERE/ai_quetta.sh" "$APP"; fi
"$MB/install-cloud-providers.sh" "$APP"

[ "$(lipo -archs "$BIN")" = "$ARCH" ] || { echo "shell arch mismatch" >&2; exit 1; }
cp "$BIN" "$APP/Contents/MacOS/ONLYOFFICE"

# The converter in the 9.6.5 base predates the HWP writer fixes; x2t and HWPFile are the
# only core binaries they touch.
case "$ARCH" in arm64) CB=mac_arm64 ;; x86_64) CB=mac_64 ;; esac
CONV="$APP/Contents/Resources/converter"
[ "$(lipo -archs "$ROOT/core/build/bin/$CB/x2t")" = "$ARCH" ] || { echo "x2t arch mismatch" >&2; exit 1; }
cp "$ROOT/core/build/bin/$CB/x2t" "$CONV/x2t"
otool -l "$CONV/x2t" | grep -F "path @executable_path (" >/dev/null || install_name_tool -add_rpath @executable_path "$CONV/x2t"
rm -rf "$CONV/HWPFile.framework"
ditto "$ROOT/core/build/lib/$CB/HWPFile.framework" "$CONV/HWPFile.framework"

# The editor keeps the HWP paragraph properties (condense, line wrap, Hangul word wrap) only
# from sdkjs quetta/hwp-writer on; the 9.6.5 base carries the 2026-08-29 build. Only the four
# sdk-all.js differ from that build — the base also holds themes and images that deploy/ lacks,
# so the folder is not replaced wholesale (2026-12-10).
SDK="$ROOT/sdkjs/deploy/sdkjs"
for e in word cell slide visio; do
  cp "$SDK/$e/sdk-all.js" "$APP/Contents/Resources/editors/sdkjs/$e/sdk-all.js"
done
python3 "$HERE/releases/pdf_scroll.py" "$APP/Contents/Resources/editors/sdkjs/word/sdk-all.js"

L="$APP/Contents/Resources/ko-KR.lproj/Localizable.strings"
plutil -replace "Hangul Document (HWP)" -string "한글 문서 (HWP)" "$L"
plutil -replace "Hangul Document (HWPX)" -string "한글 문서 (HWPX)" "$L"

(cd "$ND"
 [ -f "node-v26.14.0-$NARCH.tar.gz" ] || curl -sSfLO "https://nodejs.org/dist/v26.14.0/node-v26.14.0-$NARCH.tar.gz"
 grep " node-v26.14.0-$NARCH.tar.gz\$" "$HERE/SHASUMS256.txt" | shasum -a 256 -c -
 tar xzf "node-v26.14.0-$NARCH.tar.gz" "node-v26.14.0-$NARCH/bin/node")
C="$APP/Contents/Resources/quetta-cloud"
mkdir -p "$C"
cp "$HERE/third-party/Node-LICENSE.txt" "$C/"
cp "$ND/node-v26.14.0-$NARCH/bin/node" "$C/node"; chmod 755 "$C/node"
ditto "$MB/server" "$C/server"; find "$C" -name .DS_Store -delete


PL="$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString 9.6.10-community" "$PL"
/usr/libexec/PlistBuddy -c "Set :LSMinimumSystemVersion 12.0" "$PL"
for key in SUEnableAutomaticChecks SUAllowsAutomaticUpdates; do
  plutil -replace "$key" -bool false "$PL"
done
if plutil -extract SUFeedURL raw "$PL" >/dev/null 2>&1; then plutil -remove SUFeedURL "$PL"; fi
# Re-seal the modified development bundle locally. No distribution identity is needed.
codesign --force --sign - "$CONV/HWPFile.framework"
codesign --force --sign - "$CONV/x2t"
codesign --force --sign - "$C/node"
codesign --force --sign - --preserve-metadata=entitlements "$APP"
codesign --verify --deep --strict "$APP"
echo "Local development app: $APP"
