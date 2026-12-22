// A file of the workspace kept as base64 with no padding (a model's `fs_write`, a data URL), over
// IndexedDB in a browser: written through the storage ports, and moved from the previous release's
// sembast_web database.

@TestOn('browser')
library;

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart' show VirtualFileSystem;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show PortVfsStore, openAgentDatabase;
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart' show IndexedDbStorage;
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast.dart';

final _stamp = DateTime.now().microsecondsSinceEpoch;
var _count = 0;

/// A name that no other test of the run uses (IndexedDB outlives a test).
String fresh(String what) => 'b64-$what-$_stamp-${_count++}';

void main() {
  late IndexedDbStorage store;
  late String name;

  setUp(() async {
    name = fresh('new');
    store = await IndexedDbStorage.open(name, broadcast: false);
  });
  tearDown(() async {
    await store.close();
    await IndexedDbStorage.deleteDatabase(name);
  });

  test('a file written without padding is stored, and comes back padded', () async {
    final workspace = VirtualFileSystem(store: PortVfsStore(store), namespace: 'a');
    await workspace.write('/hello.bin', 'aGVsbG8', encoding: 'base64');
    await workspace.writeDataUrl('/p.png', 'data:image/png;base64,iVBORw0KGgo');
    expect(
      [for (final f in await workspace.list()) '${f.path} ${f.size}'],
      ['/hello.bin 5', '/p.png 8'],
    );
    expect((await workspace.read('/hello.bin'))!.content, 'aGVsbG8=');
    expect((await workspace.read('/hello.bin'))!.bytes, utf8.encode('hello'));
    await expectLater(
      workspace.write('/hello.bin', 'not base64!', encoding: 'base64'),
      throwsFormatException,
    );
    expect((await workspace.read('/hello.bin'))!.content, 'aGVsbG8=');
  });

  test('the move takes such a file as a file, and it opens', () async {
    final oldName = fresh('old');
    final old = await openAgentDatabase(name: oldName);
    final files = stringMapStoreFactory.store('files');
    for (final (path, content) in [
      ('/hello.bin', 'aGVsbG8'),
      ('/url.bin', '-_8'),
      ('/broken.bin', 'aGVsbG8!'),
    ]) {
      await files.record('workspace:$path').put(old, {
        'path': path,
        'content': content,
        'encoding': 'base64',
        'mimeType': 'application/octet-stream',
        'size': 1,
        'updatedAt': 555,
      });
    }
    await old.close();
    final legacy = await openLegacyDatabase(oldName);
    final report = await migrateFromSembast(legacy: legacy, backend: store);
    await legacy.close();
    expect(report.ok, isTrue, reason: '$report');
    expect(report['files']!.migrated, 2);
    expect(report['files']!.carried, 1);
    final workspace = VirtualFileSystem(store: PortVfsStore(store), namespace: 'workspace');
    expect([for (final f in await workspace.list()) f.path], ['/hello.bin', '/url.bin']);
    expect((await workspace.read('/hello.bin'))!.bytes, utf8.encode('hello'));
    expect((await workspace.read('/url.bin'))!.bytes, [251, 255]);
  });
}
