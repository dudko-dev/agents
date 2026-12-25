// The workspace (`VirtualFileSystem`) and its tools (`createFileTools`): the browser core's
// `tests/files-images.test.ts` cases, ported - the paths, the size cap, namespaces, data URLs,
// the change stream, list / read (line ranges) / write (append, serialised) / delete, and the
// `file.written` / `file.deleted` events.

import 'dart:convert';
import 'dart:math';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

Future<Object?> call(
  ToolSet tools,
  String name,
  Map<String, Object?> args, [
  ToolRunContext? run,
]) => Future.value(tools[name]!.execute!(args, ToolCallOptions(toolCallId: 'c', agentRun: run)));

/// A [MemoryVfsStore] that lists headers, and counts how it was listed.
class _Headers extends MemoryVfsStore implements VfsHeaderStore {
  int listedByHeader = 0;
  int listedWithContent = 0;
  String? broken;

  @override
  Future<List<VirtualFileInfo>> infos(String prefix) async {
    listedByHeader++;
    return [for (final f in await super.all(prefix)) f.info];
  }

  @override
  Future<List<VirtualFile>> all(String prefix) async {
    listedWithContent++;
    return super.all(prefix);
  }

  @override
  Future<VirtualFile?> get(String key) async {
    if (key == broken) throw StateError('the content is gone');
    return super.get(key);
  }
}

