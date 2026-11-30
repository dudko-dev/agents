#!/usr/bin/env python3
"""
The scanned-PDF fixtures of `tests/scan-codecs.test.ts` and `e2e/scan.spec.ts`: one made-up page
of text (no real document, no personal data) written the ways office scanners and fax software
write a black-and-white page. Run from anywhere:

    python3 apps/app/tests/fixtures/scans/make-scans.py

Needs Python 3.10+ and Pillow built with libtiff and OpenJPEG (CCITT G4 comes from libtiff's
encoder, JPEG 2000 from OpenJPEG; the JBIG2 generic region is coded here, by the MQ coder of
ITU-T T.88 Annex E). The output is deterministic for one Pillow version; the files are committed,
so a test never depends on this script having run.
"""

from __future__ import annotations

import io
import struct
import zlib
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

OUT = Path(__file__).resolve().parent

# A4 in points, and the page as a 200 dpi scan (fax "fine" is 204 x 196: close enough).
PAGE_PT = (595, 842)
A4_200 = (1654, 2339)
A4_100 = (827, 1170)

LINES = [
    'SCAN TEST PAGE',
    '',
    'This page is made up for the tests of a scanned PDF.',
    'The black square marks the top left corner of the page.',
    'A model that reads the picture should read these lines,',
    'in this order, from the top of the page to the bottom.',
    '',
    '1. The quick brown fox jumps over the lazy dog.',
    '2. Pack my box with five dozen liquor jugs.',
    '3. Sphinx of black quartz, judge my vow.',
    '4. 0123456789 + - = ( ) % / . , ; :',
    '',
    'Totals: 12 items, 3 boxes, 4.50 per box.',
]


def page_gray(size: tuple[int, int]) -> Image.Image:
    """The page, 8-bit gray, anti-aliased: the square top left, text, a line at the bottom."""
    w, h = size
    s = w / A4_200[0]
    img = Image.new('L', size, 255)
    d = ImageDraw.Draw(img)
    m = round(120 * s)
    sq = round(150 * s)
    d.rectangle([m, m, m + sq, m + sq], fill=0)
    title = ImageFont.load_default(size=round(64 * s))
    body = ImageFont.load_default(size=round(40 * s))
    y = m + sq + round(60 * s)
    for i, line in enumerate(LINES):
        if line:
            d.text((m, y), line, fill=0, font=title if i == 0 else body)
        y += round((90 if i == 0 else 62) * s)
    d.text((m, h - m - round(50 * s)), 'Bottom of the page.', fill=0, font=body)
    return img


def page_bits(size: tuple[int, int] = A4_200) -> Image.Image:
    """The page as a scanner's 1-bit picture (mode '1': 0 is black)."""
    return page_gray(size).point(lambda v: 255 if v >= 128 else 0).convert('1', dither=Image.NONE)


def packed(img: Image.Image, black_is_1: bool = False) -> bytes:
    """Rows of packed bits, MSB first, each row padded to a byte: 0 black unless `black_is_1`."""
    data = img.tobytes()  # mode '1': 1 is white
    return bytes(~b & 0xFF for b in data) if black_is_1 else data


def g4(img: Image.Image) -> bytes:
    """CCITT Group 4 (T.6) of a 1-bit picture: libtiff's encoder, one strip, the bits taken out."""
    buf = io.BytesIO()
    # libtiff codes Pillow's 1 (white) as the fax "black" run: hand it the negative.
    ImageOps.invert(img.convert('L')).convert('1').save(
        buf, format='TIFF', compression='group4', strip_size=1 << 30)
    tif = buf.getvalue()
    assert tif[:2] == b'II'
    (ifd,) = struct.unpack_from('<I', tif, 4)
    (n,) = struct.unpack_from('<H', tif, ifd)
    tags = {}
    for i in range(n):
        tag, typ, count, value = struct.unpack_from('<HHII', tif, ifd + 2 + 12 * i)
        if typ == 3 and count == 1:
            value &= 0xFFFF
        tags[tag] = (typ, count, value)
    assert tags[259][2] == 4, 'not Group 4'
    assert tags[273][1] == 1, 'more than one strip'
    offset, length = tags[273][2], tags[279][2]
    return tif[offset : offset + length]


