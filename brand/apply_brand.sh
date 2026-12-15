#!/bin/bash
# Quetta Office branding for a staged macOS app: app icon (Assets.car / AppIcon.icns),
# localized strings and start page. Re-signing is the caller's job.
set -euo pipefail
APP="$1"
HERE="$(cd "$(dirname "$0")" && pwd)"
XC_SRC="${QUETTA_WORK:-$HERE/../work}/desktop-apps/macos/ONLYOFFICE/Images.xcassets"
RES="$APP/Contents/Resources"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

python3 "$HERE/make_brand_images.py" "$WORK/img"
cp -R "$XC_SRC" "$WORK/Images.xcassets"
# Identify the fork in the tab and retain the original artwork in legal notices.
T="$WORK/Images.xcassets/Tabs"
cp "$WORK/img/logo.png" "$WORK/img/logo_2x.png" "$T/logo-tab-dark.imageset/"
cp "$WORK/img/logo_white.png" "$WORK/img/logo_white_2x.png" "$T/logo-tab-light.imageset/"
mkdir -p "$RES/license"
cp "$XC_SRC/Tabs/logo-tab-dark.imageset/logo_2x.png" "$RES/license/onlyoffice.png"
cp "$XC_SRC/Tabs/logo-tab-light.imageset/logo_white_2x.png" "$RES/license/onlyoffice-white.png"
I="$WORK/img/AppIcon.iconset"; AI="$WORK/Images.xcassets/AppIcon.appiconset"
cp "$I/icon_16x16.png" "$AI/16x16.png";        cp "$I/icon_16x16@2x.png" "$AI/32x32.png"
cp "$I/icon_32x32.png" "$AI/32x32-1.png";      cp "$I/icon_32x32@2x.png" "$AI/64x64.png"
cp "$I/icon_128x128.png" "$AI/128x128.png";    cp "$I/icon_128x128@2x.png" "$AI/256x256.png"
cp "$I/icon_256x256.png" "$AI/256x256-1.png";  cp "$I/icon_256x256@2x.png" "$AI/512x512.png"
cp "$I/icon_512x512.png" "$AI/512x512-1.png";  cp "$I/icon_512x512@2x.png" "$AI/1024x1024.png"

mkdir -p "$WORK/car"
xcrun actool "$WORK/Images.xcassets" --compile "$WORK/car" --platform macosx \
  --minimum-deployment-target 11.0 --app-icon AppIcon \
  --output-partial-info-plist "$WORK/partial.plist" --errors --warnings >"$WORK/actool.log"
names() { xcrun assetutil --info "$1" | python3 -c "import json,sys;print('\n'.join(sorted(set(x.get('Name','') for x in json.load(sys.stdin) if not x.get('Name','').startswith('ZZZZ')))))"; }
if ! diff <(names "$RES/Assets.car") <(names "$WORK/car/Assets.car"); then
  echo "asset name set differs from the installed Assets.car; aborting" >&2; exit 1
fi
cp "$WORK/car/Assets.car" "$RES/Assets.car"
iconutil -c icns -o "$RES/AppIcon.icns" "$I"
if [[ "${QUETTA_ASSETS_ONLY:-0}" == 1 ]]; then exit 0; fi
python3 "$HERE/rename_strings.py" "$RES"
python3 "$HERE/patch_recent_folders.py" "$RES"
echo "brand applied to $APP"

python3 "$HERE/legal.py" "$RES"
