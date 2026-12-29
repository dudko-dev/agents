// A search that answers as it goes, for the chats and the files: it looks at one item after
// another, gives the event loop back when it has worked for a while (typing stays smooth), stops
// when nobody listens any more (the query changed), and sends its results at once when it ends
// quickly - else after a moment, and then every so often.

import 'dart:async';

/// What a search has found so far.
abstract class SearchResults {
  const SearchResults();

  /// The search looked at everything.
  bool get done;

  /// How many items were found.
  int get count;
}

/// One search under way.
class SearchRun<R extends SearchResults> {
  SearchRun._(this._out, this._snapshot);
  final StreamController<R> _out;
  final R Function(bool done) _snapshot;

  static const _first = Duration(milliseconds: 100);
  static const _every = Duration(milliseconds: 100);
  static const _slice = Duration(milliseconds: 4);

  final _work = Stopwatch()..start();
  Timer? _timer;
  var _dirty = false;

  /// Nobody listens: stop.
  bool get cancelled => _cancelled;
  var _cancelled = false;

  /// Before the next item: the event loop's turn when the work since the last took a while.
  /// False: stop.
  Future<bool> step() async {
    if (_work.elapsed >= _slice) {
      await Future<void>.delayed(Duration.zero);
      _work.reset();
    }
    return !_cancelled;
  }

  /// The results moved.
  void changed() {
    _dirty = true;
    _timer ??= Timer(_every, _send);
  }

  void _send() {
    _timer = null;
    if (_cancelled || !_dirty) return;
    _dirty = false;
    _out.add(_snapshot(false));
  }

  void _cancel() {
    _cancelled = true;
    _timer?.cancel();
    _timer = null;
  }
}

/// [body] as a stream of its results ([snapshot] takes them as they are): one final event with
/// `done` when it ends, an error after it when it threw.
Stream<R> searchStream<R extends SearchResults>(
  Future<void> Function(SearchRun<R> run) body,
  R Function(bool done) snapshot,
) {
  late final SearchRun<R> run;
  Future<void> go() async {
    Object? error;
    StackTrace? stack;
    try {
      await body(run);
    } catch (e, st) {
      error = e;
      stack = st;
    }
    if (run.cancelled) return;
    run._timer?.cancel();
    run._timer = null;
    run._out.add(snapshot(true));
    if (error != null) run._out.addError(error, stack);
    await run._out.close();
  }

  final out = StreamController<R>(
    onListen: () {
      run._timer = Timer(SearchRun._first, run._send);
      unawaited(go());
    },
    onCancel: () => run._cancel(),
  );
  run = SearchRun<R>._(out, snapshot);
  return out.stream;
}

/// What was read for the searches, so typing on does not read it all again: at most [maxSize]
/// (in characters), the least recently used dropped first.
class SearchCache<V> {
  SearchCache(this.maxSize);
  final int maxSize;
  final _entries = <String, ({String stamp, V value, int size})>{};
  var _size = 0;

  V? get(String key, String stamp) {
    final e = _entries.remove(key);
    if (e == null) return null;
    if (e.stamp != stamp) {
      _size -= e.size;
      return null;
    }
    _entries[key] = e;
    return e.value;
  }

  void put(String key, String stamp, V value, int size) {
    final old = _entries.remove(key);
    if (old != null) _size -= old.size;
    if (size > maxSize) return;
    _entries[key] = (stamp: stamp, value: value, size: size);
    _size += size;
    while (_size > maxSize) {
      final first = _entries.keys.first;
      _size -= _entries.remove(first)!.size;
    }
  }

  int get size => _size;

  void clear() {
    _entries.clear();
    _size = 0;
  }
}

/// Whether what a query found may stand in while [query] is searched: typing on or deleting at
/// the end of [previous].
bool refinesSearch(String previous, String query) =>
    previous.isNotEmpty && (query.startsWith(previous) || previous.startsWith(query));