# --- JBIG2: a generic region, arithmetic coding, template 0 (what jbig2enc -s writes) ----------

QE = [
    (0x5601, 1, 1, 1), (0x3401, 2, 6, 0), (0x1801, 3, 9, 0), (0x0AC1, 4, 12, 0),
    (0x0521, 5, 29, 0), (0x0221, 38, 33, 0), (0x5601, 7, 6, 1), (0x5401, 8, 14, 0),
    (0x4801, 9, 14, 0), (0x3801, 10, 14, 0), (0x3001, 11, 17, 0), (0x2401, 12, 18, 0),
    (0x1C01, 13, 20, 0), (0x1601, 29, 21, 0), (0x5601, 15, 14, 1), (0x5401, 16, 14, 0),
    (0x5101, 17, 15, 0), (0x4801, 18, 16, 0), (0x3801, 19, 17, 0), (0x3401, 20, 18, 0),
    (0x3001, 21, 19, 0), (0x2801, 22, 19, 0), (0x2401, 23, 20, 0), (0x2201, 24, 21, 0),
    (0x1C01, 25, 22, 0), (0x1801, 26, 23, 0), (0x1601, 27, 24, 0), (0x1401, 28, 25, 0),
    (0x1201, 29, 26, 0), (0x1101, 30, 27, 0), (0x0AC1, 31, 28, 0), (0x09C1, 32, 29, 0),
    (0x08A1, 33, 30, 0), (0x0521, 34, 31, 0), (0x0441, 35, 32, 0), (0x02A1, 36, 33, 0),
    (0x0221, 37, 34, 0), (0x0141, 38, 35, 0), (0x0111, 39, 36, 0), (0x0085, 40, 37, 0),
    (0x0049, 41, 38, 0), (0x0025, 42, 39, 0), (0x0015, 43, 40, 0), (0x0009, 44, 41, 0),
    (0x0005, 45, 42, 0), (0x0001, 45, 43, 0), (0x5601, 46, 46, 0),
]


class MQEncoder:
    """The MQ arithmetic encoder of T.88 Annex E (E.2), contexts as (state, MPS) pairs."""

    def __init__(self) -> None:
        self.a, self.c, self.ct = 0x8000, 0, 12
        self.out = bytearray([0])  # the byte before the first, as BP = BPST - 1 points at
        self.state: dict[int, list[int]] = {}

    def _byteout(self) -> None:
        if self.out[-1] == 0xFF:
            self.out.append((self.c >> 20) & 0xFF)
            self.c &= 0xFFFFF
            self.ct = 7
        elif self.c < 0x8000000:
            self.out.append((self.c >> 19) & 0xFF)
            self.c &= 0x7FFFF
            self.ct = 8
        else:
            self.out[-1] += 1
            if self.out[-1] == 0xFF:
                self.c &= 0x7FFFFFF
                self.out.append((self.c >> 20) & 0xFF)
                self.c &= 0xFFFFF
                self.ct = 7
            else:
                self.out.append((self.c >> 19) & 0xFF)
                self.c &= 0x7FFFF
                self.ct = 8

    def _renorm(self) -> None:
        while True:
            self.a = (self.a << 1) & 0xFFFF
            self.c <<= 1
            self.ct -= 1
            if self.ct == 0:
                self._byteout()
            if self.a & 0x8000:
                break

    def encode(self, cx: int, d: int) -> None:
        st = self.state.setdefault(cx, [0, 0])
        qe, nmps, nlps, switch = QE[st[0]]
        if d == st[1]:
            self.a -= qe
            if self.a & 0x8000 == 0:
                if self.a < qe:
                    self.a = qe
                else:
                    self.c += qe
                st[0] = nmps
                self._renorm()
            else:
                self.c += qe
        else:
            self.a -= qe
            if self.a < qe:
                self.c += qe
            else:
                self.a = qe
            if switch:
                st[1] = 1 - st[1]
            st[0] = nlps
            self._renorm()

    def flush(self) -> bytes:
        temp = self.c + self.a
        self.c |= 0xFFFF
        if self.c >= temp:
            self.c -= 0x8000
        self.c <<= self.ct
        self._byteout()
        self.c <<= self.ct
        self._byteout()
        if self.out[-1] != 0xFF:
            self.out.append(0xFF)
        self.out.append(0xAC)
        return bytes(self.out[1:])


