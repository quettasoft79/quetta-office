#!/bin/bash
# Resource-only update on top of the signed 9.6.8 app.
set -euo pipefail
cd "$(dirname "$0")/.."
arch=${1:?arm64 or x86_64}
base=${2:?absolute path to signed 9.6.8 app}
out=${3:?new absolute output directory}
: "${SIGN_ID:?Developer ID Application signing identity required}"
case "$arch" in arm64|x86_64) ;; *) exit 2;; esac
codesign --verify --deep --strict "$base"
test "$(lipo -archs "$base/Contents/MacOS/ONLYOFFICE")" = "$arch"
test "$(plutil -extract CFBundleShortVersionString raw "$base/Contents/Info.plist")" = 9.6.8
mkdir "$out"
app="$out/Quetta Office.app"
dmg="$out/QuettaOffice-9.6.9-$arch.dmg"
ditto "$base" "$app"
t="$app/Contents"
QUETTA_ASSETS_ONLY=1 ./brand/apply_brand.sh "$app"
python3 brand/patch_recent_folders.py "$t/Resources"
python3 brand/legal.py "$t/Resources"
plutil -replace CFBundleShortVersionString -string 9.6.9 "$t/Info.plist"
plutil -replace CFBundleVersion -string 550 "$t/Info.plist"
codesign --force --timestamp --options runtime --entitlements patches/mac/release.entitlements --sign "$SIGN_ID" "$app"
codesign --verify --deep --strict "$app"
echo "Signed $arch"
hdiutil create -quiet -volname "Quetta Office" -srcfolder "$app" -format UDZO "$dmg"
codesign --force --timestamp --sign "$SIGN_ID" "$dmg"
echo "DMG ready $arch"