void main() {
  test('normalizePath: absolute, collapsed, and never above the root', () {
    expect(normalizePath('notes/./a//b.md'), '/notes/a/b.md');
    expect(normalizePath('/x/../y.txt'), '/y.txt');
    expect(normalizePath(r'a\b.txt'), '/a/b.txt');
    expect(
      () => normalizePath('../etc/passwd'),
      throwsA(predicate((e) => '$e'.contains('escapes the root'))),
    );
    expect(() => normalizePath('/'), throwsA(predicate((e) => '$e'.contains('required'))));
  });

  test('a store that lists headers is never asked for content to list', () async {
    final store = _Headers();
    final vfs = VirtualFileSystem(store: store, namespace: 'ns');
    await vfs.write('/b.txt', 'two');
    await vfs.write('/dir/a.txt', 'one');
    await VirtualFileSystem(store: store, namespace: 'other').write('/c.txt', 'no');
    expect([for (final f in await vfs.list()) f.path], ['/b.txt', '/dir/a.txt']);
    expect([for (final f in await vfs.list('/dir')) f.path], ['/dir/a.txt']);
    expect((await vfs.list()).first.size, 3);
    expect(store.listedWithContent, 0);
    expect(store.listedByHeader, 3);
    // Listed and not readable: still removed, and said.
    store.broken = 'ns:/b.txt';
    await expectLater(vfs.read('/b.txt'), throwsStateError);
    final changes = <VfsChange>[];
    vfs.changes.listen(changes.add);
    expect(await vfs.delete('/b.txt'), isTrue);
    expect(changes, [(type: 'delete', path: '/b.txt')]);
    expect([for (final f in await vfs.list()) f.path], ['/dir/a.txt']);
  });

  test('write, read, list by prefix, data URLs, delete, change events', () async {
    final vfs = VirtualFileSystem();
    final changes = <String>[];
    vfs.changes.listen((c) => changes.add('${c.type}:${c.path}'));
    await vfs.write('/docs/a.md', '# A');
    await vfs.write('docs/b.txt', 'bee');
    await vfs.writeDataUrl('/img/dot.png', png);
    expect((await vfs.list()).map((f) => f.path), ['/docs/a.md', '/docs/b.txt', '/img/dot.png']);
    expect((await vfs.list('/docs')).map((f) => f.path), ['/docs/a.md', '/docs/b.txt']);
    final a = await vfs.read('/docs/a.md');
    expect(a?.content, '# A');
    expect(a?.mimeType, 'text/markdown');
    final img = await vfs.read('/img/dot.png');
    expect(img?.encoding, 'base64');
    expect(img?.mimeType, 'image/png');
    expect(img?.size, 70);
    expect(await vfs.readDataUrl('/img/dot.png'), png);
    expect(await vfs.delete('/docs/b.txt'), isTrue);
    expect(await vfs.delete('/docs/b.txt'), isFalse);
    expect(await vfs.read('/docs/b.txt'), isNull);
    expect(changes, [
      'write:/docs/a.md',
      'write:/docs/b.txt',
      'write:/img/dot.png',
      'delete:/docs/b.txt',
    ]);
    await vfs.clear();
    expect(await vfs.list(), isEmpty);
  });

  test('namespaces in one store do not see each other; a record round-trips', () async {
    final store = MemoryVfsStore();
    final a = VirtualFileSystem(store: store, namespace: 'a');
    final b = VirtualFileSystem(store: store, namespace: 'b');
    await a.write('/x.txt', 'from a');
    expect(await b.list(), isEmpty);
    expect((await a.list()).length, 1);
    final f = (await a.read('/x.txt'))!;
    expect(VirtualFile.fromJson(jsonDecode(jsonEncode(f.toJson())))!.content, 'from a');
    expect(VirtualFile.fromJson({'path': 1}), isNull);
  });

  test('refuses a file above the size cap', () async {
    final vfs = VirtualFileSystem(maxFileBytes: 4);
    await expectLater(
      vfs.write('/big.txt', 'hello'),
      throwsA(predicate((e) => '$e'.contains('limit is 4'))),
    );
    await expectLater(vfs.write('/big.txt', 'ж' * 3), throwsA(anything)); // 6 bytes of UTF-8
  });

  test(
    'createFileTools: list / read / write / delete, read-only tools marked, binary refused',
    () async {
      final vfs = VirtualFileSystem();
      final tools = createFileTools(vfs);
      expect(tools.keys, ['fs_list', 'fs_read', 'fs_write', 'fs_delete']);
      expect(tools['fs_read']!.readOnly, isTrue);
      expect(tools['fs_list']!.readOnly, isTrue);
      expect(tools['fs_write']!.readOnly, isFalse);
      expect(tools['fs_delete']!.readOnly, isFalse);
      expect(await call(tools, 'fs_write', {'path': '/r.md', 'content': 'report'}), {
        'written': '/r.md',
        'size': 6,
      });
      expect(await call(tools, 'fs_read', {'path': '/r.md'}), 'report');
      await expectLater(
        call(tools, 'fs_read', {'path': '/nope'}),
        throwsA(predicate((e) => '$e'.contains('files: /r.md'))),
      );
      await vfs.writeDataUrl('/p.png', png);
      expect('${await call(tools, 'fs_read', {'path': '/p.png'})}', contains('binary file'));
      expect(await call(tools, 'fs_list', {}), [
        {'path': '/p.png', 'mimeType': 'image/png', 'size': 70},
        {'path': '/r.md', 'mimeType': 'text/markdown', 'size': 6},
      ]);
      expect(await call(tools, 'fs_delete', {'path': '/r.md'}), {'deleted': true});
      expect(createFileTools(vfs, const FileToolsOptions(readOnly: true, prefix: 'ws_')).keys, [
        'ws_list',
        'ws_read',
      ]);
    },
  );

  test('fs_write append: adds, creates, refuses a binary file, never past the cap', () async {
    final vfs = VirtualFileSystem(maxFileBytes: 16);
    final tools = createFileTools(vfs);
    await call(tools, 'fs_write', {'path': '/a.html', 'content': '<p>', 'append': true});
    await call(tools, 'fs_write', {'path': '/a.html', 'content': 'hi</p>', 'append': true});
    expect(await call(tools, 'fs_read', {'path': '/a.html'}), '<p>hi</p>');
    await call(tools, 'fs_write', {'path': '/a.html', 'content': 'new'});
    expect(await call(tools, 'fs_read', {'path': '/a.html'}), 'new');
    await expectLater(
      call(tools, 'fs_write', {'path': '/a.html', 'content': 'x' * 14, 'append': true}),
      throwsA(predicate((e) => '$e'.contains('limit is 16'))),
    );
    expect(await call(tools, 'fs_read', {'path': '/a.html'}), 'new');
    final roomy = VirtualFileSystem();
    await roomy.writeDataUrl('/p.png', png);
    await expectLater(
      call(createFileTools(roomy), 'fs_write', {'path': '/p.png', 'content': 'x', 'append': true}),
      throwsA(predicate((e) => '$e'.contains('append adds to text files only'))),
    );
  });

  test(
    'appends at the same time all land, in call order, through any spelling of the path',
    () async {
      final vfs = VirtualFileSystem();
      final tools = createFileTools(vfs);
      await call(tools, 'fs_write', {'path': '/log.md', 'content': 'A'});
      await Future.wait([
        call(tools, 'fs_write', {'path': '/log.md', 'content': 'B', 'append': true}),
        call(tools, 'fs_write', {'path': 'log.md', 'content': 'C', 'append': true}),
        call(tools, 'fs_write', {'path': '/./log.md', 'content': 'D', 'append': true}),
      ]);
      expect(await call(tools, 'fs_read', {'path': '/log.md'}), 'ABCD');
      final small = createFileTools(VirtualFileSystem(maxFileBytes: 4));
      final big = call(small, 'fs_write', {'path': '/s.md', 'content': 'xxxxxx'});
      final ok = call(small, 'fs_write', {'path': '/s.md', 'content': 'ok', 'append': true});
      await expectLater(big, throwsA(anything));
      await ok;
      expect(await call(small, 'fs_read', {'path': '/s.md'}), 'ok');
    },
  );

  test('fs_read takes a line range; the cap cuts at a whole line and says where to read on', () async {
    final vfs = VirtualFileSystem();
    final lines = [for (var i = 1; i <= 12; i++) 'line $i'];
    await vfs.write('/long.md', '${lines.join('\n')}\n');
    final tools = createFileTools(vfs, const FileToolsOptions(maxReadChars: 30));
    expect(
      '${await call(tools, 'fs_read', {'path': '/long.md'})}',
      matches(RegExp(r'^line 1\n.*truncated', dotAll: true)),
    );
    expect(
      await call(tools, 'fs_read', {'path': '/long.md', 'startLine': 3, 'endLine': 4}),
      '[/long.md, lines 3-4 of 12]\nline 3\nline 4',
    );
    expect(
      await call(tools, 'fs_read', {'path': '/long.md', 'startLine': 11}),
      '[/long.md, lines 11-12 of 12]\nline 11\nline 12',
    );
    expect(
      await call(tools, 'fs_read', {'path': '/long.md', 'startLine': 12, 'endLine': 99}),
      '[/long.md, lines 12-12 of 12]\nline 12',
    );
    expect(
      await call(tools, 'fs_read', {'path': '/long.md', 'startLine': 1, 'endLine': 12}),
      '[/long.md, lines 1-4 of 12]\nline 1\nline 2\nline 3\nline 4\n… [truncated at 30 chars: read on from line 5]',
    );
    await vfs.write('/wide.txt', '${'x' * 50}\nend');
    expect(
      await call(tools, 'fs_read', {'path': '/wide.txt', 'startLine': 1}),
      '[/wide.txt, lines 1-1 of 2]\n${'x' * 30}… [line cut]\n… [truncated at 30 chars: read on from line 2]',
    );
    await expectLater(
      call(tools, 'fs_read', {'path': '/long.md', 'startLine': 13}),
      throwsA(predicate((e) => '$e'.contains('has 12 lines; startLine 13 is past its end'))),
    );
    await expectLater(
      call(tools, 'fs_read', {'path': '/long.md', 'startLine': 5, 'endLine': 4}),
      throwsA(predicate((e) => '$e'.contains('endLine (4) is before startLine (5)'))),
    );
    for (final startLine in <Object>[0, -1, 1.5, '2']) {
      await expectLater(
        call(tools, 'fs_read', {'path': '/long.md', 'startLine': startLine}),
        throwsA(predicate((e) => '$e'.contains('startLine is a whole number'))),
      );
    }
    await expectLater(
      call(tools, 'fs_read', {'path': '/long.md', 'endLine': 0}),
      throwsA(predicate((e) => '$e'.contains('endLine is a whole number'))),
    );
    await vfs.writeDataUrl('/p.png', png);
    expect(
      '${await call(tools, 'fs_read', {'path': '/p.png', 'startLine': 1})}',
      contains('binary file'),
    );
    final schema = tools['fs_read']!.inputSchema;
    expect((schema['properties']! as Map).keys, ['path', 'startLine', 'endLine']);
    expect(schema['required'], ['path']);
  });

  test(
    'file.written / file.deleted: after a write that succeeded, a delete of a file there',
    () async {
      final vfs = VirtualFileSystem(maxFileBytes: 64);
      final tools = createFileTools(vfs);
      final events = <Map<String, Object?>>[];
      const step = PlanStep(id: 's1', description: 'write');
      final run = ToolRunContext(
        emit: (e) => events.add(e.toJson()),
        step: step,
        addUsage: (u, [p]) {},
        approve: (n, i, r, [s]) async {},
      );
      await call(tools, 'fs_write', {'path': 'site/index.html', 'content': '<p>hi</p>'}, run);
      expect(events, [
        {
          'type': 'file.written',
          'path': '/site/index.html',
          'mediaType': 'text/html',
          'bytes': 9,
          'step': step.toJson(),
        },
      ]);
      await expectLater(
        call(tools, 'fs_write', {'path': '/big.txt', 'content': 'x' * 65}, run),
        throwsA(anything),
      );
      expect(events.length, 1);
      await call(tools, 'fs_read', {'path': '/site/index.html'}, run);
      await call(tools, 'fs_list', {}, run);
      expect(events.length, 1);
      await call(tools, 'fs_delete', {'path': 'site/./index.html'}, run);
      expect(events[1], {
        'type': 'file.deleted',
        'path': '/site/index.html',
        'step': step.toJson(),
      });
      await call(tools, 'fs_delete', {'path': '/site/index.html'}, run);
      expect(events.length, 2);
      expect(await call(tools, 'fs_write', {'path': '/a.txt', 'content': 'a'}), {
        'written': '/a.txt',
        'size': 1,
      });
    },
  );

  group('base64 as the browser reads it (`atob`)', () {
    VirtualFile stored(String content) => VirtualFile(
      path: '/a.bin',
      content: content,
      encoding: 'base64',
      mimeType: 'application/octet-stream',
      size: 0,
      updatedAt: 0,
    );

    test('a file written without padding is listed and opens', () async {
      final vfs = VirtualFileSystem();
      // What a model's `fs_write` with `encoding: 'base64'` gives: "hello", no `=`.
      await vfs.write('/a.bin', 'aGVsbG8', encoding: 'base64');
      await vfs.writeDataUrl('/dot.png', png.replaceAll('=', ''));
      expect(
        [for (final f in await vfs.list()) '${f.path} ${f.size}'],
        ['/a.bin 5', '/dot.png 70'],
      );
      expect((await vfs.read('/a.bin'))!.bytes, utf8.encode('hello'));
      expect((await vfs.read('/a.bin'))!.text, 'hello');
      expect((await vfs.read('/dot.png'))!.bytes, base64Decode(png.split(',').last));
    });

    test('padded or not, broken into lines, or in the url alphabet: the same bytes', () {
      final random = Random(7);
      for (var length = 0; length < 80; length++) {
        final bytes = [for (var i = 0; i < length; i++) random.nextInt(256)];
        for (final padded in [base64Encode(bytes), base64UrlEncode(bytes)]) {
          final bare = padded.replaceAll('=', '');
          final broken = StringBuffer(' ');
          for (var i = 0; i < padded.length; i++) {
            broken
              ..write(padded[i])
              ..write(const ['', '', ' ', '\n', '\r\n', '\t', '\f'][random.nextInt(7)]);
          }
          for (final text in [padded, bare, '$broken', '$bare\n']) {
            expect(stored(text).bytes, bytes, reason: jsonEncode(text));
          }
        }
      }
    });

    test('bits left over in the last character are dropped, as `atob` drops them', () {
      for (final (text, bytes) in [
        ('YR', 'a'),
        ('YR==', 'a'),
        ('Yf', 'a'),
        ('YWJ', 'ab'),
        ('YWJ=', 'ab'),
        ('YWJjZB', 'abcd'),
      ]) {
        expect(stored(text).bytes, utf8.encode(bytes), reason: text);
      }
      // The url alphabet's two last characters too.
      expect(stored('__').bytes, [255]);
      expect(stored('-_-').bytes, [251, 255]);
    });

    test('what `base64Decode` took before is taken as before', () {
      // Padding written as in a url: not `atob`'s, but it opened here.
      expect(stored('YQ%3D%3D').bytes, utf8.encode('a'));
      expect(stored('ab-_').bytes, base64Decode('ab+/'));
    });

    test('what is not base64 is still refused', () {
      for (final text in [
        '!!!',
        'not base64 at all!',
        'a',
        'abcde',
        'YQ=',
        'ab=',
        'YQ===',
        'YWJj=',
        'YWJj====',
        '=',
        '==',
        '====',
        'YQ==YQ==',
        'Y=Q',
        'Y!Q',
        'YQ\u00a0',
        'YQ\u000b',
        'YQ,,',
      ]) {
        expect(() => stored(text).bytes, throwsFormatException, reason: jsonEncode(text));
        expect(() => stored(text).text, throwsFormatException, reason: jsonEncode(text));
      }
    });
  });
}
