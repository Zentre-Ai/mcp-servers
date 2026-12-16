import io
import json
import logging
import math
import os
import resource
import signal
import sys

ROOT = os.path.dirname(__file__)
LIB = ROOT + '/lib/'
EXPANDED = 20 * 1024 * 1024
MEMORY = 160 * 1024 * 1024
sys.path.insert(0, LIB)
sys.path.insert(0, ROOT)
from word import Refuse


def restrict():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_NPROC, (0, 0))
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (5, 5))
    if sys.platform == 'linux':
        resource.setrlimit(resource.RLIMIT_AS, (MEMORY, MEMORY))
    elif sys.platform == 'darwin':
        def check_memory(*_):
            if resource.getrusage(resource.RUSAGE_SELF).ru_maxrss > MEMORY:
                os._exit(72)
        signal.signal(signal.SIGALRM, check_memory)
        signal.setitimer(signal.ITIMER_REAL, 0.025, 0.025)
    else:
        raise Refuse('parser_failed')
    logging.disable(logging.CRITICAL)
    stdlib = os.path.dirname(os.__file__) + '/'

    def policy(event, args):
        if event == 'open':
            path, _, flags = args
            if not isinstance(path, str) or flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC):
                raise Refuse('unsafe_file')
            if not os.path.abspath(path).startswith((stdlib, LIB)):
                raise Refuse('unsafe_file')
        if event in ('os.listdir', 'os.scandir'):
            path = args[0]
            if not isinstance(path, str) or not (os.path.abspath(path) + '/').startswith((stdlib, LIB)):
                raise Refuse('unsafe_file')
        if event.startswith(('os.chmod', 'os.symlink', 'os.kill', 'os.posix_spawn', 'os.fork', 'os.mkdir',
                             'os.remove', 'os.rename', 'os.rmdir', 'socket.', 'subprocess.',
                             'os.system', 'os.exec', 'os.spawn', 'ctypes.')):
            raise Refuse('unsafe_file')
    sys.addaudithook(policy)


def txt(data, notes):
    if data.startswith((b'%PDF-', b'PK\x03\x04')):
        raise Refuse('malformed_file')
    if b'\0' in data:
        raise Refuse('invalid_encoding')
    if data.startswith(b'\xef\xbb\xbf'):
        notes.add('UTF-8 byte order mark removed.')
    try:
        return data.decode('utf-8-sig', errors='strict')
    except UnicodeDecodeError:
        raise Refuse('invalid_encoding')


def check_actions(container, notes):
    pending = [container[key] for key in ('/OpenAction','/AA','/A') if key in container]
    seen = set()
    while pending:
        entry = pending.pop()
        action = entry.get_object() if hasattr(entry, 'get_object') else entry
        if id(action) in seen:
            continue
        seen.add(id(action))
        if len(seen) > 4096:
            raise Refuse('unsafe_file')
        if isinstance(action, dict):
            if action.get('/S') in ('/JavaScript', '/Launch') or '/JS' in action:
                raise Refuse('unsafe_file')
            if '/S' not in action:
                pending.extend(action.values())
            elif '/Next' in action:
                pending.append(action['/Next'])
        elif isinstance(action, list) and not (len(action)>1 and str(action[1]).startswith('/')):
            pending.extend(action)
    if seen:
        notes.add('Opening and navigation actions ignored.')


def clean_unicode(text, notes):
    import re
    if re.search(r'[\ud800-\udfff]', text):
        text = text.encode('utf-16-le', 'surrogatepass').decode('utf-16-le', 'replace')
        notes.add('Invalid Unicode was repaired; unreadable characters are marked U+FFFD.')
    return text


