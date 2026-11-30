# Scanned-PDF fixtures

One made-up page of text (no real document, no personal data: a pangram list and a line of
numbers, with a black square in the top-left corner so a test can tell which way up a page is),
written the ways office scanners and fax software write a black-and-white page:

| File | What |
| --- | --- |
| `ccitt-g4.pdf` | CCITTFaxDecode, Group 4 (`/K -1`), 1654 x 2339 (A4 at 200 dpi) |
| `jbig2-generic.pdf` | JBIG2Decode: one immediate lossless generic region, arithmetic-coded, template 0 |
| `flate-1bit-decode.pdf` | 1-bit FlateDecode stored with 1 for black, `/Decode [1 0]` |
| `imagemask.pdf` | `/ImageMask true`: a stencil painted in black (`0 g`) |
| `flate-gray8.pdf` | 8-bit gray FlateDecode at 100 dpi |
| `jpx.pdf` | JPXDecode (JPEG 2000), gray, lossy, 100 dpi |
| `rotate.pdf` | two pages stored sideways: page 1 inherits `/Rotate 90` from its `/Pages`, page 2 has `/Rotate 270`; object streams and an xref stream |
| `multi-strip.pdf` | the page as four CCITT strips, each its own image, drawn bottom first |
| `hostile.pdf` | page 1: a 64 x 64 CCITT image whose `/DecodeParms` ask for 60000 x 60000 (and get them: an all-white Group 4 row is one bit); page 2: a JBIG2 image of 50000 x 50000; page 3: CCITT noise |

Each is under 100 KB. They are made by `make-scans.py` (in this folder):

```bash
python3 apps/app/tests/fixtures/scans/make-scans.py
```

It needs Python 3.10+ and Pillow built with libtiff and OpenJPEG. CCITT G4 is libtiff's encoder;
JPEG 2000 is OpenJPEG's; the JBIG2 stream is coded by the script itself (the MQ arithmetic coder of
ITU-T T.88 Annex E - `jbig2enc` was not available; the tests decode it with
`@dudko.dev/pdf-to-md-core`'s JBIG2 decoder, which is the check that it is right). The text is drawn
with Pillow's bundled default font.

Licence: the script and the files it writes are part of this repository, under its MIT licence.
No third-party stream or document is in them.
