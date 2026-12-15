"""Match the release build's Boost.Numeric enum definitions for Apple Clang."""
from pathlib import Path
import sys

if sys.argv[1:] not in (['mac_arm64'], ['mac_64']):
    sys.exit('Usage: python3 fix_mac_boost.py mac_arm64|mac_64')
base = Path(__file__).resolve().parent / 'work/core/Common/3dParty/boost/build' / sys.argv[1]
for prefix in ('int_float', 'sign', 'udt_builtin'):
    name = prefix + '_mixture_enum'
    header = base / 'include/boost/numeric/conversion' / (name + '.hpp')
    data = header.read_bytes()
    old = ('enum ' + name + '\n').encode()
    new = old[:-1] + b' : int\n'
    if new in data:
        continue
    if data.count(old) != 1:
        sys.exit('Unexpected Boost header: ' + str(header))
    header.write_bytes(data.replace(old, new))
