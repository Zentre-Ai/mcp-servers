import io
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
import zipfile
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
WORKER = Path(os.environ.get('READER_FIXTURE', ROOT / 'build/parser'))
sys.path[:0] = [str(WORKER), str(WORKER/'lib')]
import worker
import word
from pypdf import PdfWriter
from pypdf.generic import NullObject, IndirectObject, ArrayObject, DictionaryObject, NameObject, DecodedStreamObject, NumberObject

NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'


def package(text='<w:p><w:r><w:t>OK</w:t></w:r></w:p>', extra=(), mime=MIME, dtd='', main='word/document.xml', target=None, mode='Internal'):
    f = io.BytesIO()
    with zipfile.ZipFile(f, 'w') as z:
        z.writestr('_rels/.rels',f'<Relationships><Relationship Type="http://example/officeDocument" TargetMode="{mode}" Target="{target or main}"/></Relationships>')
        z.writestr('[Content_Types].xml', f'{dtd}<Types><Override PartName="/{main}" ContentType="{mime}"/></Types>')
        z.writestr(main, f'<w:document xmlns:w="{NS}" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:body>{text}</w:body></w:document>')
        for name in extra:
            z.writestr(name,b'')
    return f.getvalue()


def pdf(action=None, page_action=None, pages=('Read',), padding=0, attachment=False, annotations=None, named=False, null_names=False):
    writer = PdfWriter()
    root = writer.root_object
    if named: root[NameObject('/Names')] = DictionaryObject({NameObject('/JavaScript'): DictionaryObject()})
    if null_names: root[NameObject('/Names')] = NullObject()
    if action:
        root[NameObject('/OpenAction')] = action
    if attachment:
        writer.add_attachment('note.txt', b'omitted')
        root[NameObject('/AcroForm')] = DictionaryObject()
    for index, value in enumerate(pages):
        page = writer.add_blank_page(width=500,height=500)
        if annotations is not None: page[NameObject('/Annots')] = annotations
        if page_action:
            page[NameObject('/AA')] = DictionaryObject({NameObject('/O'):page_action})
        if value:
            font = DictionaryObject({NameObject(k):NameObject(v) for k,v in [('/Type','/Font'),('/Subtype','/Type1'),('/BaseFont','/Helvetica')]})
            page[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'):DictionaryObject({NameObject('/F1'):font})})
            stream = DecodedStreamObject()
            stream.set_data(b' '*padding + f'BT /F1 12 Tf 40 120 Td ({value}) Tj ET'.encode())
            page[NameObject('/Contents')] = stream.flate_encode()
    f = io.BytesIO()
    writer.write(f)
    return f.getvalue()


def run_child(data, kind='docx'):
    result = subprocess.run([sys.executable,'-I','-B','-S',str(WORKER/'worker.py'),kind,'0'],input=data,capture_output=True,timeout=6,env={})
    return json.loads(result.stdout)


class Checks(unittest.TestCase):
    def test_equation_boundaries(self):
        def term(tag, text):
            return f'<m:{tag}><m:r><m:t>{text}</m:t></m:r></m:{tag}>'
        half = '<m:f>' + term('num', '1') + term('den', '2') + '</m:f>'
        power = '<m:sSup>' + term('e', '10') + term('sup', '6') + '</m:sSup>'
        cases = [('<w:r><w:t>3</w:t></w:r>', half, '<w:r><w:t> hours</w:t></w:r>'),
                 ('', half + power, ''), ('', power, '<w:r><w:t>2</w:t></w:r>'),
                 ('', half.replace('>1<', '>1+2<').replace('>2<', '>3<'), ''),
                 ('', power.replace('>10<', '>x+y<').replace('>6<', '>a b<'), '')]
        body = ''.join(f'<w:p>{a}<m:oMath>{b}</m:oMath>{c}</w:p>' for a,b,c in cases)
        self.assertEqual(run_child(package(body))['text'], '3 1/2 hours\n1/2 10^6\n10^6 2\n(1+2)/3\n(x+y)^(a b)')

    def test_word_layout_values(self):
        for position in ('-1', '6pt', ''):
            with self.subTest(position=position):
                body=f'<w:p><w:r><w:rPr><w:position w:val="{position}"/></w:rPr><w:t>Invoice total 500</w:t></w:r></w:p>'
                self.assertEqual(run_child(package(body))['text'], 'Invoice total 500')
        body='<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val=""/></w:tcPr><w:p><w:r><w:t>7</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
        self.assertEqual(run_child(package(body))['text'], '7')

    def test_pdf_layout_values(self):
        cases = [('12) Tj 12 0.0001 Td (34', '1234'),
                 (') Tj 0 1 -1 0 40 120 Tm (1) Tj 6 0 Td (2) Tj 6 0 Td (3','123'),
                 (') Tj 0.01 Ts (Invoice total', 'Invoice total'),
                 (') Tj 2 Ts (Invoice total', 'Invoice total'),
                 (') Tj 0 1 -1 0 40 120 Tm (1) Tj 6 4 Td (2','1[shift]2'),
                 (') Tj (bad) Ts (Invoice total', 'Invoice total')]
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(run_child(pdf(pages=(value,)), 'pdf')['text'], '[Page 1]\n' + expected)

    def test_policy(self):
        for event in ('os.chmod','os.symlink','os.kill'):
            with self.subTest(event=event): self.hook(event)

    def limit(self, name, expected):
        code = '''import sys,resource
sys.path.insert(0,sys.argv[1])
import worker
worker.restrict()
print(resource.getrlimit(getattr(resource,sys.argv[2])))'''
        out = subprocess.check_output([sys.executable,'-I','-B','-S','-c',code,str(WORKER),name],env={},timeout=5)
        self.assertEqual(out.decode().strip(), str((expected, expected)))

    def test_process_limit(self): self.limit('RLIMIT_NPROC',0)
    def test_cpu_limit(self): self.limit('RLIMIT_CPU',5)
    def test_external_main(self): self.refusal(package(mode='External'))
    def test_relative_main(self): self.assertEqual(run_child(package(target='./word/document.xml'))['text'],'OK')
    def test_named_script(self): self.refusal(pdf(named=True),kind='pdf')
    def test_annotation_script(self):
        action = DictionaryObject({NameObject('/S'): NameObject('/JavaScript')})
        self.refusal(pdf(annotations=ArrayObject([DictionaryObject({NameObject('/A'):action})])),kind='pdf')

    def test_optional_pdf_objects(self):
        for options in (dict(annotations=NullObject()),dict(annotations=ArrayObject([NullObject()])),
                        dict(annotations=ArrayObject([IndirectObject(999,0,None)])),
                        dict(annotations=IndirectObject(999,0,None)),dict(null_names=True)):
            with self.subTest(options=options):
                result = run_child(pdf(**options),'pdf')
                self.assertIn('Read',result['text'])
                self.assertIn('invalid',str(result['notes']))

    def test_shifted_pdf_digits(self):
        for op in ('5 Ts','-5 Ts','12 4 Td','1 0 0 1 52 124 Tm'):
            with self.subTest(op=op):
                result=run_child(pdf(pages=(f'10) Tj {op} (6',)),'pdf')
                mark = {'5 Ts': '^', '-5 Ts': '_'}.get(op, '[shift]')
                self.assertIn(f'10{mark}6',result['text'])

    def test_word_numbers(self):
        for fmt, mark in [('superscript','^'),('subscript','_')]:
            body=f'<w:r><w:t>10</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="{fmt}"/></w:rPr><w:t>6</w:t></w:r><w:r><w:t> units</w:t></w:r>'
            self.assertEqual(run_child(package(f'<w:p>{body}</w:p>'))['text'],f'10{mark}6 units')

    def test_split_power(self):
        power = '<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>1</w:t></w:r>'
        body = f'<w:p><w:r><w:t>10</w:t></w:r>{power}{power}<w:r><w:t>2</w:t></w:r></w:p>'
        self.assertEqual(run_child(package(body))['text'], '10^11 2')

    def test_equations(self):
        for tag, part, mark in [('f','den','/'),('sSup','sup','^'),('sSub','sub','_')]:
            first = 'num' if tag == 'f' else 'e'
            body=f'<m:{tag}><m:{first}><m:r><m:t>1</m:t></m:r></m:{first}><m:{part}><m:r><m:t>2</m:t></m:r></m:{part}></m:{tag}>'
            with self.subTest(tag=tag):
                self.assertEqual(run_child(package(f'<w:p><m:oMath>{body}</m:oMath></w:p>'))['text'],f'1{mark}2')

    def test_visible_runs(self):
        body='''<w:p><w:r><w:rPr><w:rPrChange><w:rPr><w:vanish/></w:rPr></w:rPrChange></w:rPr><w:t>now</w:t></w:r>
        <w:r><w:txbxContent><w:p><w:pPr><w:rPr><w:vanish/></w:rPr></w:pPr><w:r><w:t>box</w:t></w:r></w:p></w:txbxContent></w:r></w:p>'''
        self.assertEqual(run_child(package(body))['text'],'now\nbox')

    def test_numbering_off(self):
        body='<w:p><w:pPr><w:numPr><w:numId w:val="0"/></w:numPr></w:pPr><w:r><w:t>7</w:t></w:r></w:p>'
        self.assertEqual(run_child(package(body))['text'],'7')

    def test_merged_heading(self):
        body='''<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>Name</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Total</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc>
        <w:tc><w:p><w:r><w:t>7</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'''
        result=run_child(package(body))
        self.assertEqual(result['text'],'Name\t\tTotal\n\t\t7')
        self.assertIn('merged',str(result['notes']))

    def refusal(self, data, code='unsafe_file', kind='docx'):
        self.assertEqual(run_child(data,kind).get('code'),code)

    def hook(self,event):
        code = """import sys,os
sys.path.insert(0,sys.argv[1])
import worker
worker.restrict()
try:
    if sys.argv[2]=='open': sys.audit('open','/outside-fixture','r',os.O_RDONLY)
    else: sys.audit(sys.argv[2],'/outside-fixture')
except worker.Refuse: os._exit(0)
os._exit(1)"""
        r=subprocess.run([sys.executable,'-I','-B','-S','-c',code,str(WORKER),event],capture_output=True,env={},timeout=5)
        self.assertEqual(r.returncode,0,event)

    def test_file_hook(self): self.hook('open')
    def test_network_hook(self): self.hook('socket.connect')
    def test_implementation_hooks(self):
        for event in ('os.fork','os.posix_spawn','os.mkdir','os.listdir'):
            self.hook(event)

    def test_zip_encryption(self):
        data=bytearray(package(extra=['word/media/extra']))
        data[data.rindex(b'PK\x01\x02')+8] |= 1
        self.refusal(data,'encrypted')

    def test_entries(self): self.refusal(package(extra=[f'x{i}' for i in range(2046)]),'file_too_large')
    def test_path(self): self.refusal(package(extra=['../outside']))
    def test_macro(self): self.refusal(package(extra=['word/vbaProject.bin']))
    def test_mime(self): self.refusal(package(mime='application/xml'),'malformed_file')
    def test_depth(self): self.refusal(package('<w:p>'*130+'</w:p>'*130))
    def test_object(self):
        data=run_child(package('<w:p><w:r><w:t>body</w:t><w:object><w:t>ignored</w:t></w:object></w:r></w:p>'))
        self.assertEqual(data.get('text'),'body')
        self.assertIn('embedded objects',str(data['notes']))
    def test_types_dtd(self): self.refusal(package(dtd='<!DOCTYPE Types>'))
    def test_entities(self): self.assertIs(word.OPTIONS['resolve_entities'],False)
    def test_input_limit(self): self.refusal(b'x'*(5*1024*1024+1),'file_too_large','txt')
    def test_total(self):
        data=pdf(pages=('A','B'),padding=650)
        with patch.object(worker,'EXPANDED',1024), self.assertRaisesRegex(worker.Refuse,'file_too_large'):
            worker.pdf(data,set())
    def test_script(self): self.refusal(pdf(action=DictionaryObject({NameObject('/S'):NameObject('/JavaScript')})),kind='pdf')
    def test_page_action(self): self.refusal(pdf(page_action=DictionaryObject({NameObject('/S'):NameObject('/Launch')})),kind='pdf')
    def test_notes(self):
        data=run_child(pdf(action=ArrayObject([NumberObject(0),NameObject('/Fit')]),attachment=True,pages=('First','','Last')),'pdf')
        self.assertIn('[Page 3]\nLast',data['text'])
        for part in ('1 of 3 pages have no readable text: 2','Attached files','Form values','navigation actions'):
            self.assertIn(part,str(data['notes']))
    def test_repair(self):
        notes=set();self.assertEqual(worker.clean_unicode('a\ud800b',notes),'a\ufffdb');self.assertTrue(notes)
        sample=pdf();self.assertIn('Read',run_child(b'\n'+sample+b'x'*2100,'pdf')['text'])
        before, after = sample.rsplit(b'startxref', 1)
        self.assertIn('Read',run_child(before+b'startxref\n1\n%%EOF','pdf')['text'])
    def test_word(self):
        body='''<w:p><w:pPr><w:tabs><w:tab/></w:tabs><w:numPr><w:ilvl w:val="1"/></w:numPr></w:pPr>
        <w:r><w:t>555</w:t><w:noBreakHyphen/><w:t>1234</w:t><w:tab/></w:r>
        <w:moveFrom><w:r><w:t>OLD</w:t></w:r></w:moveFrom>
        <w:r><w:rPr><w:vanish/></w:rPr><w:t>hidden</w:t></w:r>
        <mc:AlternateContent><mc:Choice><w:txbxContent><w:p><w:r><w:t>BOX</w:t></w:r></w:p></w:txbxContent></mc:Choice>
        <mc:Fallback><w:t>BOX</w:t></mc:Fallback></mc:AlternateContent>
        <w:r><w:t>after</w:t><w:sym/></w:r><m:t>42</m:t></w:p>
        <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Ann</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc><w:tc><w:p><w:r><w:t>7</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'''
        result=run_child(package(body,extra=['word/header1.xml','word/footnotes.xml','word/embeddings/data.xlsx'],main='word/document2.xml'))
        self.assertEqual(result['text'],'  - 555-1234\tafter[symbol]42\nBOX\nAnn\t\t7')
        for label in ('footnotes','header','Embedded','Hidden','symbols','List markers'):
            self.assertIn(label,str(result['notes']))

if __name__=='__main__': unittest.main()
