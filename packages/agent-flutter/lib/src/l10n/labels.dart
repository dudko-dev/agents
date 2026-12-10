// Every string the chat shows, in 33 languages: the catalogs are agent-web-ui's (`./locales`),
// GENERATED into `catalogs/*.g.dart` by tool/gen_ui_data.mjs (its `--check` is a test). A key is
// the catalog's (`status.ready`, `steps`, `approve`, ...): a string with `{placeholders}`, or plural
// forms chosen by `count` through the language's rules (`plural.dart`). A number filled in is
// written as the language writes it. Widgets read `AgentLabels.of(context)`; a host overrides any
// key (`withOverrides`), or passes its own `AgentLabels`.

import 'package:flutter/widgets.dart';

import 'catalogs/all.g.dart';
import 'plural.dart';

export 'catalogs/all.g.dart' show agentLabelLocales;

/// The strings a Flutter chat needs that agent-web-ui's catalogs do not have (yet): English, the
/// host's to translate (`withOverrides`). Kept few on purpose.
const Map<String, Object> flutterOnlyLabels = {
  'appCancel': 'Cancel',
  'mcpApps': 'Its apps (drawn in the chat, on an origin of their own)',
  'appReason.platform': 'this device has no web view to run it in',
  'appFullscreenBadge': 'full screen',
  'appFullscreenExit': 'Exit full screen',
  'appDownloadLead': 'The app “{server}” wants to save a file to your device',
  'appDownloadNoType': 'type not given',
  'appDownloadFromServer': 'Read from the server “{server}” for the app.',
  'appDownloadFromApp': 'Made by the app inside its frame.',
  'appDownloadNote':
      'This app saves it, not the MCP App. Programs, scripts and web pages are never saved; check the name before you save.',
  'appDownloadSave': 'Save file',
  'appSamplingLead': 'The app “{server}” asks the agent’s model for an answer',
  'appSamplingSystem': 'Its instructions',
  'appSamplingUser': 'Asks',
  'appSamplingAssistant': 'Earlier answer',
  'appSamplingImages': {'one': '{count} image', 'other': '{count} images'},
  'appSamplingTokens': 'Up to {tokens} tokens.',
  'appSamplingTokensCut': 'Up to {tokens} tokens (the app asked for {asked}).',
  'appSamplingNote':
      'Only this text is sent - not your chat. The answer goes to the app only, and its tokens count in your total.',
  'appSamplingAllow': 'Allow once',
  'appSamplingAlways': 'Always for this app',
  'appSamplingDeny': 'Deny',
  'emptyState': 'Ask the agent to do something.',
  'restoring': 'Loading the conversation…',
  'subagentStatus.running': 'running',
  'subagentStatus.done': 'done',
  'subagentStatus.error': 'failed',
  'subagentStatus.stopped': 'stopped',
  'subagentHelper': 'helper',
  'subagentTokens': '{tokens} tokens',
  'subagentTools': 'tools: {names}',
  'subagentNoTools': 'no tools',
  'subagentStopped': 'stopped',
  'stopSubagent': 'Stop this subagent',
  'contextMeter': '{used} of {budget} tokens',
  'questionOf': '{index} of {total}',
  'tokensIn': 'in',
  'tokensOut': 'out',
  'tokensThink': 'think',
  'tokensCached': 'cached',
  'error': 'Error',
  // The composer (the React composer's English: `commandGroups.skills`, `commandDescriptions.think`,
  // `thinking`, `thinkingLevels`) and the model picker (the app's words).
  'group.skills': 'Skills',
  'cmd.think': 'Set thinking: {levels}',
  'thinking': 'Thinking',
  'thinkingLevel.off': 'Default',
  'thinkingLevel.none': 'No thinking',
  'thinkingLevel.low': 'Low',
  'thinkingLevel.medium': 'Medium',
  'thinkingLevel.high': 'High',
  'modelSearch': 'Search models',
  'modelPinned': 'Pinned',
  'modelRecent': 'Recent',
  'modelPin': 'Pin {name}',
  'modelUnpin': 'Unpin {name}',
  'modelNoMatch': 'No model matches “{query}”.',
  // The context meter's notes (the React meter's English).
  'contextTokenLimit': '{kind} token limit reached ({used}/{cap}) - the agent stopped early.',
  'contextToolCallLimit': 'Tool-call limit reached ({used}/{cap}) - the agent stopped early.',
  // The image viewer's share button (the platform's share sheet).
  'imageShare': 'Share {name}',
  // The sandboxed frame where the platform has no web engine (Linux, Windows).
  'htmlNoFrameHere':
      'This device cannot draw the page in an isolated frame: it is shown as its source.',
  // The graph canvas's node cards: agent-web-ui's PipelineLabels (English only there too).
  'pipelineEntry': 'entry',
  'pipelineDefaultModel': 'default model',
  'pipelineVisits': '×{count}',
  'pipelineAnyOutput': 'any',
  'pipelineContains': 'contains',
  'pipelineOtherwise': 'otherwise',
  'pipelineActivityPlanning': 'planning…',
  'pipelineActivityReplanning': 'checking the plan…',
  'pipelineActivityAnswering': 'writing the answer…',
  'pipelineActivityStep': '{index}/{total} {step}',
  'pipelineActivityStepAt': '{index} {step}',
  'pipelineActivityTool': 'tool: {name}',
  'pipelineSkippedBy.maxNodeVisits': 'visit limit reached',
  'pipelineSkippedBy.maxRuns': 'run limit reached',
  'pipelineEdge': 'Connection from {from} to {to}',
  'pipelineConnectsTo': 'Connects to: {names}.',
  // An MCP server's skill on the consent card: the React card's words the catalogs have no key
  // for yet (`skillConsentDynamic`, `skillConsentNoFileListing`, the `ask` form of the note).
  'skillDynamic':
      'This server publishes no checksums for this skill: you approve the copy the agent just read, and only that copy is used.',
  'skillNoFileListing':
      'The server cannot list this skill’s files: that copy is its SKILL.md alone.',
  'skillNoteAsk':
      'Instructions written by the server “{server}”, not by you. They reach the agent only if you allow it, and you are asked again in every task that loads them. They cannot change the agent’s rules or approvals.',
  'skillHidePreview': 'Hide what the agent would read',
  // The servers screen: a server's skills (the Skills extension, 2026-07-28 only).
  'mcpSkills': 'Its skills (instructions it serves)',
  'mcpSkillsDynamic': 'Also its generated skills (no checksums)',
  'mcpSkillsCount': 'skills: {count}',
  // A server's link (elicitation's URL mode: the web UI's `elicitationUrl*` words).
  'elicitUrlLead': 'The server “{server}” asks you to open a page:',
  'elicitUrlFull': 'Full address',
  'elicitOpen': 'Open in the browser',
  'elicitOpened': 'Opened in the browser. Finish there, then confirm here.',
  'elicitUrlDone': 'I have finished there',
  'elicitUrlRefused': 'This link is not a secure (https) address, so it is not opened from here.',
  'elicitCount': '{index} of {total}',
  // The MCP servers screen (the app's Settings → MCP servers, which the catalogs do not carry).
  'mcpTitle': 'MCP servers',
  'mcpEmpty': 'No MCP server yet. Add one to give the assistant its tools.',
  'mcpAdd': 'Add a server',
  'mcpName': 'Name',
  'mcpUrl': 'Address (https)',
  'mcpProtocol': 'Protocol',
  'mcpTransport': 'Transport',
  'mcpTransport.streamable-http': 'Streamable HTTP',
  'mcpTransport.sse': 'HTTP+SSE (2024-11-05, deprecated)',
  'mcpAuth': 'Authorization',
  'mcpAuth.none': 'None',
  'mcpAuth.headers': 'A header (kept in the vault)',
  'mcpAuth.oauth': 'Sign in (OAuth)',
  'mcpAuth.enterprise': 'Your organization (enterprise sign-in)',
  'mcpHeaderName': 'Header name',
  'mcpHeaderValue': 'Header value',
  'mcpSave': 'Save',
  'mcpRemove': 'Remove this server',
  'mcpReconnect': 'Connect again',
  'mcpRefresh': 'Read its tools again',
  'mcpSignIn': 'Sign in',
  'mcpSignOut': 'Sign out',
  'mcpEnabled': 'On',
  'mcpStatus.off': 'off',
  'mcpStatus.connecting': 'connecting…',
  'mcpStatus.connected': 'connected',
  'mcpStatus.needsAuthorization': 'sign-in needed',
  'mcpStatus.error': 'failed',
  'mcpTools': {'one': '{count} tool', 'other': '{count} tools'},
  'mcpToolsChanged': 'Its tools changed',
  'mcpPermission': 'When the assistant calls it',
  'mcpPermission.default': 'As the consent mode says',
  'mcpPermission.allow': 'Always allow',
  'mcpPermission.ask': 'Always ask',
  'mcpPermission.deny': 'Never',
  'mcpReadOnly': 'read-only',
  'mcpDestructive': 'may change things',
  'mcpHeadersKept': 'A header is kept in the vault for this address',
  // The agent's notebook (the web UI's `notebook*` / `learnedNow` words).
  'learnedNow': 'learned: {names}',
  'notebookTitle': 'Notebook',
  'notebookEmpty': 'The agent has not written any lessons down yet.',
  'notebookForget': 'Forget',
  'notebookRevision': 'revision {n}',
  'notebookFrom': 'from',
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
  bool has(String key) =>
      _overrides.containsKey(key) ||
      _catalog.containsKey(key) ||
      flutterOnlyLabels.containsKey(key);

  Object? _entry(String key) => _overrides[key] ?? _catalog[key] ?? flutterOnlyLabels[key];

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
