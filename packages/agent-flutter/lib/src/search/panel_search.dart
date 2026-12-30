// What a panel's search field drives: the query, searched a moment after the typing pauses; the
// search before it stopped; its results as they come; "Searching" only when it takes a while; an
// error. What is shown stays until what replaces it is there, so nothing flashes between two
// keystrokes.

import 'dart:async';

import 'package:flutter/foundation.dart';

import 'match.dart';
import 'progressive.dart';

/// How long the typing pauses before a search starts.
const searchDebounce = Duration(milliseconds: 150);

/// How long a search runs before "Searching" shows.
const searchingAfter = Duration(milliseconds: 200);

/// How long after what is searched changes it is searched again.
const searchChangedAfter = Duration(milliseconds: 300);

class PanelSearch<R extends SearchResults> extends ChangeNotifier {
  PanelSearch(this._search);

  Stream<R> Function(String query) _search;

  /// Search with another source (the one before is stopped, the results are asked again).
  set search(Stream<R> Function(String query) value) {
    if (value == _search) return;
    _search = value;
    if (active) _later(Duration.zero);
  }

  String get query => _query;
  String _query = '';

  /// There is something to search: the list gives way to results once they are there.
  bool get active => _active;
  bool _active = false;

  /// The latest results, null before the first of a search.
  R? get results => _results;
  R? _results;

  /// "Searching" is to be said.
  bool get searching => _searching;
  bool _searching = false;

  /// What was last searched again came of a change in what is searched, not of typing.
  bool get quiet => _quiet;
  bool _quiet = false;

  /// The query [results] are of.
  String get resultsQuery => _resultsQuery;
  var _resultsQuery = '';

  /// Why the search could not be done, when it could not.
  Object? get error => _error;
  Object? _error;

  /// The results view replaces the list: there is something of it to say.
  bool get showing => _active && (_results != null || _searching || _error != null);

  Timer? _debounce;
  Timer? _slow;
  StreamSubscription<R>? _running;

  /// The latest event not published: nothing found yet, so what is shown stays for now.
  R? _held;

  /// Take up a search as a panel left it (the panel closed and opened again): its results shown
  /// at once, and searched again.
  void restore(String query, R? results) {
    _query = query;
    _active = searchWords(query).isNotEmpty;
    _results = _active ? results : null;
    _resultsQuery = query;
    if (_active) _later(Duration.zero);
  }

  void setQuery(String value) {
    if (value == _query) return;
    final was = searchWords(_query);
    _query = value;
    final words = searchWords(value);
    if (words.isEmpty) {
      _stop();
      _active = false;
      _results = null;
      _held = null;
      _error = null;
      _searching = false;
      notifyListeners();
      return;
    }
    _active = true;
    // The same words (a space typed): nothing to search again.
    if (listEquals(was, words) && (_results != null || _running != null || _debounce != null)) {
      return;
    }
    _quiet = false;
    _later(searchDebounce);
  }

  /// What is searched changed (a chat saved, a file deleted): search again, what is shown kept
  /// meanwhile.
  void changed() {
    if (!_active || (_debounce?.isActive ?? false)) return;
    _quiet = true;
    _later(searchChangedAfter);
  }

  void _later(Duration after) {
    _debounce?.cancel();
    _debounce = Timer(after, _run);
  }

  void _stop() {
    _debounce?.cancel();
    _debounce = null;
    _slow?.cancel();
    _slow = null;
    unawaited(_running?.cancel());
    _running = null;
  }

  void _run() {
    _stop();
    var failed = false;
    final query = _query;
    _held = null;
    _slow = Timer(searchingAfter, () {
      _searching = true;
      if (_held != null) _resultsQuery = query;
      _results = _held ?? _results;
      _held = null;
      notifyListeners();
    });
    void over() {
      _slow?.cancel();
      _slow = null;
      _running = null;
      _searching = false;
    }

    final Stream<R> stream;
    try {
      stream = _search(query);
    } catch (e) {
      over();
      _error = e;
      notifyListeners();
      return;
    }
    _running = stream.listen(
      (r) {
        // Nothing found yet: the results before stay until something is, or "Searching" shows.
        if (r.count == 0 && !r.done && !_searching) {
          _held = r;
          return;
        }
        _results = r;
        _resultsQuery = query;
        _held = null;
        if (!failed) _error = null;
        if (r.done) {
          _slow?.cancel();
          _slow = null;
          _searching = false;
        }
        notifyListeners();
      },
      onError: (Object e, StackTrace st) {
        failed = true;
        _error = e;
        FlutterError.reportError(
          FlutterErrorDetails(
            exception: e,
            stack: st,
            library: 'dudko_agent_flutter',
            context: ErrorDescription('while searching'),
          ),
        );
        notifyListeners();
      },
      onDone: () {
        over();
        notifyListeners();
      },
    );
  }

  @override
  void dispose() {
    _stop();
    super.dispose();
  }
}
