import io
import re
import zipfile
from lxml import etree

WORD = {'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
        'http://purl.oclc.org/ooxml/wordprocessingml/main'}
MATH = {'http://schemas.openxmlformats.org/officeDocument/2006/math',
        'http://purl.oclc.org/ooxml/officeDocument/math'}
EQUATIONS = ('m:f', 'm:sSup', 'm:sSub', 'm:sSubSup')
FIELDS = {'m:num': '', 'm:e': '', 'm:den': '/', 'm:sup': '^', 'm:sub': '_'}
OPTIONS = dict(resolve_entities=False, load_dtd=False, no_network=True, huge_tree=False)


class Refuse(Exception):
    pass


def val(attrs):
    return next((attrs.get('{%s}val' % ns) for ns in WORD if '{%s}val' % ns in attrs), '')


def integer(attrs, default):
    try:
        return int(val(attrs))
    except ValueError:
        return default


class WordText:
    def __init__(self, notes):
        self.notes = notes
        self.out = io.StringIO()
        self.stack = []
        self.skip = 0
        self.paragraphs = []
        self.rows = []
        self.fields = []

    def doctype(self, *_):
        raise Refuse('unsafe_file')

    def start(self, tag, attrs):
        ns, _, local = tag.rpartition('}')
        ns = ns.removeprefix('{')
        if not self.stack and (ns not in WORD or local != 'document'):
            raise Refuse('malformed_file')
        if len(self.stack) >= 128 or local in ('altChunk', 'include'):
            raise Refuse('unsafe_file')
        name = local if ns in WORD else ('m:' + local if ns in MATH else '')
        self.stack.append(name)
        if self.skip:
            return
        if name in ('moveFrom', 'del') or local in ('Fallback', 'object', 'oleObject', 'OLEObject'):
            self.notes.add('Tracked removals, fallback copies or embedded objects were skipped.')
            self.skip = len(self.stack)
            return
        if name == 'tr':
            self.rows.append(None)
        elif name == 'tc' and self.rows:
            if self.rows[-1]:
                self.out.write('\t')
            self.rows[-1] = {'paragraphs': 0, 'span': 1}
        elif name == 'gridSpan' and self.stack[-3:-1] == ['tc', 'tcPr'] and self.rows:
            span = integer(attrs, 1)
            if 1 < span <= 1024:
                self.rows[-1]['span'] = span
                self.notes.add('Word merged cells are padded with tabs.')
        elif name == 'p':
            self.paragraphs.append({'out': self.out, 'boxes': [], 'level': None})
            self.out = io.StringIO()
        elif self.paragraphs:
            paragraph = self.paragraphs[-1]
            current = self.stack[-3:-1] == ['r', 'rPr']
            if name == 'r':
                paragraph['run'] = self.out.tell()
                paragraph['script'] = ''
            elif name in ('vanish', 'webHidden') and current and val(attrs) not in ('0', 'false', 'off'):
                self.out.seek(paragraph.get('run', self.out.tell()))
                self.out.truncate()
                self.skip = len(self.stack) - 2
                self.notes.add('Hidden Word runs were skipped.')
            elif name == 'vertAlign' and current:
                paragraph['script'] = {'superscript': '^', 'subscript': '_'}.get(val(attrs), '')
            elif name == 'position' and current:
                height = integer(attrs, 0)
                if abs(height) >= 2:
                    paragraph['script'] = '^' if height > 0 else '_'
            elif name == 'numPr':
                paragraph['level'] = 0
            elif name == 'numId' and val(attrs) == '0' and self.stack[-2] == 'numPr':
                paragraph['level'] = None
            elif name == 'ilvl' and 'numPr' in self.stack:
                paragraph['level'] = max(0, min(9, int(val(attrs))))
            elif name in ('br', 'cr', 'tab') and self.stack[-2] == 'r':
                self.out.write('\t' if name == 'tab' else '\n')
            elif name == 'noBreakHyphen':
                self.out.write('-')
                self.notes.add('Nonbreaking hyphens were normalized to hyphens.')
            elif name == 'sym':
                self.out.write('[symbol]')
                self.notes.add('Unmapped Word symbols are marked [symbol].')
            elif name in EQUATIONS and self.out.tell():
                self.out.seek(self.out.tell() - 1)
                if self.out.read(1).isdigit():
                    self.out.write(' ')
            elif name in FIELDS and self.stack[-2] in EQUATIONS:
                self.fields.append(self.out)
                self.out = io.StringIO()
                paragraph['previous'] = None
            elif name == 'm:t':
                self.notes.add('Equations are linearized; mathematical layout may be lost.')

    def end(self, tag):
        name = self.stack.pop()
        if self.skip:
            if len(self.stack) < self.skip:
                self.skip = 0
            return
        if self.paragraphs and name in FIELDS and self.stack[-1] in EQUATIONS:
            part = self.out.getvalue().strip()
            self.out = self.fields.pop()
            if part:
                if not (part.isalpha() or re.fullmatch(r'\d+(?:\.\d+)?', part)):
                    part = '(' + part + ')'
                self.out.write(FIELDS[name] + part)
        if self.paragraphs and name in EQUATIONS:
            self.paragraphs[-1]['previous'] = ('math', self.out.tell())
        if name == 'tc' and self.rows and self.rows[-1]:
            self.out.write('\t' * (self.rows[-1]['span'] - 1))
        if name == 'tr':
            self.rows.pop()
            self.out.write('\n')
        if name != 'p':
            return
        p = self.paragraphs.pop()
        text = self.out.getvalue()
        self.out = p['out']
        if p['level'] is not None:
            self.notes.add('List markers and indentation approximate Word numbering.')
            text = '  ' * p['level'] + '- ' + text
        if p['boxes']:
            text += '\n' + '\n'.join(p['boxes'])
        if self.paragraphs:
            self.paragraphs[-1]['boxes'].append(text)
            self.notes.add('Text boxes follow their containing paragraph.')
        elif self.rows and self.rows[-1]:
            if self.rows[-1]['paragraphs']:
                self.out.write(' ')
            self.rows[-1]['paragraphs'] += 1
            self.out.write(text)
        else:
            self.out.write(text + '\n')

    def data(self, value):
        if not self.skip and self.paragraphs and self.stack[-1] in ('t', 'm:t'):
            p = self.paragraphs[-1]
            script = p.get('script', '') if self.stack[-1] == 't' else ''
            previous = p.get('previous')
            if script and previous != (script, self.out.tell()):
                self.out.write(script)
            elif not script and previous and previous[1] == self.out.tell() and value[:1].isdigit():
                self.out.write(' ')
            self.out.write(value)
            p['previous'] = (script, self.out.tell()) if script else None

    def close(self):
        return self.out.getvalue().rstrip('\n')


