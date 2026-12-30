#!/bin/bash
# Repackage a signed app as a new version. The DMG name carries no version so each release replaces the last.
set -euo pipefail
cd "$(dirname "$0")/.."
arch=${1:?arm64 or x86_64}
base=${2:?absolute path to the signed base app}
out=${3:?new absolute output directory}
: "${VERSION:?new version, for example 9.6.11}"
: "${BUILD:?new build number, higher than the base app}"
: "${SIGN_ID:?Developer ID Application signing identity required}"
case "$arch" in arm64) build=mac_arm64;; x86_64) build=mac_64;; *) exit 2;; esac
codesign --verify --deep --strict "$base"
test "$(lipo -archs "$base/Contents/MacOS/ONLYOFFICE")" = "$arch"
test "$BUILD" -gt "$(plutil -extract CFBundleVersion raw "$base/Contents/Info.plist")"
mkdir "$out"
app="$out/Quetta Office.app"
dmg="$out/QuettaOffice-$arch.dmg"
ditto "$base" "$app"
t="$app/Contents"
work=${QUETTA_WORK:-$PWD/work}
src="$work/core/build/lib/$build/HWPFile.framework/Versions/A/HWPFile"
target="$t/Resources/converter/HWPFile.framework"
test "$(lipo -archs "$src")" = "$arch"
cp "$src" "$target/Versions/A/HWPFile"
codesign --force --timestamp --options runtime --sign "$SIGN_ID" "$target"
# Supply a rebuilt converter when the HWP writer changes.
if [[ -n "${QUETTA_X2T:-}" ]]; then
  test "$(lipo -archs "$QUETTA_X2T")" = "$arch"
  converter="$t/Resources/converter/x2t"
  cp "$QUETTA_X2T" "$converter"
  codesign --force --timestamp --options runtime --entitlements patches/mac/release.entitlements --sign "$SIGN_ID" "$converter"
fi
python3 brand/legal.py "$t/Resources"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$t/Info.plist"
plutil -replace CFBundleVersion -string "$BUILD" "$t/Info.plist"
codesign --force --timestamp --options runtime --entitlements patches/mac/release.entitlements --sign "$SIGN_ID" "$app"
codesign --verify --deep --strict "$app"
hdiutil create -quiet -volname "Quetta Office" -srcfolder "$app" -format UDZO "$dmg"
codesign --force --timestamp --sign "$SIGN_ID" "$dmg"
echo "DMG ready $arch $VERSION"
