// Every string the chat shows, in 33 languages: the catalogs are agent-web-ui's (`./locales`),
// GENERATED into `catalogs/*.g.dart` by tool/gen_ui_data.mjs (its `--check` is a test). A key is
// the catalog's (`status.ready`, `steps`, `approve`, ...): a string with `{placeholders}`, or plural
// forms chosen by `count` through the language's rules (`plural.dart`). A number filled in is
// written as the language writes it. Widgets read `AgentLabels.of(context)`; a host overrides any
// key (`withOverrides`), or passes its own `AgentLabels`. NO label text lives in Dart: a string the
// chat needs and the catalogs lack is added to agent-web-ui's catalogs, in every language
// (test/labels_test.dart fails on one here).

import 'package:flutter/widgets.dart';

import 'catalogs/all.g.dart';
import 'plural.dart';

export 'catalogs/all.g.dart' show agentLabelLocales;

/// Nothing: every string of the chat is in agent-web-ui's catalogs now, in all the languages (a
/// label the web has no use for is in its `more`). Kept so that code reading it still compiles.
@Deprecated('Empty: the labels are all in the catalogs. Override a key with withOverrides.')
const Map<String, Object> flutterOnlyLabels = {};

/// Keys this package had words of its own for, whose words are a catalog key's: the old name still
/// reads (and a host's override under it still wins), the text is the catalog's.
const Map<String, String> agentLabelAliases = {
  'appCancel': 'cancel',
  'appSamplingAllow': 'approve',
  'appSamplingDeny': 'deny',
  'subagentStatus.error': 'failed',
  'mcpStatus.error': 'failed',
  'subagentStopped': 'subagentStatus.stopped',
  'questionOf': 'imageCount',
  'elicitCount': 'imageCount',
  'mcpPermission.allow': 'alwaysAllow',
  'mcpReadOnly': 'readOnlyTool',
};

/// The language of the labels for a BCP 47 tag: the exact tag, its language and script, its
/// language alone (`no` → `nb`), then English (`agentLabelLocaleOf`).
String agentLabelLocaleOf(String tag) {
  final parts = tag.replaceAll('_', '-').split('-').where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return 'en';
  final language = parts.first.toLowerCase() == 'no' ? 'nb' : parts.first.toLowerCase();
  String? script;
  String? region;
  for (final p in parts.skip(1)) {
    if (p.length == 4) script ??= '${p[0].toUpperCase()}${p.substring(1).toLowerCase()}';
    if (p.length == 2 || (p.length == 3 && int.tryParse(p) != null)) region ??= p.toUpperCase();
  }
  final byLower = {for (final t in agentLabelLocales) t.toLowerCase(): t};
  final candidates = [
    [language, ?script, ?region].join('-'),
    if (region != null) '$language-$region',
    if (script != null) '$language-$script',
    language,
  ];
  for (final c in candidates) {
    final found = byLower[c.toLowerCase()];
    if (found != null) return found;
  }
  return 'en';
}

final _placeholder = RegExp(r'\{(\w+)\}');

/// The chat's labels in one language.
@immutable
class AgentLabels {
  const AgentLabels._(this.locale, this._catalog, this._numbers, this._overrides);

  /// The labels of [tag]'s language (`agentLabelLocaleOf`).
  factory AgentLabels.forLocale(String tag) {
    final locale = agentLabelLocaleOf(tag);
    final data = agentLabelData[locale]!;
    return AgentLabels._(locale, data.catalog, data.numbers, const {});
  }

  /// English.
  static final AgentLabels english = AgentLabels.forLocale('en');

  /// The language (`agentLabelLocales`).
  final String locale;
  final Map<String, Object> _catalog;
  final Map<String, Object> _numbers;
  final Map<String, Object> _overrides;

  /// The same labels with some keys of the host's own: a string, or plural forms
  /// (`{'one': ..., 'other': ...}`).
  AgentLabels withOverrides(Map<String, Object> entries) =>
      AgentLabels._(locale, _catalog, _numbers, {..._overrides, ...entries});

  /// Whether [key] has a text.
  bool has(String key) => _entry(key) != null;

  Object? _entry(String key) {
    final alias = agentLabelAliases[key];
    return _overrides[key] ?? _overrides[alias] ?? _catalog[alias ?? key];
  }

  /// The text of [key], `{placeholders}` filled from [params] (`count` picks the plural form).
  String t(String key, [Map<String, Object?> params = const {}]) {
    final entry = _entry(key);
    if (entry == null) return key;
    String text;
    if (entry is String) {
      text = entry;
    } else if (entry is Map) {
      final count = params['count'];
      final n = count is num ? count.toInt() : 0;
      final category = pluralCategoryOf(locale, n);
      text = '${entry[category] ?? entry['other'] ?? ''}';
    } else {
      text = '$entry';
    }
    if (params.isEmpty) return text;
    return text.replaceAllMapped(_placeholder, (m) {
      final v = params[m[1]];
      if (v == null) return m[0]!;
      return v is num ? formatNumber(v) : '$v';
    });
  }

  /// [key]'s plural form for [count] (`{count}` filled).
  String n(String key, int count, [Map<String, Object?> params = const {}]) =>
      t(key, {...params, 'count': count});

  /// A number as the language writes it ("1 234" in Russian, "1.234" in German).
  String formatNumber(num value) {
    final group = '${_numbers['group'] ?? ','}';
    final decimal = '${_numbers['decimal'] ?? '.'}';
    final minGrouping = (_numbers['minGrouping'] as int?) ?? 1;
    final negative = value < 0;
    final abs = value.abs();
    final whole = abs.truncate();
    var fraction = '';
    if (abs is double && abs != abs.truncateToDouble()) {
      final s = abs.toStringAsFixed(3).replaceFirst(RegExp(r'0+$'), '');
      fraction = s.contains('.') ? s.substring(s.indexOf('.') + 1) : '';
    }
    final digits = '$whole';
    String grouped;
    if (digits.length < 4 + (minGrouping - 1)) {
      grouped = digits;
    } else {
      final out = StringBuffer();
      for (var i = 0; i < digits.length; i++) {
        if (i > 0 && (digits.length - i) % 3 == 0) out.write(group);
        out.write(digits[i]);
      }
      grouped = out.toString();
    }
    return '${negative ? '-' : ''}$grouped${fraction.isEmpty ? '' : '$decimal$fraction'}';
  }

  /// The labels in scope: an [AgentLabelsScope] above, or English.
  static AgentLabels of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<AgentLabelsScope>()?.labels ?? english;

  @override
  bool operator ==(Object other) =>
      other is AgentLabels && other.locale == locale && identical(other._overrides, _overrides);

  @override
  int get hashCode => Object.hash(locale, identityHashCode(_overrides));
}

/// Puts [labels] in scope for every chat widget below.
class AgentLabelsScope extends InheritedWidget {
  const AgentLabelsScope({super.key, required this.labels, required super.child});
  final AgentLabels labels;

  @override
  bool updateShouldNotify(AgentLabelsScope oldWidget) => oldWidget.labels != labels;
}
