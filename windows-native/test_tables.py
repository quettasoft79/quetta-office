"""Run against a staged Windows converter. Requires python-docx; uses synthetic documents only."""
from pathlib import Path
import argparse
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from docx import Document

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'

def compare(converter, work, kind):
    source = work / (kind + '.docx')
    doc = Document()
    for i in range(2):
        if i == 1:
            if kind == 'blank':
                doc.add_paragraph()
            if kind == 'text':
                doc.add_paragraph('intentional separator')
        table = doc.add_table(rows=1, cols=2)
        table.style = 'Table Grid'
        table.cell(0, 0).text = 'Table ' + str(i + 1)
        table.cell(0, 1).text = 'Second cell'
    doc.save(source)
    for n in range(2):
        hwp = work / f'{kind}-{n}.hwp'
        dest = hwp.with_suffix('.docx')
        for a,b in [(source,hwp),(hwp,dest)]:
            subprocess.run([str(converter),str(a),str(b)],cwd=converter.parent,check=True,timeout=60)
        with zipfile.ZipFile(dest) as package:
            body = ET.fromstring(package.read('word/document.xml')).find(W+'body')
        tables = body.findall(W + 'tbl')
        assert len(tables) == 2, (kind, n, 'table count',len(tables))
        for i,t in enumerate(tables):
            assert 'Table '+str(i+1) in ''.join(t.itertext())
        paragraphs = list(body)[list(body).index(tables[0])+1:list(body).index(tables[1])]
        assert len(paragraphs) == (0 if kind == 'adjacent' else 1), (kind, n, len(paragraphs))
        if paragraphs:
            assert paragraphs[0].tag == W+'p'
            assert ''.join(paragraphs[0].itertext()).strip() == ('intentional separator' if kind == 'text' else '')
        source = dest
    print(kind, 'passed two HWP round trips')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('converter', type=Path)
    opts = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        for case in ('adjacent','blank','text'):
            compare(opts.converter.resolve(),Path(temp),case)
