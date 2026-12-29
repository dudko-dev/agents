// The agent's settings as Settings' tabs draw them (`apps/app/src/ui/Settings.tsx`): one group
// per call ([SettingsGroup]) - tool consent, what the agent can do (each capability says whether
// it is IN EFFECT), the model tiers, the loop's limits (Advanced), the memory, the chat's parts,
// the skills, the MCP switches. A switch is the app's (`.switch`); a capability this demo does
// not have yet (run code, web search, media) has no switch here - it is not faked. An agent on a
// server shows "Set by the server." where the server decides.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../memory/memory_section.dart';
import '../memory/store.dart';
import '../search/limits.dart';
import '../skills/skills_section.dart';
import '../skills/store.dart';
import 'agent_config.dart';
import 'controls.dart';
import 'demo_settings.dart';
import 'models.dart';
import '../app/i18n.dart';

const _tokenBudgets = [0, 20000, 50000, 100000, 250000];
const _toolCallCaps = [0, 5, 10, 25, 50];
const _windows = [4096, 8000, 32000, 128000, 1000000];

/// 4096 -> 4k, 32768 -> 32k, 128000 -> 128k (the web panel's rule), 1048576 -> 1M.
String shortTokens(int n) {
  if (n >= 1000000) {
    final m = (n / 100000).round() / 10;
    return '${m == m.roundToDouble() ? m.round() : m}M';
  }
  return '${n % 1024 == 0 ? n ~/ 1024 : (n / 1000).round()}k';
}

/// The groups of the agent's settings, each drawn where its tab puts it.
enum SettingsGroup { consent, abilities, advanced, memory, chatUi, mcp, skills }

class AgentSettingsPanel extends StatefulWidget {
  const AgentSettingsPanel({
    super.key,
    required this.group,
    required this.settings,
    required this.update,
    required this.onReset,
    required this.model,
    required this.effect,
    required this.credentials,
    this.savedKeys,
    this.onKeyChange,
    this.lessons = const [],
    this.onForget,
    this.facts,
    this.lessonDetails,
    this.remote = false,
    this.onDevice = false,
    this.userSkills,
    this.pickSkillFile,
    this.onOpenLink,
    this.showMcpApps = true,
    this.semantic,
    this.decisions,
    this.runWindow,
  });

  /// The window of the roles the run is on, from their listing (null: [model]'s own).
  final int? runWindow;

  /// "Search by meaning", under the index's switch while the index is on (null: not offered).
  final Widget? semantic;

  /// Who answers the decisions - Google's model or the classifier on this device - under the
  /// decision switch while it is on (null: only Google's is offered).
  final Widget? decisions;

  /// The MCP apps switch (where the build draws them: `distribution.dart`).
  final bool showMcpApps;

  /// Which group this is.
  final SettingsGroup group;

  final DemoSettings settings;
  final ValueChanged<Map<String, Object?>> update;
  final VoidCallback onReset;

  /// The chosen model: "auto" tiers and the "which key is missing" notes are about it.
  final ModelOption model;

  /// What is in effect (the tier models built, the decision model, the window).
  final SettingsEffect effect;

  /// The key vault: a key asked for here is saved there, like a model's.
  final ProviderCredentialStore credentials;

  /// Which keys are in the vault (null while it is being asked).
  final Set<String>? savedKeys;
  final VoidCallback? onKeyChange;

  /// The agent's notebook, listed under "Let the agent learn".
  final List<LessonView> lessons;
  final Future<Object?> Function(String name)? onForget;

  /// The assistant's notes (Settings → Memory); null: none listed.
  final FactsStore? facts;

  /// The notebook's lessons as kept (their dates and steps), for Settings → Memory.
  final Future<List<Skill>> Function()? lessonDetails;

  /// An agent on a server: its models, tools and limits are the server's.
  final bool remote;

  /// A model on this device: one direct step, no helpers, no tiers.
  final bool onDevice;

  /// The person's own skills on this device (null: none listed).
  final UserSkillsStore? userSkills;

