#!/bin/bash
# Copies the MinIO / SharePoint start-page cloud entries into a Quetta Office app bundle.
# The bundle must be re-signed afterwards (macOS); that is the caller's job.
set -euo pipefail
APP="${1:?usage: install-cloud-providers.sh <Quetta Office.app or install dir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ -d "$APP/Contents/Resources/providers" ]; then DEST="$APP/Contents/Resources/providers"; else DEST="$APP/providers"; fi
[ -d "$DEST" ] || { echo "no providers folder under $APP" >&2; exit 1; }
for p in minio sharepoint; do
  rm -rf "$DEST/$p"
  cp -R "$HERE/cloud-providers/$p" "$DEST/$p"
done
echo "cloud providers installed into $DEST"
