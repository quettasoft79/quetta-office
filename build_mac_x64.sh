#!/bin/bash
# 2026-12-10: HWP 저장 형식표 + 클라우드 서비스 기동을 넣은 셸 재빌드 (x86_64)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)/work"
LOG="$ROOT/build_mac_x64.log"
exec > "$LOG" 2>&1
cd "$ROOT/desktop-apps/macos"
echo "===== XCODEBUILD $(date) ====="
xcodebuild -project ONLYOFFICE.xcodeproj -scheme ONLYOFFICE-x86_64 -configuration Release \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="-" CODE_SIGNING_REQUIRED=YES CODE_SIGNING_ALLOWED=YES \
  MACOSX_DEPLOYMENT_TARGET=12.0 \
  -derivedDataPath "$ROOT"/macapp_build
echo "XCODEBUILD_EXIT=$? $(date)"