def xml(package, name):
    tree = etree.fromstring(package.read(name), etree.XMLParser(**OPTIONS))
    if tree.getroottree().docinfo.doctype:
        raise Refuse('unsafe_file')
    return tree


def docx(data, notes):
    if data.startswith(bytes.fromhex('d0cf11e0a1b11ae1')):
        raise Refuse('encrypted')
    if not data.startswith(b'PK\x03\x04'):
        raise Refuse('malformed_file')
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        entries = package.infolist()
        if len(entries) > 2048 or sum(e.file_size for e in entries) > 20 * 1024 * 1024:
            raise Refuse('file_too_large')
        names = set()
        for entry in entries:
            name = entry.filename.lower()
            if entry.flag_bits & 1:
                raise Refuse('encrypted')
            if (name in names or name.startswith('/') or '\\' in name or '..' in name.split('/')
                    or ':' in name or 'vbaproject' in name or 'activex/' in name
                    or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
                raise Refuse('unsafe_file')
            names.add(name)
            if 'embeddings/' in name or 'charts/' in name:
                notes.add('Embedded objects and chart data not included.')
            for part in ('header', 'footer', 'footnotes', 'endnotes', 'comments'):
                if name.startswith('word/' + part):
                    notes.add(f'Word {part} content not included.')
        main = 'word/document.xml'
        if '_rels/.rels' in names:
            targets = [r for r in xml(package, '_rels/.rels') if r.get('Type', '').endswith('/officeDocument')]
            if len(targets) != 1 or targets[0].get('TargetMode') == 'External':
                raise Refuse('unsafe_file')
            main = targets[0].get('Target', '').removeprefix('/').removeprefix('./')
        if main not in package.namelist() or '[content_types].xml' not in names:
            raise Refuse('malformed_file')
        types = xml(package, '[Content_Types].xml')
        mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
        if not any(t.get('PartName') == '/' + main and t.get('ContentType') == mime
                   for t in types.iter('{*}Override')):
            raise Refuse('malformed_file')
        notes.add('Word main text only; layout, images, styles and automatic fields may be lost.')
        parser = etree.XMLParser(target=WordText(notes), **OPTIONS)
        return etree.fromstring(package.read(main), parser)
