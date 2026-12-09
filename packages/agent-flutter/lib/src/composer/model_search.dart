// The model picker's list, pure: the search, the groups, pinned and recent on top. A port of the
// app's `models/model-search.ts` (apps/app), the same names and answers - a catalogue may hold
// thousands of models (a gateway lists ~3,500), so this only builds the rows; the picker draws
// the ones on screen. `test/composer_logic_test.dart` holds it to the TypeScript's cases.

/// Separators a person types or leaves out: spaces, dashes, underscores, dots, colons, slashes,
/// `@`.
final _separator = RegExp(r'[\s\-_.:/@]');

/// The text with separators left out and lower case, and where each kept character came from.
({String chars, List<int> at}) _folded(String text) {
  final chars = StringBuffer();
  final at = <int>[];
  for (var i = 0; i < text.length; i += 1) {
    final c = text[i];
    if (_separator.hasMatch(c)) continue;
    chars.write(c.toLowerCase());
    at.add(i);
  }
  return (chars: chars.toString(), at: at);
}

/// The query's words, each folded (`gpt 5`, `GPT-5` and `gpt5` are the same word list).
List<String> queryWords(String query) => query
    .trim()
    .split(RegExp(r'\s+'))
    .map((w) => _folded(w).chars)
    .where((w) => w.isNotEmpty)
    .toList();

/// Where a word is in a text, ignoring case and separators: the range [start, end) in the text as
/// written, or null.
(int, int)? findIn(String text, String word) {
  if (word.isEmpty) return null;
  final f = _folded(text);
  final i = f.chars.indexOf(word);
  return i < 0 ? null : (f.at[i], f.at[i + word.length - 1] + 1);
}

/// A model the picker may list: its provider, the provider's name, the model's id and label.
class PickerModel {
  const PickerModel({
    required this.provider,
    required this.providerLabel,
    required this.id,
    required this.label,
    this.note,
  });
  final String provider;
  final String providerLabel;
  final String id;
  final String label;

  /// A short note at the end of the row (a window, a family).
  final String? note;
}

/// A model chosen (pinned, recent): its provider and id.
typedef ModelChoice = ({String provider, String id});

/// Whether every word of the query is in the model's name, its id or its provider's name.
bool matchesModel(List<String> words, PickerModel m) => words.every(
  (w) =>
      findIn(m.label, w) != null || findIn(m.id, w) != null || findIn(m.providerLabel, w) != null,
);

/// The ranges of the label to highlight: each word where it is in the label.
List<(int, int)> highlightsOf(String label, List<String> words) {
  final out = [for (final w in words) ?findIn(label, w)];
  // JavaScript's sort is stable: equal starts keep their order.
  final indexed = [for (var i = 0; i < out.length; i++) (i, out[i])];
  indexed.sort((a, b) {
    final d = a.$2.$1 - b.$2.$1;
    return d != 0 ? d : a.$1 - b.$1;
  });
  return [for (final e in indexed) e.$2];
}

/// A model's group: the vendor its id names (`anthropic/claude…` → `anthropic`), else its
/// provider's name.
String groupOf(String id, String providerLabel) {
  final slash = id.indexOf('/');
  return slash > 0 ? id.substring(0, slash) : providerLabel;
}

/// One row of the picker: a heading or a model.
class PickerRow {
  const PickerRow.head(this.key, this.label, [this.special]) : item = null, group = null;
  const PickerRow.model(this.key, PickerModel this.item, String this.group)
    : label = null,
      special = null;
  final String key;
  final String? label;

  /// 'pinned' | 'recent' for those headings.
  final String? special;
  final PickerModel? item;
  final String? group;
  bool get isHead => item == null;
}

String _keyOf(String provider, String id) => '$provider|$id';

/// JavaScript's `localeCompare` for the group names (a vendor's slug, a provider's name): case
/// folded first, then lower case before upper (ICU's tertiary order).
int _localeCompare(String a, String b) {
  final c = a.toLowerCase().compareTo(b.toLowerCase());
  return c != 0 ? c : -a.compareTo(b);
}

/// The rows: the pinned models, the recent ones, then every group (vendors by name, models as
/// listed), each under its heading; a query keeps the models every word of it is in.
List<PickerRow> pickerRows(
  List<PickerModel> models, {
  required String query,
  List<ModelChoice> pinned = const [],
  List<ModelChoice> recent = const [],
}) {
  final words = queryWords(query);
  final shown = words.isNotEmpty ? models.where((m) => matchesModel(words, m)).toList() : models;
  final byKey = {for (final m in shown) _keyOf(m.provider, m.id): m};
  final rows = <PickerRow>[];
  void special(List<ModelChoice> list, String which) {
    final found = [for (final c in list) ?byKey[_keyOf(c.provider, c.id)]];
    if (found.isEmpty) return;
    rows.add(PickerRow.head('h:$which', which, which));
    for (final item in found) {
      rows.add(PickerRow.model('$which:${_keyOf(item.provider, item.id)}', item, which));
    }
  }

  special(pinned, 'pinned');
  special([
    for (final r in recent)
      if (!pinned.any((p) => _keyOf(p.provider, p.id) == _keyOf(r.provider, r.id))) r,
  ], 'recent');
  final groups = <String, List<PickerModel>>{};
  for (final m in shown) {
    (groups[groupOf(m.id, m.providerLabel)] ??= []).add(m);
  }
  final names = groups.keys.toList()..sort(_localeCompare);
  for (final g in names) {
    rows.add(PickerRow.head('h:$g', g));
    for (final item in groups[g]!) {
      rows.add(PickerRow.model(_keyOf(item.provider, item.id), item, g));
    }
  }
  return rows;
}

/// The heading above a row: the last heading at or before it (the picker's sticky heading).
PickerRow? headingAt(List<PickerRow> rows, int index) {
  for (var i = index < rows.length - 1 ? index : rows.length - 1; i >= 0; i -= 1) {
    if (rows[i].isHead) return rows[i];
  }
  return null;
}

/// A pin toggled in the list kept (newest first, at most [max]).
List<ModelChoice> togglePin(List<ModelChoice> pinned, ModelChoice choice, int max) {
  final k = _keyOf(choice.provider, choice.id);
  if (pinned.any((p) => _keyOf(p.provider, p.id) == k)) {
    return [
      for (final p in pinned)
        if (_keyOf(p.provider, p.id) != k) p,
    ];
  }
  final out = [choice, ...pinned];
  return out.length > max ? out.sublist(0, max) : out;
}

/// A choice put first in the recent list (newest first, at most [max]).
List<ModelChoice> withRecent(List<ModelChoice> recent, ModelChoice choice, int max) {
  final k = _keyOf(choice.provider, choice.id);
  final out = [
    choice,
    for (final r in recent)
      if (_keyOf(r.provider, r.id) != k) r,
  ];
  return out.length > max ? out.sublist(0, max) : out;
}

/// At most this many pinned models, and this many recent ones (the app's `PINNED_MAX`,
/// `RECENT_MAX`).
const pinnedMax = 20;
const recentMax = 5;

/// A model list this long gets the searchable picker (the menu stays for shorter ones).
const pickerFrom = 20;
