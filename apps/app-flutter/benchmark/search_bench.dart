// What "Search my files and chats" costs on a store of a few thousand chunks: the first search
// after a start, the memory the index holds, and saving a chat. Not a test (it asserts nothing
// that depends on the machine) and not part of `flutter test`; run it by name:
//
//   flutter test --enable-vmservice benchmark/search_bench.dart
//
// `--dart-define=BENCH_SCALE=3` makes the corpus three times as large and lifts the cap on the
// text (here only) to hold it: what a larger limit would cost. The cap on vectors stays.
//
// The store is the real SQLite one, in its own isolate as the app runs it, in a temporary
// directory. The corpus is made from a fixed seed: 200 Markdown files and 150 chats of 20
// messages, about 5,000 chunks and 4.7 million characters. Vectors come from a stand-in for a
// model on the device (384 numbers a text, costing nothing), so what is measured is the index's own.

import 'dart:async';
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io';
import 'dart:isolate';
import 'dart:math' as math;

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal, VirtualFileSystem;
import 'package:dudko_agent_app/search/embed.dart';
import 'package:dudko_agent_app/search/index.dart';
import 'package:dudko_agent_app/search/limits.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';
import 'package:flutter_test/flutter_test.dart';

const _scale = int.fromEnvironment('BENCH_SCALE', defaultValue: 1);
const _files = 200 * _scale;
const _chats = 150 * _scale;
const _messages = 20;
const _queries = ['kalo mirpa', 'velo tunsa drimo', 'pimo'];

/// Words of two or three syllables, more often the earlier ones (as in a language).
class _Words {
  _Words(int seed) : _random = math.Random(seed) {
    const consonants = 'bdfgklmnprstvz';
    const vowels = 'aeiou';
    String syllable() =>
        consonants[_random.nextInt(consonants.length)] + vowels[_random.nextInt(vowels.length)];
    final made = <String>{};
    while (made.length < 12000) {
      made.add([for (var i = 0; i < 2 + _random.nextInt(2); i++) syllable()].join());
    }
    words = made.toList();
    var total = 0.0;
    for (var i = 0; i < words.length; i++) {
      total += 1 / math.pow(i + 3, 1.05);
      _upTo.add(total);
    }
  }

  final math.Random _random;
  late final List<String> words;
  final _upTo = <double>[];

  String next() {
    final at = _random.nextDouble() * _upTo.last;
    var low = 0;
    var high = _upTo.length - 1;
    while (low < high) {
      final mid = (low + high) >> 1;
      if (_upTo[mid] < at) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return words[low];
  }

  String prose(int chars) {
    final out = StringBuffer();
    while (out.length < chars) {
      out
        ..write(next())
        ..write(_random.nextInt(12) == 0 ? '. ' : ' ');
    }
    return out.toString().trim();
  }
}

class _Embedder implements LocalEmbedder {
  @override
  String get key => 'device|bench|384';

  @override
  int get maxPerCall => 32;

  @override
  Future<({List<List<num>> vectors, int? tokens})> embed(
    List<String> texts,
    EmbedPurpose purpose,
    AbortSignal signal,
  ) async => (
    vectors: [
      for (final t in texts)
        () {
          final random = math.Random(t.hashCode);
          return [for (var i = 0; i < 384; i++) random.nextDouble() - 0.5];
        }(),
    ],
    tokens: null,
  );
}

/// The store as it is, counting what is asked of it.
class _Counted implements StorageBackend {
  _Counted(this.inner);
  final StorageBackend inner;
  final calls = <String, int>{};

  @override
  Future<Object?> call(String op, Map<String, Object?> args) {
    calls[op] = (calls[op] ?? 0) + 1;
    return inner.call(op, args);
  }

  @override
  Stream<StorageNotice> get notices => inner.notices;

