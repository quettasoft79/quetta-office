"""Rename ONLYOFFICE -> Quetta Office in localized .strings values and the start page l10n.

Keys of Localizable.strings are lookup keys used by the binary, so only values change.
(2026-12-10) The storyboard fix alone did not show: every *.lproj/Main.strings overrides it.
"""
import plistlib
import re
import subprocess
import sys
from pathlib import Path

res = Path(sys.argv[1])


def rename(s):
    return s.replace("ONLYOFFICE Desktop Editors", "Quetta Office").replace("ONLYOFFICE", "Quetta Office")


changed = 0
for f in sorted(res.glob("*.lproj/*.strings")):
    raw = subprocess.run(["plutil", "-convert", "xml1", "-o", "-", str(f)], capture_output=True, check=True).stdout
    d = plistlib.loads(raw)
    nd = {k: rename(v) if isinstance(v, str) else v for k, v in d.items()}
    if nd != d:
        f.write_bytes(plistlib.dumps(nd, fmt=plistlib.FMT_XML))
        changed += 1
print("strings files changed:", changed)

# (2026-12-10) These start-page strings name ONLYOFFICE's own cloud service and their links
# still go to ONLYOFFICE; the user chose to keep the original name there.
CLOUD_KEYS = {"welDescr", "btnCreatePortal", "portalEmptyAdv1", "linkCreatePortal",
              "loginNoteAssignPhone", "emptySlide3Text"}
idx = res / "login" / "index.html"
s = idx.read_text(encoding="utf-8")
count = {"renamed": 0, "kept": 0}


def l10n_pair(m):
    key, value = m.group(1), m.group(2)
    if "ONLYOFFICE" not in value:
        return m.group(0)
    if key in CLOUD_KEYS:
        count["kept"] += 1
        return m.group(0)
    count["renamed"] += 1
    return key + ':"' + rename(value) + '"'


s = re.sub(r'(\w+):"((?:[^"\\]|\\.)*)"', l10n_pair, s)
idx.write_text(s, encoding="utf-8")
print("index.html l10n values renamed:", count["renamed"], "kept (ONLYOFFICE cloud):", count["kept"],
      "left ONLYOFFICE total:", s.count("ONLYOFFICE"))
