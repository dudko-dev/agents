// The thinking (reasoning effort) a person picks for the NEXT run, as the controllers keep it - a
// port of @dudko.dev/agent-web-ui's `thinking.ts`: `'auto'` sends nothing (the agent's config
// decides), `'off'` turns thinking off for the run (the core's `'none'`), `'low'` / `'medium'` /
// `'high'` / `'xhigh'` / `'max'` ask for that effort. An agent on this device gets it as the core's
// `RunOptions.thinking`; an agent on a server as the message's `thinking` (agent-protocol). A model
// that lacks a level may refuse it: offer a model only its own levels (`thinkingLevels`). Pure: no
// clock, no I/O.

/// A thinking level a chat offers: 'auto' | 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'.
typedef ThinkingChoice = String;

/// Every level, in the order a menu shows them - and the default `thinkingLevels`.
const List<ThinkingChoice> thinkingChoices = [
  'auto',
  'off',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

/// Whether [value] is one of [thinkingChoices].
bool isThinkingChoice(Object? value) => value is String && thinkingChoices.contains(value);

/// The levels a chat offers: the host's list (`thinkingLevels`) in the order of
/// [thinkingChoices], each once, unknown entries left out; none given (or none left) = all.
List<ThinkingChoice> thinkingLevelsOf([Iterable<Object?>? levels]) {
  final wanted = {...?levels?.where(isThinkingChoice)};
  final offered = [
    for (final c in thinkingChoices)
      if (wanted.contains(c)) c,
  ];
  return List.unmodifiable(offered.isNotEmpty ? offered : thinkingChoices);
}

bool _sameLists(List<ThinkingChoice> x, List<ThinkingChoice> y) {
  if (x.length != y.length) return false;
  for (var i = 0; i < x.length; i++) {
    if (x[i] != y[i]) return false;
  }
  return true;
}

/// Whether two `thinkingLevels` values offer the same levels (after [thinkingLevelsOf]): what a
/// host compares before it calls `setThinkingLevels` for a new value of its option.
bool sameThinkingLevels(Iterable<Object?>? a, Iterable<Object?>? b) =>
    identical(a, b) || _sameLists(thinkingLevelsOf(a), thinkingLevelsOf(b));

/// The level a chat starts with: the host's [thinking] when it is offered; else `'auto'` when
/// that is offered; else the first offered level.
ThinkingChoice initialThinkingOf(Object? thinking, List<ThinkingChoice> levels) {
  if (thinking is String && isThinkingChoice(thinking) && levels.contains(thinking)) {
    return thinking;
  }
  return levels.contains('auto') ? 'auto' : (levels.isEmpty ? 'auto' : levels.first);
}

/// What a run is given for [choice]: null for `'auto'` (send nothing), `'none'` for `'off'`.
String? thinkingRunLevelOf(ThinkingChoice choice) => switch (choice) {
  'auto' => null,
  'off' => 'none',
  _ => choice,
};

/// The thinking options of a controller, as a host passes them again later
/// (`LocalAgentController.update`'s `options`): the web UI's `{ thinking, thinkingLevels }`.
class ThinkingOptions {
  const ThinkingOptions({this.thinking, this.thinkingLevels});

  /// The level to start with when the current one is no longer offered.
  final ThinkingChoice? thinking;

  /// The levels offered (null: all of [thinkingChoices]).
  final List<ThinkingChoice>? thinkingLevels;
}

/// The thinking part of a controller (`createThinkingChoice`): the level the person picked and
/// the levels offered. [set] refuses (false) a level that is not offered; [offer] takes new levels
/// (`setThinkingLevels`, a new `thinkingLevels` option) and falls back to the initial rule -
/// `'auto'` when offered, else the first level - when the current one is no longer among them.
/// `changed` is called after a change.
class ThinkingChoiceState {
  ThinkingChoiceState(this._changed, {Object? thinking, Iterable<Object?>? thinkingLevels})
    : _levels = thinkingLevelsOf(thinkingLevels) {
    _current = initialThinkingOf(thinking, _levels);
  }

  final void Function() _changed;
  List<ThinkingChoice> _levels;
  late ThinkingChoice _current;

  ThinkingChoice get current => _current;

  /// The levels offered, in menu order (the same list until they change).
  List<ThinkingChoice> get levels => _levels;

  /// What the next run is given (null: nothing).
  String? runLevel() => thinkingRunLevelOf(_current);

  bool set(Object? next) {
    if (next is! String || !isThinkingChoice(next) || !_levels.contains(next)) return false;
    if (next != _current) {
      _current = next;
      _changed();
    }
    return true;
  }

  void offer({Object? thinking, Iterable<Object?>? thinkingLevels}) {
    final offered = thinkingLevelsOf(thinkingLevels);
    final before = _current;
    final same = _sameLists(offered, _levels);
    if (!same) _levels = offered;
    if (!_levels.contains(_current)) _current = initialThinkingOf(thinking, _levels);
    if (!same || before != _current) _changed();
  }
}