def pdf(data, notes):
    if b'%PDF-' not in data[:1024] or b'%%EOF' not in data:
        raise Refuse('malformed_file')
    if not data.startswith(b'%PDF-') or not data.rstrip().endswith(b'%%EOF'):
        notes.add('PDF has extra bytes before or after the document.')
    import pypdf
    class Warnings(logging.Handler):
        def emit(self, record):
            notes.add('PDF reader reported repairs or incomplete extraction.')
    logger = logging.getLogger('pypdf')
    logger.handlers = [Warnings()]
    logger.propagate = False
    logging.disable(logging.INFO)
    from pypdf import filters
    pypdf.overwrite_configuration(
        maximum_declared_stream_length=EXPANDED,
        array_based_stream_maximum_output_length=EXPANDED,
        stream_decoding_work_maximum_length=EXPANDED,
        jbig2dec_binary=None,
    )
    remaining = EXPANDED
    decode = filters.decode_stream_data

    def bounded_decode(*args, **kwargs):
        nonlocal remaining
        if remaining <= 0:
            raise Refuse('file_too_large')
        with pypdf.apply_configuration(
            zlib_maximum_output_length=remaining, lzw_maximum_output_length=remaining,
            run_length_maximum_output_length=remaining, brotli_maximum_output_length=remaining,
        ):
            value = decode(*args, **kwargs)
        remaining -= len(value)
        if remaining < 0:
            raise Refuse('file_too_large')
        return value

    # The pinned extractor joins runs before its public text callback.
    from pypdf import _page
    from pypdf._text_extraction import mult

    class PositionedText(_page.TextExtraction):
        def __init__(self):
            super().__init__()
            self.rises = [0]
            self.previous = None

        def process_operation(self, operator, operands):
            if operator == b'Ts' and operands:
                value = operands[0]
                if isinstance(value, (int, float)) and math.isfinite(value):
                    self.rises[-1] = value
            elif operator == b'q':
                self.rises.append(self.rises[-1])
            elif operator == b'Q' and len(self.rises) > 1:
                self.rises.pop()
            super().process_operation(operator, operands)

        def _handle_tj_operation(self, operands):
            start = len(self.text)
            last = (self.text or self.output)[-1:]
            width = super()._handle_tj_operation(operands)
            if len(self.text) <= start:
                return width
            a, b, c, d, x, y = mult(self.tm_matrix, self.cm_matrix)
            threshold = max(abs(self.font_size) * 0.05, 1e-6)
            rise = self.rises[-1] if abs(self.rises[-1]) >= threshold else 0
            px, py, prior = self.previous or (x, y, rise)
            # Project displacement onto the normal to the text baseline.
            across = abs(a * (y - py) - b * (x - px))
            raised = abs(rise - prior) >= threshold
            if raised or across >= max(abs(a * d - b * c) * threshold, 1e-6):
                mark = ''
                if raised and rise:
                    mark = '^' if rise > 0 else '_'
                elif last.isdigit() and self.text[start].isdigit():
                    mark = '[shift]'
                if mark:
                    self.text = self.text[:start] + mark + self.text[start:]
                    notes.add('PDF text rise is marked ^ or _; verify digits separated by [shift] against the source.')
            self.previous = (x, y, rise)
            return width

    original = _page.TextExtraction
    _page.TextExtraction = PositionedText
    filters.decode_stream_data = bounded_decode
    try:
        reader = pypdf.PdfReader(io.BytesIO(data), strict=False)
        if reader.is_encrypted:
            raise Refuse('encrypted')
        root = reader.root_object
        names = root.get('/Names', {})
        if hasattr(names, 'get_object'):
            names = names.get_object()
        if not isinstance(names, dict):
            notes.add('Ignored invalid PDF name dictionary.')
            names = {}
        if '/JavaScript' in names:
            raise Refuse('unsafe_file')
        if '/EmbeddedFiles' in names or '/AF' in root:
            notes.add('Attached files not included.')
        if '/AcroForm' in root:
            notes.add('Form values not included.')
        check_actions(root, notes)
        notes.add('PDF text follows file order, not visual layout. Columns, invisible text, fonts and spacing may be inaccurate. Images are not read.')
        text = io.StringIO()
        missing = []
        for number, page in enumerate(reader.pages, 1):
            check_actions(page, notes)
            annotations = page['/Annots'] if '/Annots' in page else []
            if not isinstance(annotations, list):
                notes.add('Ignored invalid PDF annotation list.')
                annotations = []
            for ref in annotations:
                annotation = ref.get_object()
                if not isinstance(annotation, dict):
                    notes.add('Ignored invalid PDF annotation.')
                    continue
                check_actions(annotation, notes)
                if annotation.get('/Subtype') == '/FileAttachment':
                    notes.add('Attached files not included.')
                notes.add('PDF annotations not included.')
            value = page.extract_text()
            if not value.strip():
                missing.append(number)
            if number > 1:
                text.write('\n')
            text.write(f'[Page {number}]\n' + value)
            if text.tell() > EXPANDED:
                raise Refuse('file_too_large')
        total = len(reader.pages)
        if len(missing) == total:
            raise Refuse('no_text')
        if missing:
            pages = ', '.join(map(str, missing[:40])) + ('…' if len(missing)>40 else '')
            notes.add(f'{len(missing)} of {total} pages have no readable text: {pages}.')
        return text.getvalue()
    except (pypdf.errors.FileNotDecryptedError, pypdf.errors.DependencyError):
        raise Refuse('encrypted')
    except pypdf.errors.LimitReachedError:
        raise Refuse('file_too_large')
    finally:
        _page.TextExtraction = original
        filters.decode_stream_data = decode


def main():
    restrict()
    data = sys.stdin.buffer.read(5 * 1024 * 1024 + 1)
    if len(data) > 5 * 1024 * 1024:
        raise Refuse('file_too_large')
    from word import docx
    notes = set()
    text = {'txt': txt, 'docx': docx, 'pdf': pdf}[sys.argv[1]](data, notes)
    text = clean_unicode(text, notes)
    if not text.strip():
        raise Refuse('no_text')
    if len(text.encode('utf-8')) > EXPANDED:
        raise Refuse('file_too_large')
    start = int(sys.argv[2])
    if start < 0 or start >= len(text):
        raise Refuse('invalid_input')
    return {'notes': sorted(notes), 'text': text[start:start + 20000], 'truncated': start + 20000 < len(text)}


if __name__ == '__main__':
    try:
        result = main()
    except Refuse as reason:
        result = {'code': str(reason)}
    except MemoryError:
        result = {'code': 'parser_memory'}
    except Exception:
        result = {'code': 'malformed_file'}
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
    print(json.dumps(result, ensure_ascii=True))