# Template 0 with the default adaptive pixels (3,-1), (-3,-1), (2,-2), (-2,-2).
TEMPLATE0 = [
    (-1, -2), (0, -2), (1, -2), (-2, -1), (-1, -1), (0, -1), (1, -1), (2, -1),
    (-4, 0), (-3, 0), (-2, 0), (-1, 0), (3, -1), (-3, -1), (2, -2), (-2, -2),
]


def jbig2_generic(img: Image.Image) -> bytes:
    """An embedded JBIG2 stream (PDF's JBIG2Decode): a page information segment and one immediate
    lossless generic region over the whole page, arithmetic-coded; 1 is black in JBIG2."""
    w, h = img.size
    px = img.load()
    bit = [[1 if px[x, y] == 0 else 0 for x in range(w)] for y in range(h)]
    enc = MQEncoder()
    for y in range(h):
        row = bit[y]
        for x in range(w):
            cx = 0
            for dx, dy in TEMPLATE0:
                yy, xx = y + dy, x + dx
                cx = (cx << 1) | (bit[yy][xx] if 0 <= yy and 0 <= xx < w else 0)
            enc.encode(cx, row[x])
    coded = enc.flush()

    def segment(number: int, kind: int, data: bytes) -> bytes:
        # number, flags (1-byte page association), no referred-to segments, page 1, length
        return struct.pack('>IBBBI', number, kind, 0, 1, len(data)) + data

    page_info = struct.pack('>IIIIBH', w, h, 0, 0, 0, 0)
    region = struct.pack('>IIIIB', w, h, 0, 0, 0)  # region info, combination OR
    flags = bytes([0])  # MMR 0, GBTEMPLATE 0, TPGDON 0
    at = struct.pack('>8b', 3, -1, -3, -1, 2, -2, -2, -2)
    return segment(0, 48, page_info) + segment(1, 39, region + flags + at + coded)


# --- a PDF writer: classic xref, or object streams with an xref stream ------------------------


class Pdf:
    def __init__(self) -> None:
        self.objs: list[tuple[bytes, bytes | None]] = []

    def add(self, body: str | bytes, stream: bytes | None = None) -> int:
        self.objs.append((body.encode() if isinstance(body, str) else body, stream))
        return len(self.objs)

    def set(self, num: int, body: str) -> None:
        self.objs[num - 1] = (body.encode(), None)

    def write(self, root: int, compressed: bool = False) -> bytes:
        out = bytearray(b'%PDF-1.5\n%\xe2\xe3\xcf\xd3\n')
        def obj_bytes(num: int, body: bytes, stream: bytes | None) -> bytes:
            if stream is None:
                return b'%d 0 obj\n' % num + body + b'\nendobj\n'
            head = body[:-2] + b' /Length %d >>' % len(stream)
            return b'%d 0 obj\n' % num + head + b'\nstream\n' + stream + b'\nendstream\nendobj\n'

        if not compressed:
            offsets = []
            for i, (body, stream) in enumerate(self.objs, 1):
                offsets.append(len(out))
                out += obj_bytes(i, body, stream)
            xref = len(out)
            out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(self.objs) + 1)
            for off in offsets:
                out += b'%010d 00000 n \n' % off
            out += b'trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (
                len(self.objs) + 1, root, xref)
            return bytes(out)

        # Every object without a stream goes into one object stream; the xref is a stream too.
        n = len(self.objs)
        objstm, xrefnum = n + 1, n + 2
        entries: dict[int, tuple[int, int, int]] = {0: (0, 0, 0xFFFF)}
        inner = [(i, body) for i, (body, s) in enumerate(self.objs, 1) if s is None]
        header, data = [], bytearray()
        for idx, (i, body) in enumerate(inner):
            header.append(b'%d %d' % (i, len(data)))
            data += body + b'\n'
            entries[i] = (2, objstm, idx)
        head = b' '.join(header) + b'\n'
        for i, (body, stream) in enumerate(self.objs, 1):
            if stream is not None:
                entries[i] = (1, len(out), 0)
                out += obj_bytes(i, body, stream)
        entries[objstm] = (1, len(out), 0)
        out += obj_bytes(objstm, b'<< /Type /ObjStm /N %d /First %d /Filter /FlateDecode >>' % (
            len(inner), len(head)), zlib.compress(head + data, 9))
        entries[xrefnum] = (1, len(out), 0)
        rows = b''.join(struct.pack('>BIH', *entries[i]) for i in range(xrefnum + 1))
        xref = len(out)
        out += obj_bytes(xrefnum, b'<< /Type /XRef /Size %d /W [1 4 2] /Root %d 0 R /Filter /FlateDecode >>' % (
            xrefnum + 1, root), zlib.compress(rows, 9))
        out += b'startxref\n%d\n%%%%EOF\n' % xref
        return bytes(out)