  @override
  Future<void> close() => inner.close();
}

/// The bytes the Dart heap holds, after a full collection.
Future<int> _heap() async {
  var info = await developer.Service.getInfo();
  if (info.serverUri == null) {
    info = await developer.Service.controlWebServer(enable: true, silenceOutput: true);
  }
  final uri = info.serverUri!;
  final client = HttpClient()..findProxy = (_) => 'DIRECT';
  final socket = await WebSocket.connect(
    'ws://${uri.authority}${uri.path}ws',
    customClient: client,
  );
  socket.add(
    jsonEncode({
      'jsonrpc': '2.0',
      'id': '1',
      'method': 'getAllocationProfile',
      'params': {'isolateId': developer.Service.getIsolateId(Isolate.current), 'gc': true},
    }),
  );
  final answer = jsonDecode(await socket.first as String) as Map<String, Object?>;
  await socket.close();
  client.close(force: true);
  final usage = (answer['result'] as Map<String, Object?>)['memoryUsage'] as Map<String, Object?>;
  return (usage['heapUsage'] as int) + (usage['externalUsage'] as int);
}

/// The app's wiring of the index over its storage (`demo_app.dart`).
({LocalSearchIndex index, PortStorage storage}) _start(StorageBackend backend) {
  final storage = PortStorage(backend, erase: () async {});
  final files = VirtualFileSystem(store: storage.files, namespace: 'demo');
  final index = LocalSearchIndex(
    storage.searchSources(files),
    store: storage.searchIndex,
    vectorStore: storage.vectors,
    maxTotalChars: SearchLimits.maxTotalChars * _scale,
  );
  return (index: index, storage: storage);
}

/// The longest the event loop was held while [work] ran: what a screen could not be drawn for.
Future<int> _held(Future<void> Function() work) async {
  final watch = Stopwatch()..start();
  var last = 0;
  var longest = 0;
  final ticks = Timer.periodic(const Duration(milliseconds: 1), (_) {
    final now = watch.elapsedMicroseconds;
    longest = math.max(longest, now - last);
    last = now;
  });
  await work();
  longest = math.max(longest, watch.elapsedMicroseconds - last);
  ticks.cancel();
  return longest;
}

Future<void> _searchBoth(LocalSearchIndex index, String query) async {
  await index.searchFiles(query, limit: 8);
  await index.searchChats(query, limit: 8);
}

Future<void> _until(bool Function() done) async {
  while (!done()) {
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}

int _median(List<int> values) => (values.toList()..sort())[values.length ~/ 2];

String _ms(int micros) => '${(micros / 1000).toStringAsFixed(0)} ms';
String _mb(int bytes) => '${(bytes / (1 << 20)).toStringAsFixed(1)} MB';
String _calls(Map<String, int> calls) =>
    (calls.keys.toList()..sort()).map((k) => '$k ${calls[k]}').join(', ');

void main() {
  test('the search over a few thousand chunks', () async {
    void say(String line) => stdout.writeln('BENCH $line');
    final dir = Directory.systemTemp.createTempSync('search-bench-');
    addTearDown(() => dir.deleteSync(recursive: true));
    Future<SqliteStorage> open() => SqliteStorage.open('${dir.path}/agent.db');

    // The corpus.
    final words = _Words(7);
    var sqlite = await open();
    final seed = _start(sqlite);
    final seedFiles = VirtualFileSystem(store: seed.storage.files, namespace: 'demo');
    for (var f = 0; f < _files; f++) {
      final sections = [
        for (var s = 0; s < 10; s++) '## ${words.next()} ${words.next()}\n\n${words.prose(1000)}\n',
      ];
      await seedFiles.write('notes/${words.next()}-$f.md', sections.join('\n'));
    }
    for (var c = 0; c < _chats; c++) {
      await seed.storage.chats.save('chat-$c', [
        for (var m = 0; m < _messages; m++)
          {'id': 'm$c-$m', 'role': m.isEven ? 'user' : 'assistant', 'content': words.prose(900)},
      ], now: () => 1000 + c);
    }
    await sqlite.close();

    // The first search on this store ever: the index is made.
    sqlite = await open();
    var started = _start(sqlite);
    var watch = Stopwatch()..start();
    var held = await _held(() => _searchBoth(started.index, _queries.first));
    say('first search on this store ever: ${_ms(watch.elapsedMicroseconds)}');
    say('  the event loop held at most: ${_ms(held)}');
    final status = started.index.status;
    say(
      'indexed: ${status.files} files, ${status.chats} chats, ${started.index.status.overCap} left out',
    );
    started.index.dispose();
    await sqlite.close();

    // The first search after a start, five starts.
    final after = <int>[];
    final holds = <int>[];
    Map<String, int> asked = {};
    for (var i = 0; i < 5; i++) {
      sqlite = await open();
      final counted = _Counted(sqlite);
      started = _start(counted);
      watch = Stopwatch()..start();
      held = await _held(() => _searchBoth(started.index, _queries[i % _queries.length]));
      after.add(watch.elapsedMicroseconds);
      holds.add(held);
      asked = counted.calls;
      started.index.dispose();
      await sqlite.close();
    }
    say('first search after a start: ${_ms(_median(after))} (median of ${after.length})');
    say('  the event loop held at most: ${_ms(_median(holds))} (median)');
    say('asked of the store: ${_calls(asked)}');

    // The memory the index holds, and how long the second search takes.
    sqlite = await open();
    started = _start(sqlite);
    final empty = await _heap();
    await _searchBoth(started.index, _queries.first);
    say('memory held after the first search, words: ${_mb(await _heap() - empty)}');
    watch = Stopwatch()..start();
    for (var i = 0; i < 10; i++) {
      await _searchBoth(started.index, _queries[i % _queries.length]);
    }
    say('a later search (files and chats): ${_ms(watch.elapsedMicroseconds ~/ 10)}');

    // Saving a chat: one answer added to a chat of the index, and the next search.
    final saves = <int>[];
    final searches = <int>[];
    for (var i = 0; i < 20; i++) {
      final chat = (await started.storage.chats.get('chat-${i * 3}'))!;
      final next = [
        ...chat.messages,
        {'id': 'new-$i', 'role': 'assistant', 'content': words.prose(900)},
      ];
      watch = Stopwatch()..start();
      await started.storage.chats.save(chat.id, next, now: () => 100000 + i);
      saves.add(watch.elapsedMicroseconds);
      watch = Stopwatch()..start();
      await _searchBoth(started.index, _queries[i % _queries.length]);
      searches.add(watch.elapsedMicroseconds);
    }
    say('saving a chat: ${(_median(saves) / 1000).toStringAsFixed(1)} ms (median of 20)');
    say('the search after it: ${_ms(_median(searches))} (median of 20)');

    // By meaning: the vectors made once, then a start with them kept.
    watch = Stopwatch()..start();
    await started.index.setSemantic(_Embedder());
    await _until(() => ['done', 'full', 'failed'].contains(started.index.progress.value.state));
    say(
      'vectors made: ${started.index.vectorCount} in ${_ms(watch.elapsedMicroseconds)} '
      '(${started.index.progress.value.state})',
    );
    started.index.dispose();
    await sqlite.close();

    sqlite = await open();
    started = _start(sqlite);
    final none = await _heap();
    watch = Stopwatch()..start();
    await started.index.setSemantic(_Embedder());
    await _searchBoth(started.index, _queries.first);
    final first = watch.elapsedMicroseconds;
    await _until(() => ['done', 'full', 'failed'].contains(started.index.progress.value.state));
    say(
      'after a start, by meaning: first search ${_ms(first)}, every vector in place '
      '${_ms(watch.elapsedMicroseconds)} (${started.index.vectorCount})',
    );
    say('memory held with vectors: ${_mb(await _heap() - none)}');
    started.index.dispose();
    await sqlite.close();

    say('database: ${_mb(File('${dir.path}/agent.db').lengthSync())}');
  }, timeout: const Timeout(Duration(minutes: 20)));
}
