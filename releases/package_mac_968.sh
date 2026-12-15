#!/bin/bash
# Refresh the two native frameworks and the desktop PDF viewer on signed 9.6.7 r2.
set -euo pipefail
cd "$(dirname "$0")/.."
arch=${1:?arm64 or x86_64}
base=${2:?absolute path to the signed r2 app}
out=${3:?new absolute output directory}
: "${SIGN_ID:?Developer ID Application signing identity required}"
work=${QUETTA_WORK:-$PWD/work}
case "$arch" in arm64) build=mac_arm64;; x86_64) build=mac_64;; *) exit 2;; esac
codesign --verify --strict --deep "$base"
test "$(lipo -archs "$base/Contents/MacOS/ONLYOFFICE")" = "$arch"
test "$(plutil -extract CFBundleShortVersionString raw "$base/Contents/Info.plist")" = "9.6.7"
mkdir "$out"
app="$out/Quetta Office.app"
dmg="$out/QuettaOffice-9.6.8-$arch.dmg"
ditto "$base" "$app"
t="$app/Contents"
for item in Frameworks/ascdocumentscore Resources/converter/HWPFile; do
  name=${item##*/}
  src="$work/core/build/lib/$build/$name.framework/Versions/A/$name"
  dest="$t/$item.framework"
  test "$(lipo -archs "$src")" = "$arch"
  cp "$src" "$dest/Versions/A/$name"
  if [[ $name == ascdocumentscore ]]; then
    cef="Chromium Embedded Framework.framework/Chromium Embedded Framework"
    install_name_tool -change "@executable_path/../Frameworks/$cef" "@rpath/$cef" "$dest/Versions/A/$name"
    otool -L "$dest/Versions/A/$name" | grep -F "@rpath/$cef"
  fi
  codesign --force --timestamp --options runtime --sign "$SIGN_ID" "$dest"
done
QUETTA_ASSETS_ONLY=1 ./brand/apply_brand.sh "$app"
python3 brand/legal.py "$t/Resources"
sdk="$t/Resources/editors/sdkjs/word/sdk-all.js"
python3 releases/pdf_scroll.py "$sdk"
node --check "$sdk"
python3 releases/check_pdf_scroll.py "$sdk"
plutil -replace CFBundleShortVersionString -string 9.6.8 "$t/Info.plist"
plutil -replace CFBundleVersion -string 549 "$t/Info.plist"
codesign --force --timestamp --options runtime --entitlements patches/mac/release.entitlements --sign "$SIGN_ID" "$app"
codesign --verify --deep --strict "$app"
echo "Signed $arch"
hdiutil create -quiet -volname "Quetta Office" -srcfolder "$app" -format UDZO "$dmg"
codesign --force --timestamp --sign "$SIGN_ID" "$dmg"
echo "DMG ready $arch"