# --- the Standard security handler, revision 2 (RC4, 40-bit key), as PDF 1.7 7.6.3 gives it ---------

PAD = bytes.fromhex('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A')


def rc4(key: bytes, data: bytes) -> bytes:
    s = list(range(256))
    j = 0
    for i in range(256):
        j = (j + s[i] + key[i % len(key)]) & 0xFF
        s[i], s[j] = s[j], s[i]
    out = bytearray()
    i = j = 0
    for b in data:
        i = (i + 1) & 0xFF
        j = (j + s[i]) & 0xFF
        s[i], s[j] = s[j], s[i]
        out.append(b ^ s[(s[i] + s[j]) & 0xFF])
    return bytes(out)


def protected_pdf(img_dict: str, data: bytes, owner: bytes = b'owner') -> bytes:
    """One page, encrypted with an EMPTY user password and an owner password (a "restricted"
    PDF: it opens without a password, its streams are RC4 all the same)."""
    import hashlib
    file_id = hashlib.md5(b'scan test page').digest()
    perms = -64  # no printing, copying or changing
    o = rc4(hashlib.md5((owner + PAD)[:32]).digest()[:5], PAD)
    key = hashlib.md5(PAD + o + perms.to_bytes(4, 'little', signed=True) + file_id).digest()[:5]
    u = rc4(key, PAD)
    pdf = Pdf()
    catalog, pages = pdf.add(''), pdf.add('')
    objs: list[tuple[str, bytes | None]] = []
    im = 3
    content = f'q {PAGE_PT[0]} 0 0 {PAGE_PT[1]} 0 0 cm /Im0 Do Q'.encode()
    for num, (body, stream) in enumerate([
        (f'<< /Type /XObject /Subtype /Image {img_dict} >>', data),
        ('<<  >>', content),
    ], im):
        obj_key = hashlib.md5(key + num.to_bytes(3, 'little') + b'\x00\x00').digest()[:10]
        pdf.add(body, rc4(obj_key, stream))
    page = pdf.add(f'<< /Type /Page /Parent {pages} 0 R /MediaBox [0 0 {PAGE_PT[0]} {PAGE_PT[1]}] '
                   f'/Resources << /XObject << /Im0 {im} 0 R >> >> /Contents {im + 1} 0 R >>')
    enc = pdf.add(f'<< /Filter /Standard /V 1 /R 2 /Length 40 /P {perms} /O <{o.hex()}> /U <{u.hex()}> >>')
    pdf.set(catalog, f'<< /Type /Catalog /Pages {pages} 0 R >>')
    pdf.set(pages, f'<< /Type /Pages /Kids [{page} 0 R] /Count 1 >>')
    out = pdf.write(catalog)
    # The trailer names the security handler and the file's ID.
    return out.replace(b'/Root %d 0 R >>' % catalog,
                       b'/Root %d 0 R /Encrypt %d 0 R /ID [<%s> <%s>] >>' % (
                           catalog, enc, file_id.hex().encode(), file_id.hex().encode()))


def image_obj(pdf: Pdf, img_dict: str, data: bytes) -> int:
    return pdf.add(f'<< /Type /XObject /Subtype /Image {img_dict} >>', data)