  /// The platform's file picker for a skill's file (null: no way to add one).
  final PickSkillFile? pickSkillFile;
  final ValueChanged<String>? onOpenLink;

  @override
  State<AgentSettingsPanel> createState() => _AgentSettingsPanelState();
}

class _AgentSettingsPanelState extends State<AgentSettingsPanel> {
  DemoSettings get _s => widget.settings;
  void _set(String key, Object? value) => widget.update({key: value});

  bool _has(String ref) => widget.savedKeys?.contains(ref) ?? false;
  bool get _checking => widget.savedKeys == null;
  String _missing(String what) => _checking ? tr('fl.checking') : tr('fl.offNeeds', {'what': what});

  void _toggleSkill(String name, bool on) => _set(
    'enabledSkills',
    on
        ? [..._s.enabledSkills.where((n) => n != name), name]
        : [..._s.enabledSkills.where((n) => n != name)],
  );

  @override
  Widget build(BuildContext context) {
    final local = !widget.remote;
    return switch (widget.group) {
      SettingsGroup.consent => KeyedSubtree(
        key: const ValueKey('group-consent'),
        child: _consent(context),
      ),
      SettingsGroup.abilities => KeyedSubtree(
        key: const ValueKey('group-caps'),
        child: local ? _capabilities(context) : _byServer(tr('fl.caps.title')),
      ),
      SettingsGroup.advanced => KeyedSubtree(
        key: const ValueKey('group-loop'),
        child: _loop(context),
      ),
      SettingsGroup.memory => KeyedSubtree(
        key: const ValueKey('group-memory'),
        child: local
            // Two sections, as far apart as a tab's sections are.
            ? Gapped(gap: 20, children: [_memory(context), _localSearch()])
            : _byServer(tr('mem.title')),
      ),
      SettingsGroup.chatUi => KeyedSubtree(
        key: const ValueKey('group-chatui'),
        child: _chatUi(context),
      ),
      SettingsGroup.mcp => KeyedSubtree(key: const ValueKey('group-mcp'), child: _mcp(context)),
      SettingsGroup.skills => KeyedSubtree(
        key: const ValueKey('group-skills'),
        child: local ? _skills(context) : _byServer(tr('sk.title')),
      ),
    };
  }

  /// What an agent on a server decides itself: the section stays, saying so.
  Widget _byServer(String title, {bool bare = false}) => bare
      ? Lead(tr('fl.setByServer'))
      : AppSection(title: title, children: [Lead(tr('fl.setByServer'))]);

  Widget _switch(
    String key,
    String label,
    bool value, {
    String? lead,
    String? state,
    bool stateOn = false,
    String? tooltip,
    Key? widgetKey,
  }) => SwitchRow(
    key: widgetKey ?? ValueKey('check-$key'),
    label: label,
    value: value,
    onChanged: (v) => _set(key, v),
    lead: lead,
    state: state,
    stateOn: stateOn,
    tooltip: tooltip,
  );

  // ── Tool consent ──────────────────────────────────────────────────────────

