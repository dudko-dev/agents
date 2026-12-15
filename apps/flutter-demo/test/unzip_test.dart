// The archive reader's guards (`lib/skills/unzip.dart`), a test per guard - the app's
// `tests/unzip.test.ts`, ported. A security boundary: each `guard:` test was seen to fail with
// its guard taken out.

import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart' show Inflate;
import 'package:dudko_agent_demo/skills/unzip.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/raw_zip.dart';

Matcher _code(UnzipCode code) => isA<UnzipError>().having((e) => e.code, 'code', code);

void _refused(Uint8List archive, UnzipCode code, [UnzipLimits limits = unzipLimits]) =>
    expect(() => readZip(archive, limits: limits), throwsA(_code(code)));

Uint8List _one(RawEntry e) => rawZip([e]);
String _text(Uint8List b) => utf8.decode(b);

void main() {
  group('reading an archive', () {
    test('deflated and stored, UTF-8 names, an empty file', () {
      final zip = rawZip([
        RawEntry('skill/SKILL.md', content: '# hello\n' * 50),
        const RawEntry('skill/заметки.txt', content: 'x', method: 0),
        const RawEntry('skill/empty.txt'),
      ]);
      final files = readZip(zip);
      expect(files.map((f) => f.name), ['skill/SKILL.md', 'skill/заметки.txt', 'skill/empty.txt']);
      expect(_text(files[0].bytes), '# hello\n' * 50);
      expect(files[2].bytes, isEmpty);
    });

    test('directories are listed and carry nothing; a comment after the end record is fine', () {
      final zip = rawZip(const [
        RawEntry('a/', mode: 0x41ed),
        RawEntry('a/b.md', content: 'text', mode: 0x81a4),
      ], comment: Uint8List.fromList(utf8.encode('made by a test')));
      expect(listZip(zip).map((e) => [e.name, e.directory]), [
        ['a', true],
        ['a/b.md', false],
      ]);
      expect(readZip(zip).map((f) => f.name), ['a/b.md']);
    });

    test('only the accepted files are unpacked', () {
      final zip = rawZip(const [
        RawEntry('a.md', content: 'a'),
        RawEntry('b.bin', content: 'b', declaredCrc: 1),
      ]);
      // b.bin is damaged, and never read.
      expect(readZip(zip, accept: (n) => n.endsWith('.md')).map((f) => f.name), ['a.md']);
    });

    test('guard: not an archive', () {
      _refused(Uint8List.fromList(utf8.encode('# just a Markdown file\n' * 4)), UnzipCode.notZip);
      _refused(Uint8List(0), UnzipCode.notZip);
    });
  });

  group('names', () {
    final bad = [
      '../evil.md',
      'a/../../evil.md',
      '/etc/passwd',
      r'a\b.md',
      r'..\..\evil.md',
      'C:/Windows/x.md',
      'c:evil.md',
      'a//b.md',
      './a.md',
      'a/./b.md',
      'a/..',
      'a\u0000.md',
      'a\u202e.md',
      'a\u200b.md',
      'a\nb.md',
      '${'x' * 100}.md',
      '${'d/' * 130}a.md',
    ];
    for (final name in bad) {
      test(
        'guard: refused, not repaired: ${jsonEncode(name.length > 40 ? name.substring(0, 40) : name)}',
        () {
          expect(() => unzipEntryName(name), throwsA(_code(UnzipCode.badName)));
          _refused(_one(RawEntry(name, content: 'x')), UnzipCode.badName);
        },
      );
    }
    test('guard: a name that is not UTF-8', () {
      _refused(
        _one(RawEntry(Uint8List.fromList([0xff, 0xfe, 0x2e, 0x6d, 0x64]), content: 'x')),
        UnzipCode.badName,
      );
    });
    test('guard: each refusal says which rule, an absolute path as such', () {
      String why(String name) {
        try {
          unzipEntryName(name);
        } on UnzipError catch (e) {
          return e.message;
        }
        return 'passed';
      }

      expect(why('/etc/passwd'), contains('absolute path'));
      expect(why('a//b.md'), contains('empty segment'));
      expect(why('../evil.md'), contains('".."'));
    });
    test('plain names pass as they are', () {
      for (final name in ['SKILL.md', 'my-skill/references/My Notes (v2).md', 'a/b/c.json']) {
        expect(unzipEntryName(name), name);
      }
    });
    test('guard: a directory entry with a hostile name is refused too', () {
      _refused(_one(const RawEntry('../up/')), UnzipCode.badName);
    });
  });

  group('kinds, flags and methods', () {
    test('guard: a symbolic link', () {
      _refused(
        _one(const RawEntry('link.md', content: '/etc/passwd', mode: 0xa1ff)),
        UnzipCode.link,
      );
      expect(
        () => readZip(_one(const RawEntry('link.md', content: '/etc/passwd', mode: 0xa1ff))),
        throwsA(isA<UnzipError>().having((e) => e.message, 'message', contains('symbolic link'))),
      );
    });
    test('guard: a device, a pipe or a socket', () {
      // 0o020644, 0o060644, 0o010644, 0o140644
      for (final mode in [0x21a4, 0x61a4, 0x11a4, 0xc1a4]) {
        _refused(_one(RawEntry('thing', content: 'x', mode: mode)), UnzipCode.link);
      }
    });
    test('guard: an encrypted entry, said as such', () {
      for (final flags in [0x0801, 0x0840, 0x2800]) {
        _refused(_one(RawEntry('a.md', content: 'x', flags: flags)), UnzipCode.encrypted);
      }
    });
    test('guard: plain in the directory, encrypted where the bytes are', () {
      for (final flags in [0x0801, 0x0840]) {
        _refused(_one(RawEntry('a.md', content: 'x', localFlags: flags)), UnzipCode.encrypted);
      }
    });
    test('guard: a compression method the reader does not have, said as such', () {
      for (final method in [1, 9, 12, 14, 93, 95, 99]) {
        _refused(
          _one(RawEntry('a.md', content: 'x', method: method, packed: Uint8List(4))),
          UnzipCode.method,
        );
      }
    });
    test('guard: one method in the directory, another where the bytes are', () {
      _refused(
        _one(const RawEntry('a.md', content: 'x', method: 0, localMethod: 8)),
        UnzipCode.corrupt,
      );
    });
  });

  group('the same name twice', () {
    test("guard: exactly, or by the letters' case only", () {
      _refused(
        rawZip(const [RawEntry('a.md', content: '1'), RawEntry('a.md', content: '2')]),
        UnzipCode.duplicate,
      );
      _refused(
        rawZip(const [RawEntry('A.md', content: '1'), RawEntry('a.MD', content: '2')]),
        UnzipCode.duplicate,
      );
    });
    test('guard: a file used as a directory', () {
      _refused(
        rawZip(const [RawEntry('a', content: '1'), RawEntry('a/b.md', content: '2')]),
        UnzipCode.duplicate,
      );
    });
  });

  group('size bounds', () {
    const small = UnzipLimits(maxEntries: 3, maxFileBytes: 1000, maxTotalBytes: 1500);
    test('guard: more entries than allowed', () {
      final entries = [for (var i = 0; i < 4; i++) RawEntry('f$i.md', content: 'x')];
      _refused(rawZip(entries), UnzipCode.tooMany, small);
      expect(readZip(rawZip(entries.sublist(0, 3)), limits: small), hasLength(3));
    });
    test('guard: an archive larger than allowed is not looked into', () {
      _refused(
        rawZip([RawEntry('a.md', content: 'x' * 200, method: 0)]),
        UnzipCode.tooLarge,
        const UnzipLimits(
          maxEntries: 3,
          maxFileBytes: 1000,
          maxTotalBytes: 1500,
          maxArchiveBytes: 100,
        ),
      );
    });
    test('guard: a file that declares more than the cap, refused before anything is unpacked', () {
      var unpacked = false;
      expect(
        () => readZip(
          _one(RawEntry('a.md', content: 'x' * 1001)),
          limits: small,
          inflate: (_, _) => unpacked = true,
        ),
        throwsA(_code(UnzipCode.tooLarge)),
      );
      expect(unpacked, isFalse);
    });
    test('guard: files that declare more than the total', () {
      _refused(
        rawZip([RawEntry('a.md', content: 'a' * 800), RawEntry('b.md', content: 'b' * 800)]),
        UnzipCode.tooLarge,
        small,
      );
    });
    test('guard: a file that LIES about its size is stopped while it unpacks', () {
      // The header says 10 bytes; the stream holds 5000. Counted as it is written, not believed.
      final zip = _one(RawEntry('a.md', content: 'x' * 5000, declaredSize: 10));
      var written = 0;
      expect(
        () => readZip(
          zip,
          limits: small,
          inflate: (packed, out) {
            final all = Inflate(packed).getBytes();
            for (var at = 0; at < all.length; at += 500) {
              written = at + 500;
              out.writeBytes(all.sublist(at, at + 500));
            }
          },
        ),
        throwsA(_code(UnzipCode.tooLarge)),
      );
      expect(written, lessThanOrEqualTo(1500), reason: 'stopped at the first write over the cap');
      // And the real inflater, byte by byte and by back-references, is stopped too.
      _refused(zip, UnzipCode.tooLarge, small);
    });
    test('guard: a file that lies about its size is stopped at the total of all files', () {
      _refused(
        rawZip([
          RawEntry('a.md', content: 'a' * 900),
          RawEntry('b.md', content: 'b' * 900, declaredSize: 5),
        ]),
        UnzipCode.tooLarge,
        small,
      );
    });
    test('guard: a size that is simply wrong', () {
      _refused(_one(RawEntry('a.md', content: 'x' * 50, declaredSize: 49)), UnzipCode.corrupt);
      _refused(
        _one(RawEntry('a.md', content: 'x' * 50, method: 0, declaredSize: 60)),
        UnzipCode.corrupt,
      );
    });
    test('guard: a checksum that does not match', () {
      _refused(
        _one(const RawEntry('a.md', content: 'hello', declaredCrc: 0x12345678)),
        UnzipCode.corrupt,
      );
    });
    test('guard: a zip bomb - far more unpacked than packed', () {
      // 1 MiB of zeros packs to ~1 KiB: within the size caps, refused by the ratio.
      final bomb = _one(RawEntry('a.md', content: Uint8List(1024 * 1024)));
      expect(bomb.length, lessThan(4096));
      _refused(bomb, UnzipCode.ratio);
      // The same ratio below the floor is a small file of zeros, and fine.
      expect(readZip(_one(RawEntry('a.md', content: Uint8List(100000)))), hasLength(1));
    });
    test('guard: entries that share one packed stream (the overlapping bomb)', () {
      _refused(
        rawZip([
          RawEntry('a.md', content: 'x' * 3000),
          RawEntry('b.md', content: 'x' * 3000, sameDataAs: 0),
        ]),
        UnzipCode.corrupt,
      );
    });
    test('guard: ZIP64, several parts, a directory that runs off the file', () {
      _refused(rawZip(const [RawEntry('a.md', content: 'x')], count: 0xffff), UnzipCode.tooMany);
      final cut = rawZip(const [RawEntry('a.md', content: 'x')]);
      ByteData.sublistView(cut).setUint32(cut.length - 22 + 16, cut.length, Endian.little);
      _refused(cut, UnzipCode.corrupt);
      final parts = rawZip(const [RawEntry('a.md', content: 'x')]);
      ByteData.sublistView(parts).setUint16(parts.length - 22 + 4, 1, Endian.little);
      _refused(parts, UnzipCode.corrupt);
    });
    test('guard: packed bytes that are not DEFLATE', () {
      _refused(
        _one(
          RawEntry('a.md', content: 'hello', packed: Uint8List.fromList([0xff, 0xff, 0xff, 0xff])),
        ),
        UnzipCode.corrupt,
      );
    });
  });

  test('an archive inside an archive stays a file: nothing in it is listed or opened', () {
    final inner = rawZip(const [RawEntry('evil/SKILL.md', content: 'inner')]);
    final files = readZip(
      rawZip([const RawEntry('outer.md', content: 'o'), RawEntry('inner.zip', content: inner)]),
    );
    expect(files.map((f) => f.name), ['outer.md', 'inner.zip']);
    expect(files[1].bytes, hasLength(inner.length));
  });
}