def one_page_pdf(img_dict: str, data: bytes, content: str = '', compressed: bool = False,
                 media: tuple[int, int] = PAGE_PT, page_extra: str = '') -> bytes:
    pdf = Pdf()
    catalog = pdf.add('')
    pages = pdf.add('')
    im = image_obj(pdf, img_dict, data)
    body = (content or f'q {media[0]} 0 0 {media[1]} 0 0 cm /Im0 Do Q').encode()
    contents = pdf.add('<<  >>', body)
    page = pdf.add(f'<< /Type /Page /Parent {pages} 0 R /MediaBox [0 0 {media[0]} {media[1]}] '
                   f'/Resources << /XObject << /Im0 {im} 0 R >> >> /Contents {contents} 0 R {page_extra}>>')
    pdf.set(catalog, f'<< /Type /Catalog /Pages {pages} 0 R >>')
    pdf.set(pages, f'<< /Type /Pages /Kids [{page} 0 R] /Count 1 >>')
    return pdf.write(catalog, compressed)


def main() -> None:
    bits = page_bits()
    w, h = bits.size
    files: dict[str, bytes] = {}

    # CCITT Group 4: what most office scanners and fax software write for a black-and-white page.
    files['ccitt-g4.pdf'] = one_page_pdf(
        f'/Width {w} /Height {h} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode '
        f'/DecodeParms << /K -1 /Columns {w} /Rows {h} /BlackIs1 false >>', g4(bits))

    # JBIG2, a generic region (arithmetic, template 0): what jbig2enc's lossless mode writes.
    files['jbig2-generic.pdf'] = one_page_pdf(
        f'/Width {w} /Height {h} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /JBIG2Decode',
        jbig2_generic(bits))

    # 1-bit Flate stored with 1 for black, which /Decode [1 0] says.
    files['flate-1bit-decode.pdf'] = one_page_pdf(
        f'/Width {w} /Height {h} /ColorSpace /DeviceGray /BitsPerComponent 1 /Decode [1 0] '
        f'/Filter /FlateDecode', zlib.compress(packed(bits, black_is_1=True), 9))

    # A stencil mask: 0 paints the fill colour (black), 1 leaves the page as it was.
    files['imagemask.pdf'] = one_page_pdf(
        f'/Width {w} /Height {h} /ImageMask true /BitsPerComponent 1 /Filter /FlateDecode',
        zlib.compress(packed(bits), 9), content=f'0 g q {PAGE_PT[0]} 0 0 {PAGE_PT[1]} 0 0 cm /Im0 Do Q')

    # A stencil over a picture: a gray "photo" on a white page, the text painted over it in black
    # by a stencil mask - where the mask does not paint, the photo shows (what office scanners'
    # "compact" PDFs write: a background picture, the text as a mask on top).
    photo = Image.new('L', A4_100, 255)
    ImageDraw.Draw(photo).rectangle(
        [round(0.6 * A4_100[0]), round(0.62 * A4_100[1]), round(0.88 * A4_100[0]), round(0.84 * A4_100[1])],
        fill=120)
    pdf = Pdf()
    catalog, pages = pdf.add(''), pdf.add('')
    bg = image_obj(pdf, f'/Width {photo.width} /Height {photo.height} /ColorSpace /DeviceGray '
                   f'/BitsPerComponent 8 /Filter /FlateDecode', zlib.compress(photo.tobytes(), 9))
    mk = image_obj(pdf, f'/Width {w} /Height {h} /ImageMask true /BitsPerComponent 1 '
                   f'/Filter /FlateDecode', zlib.compress(packed(bits), 9))
    full = f'{PAGE_PT[0]} 0 0 {PAGE_PT[1]} 0 0 cm'
    contents = pdf.add('<<  >>', f'q {full} /Bg Do Q 0 g q {full} /Mk Do Q'.encode())
    page = pdf.add(f'<< /Type /Page /Parent {pages} 0 R /MediaBox [0 0 {PAGE_PT[0]} {PAGE_PT[1]}] '
                   f'/Resources << /XObject << /Bg {bg} 0 R /Mk {mk} 0 R >> >> /Contents {contents} 0 R >>')
    pdf.set(catalog, f'<< /Type /Catalog /Pages {pages} 0 R >>')
    pdf.set(pages, f'<< /Type /Pages /Kids [{page} 0 R] /Count 1 >>')
    files['stencil-over-picture.pdf'] = pdf.write(catalog)

    # Two full-page stencils of two inks: the text in black, then a red block (a stamp) - the
    # second must not wipe out the first.
    stamp = Image.new('1', (w, h), 1)
    ImageDraw.Draw(stamp).rectangle([round(0.6 * w), round(0.62 * h), round(0.88 * w), round(0.84 * h)], fill=0)
    pdf = Pdf()
    catalog, pages = pdf.add(''), pdf.add('')
    ink1 = image_obj(pdf, f'/Width {w} /Height {h} /ImageMask true /BitsPerComponent 1 '
                     f'/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns {w} /Rows {h} >>', g4(bits))
    ink2 = image_obj(pdf, f'/Width {w} /Height {h} /ImageMask true /BitsPerComponent 1 '
                     f'/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns {w} /Rows {h} >>', g4(stamp))
    contents = pdf.add('<<  >>', f'0 g q {full} /K1 Do Q 1 0 0 rg q {full} /K2 Do Q'.encode())
    page = pdf.add(f'<< /Type /Page /Parent {pages} 0 R /MediaBox [0 0 {PAGE_PT[0]} {PAGE_PT[1]}] '
                   f'/Resources << /XObject << /K1 {ink1} 0 R /K2 {ink2} 0 R >> >> /Contents {contents} 0 R >>')
    pdf.set(catalog, f'<< /Type /Catalog /Pages {pages} 0 R >>')
    pdf.set(pages, f'<< /Type /Pages /Kids [{page} 0 R] /Count 1 >>')
    files['two-inks.pdf'] = pdf.write(catalog)

    # CCITT with /BlackIs1 true: the filter gives 1 for black, which /Decode [1 0] paints black.
    files['ccitt-blackis1.pdf'] = one_page_pdf(
        f'/Width {w} /Height {h} /ColorSpace /DeviceGray /BitsPerComponent 1 /Decode [1 0] '
        f'/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns {w} /Rows {h} /BlackIs1 true >>', g4(bits))

    # A "restricted" scan: it opens without a password (an owner password only), its streams are
    # encrypted - the converter reads it; this app cannot measure its streams, so does not.
    files['protected.pdf'] = protected_pdf(
        f'/Width {w} /Height {h} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode '
        f'/DecodeParms << /K -1 /Columns {w} /Rows {h} >>', g4(bits))

    # 8-bit gray Flate at 100 dpi (a "grayscale" scan setting).
    gray = page_gray(A4_100)
    files['flate-gray8.pdf'] = one_page_pdf(
        f'/Width {gray.width} /Height {gray.height} /ColorSpace /DeviceGray /BitsPerComponent 8 '
        f'/Filter /FlateDecode', zlib.compress(gray.tobytes(), 9))

    # JPEG 2000 (JPXDecode), gray, lossy.
    buf = io.BytesIO()
    gray.save(buf, format='JPEG2000', irreversible=True, quality_mode='rates', quality_layers=[40])
    files['jpx.pdf'] = one_page_pdf(
        f'/Width {gray.width} /Height {gray.height} /ColorSpace /DeviceGray /BitsPerComponent 8 '
        f'/Filter /JPXDecode', buf.getvalue())

    # Pages stored sideways and turned upright by /Rotate - page 1 inherits 90 from its /Pages,
    # page 2 says 270 itself. Object streams and an xref stream, as newer scanners write.
    pdf = Pdf()
    catalog, pages = pdf.add(''), pdf.add('')
    kids = []
    for rotate, turned in ((None, bits.rotate(90, expand=True)), (270, bits.rotate(-90, expand=True))):
        tw, th = turned.size
        im = image_obj(pdf, f'/Width {tw} /Height {th} /ColorSpace /DeviceGray /BitsPerComponent 1 '
                       f'/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns {tw} /Rows {th} >>', g4(turned))
        contents = pdf.add('<<  >>', f'q {PAGE_PT[1]} 0 0 {PAGE_PT[0]} 0 0 cm /Im0 Do Q'.encode())
        own = f'/Rotate {rotate} ' if rotate is not None else ''
        kids.append(pdf.add(f'<< /Type /Page /Parent {pages} 0 R {own}/Resources << /XObject << /Im0 {im} 0 R >> >> '
                            f'/Contents {contents} 0 R >>'))
    pdf.set(catalog, f'<< /Type /Catalog /Pages {pages} 0 R >>')
    pdf.set(pages, f'<< /Type /Pages /Kids [{kids[0]} 0 R {kids[1]} 0 R] /Count 2 /Rotate 90 '
                   f'/MediaBox [0 0 {PAGE_PT[1]} {PAGE_PT[0]}] >>')
    files['rotate.pdf'] = pdf.write(catalog, compressed=True)

    # A page written as four horizontal strips (each its own CCITT image), drawn bottom first.
    pdf = Pdf()
    catalog, pages = pdf.add(''), pdf.add('')
    cuts = [0, 585, 1170, 1755, h]
    names, ops = [], []
    for i in range(4):
        strip = bits.crop((0, cuts[i], w, cuts[i + 1]))
        sh = strip.height
        im = image_obj(pdf, f'/Width {w} /Height {sh} /ColorSpace /DeviceGray /BitsPerComponent 1 '
                       f'/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns {w} /Rows {sh} >>', g4(strip))
        names.append(f'/S{i} {im} 0 R')
        hpt = sh * PAGE_PT[1] / h
        ypt = PAGE_PT[1] - cuts[i + 1] * PAGE_PT[1] / h
        ops.append(f'q {PAGE_PT[0]} 0 0 {hpt:.4f} 0 {ypt:.4f} cm /S{i} Do Q')
    contents = pdf.add('<<  >>', '\n'.join(reversed(ops)).encode())
    page = pdf.add(f'<< /Type /Page /Parent {pages} 0 R /MediaBox [0 0 {PAGE_PT[0]} {PAGE_PT[1]}] '
                   f'/Resources << /XObject << {" ".join(names)} >> >> /Contents {contents} 0 R >>')
    pdf.set(catalog, f'<< /Type /Catalog /Pages {pages} 0 R >>')
    pdf.set(pages, f'<< /Type /Pages /Kids [{page} 0 R] /Count 1 >>')
    files['multi-strip.pdf'] = pdf.write(catalog)

    # Hostile: a CCITT image of 64 x 64 whose /DecodeParms ask for 60000 x 60000 (3.6 GP, 450 MB of
    # bits) - and get them: an all-white row is one bit in Group 4 (V0), so 7,500 bytes of 0xFF
    # are 60,000 rows -; a JBIG2 image of 50000 x 50000; and a CCITT stream of noise.
    pdf = Pdf()
    catalog, pages = pdf.add(''), pdf.add('')
    kids = []
    for d, data in (
        ('/Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode '
         '/DecodeParms << /K -1 /Columns 60000 /Rows 60000 >>', b'\xff' * 7500),
        ('/Width 50000 /Height 50000 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /JBIG2Decode',
         b'\xff' * 16),
        (f'/Width {w} /Height {h} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode '
         f'/DecodeParms << /K -1 /Columns {w} /Rows {h} >>', bytes((i * 7919 + 13) & 0xFF for i in range(4096))),
    ):
        im = image_obj(pdf, d, data)
        contents = pdf.add('<<  >>', f'q {PAGE_PT[0]} 0 0 {PAGE_PT[1]} 0 0 cm /Im0 Do Q'.encode())
        kids.append(pdf.add(f'<< /Type /Page /Parent {pages} 0 R /MediaBox [0 0 {PAGE_PT[0]} {PAGE_PT[1]}] '
                            f'/Resources << /XObject << /Im0 {im} 0 R >> >> /Contents {contents} 0 R >>'))
    pdf.set(catalog, f'<< /Type /Catalog /Pages {pages} 0 R >>')
    pdf.set(pages, f'<< /Type /Pages /Kids [{" ".join(f"{k} 0 R" for k in kids)}] /Count {len(kids)} >>')
    files['hostile.pdf'] = pdf.write(catalog)

    for name, data in files.items():
        assert len(data) < 100 * 1024, f'{name} is {len(data)} bytes'
        (OUT / name).write_bytes(data)
        print(f'{name}: {len(data)} bytes')


if __name__ == '__main__':
    main()