  Widget _consent(BuildContext context) {
    final s = _s;
    final mode = s.approvalMode;
    final hosts = s.egressHosts;
    // What the agent may do without asking, in the consent mode it is in.
    final can = widget.remote
        ? const <String>[]
        : [
            if (s.learning) tr('fl.can.lessons'),
            if (s.egress)
              hosts.isEmpty ? tr('fl.can.webAny') : trn('fl.can.webHosts', hosts.length),
            if (s.helpers && !widget.onDevice) tr('fl.can.helpers'),
            if (s.askUser) tr('fl.can.ask'),
          ];
    return AppSection(
      title: tr('fl.consent.title'),
      children: [
        ModeSwitch(mode: mode, onChanged: (m) => _set('approvalMode', m)),
        Lead(
          '${switch (mode) {
            'autopilot' => tr('fl.consent.autopilot'),
            'ask-writes' => tr('fl.consent.askWrites'),
            'ask-all' => tr('fl.consent.askAll'),
            _ => tr('fl.consent.readOnly'),
          }} ${tr('fl.consent.atOnce')}',
        ),
        if (!widget.remote)
          Lead(
            can.isEmpty
                ? tr('fl.consent.nothing')
                : tr(mode == 'autopilot' ? 'fl.consent.canAuto' : 'fl.consent.canAsk', {
                    'list': can.join('; '),
                  }),
          ),
      ],
    );
  }

  // ── What the agent can do ─────────────────────────────────────────────────

  Widget _capabilities(BuildContext context) {
    final s = _s;
    final e = widget.effect;
    final byDevice = s.decisionBy == 'device' && widget.decisions != null;
    final needsGoogleKey = !_checking && !_has(decisionCredentialRef) && s.decision && !byDevice;
    final googleKeyHere = needsGoogleKey && widget.model.credentialRef != decisionCredentialRef;
    return AppSection(
      title: tr('fl.caps.title'),
      children: [
        AppCard(
          child: Gapped(
            gap: 12,
            children: [
              _switch(
                'helpers',
                tr('fl.caps.helpers'),
                s.helpers,
                widgetKey: const ValueKey('check-helpers'),
                lead: tr('fl.caps.helpersLead'),
                state: s.helpers && widget.onDevice ? tr('fl.caps.offDevice') : null,
              ),
              _switch('askUser', tr('fl.caps.ask'), s.askUser, lead: tr('fl.caps.askLead')),
              _switch(
                'egress',
                tr('fl.caps.web'),
                s.egress,
                lead: tr('fl.caps.webLead'),
                state: !s.egress
                    ? null
                    : s.egressHosts.isEmpty
                    ? tr('fl.caps.webAny')
                    : trn('fl.caps.webHosts', s.egressHosts.length),
                stateOn: true,
              ),
              if (s.egress)
                Field(
                  label: tr('fl.caps.hosts'),
                  below: Builder(
                    builder: (context) => Note(
                      '',
                      // A browser cannot pin DNS and reads only what CORS lets it; an app on a
                      // device has neither limit.
                      spans: withCode(
                        context,
                        tr(kIsWeb ? 'fl.caps.hostsNoteWeb' : 'fl.caps.hostsNote'),
                        const {'wildcard': '*.host', 'fetch': 'egress.fetch'},
                      ),
                    ),
                  ),
                  child: TextBox(
                    key: const ValueKey('input-egressAllow'),
                    semanticLabel: tr('fl.caps.hosts'),
                    value: s.egressAllow,
                    placeholder: 'en.wikipedia.org, *.github.com',
                    onChanged: (v) => _set('egressAllow', v),
                  ),
                ),
              _switch(
                'decision',
                byDevice
                    ? tr('fl.caps.decisionAny')
                    : tr('fl.caps.decision', {'model': decisionModelId}),
                s.decision,
                lead: byDevice ? tr('fl.caps.decisionLeadDevice') : tr('fl.caps.decisionLead'),
                state: !s.decision
                    ? null
                    : widget.onDevice
                    ? tr('fl.caps.offDevice')
                    : byDevice
                    ? (e.decisionOnDevice
                          ? tr('fl.caps.decisionOnDevice')
                          : tr('fl.caps.decisionNotHere'))
                    : e.decision
                    ? tr('fl.caps.decisionOn')
                    : s.fastAnswers
                    ? tr('fl.caps.noReplanner')
                    : e.decisionNeedsGoogleModel
                    ? tr('fl.caps.needsGoogleModel')
                    : _missing(tr('fl.caps.aGoogleKey')),
                stateOn: e.decision || e.decisionOnDevice,
              ),
              if (s.decision && !widget.onDevice && widget.decisions != null) widget.decisions!,
              if (needsGoogleKey && !widget.onDevice)
                googleKeyHere
                    ? Gapped(
                        gap: 4,
                        children: [
                          ApiKeyForm(
                            key: const ValueKey('key-google-here'),
                            credentials: widget.credentials,
                            credentialRef: decisionCredentialRef,
                            providerType: 'google',
                            label: tr('fl.caps.googleKey'),
                            placeholder: 'AIza…',
                            onChange: (_) => widget.onKeyChange?.call(),
                          ),
                          Note(
                            '',
                            spans: [
                              TextSpan(text: '${tr('fl.caps.googleKeyNote')} '),
                              linkSpan(
                                context,
                                tr('fl.getKey'),
                                () => widget.onOpenLink?.call('https://aistudio.google.com/apikey'),
                              ),
                            ],
                          ),
                        ],
                      )
                    : Lead(tr('fl.caps.connectGoogle')),
            ],
          ),
        ),
      ],
    );
  }

  // ── Memory ────────────────────────────────────────────────────────────────

  Widget _memory(BuildContext context) {
    final facts = widget.facts;
    if (facts == null) return _byServer(tr('mem.title'));
    // The app's Settings → Memory (`MemorySection`): one switch for the notes and the lessons.
    return ListenableBuilder(
      listenable: facts,
      builder: (context, _) => MemorySection(
        enabled: _s.learning,
        onEnabled: (v) => _set('learning', v),
        facts: facts,
        lessons: widget.lessons,
        lessonDetails: widget.lessonDetails,
        onForget: widget.onForget,
        onForgetAll: () => unawaited(_forgetAll(context, facts)),
      ),
    );
  }

  /// The memory's index (the app's `LocalSearch`, under the notes and lessons): what is searched,
  /// that the index is on this device only and free, and the switch (on by default). Off: no
  /// search tools, and the index holds nothing. Under it, with the index on, "Search by
  /// meaning" ([AgentSettingsPanel.semantic]).
  Widget _localSearch() {
    final on = _s.localSearch;
    return AppSection(
      key: const ValueKey('local-search'),
      title: tr('ks.title'),
      children: [
        // The app's `p.muted`: body size, muted (`ks.lead`, `ks.scans`).
        Lead(tr('ks.lead', {'max': SearchLimits.maxFileBytes ~/ 1024 ~/ 1024}), size: 16),
        // The app's words but its last clause: pages are not read as pictures here (yet).
        Lead(tr('fl.ks.scans'), key: const ValueKey('local-search-scans'), size: 16),
        _switch('localSearch', tr('ks.on'), on),
        if (!on) AppNote(key: ValueKey('local-search-off'), tr('ks.off')),
        if (on && widget.semantic != null) widget.semantic!,
      ],
    );
  }

  Future<void> _forgetAll(BuildContext context, FactsStore facts) async {
    final go = await confirmDialog(
      context,
      title: tr('mem.forgetAll'),
      text: tr('mem.forgetAllConfirm'),
      confirm: tr('mem.forgetAll'),
      danger: true,
    );
    if (!go) return;
    await facts.clear();
    final forget = widget.onForget;
    if (forget != null) {
      for (final l in [...widget.lessons]) {
        await forget(l.name);
      }
    }
  }

  // ── Advanced: the loop ────────────────────────────────────────────────────

  Widget _loop(BuildContext context) {
    final s = _s;
    final labels = AgentLabels.of(context);
    final modelWindow = widget.runWindow ?? widget.model.contextWindow;
    final columns = MediaQuery.sizeOf(context).width < 480 ? 1 : 2;
    final thinking = Field(
      label: tr('tune.thinking'),
      child: SelectBox<String>(
        key: const ValueKey('select-thinking'),
        semanticLabel: tr('tune.thinking'),
        value: s.thinking,
        options: [
          for (final c in settingsThinkingChoices) SelectOption(c, labels.t('thinking.$c')),
        ],
        onChanged: (v) => _set('thinking', v),
      ),
    );
    Widget number(String key, String label, int value, int max) => Field(
      label: label,
      child: _NumberBox(
        boxKey: ValueKey('input-$key'),
        label: label,
        value: value,
        max: max,
        onChanged: (v) => _set(key, v),
      ),
    );
    return Gapped(
      gap: 12,
      children: [
        if (widget.remote) Lead(tr('fl.loop.remote')),
        FieldGrid(
          columns: columns,
          children: [
            thinking,
            if (!widget.remote) ...[
              Field(
                label: tr('fl.loop.tokens'),
                child: SelectBox<int>(
                  key: const ValueKey('select-maxTotalTokens'),
                  semanticLabel: tr('fl.loop.tokens'),
                  value: s.maxTotalTokens,
                  options: [
                    for (final n in {..._tokenBudgets, s.maxTotalTokens})
                      SelectOption(n, n > 0 ? shortTokens(n) : tr('fl.loop.unlimited')),
                  ],
                  onChanged: (v) => _set('maxTotalTokens', v),
                ),
              ),
              Field(
                label: tr('fl.loop.toolCalls'),
                child: SelectBox<int>(
                  key: const ValueKey('select-maxToolCalls'),
                  semanticLabel: tr('fl.loop.toolCalls'),
                  value: s.maxToolCalls,
                  options: [
                    for (final n in {..._toolCallCaps, s.maxToolCalls})
                      SelectOption(n, n > 0 ? '$n' : tr('fl.loop.unlimited')),
                  ],
                  onChanged: (v) => _set('maxToolCalls', v),
                ),
              ),
              number('maxIterations', tr('fl.loop.steps'), s.maxIterations, 20),
              number('maxStepsPerTask', tr('fl.loop.rounds'), s.maxStepsPerTask, 12),
              Field(
                label: tr('fl.loop.window'),
                child: SelectBox<int>(
                  key: const ValueKey('select-contextWindowTokens'),
                  semanticLabel: tr('fl.loop.window'),
                  value: s.contextWindowTokens,
                  options: [
                    SelectOption(
                      0,
                      tr('fl.loop.windowAuto', {'tokens': shortTokens(modelWindow ?? demoWindow)}),
                    ),
                    for (final n in {
                      ..._windows,
                      if (s.contextWindowTokens > 0) s.contextWindowTokens,
                    })
                      SelectOption(
                        n,
                        modelWindow != null && n > modelWindow
                            ? tr('fl.loop.capped', {'tokens': shortTokens(n)})
                            : shortTokens(n),
                      ),
                  ],
                  onChanged: (v) => _set('contextWindowTokens', v),
                ),
              ),
            ],
          ],
        ),
        if (!widget.remote) ...[
          _switch(
            'autoCompact',
            tr('fl.loop.compact'),
            s.autoCompact,
            lead: tr('fl.loop.compactLead'),
          ),
          _switch(
            'fastAnswers',
            tr('fl.loop.fast'),
            s.fastAnswers,
            lead: tr('fl.loop.fastLead', {'none': labels.t('thinking.none')}),
          ),
        ],
      ],
    );
  }

  // ── Chat: its parts ───────────────────────────────────────────────────────

  Widget _chatUi(BuildContext context) {
    final s = _s;
    // The search fields are named as their placeholders are, in every language the chat has.
    final labels = AgentLabels.of(context);
    final checks = [
      ('showThoughts', tr('fl.ui.thoughts')),
      ('showToolCalls', tr('key.tools')),
      ('showUsage', tr('fl.ui.usage')),
      ('history', tr('fl.ui.history')),
      ('filesPanel', tr('fl.ui.files')),
      ('chatSearch', labels.t('searchChats')),
      ('fileSearch', labels.t('searchFiles')),
      ('messageLimit', tr('fl.ui.limit', {'count': 4000})),
      ('thinkingChip', tr('fl.ui.thinkingChip')),
      ('attachments', tr('fl.ui.attachments')),
      ('dictation', tr('fl.ui.dictation')),
      ('commands', tr('fl.ui.commands')),
      ('orchestrate', '/orchestrate'),
      ('contextMeter', tr('fl.ui.meter')),
    ];
    // What an agent on a server decides itself: its files, its graph of agents.
    const serverOwned = {'filesPanel', 'fileSearch', 'orchestrate'};
    bool on(String key) => switch (key) {
      'showThoughts' => s.showThoughts,
      'showToolCalls' => s.showToolCalls,
      'showUsage' => s.showUsage,
      'history' => s.history,
      'filesPanel' => s.filesPanel,
      'chatSearch' => s.chatSearch,
      'fileSearch' => s.fileSearch,
      'thinkingChip' => s.thinkingChip,
      'attachments' => s.attachments,
      'dictation' => s.dictation,
      'commands' => s.commands,
      'orchestrate' => s.orchestrate,
      'contextMeter' => s.contextMeter,
      _ => s.messageLimit,
    };
    return AppSection(
      title: tr('fl.ui.title'),
      children: [
        Lead(tr('fl.ui.lead')),
        AppCard(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
          child: Gapped(
            gap: 0,
            children: [
              for (final (key, label) in checks)
                if (!(widget.remote && serverOwned.contains(key))) _switch(key, label, on(key)),
            ],
          ),
        ),
        if (widget.remote) Lead(tr('fl.ui.byServer'), key: const ValueKey('chatui-by-server')),
      ],
    );
  }

  // ── MCP servers: the switches ─────────────────────────────────────────────

  Widget _mcp(BuildContext context) {
    final s = _s;
    if (widget.remote) {
      return Lead(tr('fl.setByServer'), key: const ValueKey('mcp-by-server'));
    }
    return Gapped(
      gap: 0,
      children: [
        _switch('mcp', tr('mcp.title'), s.mcp, lead: tr('fl.mcp.lead')),
        if (s.mcp && widget.showMcpApps)
          _switch('mcpApps', tr('fl.mcp.apps'), s.mcpApps, lead: tr('fl.mcp.appsLead')),
      ],
    );
  }

  // ── Skills ────────────────────────────────────────────────────────────────

  Widget _skills(BuildContext context) {
    final store = widget.userSkills;
    if (store == null) return _byServer(tr('sk.title'));
    return SkillsSection(
      store: store,
      builtin: builtinSkills,
      enabled: _s.enabledSkills,
      onToggle: _toggleSkill,
      onAdded: (names) =>
          _set('enabledSkills', [..._s.enabledSkills.where((n) => !names.contains(n)), ...names]),
      onRemoved: (name) => _set('enabledSkills', [..._s.enabledSkills.where((n) => n != name)]),
      pickFile: widget.pickSkillFile,
    );
  }
}

