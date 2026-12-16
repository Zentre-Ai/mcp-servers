import io
import sys
import zipfile

sys.path.insert(0,'build/parser/lib')
kind = sys.argv[1]
f = io.BytesIO()
if kind in ('scan','pdf','encrypted'):
    from pypdf import PdfWriter
    from pypdf.generic import NameObject, DictionaryObject, DecodedStreamObject
    w = PdfWriter()
    page = w.add_blank_page(width=500,height=500)
    if kind == 'encrypted':
        w.encrypt('fixture-only')
    if kind == 'scan':
        image = DecodedStreamObject()
        image.set_data(b'BI /W 1 /H 1 /BPC 8 /CS /G ID \xff EI')
        page[NameObject('/Contents')] = image
    if kind == 'pdf':
        font = DictionaryObject({NameObject(k):NameObject(v) for k,v in [('/Type','/Font'),('/Subtype','/Type1'),('/BaseFont','/Helvetica')]})
        page[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'):DictionaryObject({NameObject('/F1'):font})})
        stream = DecodedStreamObject()
        stream.set_data(b'BT /F1 12 Tf 40 120 Td (PDF fixture) Tj ET')
        page[NameObject('/Contents')] = stream.flate_encode()
    w.write(f)
else:
    with zipfile.ZipFile(f,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml','<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr('word/document.xml', ('<!DOCTYPE document>' if kind == 'doctype' else '') + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>DOCX fixture</w:t></w:r></w:p></w:body></w:document>')
        if kind=='limit':
            z.writestr('word/media/padding',b'0'*(20*1024*1024))
        if kind=='external':
            z.writestr('word/_rels/document.xml.rels',f'<Relationships><Relationship TargetMode="External" Target="{sys.argv[2]}"/></Relationships>')
        if kind=='unsafe':
            z.writestr('word/embeddings/empty',b'')
sys.stdout.buffer.write(f.getvalue())
