// What an update's archive may hold (`lib/update/archive_io.dart`): plain files, folders and
// links that stay inside. Anything else refuses the whole archive, and nothing is written outside
// the folder it is unpacked into.

@TestOn('linux || mac-os')
library;

import 'dart:io';

import 'package:dudko_agent_app/update/archive_io.dart';
import 'package:dudko_agent_app/update/release.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

import 'helpers/fake_build.dart';
import 'helpers/raw_zip.dart';

const _link = 0xa1ff;
const _fifo = 0x11a4;

final _refused = throwsA(
  isA<UpdateError>().having((e) => e.problem, 'problem', UpdateProblem.archive),
);

void main() {
  late Directory tmp;
  late String into;
  setUp(() {
    tmp = Directory.systemTemp.createTempSync('archive-test-');
    into = p.join(tmp.path, 'deep', 'into');
    Directory(into).createSync(recursive: true);
  });
  tearDown(() => tmp.deleteSync(recursive: true));

  /// Everything under [tmp] that is not under [into] (but the archive itself).
  List<String> outside() => [
    for (final e in tmp.listSync(recursive: true, followLinks: false))
      if (!p.isWithin(into, e.path) && e.path != into && e.path != p.dirname(into))
        if (!p.basename(e.path).startsWith('archive.')) e.path,
  ];

  String write(String name, List<int> bytes) =>
      (File(p.join(tmp.path, name))..writeAsBytesSync(bytes)).path;

  String zip(List<RawEntry> entries) => write('archive.zip', rawZip(entries));
  String tar(List<TarEntry> entries) => write('archive.tar.gz', tarGz(entries));

  test('a zip with folders, files and backslashes is unpacked', () {
    extractZip(
      zip([
        const RawEntry('data/'),
        const RawEntry(r'data\flutter_assets\a.txt', content: 'a'),
        const RawEntry('ai_agent.exe', content: 'program', method: 0),
      ]),
      into,
      ArchiveRules.windows,
    );
    expect(File(p.join(into, 'data', 'flutter_assets', 'a.txt')).readAsStringSync(), 'a');
    expect(File(p.join(into, 'ai_agent.exe')).readAsStringSync(), 'program');
  });

  test('a tarball keeps links that stay inside and says which files run', () async {
    final runs = await extractTarGz(
      tar(const [
        TarEntry('./', type: '5'),
        TarEntry('./lib/', type: '5'),
        TarEntry('./lib/a.so.1', content: 'so'),
        TarEntry('./lib/a.so', type: '2', link: 'a.so.1'),
        TarEntry('./ai_agent', content: 'run', mode: 493),
      ]),
      into,
    );
    expect(Link(p.join(into, 'lib', 'a.so')).targetSync(), 'a.so.1');
    expect(File(p.join(into, 'lib', 'a.so')).readAsStringSync(), 'so');
    expect(runs, [p.join(into, 'ai_agent')]);
  });

  test('a long name of GNU tar is read', () async {
    final long = 'data/${'x' * 90}/${'y' * 90}.txt';
    await extractTarGz(
      tar([
        TarEntry('././@LongLink', type: 'L', content: '$long\x00'),
        const TarEntry('data/cut', content: 'found'),
      ]),
      into,
    );
    expect(File(p.join(into, long)).readAsStringSync(), 'found');
  });

  group('GUARD: a zip is refused whole, and writes nothing outside', () {
    final cases = <String, List<RawEntry>>{
      'a climbing name': const [RawEntry('../evil', content: 'x')],
      'a climbing name inside': const [RawEntry('data/../../evil', content: 'x')],
      'a backslash climb': const [RawEntry(r'data\..\..\evil', content: 'x')],
      'an absolute name': const [RawEntry('/tmp/evil', content: 'x')],
      'a drive letter': const [RawEntry('C:/evil', content: 'x')],
      'a stream name': const [RawEntry('a.exe:stream', content: 'x')],
      'a trailing dot': const [RawEntry('evil./x', content: 'x')],
      'a device name': const [RawEntry('data/CON.txt', content: 'x')],
      'a control character': const [RawEntry('a\x00b', content: 'x')],
      'a name twice': const [RawEntry('a', content: 'x'), RawEntry('A', content: 'y')],
      'a file under a file': const [RawEntry('a', content: 'x'), RawEntry('a/b', content: 'y')],
      'a link': const [RawEntry('a', content: 'b', mode: _link)],
      'a pipe': const [RawEntry('a', content: 'x', mode: _fifo)],
      'an encrypted entry': const [RawEntry('a', content: 'x', flags: 0x0801)],
      'a wrong size': const [RawEntry('a', content: 'xxxx', declaredSize: 1)],
      'a wrong checksum': const [RawEntry('a', content: 'x', declaredCrc: 1)],
      'another method in the local header': const [
        RawEntry('a', content: 'x', method: 8, localMethod: 0),
      ],
    };
    for (final MapEntry(key: what, value: entries) in cases.entries) {
      test(what, () {
        final path = zip(entries);
        expect(() => extractZip(path, into, ArchiveRules.windows), _refused);
        expect(outside(), isEmpty);
      });
    }

    test('a link that leads out, in a macOS zip', () {
      for (final entries in const [
        [RawEntry('App.app/a', content: '../../..', mode: _link)],
        [RawEntry('App.app/a', content: '/etc', mode: _link)],
        // Each target stays inside by its words; together they climb out.
        [
          RawEntry('d/', mode: 0x41ed),
          RawEntry('d/up', content: '..', mode: _link),
          RawEntry('e/f/g', content: '../../d/up/..', mode: _link),
        ],
        [RawEntry('a', content: 'b', mode: _link), RawEntry('a/x', content: 'x')],
      ]) {
        Directory(into).deleteSync(recursive: true);
        Directory(into).createSync();
        final path = zip(entries);
        expect(() => extractZip(path, into, ArchiveRules.macos), _refused, reason: '$entries');
        expect(outside(), isEmpty);
      }
    });

    test('too many entries or too many bytes', () {
      final path = zip(const [RawEntry('a', content: '1234'), RawEntry('b', content: '5678')]);
      expect(
        () => extractZip(path, into, ArchiveRules.windows, const ArchiveLimits(maxEntries: 1)),
        _refused,
      );
      expect(
        () => extractZip(path, into, ArchiveRules.windows, const ArchiveLimits(maxBytes: 7)),
        _refused,
      );
    });

    test('a file that is no zip, or cut short', () {
      expect(
        () => extractZip(write('archive.no', [1, 2, 3]), into, ArchiveRules.windows),
        _refused,
      );
      final whole = rawZip(const [RawEntry('a', content: 'x')]);
      expect(
        () => extractZip(
          write('archive.cut', whole.sublist(0, whole.length - 3)),
          into,
          ArchiveRules.windows,
        ),
        _refused,
      );
    });

    test('checkZip judges what ditto would unpack', () {
      expect(
        () => checkZip(zip(const [RawEntry('App.app/../../x', content: 'x')]), ArchiveRules.macos),
        _refused,
      );
      // Links too: `ditto` would make them before the unpacked tree could be looked at.
      for (final target in ['/etc', '../../..', r'a\b']) {
        expect(
          () => checkZip(
            zip([RawEntry('App.app/a', content: target, mode: _link)]),
            ArchiveRules.macos,
          ),
          _refused,
          reason: target,
        );
      }
      checkZip(
        zip(const [
          RawEntry('App.app/Contents/x', content: 'x'),
          RawEntry('App.app/y', content: 'Contents/x', mode: _link),
        ]),
        ArchiveRules.macos,
      );
    });
  });

  group('GUARD: a tarball is refused whole, and writes nothing outside', () {
    final cases = <String, List<TarEntry>>{
      'a climbing name': const [TarEntry('../evil', content: 'x')],
      'an absolute name': const [TarEntry('/tmp/evil', content: 'x')],
      'a climbing long name': const [
        TarEntry('././@LongLink', type: 'L', content: '../evil\x00'),
        TarEntry('a', content: 'x'),
      ],
      'a climbing pax path': const [
        TarEntry('pax', type: 'x', content: '16 path=../evil\n'),
        TarEntry('a', content: 'x'),
      ],
      'a link out': const [TarEntry('a', type: '2', link: '../../evil')],
      'an absolute link': const [TarEntry('a', type: '2', link: '/etc/passwd')],
      'a link that leads nowhere': const [TarEntry('a', type: '2', link: 'missing')],
      'a file through a link': const [
        TarEntry('d', type: '2', link: '.'),
        TarEntry('d/x', content: 'x'),
      ],
      'links that climb out together': const [
        TarEntry('d/', type: '5'),
        TarEntry('d/up', type: '2', link: '..'),
        TarEntry('e/', type: '5'),
        TarEntry('e/f', type: '2', link: '../d/up/..'),
      ],
      'a hard link': const [TarEntry('a', content: ''), TarEntry('b', type: '1', link: 'a')],
      'a device': const [TarEntry('a', type: '3')],
      'a pipe': const [TarEntry('a', type: '6')],
      'a name twice': const [TarEntry('a', content: 'x'), TarEntry('a', content: 'y')],
    };
    for (final MapEntry(key: what, value: entries) in cases.entries) {
      test(what, () async {
        final path = tar(entries);
        await expectLater(extractTarGz(path, into), _refused);
        expect(outside(), isEmpty);
      });
    }

    test('damaged, cut short, or too large', () async {
      // Content gzip cannot squeeze, so that half of the bytes is half of the file.
      var seed = 1;
      final noise = String.fromCharCodes([
        for (var i = 0; i < 8000; i++) 33 + (seed = (seed * 1103515245 + 12345) % 2147483648) % 90,
      ]);
      final whole = tarGz([TarEntry('a', content: noise)]);
      await expectLater(
        extractTarGz(write('archive.cut', whole.sublist(0, whole.length ~/ 2)), into),
        _refused,
      );
      await expectLater(extractTarGz(write('archive.no', [1, 2, 3, 4]), into), _refused);
      await expectLater(
        extractTarGz(
          tar(const [TarEntry('b', content: '12345678')]),
          into,
          const ArchiveLimits(maxBytes: 7),
        ),
        _refused,
      );
    });
  });
}