/// `.agentset__grid`: equal columns, 8px apart.
class FieldGrid extends StatelessWidget {
  const FieldGrid({super.key, required this.columns, required this.children});
  final int columns;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[];
    for (var i = 0; i < children.length; i += columns) {
      rows.add(
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (var c = 0; c < columns; c++) ...[
              if (c > 0) const SizedBox(width: 8),
              Expanded(child: i + c < children.length ? children[i + c] : const SizedBox()),
            ],
          ],
        ),
      );
    }
    return Gapped(gap: 8, children: rows);
  }
}

/// A whole number from 1 to [max]. A number that fits is saved as it is typed; an empty field, or
/// one that does not fit, stays as typed until it is left: then it is the nearest number that
/// fits, or, empty, what it was.
class _NumberBox extends StatefulWidget {
  const _NumberBox({
    required this.boxKey,
    required this.label,
    required this.value,
    required this.max,
    required this.onChanged,
  });
  final Key boxKey;
  final String label;
  final int value;
  final int max;
  final ValueChanged<int> onChanged;

  @override
  State<_NumberBox> createState() => _NumberBoxState();
}

class _NumberBoxState extends State<_NumberBox> {
  String? _draft;
  late int _before = widget.value;

  void _focus(bool on) {
    if (on) {
      _before = widget.value;
      return;
    }
    final draft = _draft;
    if (draft == null) return;
    setState(() => _draft = null);
    final next = (int.tryParse(draft.trim()) ?? _before).clamp(1, widget.max);
    if (next != widget.value) widget.onChanged(next);
  }

  @override
  Widget build(BuildContext context) => Focus(
    canRequestFocus: false,
    skipTraversal: true,
    onFocusChange: _focus,
    child: TextBox(
      key: widget.boxKey,
      semanticLabel: widget.label,
      number: true,
      value: _draft ?? '${widget.value}',
      onChanged: (v) {
        setState(() => _draft = v);
        final n = int.tryParse(v.trim());
        if (n != null && n >= 1 && n <= widget.max) widget.onChanged(n);
      },
    ),
  );
}
