#!/bin/bash
# Package a copy of the signed r1 app. Use your own signing identity and notary profile.
set -euo pipefail
cd "$(dirname "$0")/.."
arch=${1:?arm64 or x86_64}
src=${2:?absolute path to the original r1 app}
out=${3:?absolute path to a new output directory}
: "${SIGN_ID:?Developer ID Application identity required}"
: "${NOTARY_PROFILE:?notarytool keychain profile required}"
case "$arch" in arm64|x86_64) ;; *) exit 2 ;; esac
test "$(lipo -archs "$src/Contents/MacOS/ONLYOFFICE")" = "$arch"
codesign --verify --deep --strict "$src"
mkdir "$out"
app="$out/Quetta Office.app"
dmg="$out/QuettaOffice-9.6.7-$arch-r2.dmg"
ditto "$src" "$app"
python3 releases/prepare_mac_r2.py "$app" "$arch"
codesign --force --timestamp --options runtime --entitlements patches/mac/release.entitlements --sign "$SIGN_ID" "$app"
codesign --verify --deep --strict "$app"
hdiutil create -quiet -volname "Quetta Office" -srcfolder "$app" -format UDZO "$dmg"
codesign --force --timestamp --sign "$SIGN_ID" "$dmg"
xcrun notarytool submit "$dmg" --keychain-profile "$NOTARY_PROFILE" --wait --timeout 45m --output-format json > "$out/notary.json"
grep -q Accepted "$out/notary.json"
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
spctl -a -vv -t open --context context:primary-signature "$dmg"
shasum -a 256 "$dmg"
