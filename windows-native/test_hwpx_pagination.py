"""Compare two Windows x2t builds on a private HWPX fixture. Requires PyMuPDF."""
import argparse
from collections import Counter
from pathlib import Path
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile

import pymupdf


def convert(exe, src, dst, fonts):
    task = ET.Element('TaskQueueDataConvert')
    for key, value in [('m_sFileFrom', src), ('m_sFileTo', dst),
                       ('m_sFontDir', fonts), ('m_sAllFontsPath', fonts / 'AllFonts.js'),
                       ('m_nFormatTo', 513 if dst.suffix == '.pdf' else 65),
                       ('m_bIsNoBase64', 'true')]:
        ET.SubElement(task, key).text = str(value)
    xml = dst.with_suffix(dst.suffix + '.xml')
    ET.ElementTree(task).write(xml, encoding='utf-8', xml_declaration=True)
    subprocess.run([str(exe), str(xml)], cwd=exe.parent, check=True, timeout=180)


def measure(exe, src, fonts, work):
    work.mkdir()
    for ext in ('pdf', 'docx'):
        convert(exe, src, work / ('direct.' + ext), fonts)
    with zipfile.ZipFile(work / 'direct.docx') as package:
        body = ET.fromstring(package.read('word/document.xml'))
    objects = tuple(len(body.findall('.//{*}' + tag)) for tag in ('tbl', 'drawing'))
    convert(exe, work / 'direct.docx', work / 'via.pdf', fonts)
    with pymupdf.open(work / 'direct.pdf') as direct, pymupdf.open(work / 'via.pdf') as via:
        assert len(direct) == len(via) > 0
        chars = Counter()
        images = 0
        for i, (p, q) in enumerate(zip(direct, via), 1):
            assert p.get_pixmap().digest == q.get_pixmap().digest, ('render mismatch', i)
            text = ''.join(p.get_text().split())
            pics = p.get_image_info()
            assert text or pics or p.get_drawings(), ('empty page', i)
            images += len(pics)
            chars.update(text)
        print(work.name, len(direct), 'pages', objects, 'tables/drawings', images, 'images')
        return len(direct), objects, images, chars


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('original', 'candidate', 'hwpx', 'fonts'):
        parser.add_argument(arg, type=Path)
    parser.add_argument('--pages', type=int, required=True)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        before, after = (measure(exe.resolve(), args.hwpx.resolve(), args.fonts.resolve(),
                                 Path(tmp) / label) for exe, label in
                         [(args.original, 'original'), (args.candidate, 'candidate')])
        assert after[0] == args.pages, 'unexpected page count'
        assert after[1:] == before[1:], 'object or character counts changed'
