"""Compare pre/post-fix HWP writer outputs from the same input with multi-paragraph cells.

uv run --with olefile python tests/check_hwp_cell_reflow.py before.hwp after.hwp
"""
import argparse
import struct
import zlib
from pathlib import Path

import olefile


def records(data):
    offset = 0
    while offset < len(data):
        header, = struct.unpack_from("<I", data, offset)
        offset += 4
        size = header >> 20
        if size == 4095:
            size, = struct.unpack_from("<I", data, offset)
            offset += 4
        if offset + size > len(data):
            raise ValueError("truncated HWP record")
        yield header & 1023, (header >> 10) & 1023, data[offset:offset + size]
        offset += size


def read(path):
    with olefile.OleFileIO(path) as doc:
        compressed = doc.openstream("FileHeader").read()[36] & 1

        def stream(name):
            data = doc.openstream(name).read()
            return zlib.decompress(data, -15) if compressed else data

        return stream("DocInfo"), list(records(stream("BodyText/Section0")))


def check(before, after):
    info, original = read(before)
    new_info, actual = read(after)
    if info != new_info:
        raise ValueError("DocInfo changed")
    expected = []
    cells = {}
    removed = 0
    omit_level = None
    for tag, level, data in original:
        # This writer emits a 46-byte LIST_HEADER for a table cell.
        cells = {depth: count for depth, count in cells.items() if depth <= level}
        if tag == 72 and len(data) == 46:
            cells[level + 1] = struct.unpack_from("<H", data)[0]
        if tag == 66:
            if omit_level is not None:
                raise ValueError("baseline lacks the expected line record")
            count, mask = struct.unpack_from("<II", data)
            if cells.get(level, 0) > 1 and not mask and (count & 0x7fffffff) > 1:
                if data[16:18] != b"\x01\x00":
                    raise ValueError("expected a one-line baseline")
                data = data[:16] + b"\0\0" + data[18:]
                omit_level = level + 1
        if tag == 69 and level == omit_level:
            if len(data) != 36:
                raise ValueError("unexpected segment size")
            removed += 1
            omit_level = None
            continue
        expected.append((tag, level, data))
    if not removed or omit_level is not None or expected != actual:
        raise ValueError("unexpected changes or missing cell coverage in Section0")
    print(f"{after.name}: {removed} line records omitted, all other records match")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    args = parser.parse_args()
    check(args.before, args.after)
