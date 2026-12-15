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
import '../app/unsaved.dart';
import '../memory/notes_card.dart';
import '../memory/store.dart';
import 'agent_config.dart';
import 'controls.dart';
import 'demo_settings.dart';
import 'look.dart';
import 'models.dart';

const _tokenBudgets = [0, 20000, 50000, 100000, 250000];
const _toolCallCaps = [0, 5, 10, 25, 50];
const _windows = [4096, 8000, 32000, 128000, 1000000];

/// 4096 -> 4k, 32768 -> 32k, 128000 -> 128k (the web panel's rule).
String shortTokens(int n) {
  if (n >= 1000000) {
    final m = n / 1000000;
    return '${m == m.roundToDouble() ? m.round() : m}M';
  }
  return '${n % 1024 == 0 ? n ~/ 1024 : (n / 1000).round()}k';
}

/// The languages' own names (the app's `LOCALE_META`).
const languageNames = <String, String>{
  'en': 'English',
  'ru': 'Русский',
  'uk': 'Українська',
  'be': 'Беларуская',
  'pl': 'Polski',
  'cs': 'Čeština',
  'sk': 'Slovenčina',
  'hr': 'Hrvatski',
  'sr': 'Српски',
  'sr-Latn': 'Srpski (latinica)',
  'bg': 'Български',
  'ro': 'Română',
  'hu': 'Magyar',
  'de': 'Deutsch',
  'fr': 'Français',
  'it': 'Italiano',
  'es': 'Español (España)',
  'pt': 'Português (Portugal)',
  'nl': 'Nederlands',
  'da': 'Dansk',
  'sv': 'Svenska',
  'nb': 'Norsk bokmål',
  'fi': 'Suomi',
  'el': 'Ελληνικά',
  'sq': 'Shqip',
  'ca': 'Català',
  'tr': 'Türkçe',
  'es-419': 'Español (Latinoamérica)',
  'pt-BR': 'Português (Brasil)',
  'fr-CA': 'Français (Canada)',
  'ht': 'Kreyòl ayisyen',
  'qu': 'Runa Simi',
  'gn': 'Avañe’ẽ',
};

/// The groups of the agent's settings, each drawn where its tab puts it.
enum SettingsGroup { consent, abilities, tiers, advanced, memory, chatUi, mcp, skills }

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
    this.remote = false,
    this.onDevice = false,
    this.fetchSkill,
    this.onOpenLink,
    this.addSkillOpen = false,
  });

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

  /// An agent on a server: its models, tools and limits are the server's.
  final bool remote;

  /// A model on this device: one direct step, no helpers, no tiers.
  final bool onDevice;

  /// Fetches a SKILL.md's text from an https address (null: no import by address).
  final Future<String> Function(Uri url)? fetchSkill;
  final ValueChanged<String>? onOpenLink;
  final bool addSkillOpen;

  @override
  State<AgentSettingsPanel> createState() => _AgentSettingsPanelState();
}

class _AgentSettingsPanelState extends State<AgentSettingsPanel> {
  UnsavedInput? _unsaved;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _unsaved?.watch(this, null);
    _unsaved = UnsavedInput.maybeOf(context)?..watch(this, () => hasUnsavedInput);
  }

  @override
  void dispose() {
    _unsaved?.watch(this, null);
    super.dispose();
  }

  late bool _addOpen = widget.addSkillOpen;
  String _draft = '';
  String _skillUrl = '';
  String? _skillError;
  bool _importing = false;

  DemoSettings get _s => widget.settings;
  void _set(String key, Object? value) => widget.update({key: value});

  bool _has(String ref) => widget.savedKeys?.contains(ref) ?? false;
  bool get _checking => widget.savedKeys == null;
  String _missing(String what) => _checking ? 'checking…' : 'off: needs $what';

  List<Object?> get _customMaps => [
    for (final s in _s.customSkills)
      {'name': s.name, 'description': s.description, 'content': s.content},
  ];

  void _toggleSkill(String name, bool on) => _set(
    'enabledSkills',
    on ? [..._s.enabledSkills, name] : [..._s.enabledSkills.where((n) => n != name)],
  );

  void _addSkill(Skill skill) {
    if (_s.allSkills.any((s) => s.name == skill.name)) {
      throw FormatException('a skill named "${skill.name}" already exists');
    }
    if (_s.customSkills.length >= maxCustomSkills) {
      throw const FormatException('at most $maxCustomSkills skills of your own');
    }
    widget.update({
      'customSkills': [
        ..._customMaps,
        {'name': skill.name, 'description': skill.description, 'content': skill.content},
      ],
      'enabledSkills': [..._s.enabledSkills, skill.name],
    });
  }

  String _errorText(Object err) => switch (err) {
    FormatException(:final message) => message,
    ArgumentError(:final message) => '$message',
    _ => errorMessage(err),
  };

  void _addFromDraft() {
    try {
      _addSkill(parseHostSkill(_draft));
      setState(() {
        _draft = '';
        _skillError = null;
      });
    } catch (err) {
      setState(() => _skillError = _errorText(err));
    }
  }

  Future<void> _addFromUrl() async {
    final url = skillImportUrl(_skillUrl);
    if (url == null) {
      setState(() => _skillError = 'a SKILL.md is imported from an https address');
      return;
    }
    setState(() => _importing = true);
    try {
      final text = await widget.fetchSkill!(url);
      if (!mounted) return;
      _addSkill(parseHostSkill(text));
      setState(() {
        _skillUrl = '';
        _skillError = null;
      });
    } catch (err) {
      if (mounted) setState(() => _skillError = _errorText(err));
    } finally {
      if (mounted) setState(() => _importing = false);
    }
  }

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
        child: local ? _capabilities(context) : _byServer('What the agent can do'),
      ),
      SettingsGroup.tiers => KeyedSubtree(
        key: const ValueKey('group-tiers'),
        child: local ? _tiers(context) : _byServer('Model tiers', bare: true),
      ),
      SettingsGroup.advanced => KeyedSubtree(
        key: const ValueKey('group-loop'),
        child: _loop(context),
      ),
      SettingsGroup.memory => KeyedSubtree(
        key: const ValueKey('group-memory'),
        child: local ? _memory(context) : _byServer('Memory'),
      ),
      SettingsGroup.chatUi => KeyedSubtree(
        key: const ValueKey('group-chatui'),
        child: _chatUi(context),
      ),
      SettingsGroup.mcp => KeyedSubtree(key: const ValueKey('group-mcp'), child: _mcp(context)),
      SettingsGroup.skills => KeyedSubtree(
        key: const ValueKey('group-skills'),
        child: local ? _skills(context) : _byServer('Skills'),
      ),
    };
  }

  /// What an agent on a server decides itself: the section stays, saying so.
  Widget _byServer(String title, {bool bare = false}) => bare
      ? const Lead('Set by the server.')
      : AppSection(title: title, children: const [Lead('Set by the server.')]);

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
            if (s.learning) 'write lessons into its notebook',
            if (s.egress)
              'read the web (${hosts.isEmpty ? 'ANY public https host' : '${hosts.length} allowed host${hosts.length == 1 ? '' : 's'}'})',
            if (s.helpers && !widget.onDevice) 'start helper agents',
            if (s.askUser) 'ask you a question with buttons when only you can decide',
          ];
    return AppSection(
      title: 'Tool consent',
      children: [
        ModeSwitch(mode: mode, onChanged: (m) => _set('approvalMode', m)),
        Lead(
          '${switch (mode) {
            'autopilot' => 'Autopilot: the agent runs every tool on its own. So does an MCP App in the chat: its writes and deletes run without asking (its links, messages and files still ask). A per-tool rule still applies.',
            'ask-writes' => 'Read-only tools run freely; you approve anything that changes state (a file it writes, a write to your MCP server).',
            'ask-all' => 'You approve every single tool call.',
            _ => 'Read-only: changes are refused without asking — the agent can only look.',
          }} Applied at once, even mid-run.',
        ),
        if (!widget.remote)
          Lead(
            can.isEmpty
                ? 'Beyond its files and your MCP servers’ tools the agent has nothing switched on.'
                : '${mode == 'autopilot' ? 'Besides its files and your MCP servers’ tools, without asking it may' : 'Besides its files and your MCP servers’ tools it has, under this mode, the means to'}: ${can.join('; ')}. Each is a switch in its tab.',
          ),
      ],
    );
  }

  // ── What the agent can do ─────────────────────────────────────────────────

  Widget _capabilities(BuildContext context) {
    final s = _s;
    final e = widget.effect;
    final needsGoogleKey = !_checking && !_has(decisionCredentialRef) && s.decision;
    final googleKeyHere = needsGoogleKey && widget.model.credentialRef != decisionCredentialRef;
    return AppSection(
      title: 'What the agent can do',
      children: [
        AppCard(
          child: Gapped(
            gap: 12,
            children: [
              _switch(
                'helpers',
                'Let it start helpers (spawn_subagent)',
                s.helpers,
                widgetKey: const ValueKey('check-helpers'),
                lead:
                    'Helper agents: for an independent sub-task the agent starts a helper of its '
                    'own, from its models and a part of its tools, under the same consent and '
                    'inside this run’s budget. Each shows in the chat with a Stop button.',
                state: s.helpers && widget.onDevice ? 'off on a device model' : null,
              ),
              _switch(
                'askUser',
                'Let it ask you (ask_user, buttons)',
                s.askUser,
                lead:
                    'When only you can decide, it asks ONE short question with 2-6 options and '
                    'waits (at most 3 a run, 5 minutes each). Off: it picks the most reasonable '
                    'reading and says what it assumed.',
              ),
              _switch(
                'egress',
                'Let it read the web (web_fetch)',
                s.egress,
                lead:
                    'Off, the agent has no way to make a request of its own. On, it gets one tool, '
                    'web_fetch, limited to the hosts below.',
                state: !s.egress
                    ? null
                    : s.egressHosts.isEmpty
                    ? 'on: any host'
                    : 'on: ${s.egressHosts.length} host${s.egressHosts.length == 1 ? '' : 's'}',
                stateOn: true,
              ),
              if (s.egress)
                Field(
                  label: 'Allowed hosts',
                  below: Builder(
                    builder: (context) => Note(
                      '',
                      spans: [
                        const TextSpan(text: 'Comma-separated; '),
                        codeSpan(context, '*.host'),
                        // A browser cannot pin DNS and reads only what CORS lets it; an app on a
                        // device has neither limit.
                        if (kIsWeb) ...[
                          const TextSpan(
                            text:
                                ' covers subdomains. Empty = any public https host — risky in a '
                                'browser, which cannot pin DNS; keep a list. Only sites that '
                                'allow cross-origin reads (CORS) answer at all; for the rest hand ',
                          ),
                          codeSpan(context, 'egress.fetch'),
                          const TextSpan(text: ' a gateway.'),
                        ] else
                          const TextSpan(
                            text: ' covers subdomains. Empty = any public https host; keep a list.',
                          ),
                      ],
                    ),
                  ),
                  child: TextBox(
                    key: const ValueKey('input-egressAllow'),
                    semanticLabel: 'Allowed hosts',
                    value: s.egressAllow,
                    placeholder: 'en.wikipedia.org, *.github.com',
                    onChanged: (v) => _set('egressAllow', v),
                  ),
                ),
              _switch(
                'decision',
                'Use a decision model ($decisionModelId)',
                s.decision,
                lead:
                    'When a step fails or reports a blocker, the question "carry on, finish or '
                    'revise?" goes first to Google’s small decision model; its answer is used only '
                    'at a probability of 0.8 or more. Never used for consent.',
                state: !s.decision
                    ? null
                    : e.decision
                    ? 'on: Google'
                    : widget.onDevice
                    ? 'off on a device model'
                    : s.fastAnswers
                    ? 'off: no replanner to ask'
                    : e.decisionNeedsGoogleModel
                    ? 'off: needs a Google model in use'
                    : _missing('a Google key'),
                stateOn: e.decision,
              ),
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
                            label: 'Google AI Studio key (decision model)',
                            placeholder: 'AIza…',
                            onChange: (_) => widget.onKeyChange?.call(),
                          ),
                          Note(
                            '',
                            spans: [
                              const TextSpan(
                                text: 'Kept in this device’s vault, sent only to Google. ',
                              ),
                              linkSpan(
                                context,
                                'Get a key →',
                                () => widget.onOpenLink?.call('https://aistudio.google.com/apikey'),
                              ),
                            ],
                          ),
                        ],
                      )
                    : const Lead('To switch it on, connect Google AI in Providers.'),
            ],
          ),
        ),
      ],
    );
  }

  // ── Memory ────────────────────────────────────────────────────────────────

  Widget _memory(BuildContext context) {
    final s = _s;
    final look = DemoLook.read(context);
    final facts = widget.facts;
    return AppSection(
      title: 'Memory',
      children: [
        // The app's Settings → Memory (`MemorySection`): one switch for the notes and the lessons.
        const Lead(
          "The assistant's own memory, kept on this device. The assistant writes it itself: notes "
          'on what will help in a later chat - your projects, decisions taken, what you prefer - '
          'and lessons on how to do things here. The notes go to the model that answers with each '
          'request; a lesson only when the assistant picks it (until then, its name and when it '
          'applies). Each change shows in the chat with Undo, and you can delete anything here.',
        ),
        _switch(
          'learning',
          'Remember between chats',
          s.learning,
          lead: s.learning
              ? null
              : 'Off: the assistant does not read its notes and lessons and writes no new ones. '
                    'What is kept stays until you delete it.',
        ),
        if (facts != null)
          ListenableBuilder(
            listenable: facts,
            builder: (context, _) => MemoryNotesCard(store: facts),
          ),
        AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'What it has learned',
                      style: bodyText(look, weight: FontWeight.w600),
                    ),
                  ),
                  if (widget.lessons.isNotEmpty) AppBadge('${widget.lessons.length}'),
                ],
              ),
              const Padding(
                padding: EdgeInsets.only(top: 6),
                child: Lead(
                  'Lessons it wrote down for itself: how to do a kind of task here, what worked. '
                  "The model sees each lesson's name and when it applies; the assistant reads a "
                  'lesson when it picks it.',
                ),
              ),
              LearnedSkills(
                lessons: widget.lessons,
                onForget: widget.onForget,
                showTitle: false,
                empty: const Padding(
                  padding: EdgeInsets.only(top: 8),
                  child: Lead(
                    'No lessons yet. The assistant writes one down when it works out how to do '
                    'something.',
                  ),
                ),
              ),
            ],
          ),
        ),
        if (facts != null)
          Align(
            alignment: Alignment.centerLeft,
            child: AppButton(
              key: const ValueKey('memory-forget-all'),
              label: 'Forget everything',
              danger: true,
              onPressed: () => unawaited(_forgetAll(context, facts)),
            ),
          ),
        const Lead('"Delete everything on this device" (App and data) removes them too.'),
      ],
    );
  }

  Future<void> _forgetAll(BuildContext context, FactsStore facts) async {
    final go = await confirmDialog(
      context,
      title: 'Forget everything',
      text: 'Forget every note and every lesson the assistant keeps? This cannot be undone.',
      confirm: 'Forget everything',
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

  // ── Model tiers ───────────────────────────────────────────────────────────

  ({bool on, String text}) _tierState(bool light) {
    final setting = light ? _s.tierLight : _s.tierStrong;
    if (setting.isEmpty) return (on: false, text: 'off');
    if (widget.onDevice) return (on: false, text: 'off on a device model');
    final auto = autoTiers(widget.model);
    final chosen = tierModelOf(setting, light ? auto.light : auto.strong);
    if (chosen == null) {
      return (
        on: false,
        text: widget.model.rank == null
            ? 'off: no auto tier for this model'
            : 'off: no ${light ? 'lighter' : 'stronger'} model of this provider',
      );
    }
    final built = light ? widget.effect.light : widget.effect.strong;
    if (built != null) return (on: true, text: 'on: ${chosen.short}');
    return (on: false, text: _missing('a ${chosen.keyLabel ?? 'key'}'));
  }

  /// The In use card's Fast and Smart rows: the light and the strong executor (the app's roles).
  Widget _tiers(BuildContext context) {
    final s = _s;
    final auto = autoTiers(widget.model);
    Widget tier(String key, String label, String hint, bool light) {
      final state = _tierState(light);
      final autoModel = light ? auto.light : auto.strong;
      return Gapped(
        gap: 4,
        children: [
          Field(
            label: label,
            child: SelectBox<String>(
              key: ValueKey('select-$key'),
              semanticLabel: label,
              value: light ? s.tierLight : s.tierStrong,
              options: [
                SelectOption(tierAuto, 'Automatic (${autoModel?.short ?? 'none here'})'),
                const SelectOption('', 'None'),
                for (final m in tierModels) SelectOption(m.id, '${m.group} · ${m.label}'),
              ],
              onChanged: (v) => _set(key, v),
            ),
          ),
          StateText(state.text, on: state.on),
          Lead(hint),
        ],
      );
    }

    final e = widget.effect;
    return Gapped(
      gap: 12,
      children: [
        tier('tierStrong', 'Smart', 'Hard steps; a failed step is retried on it.', false),
        tier('tierLight', 'Fast', 'Simple steps, at the lowest cost.', true),
        // A tier of the chosen model's own provider waits for the key of its provider.
        for (final (tier, m) in [('Fast', e.lightMissingKey), ('Smart', e.strongMissingKey)])
          if (m != null && m.credentialRef != widget.model.credentialRef)
            Note(
              '$tier is off: no ${m.keyLabel ?? 'key'} saved yet. Connect ${m.group} in Providers.',
              tone: NoteTone.warn,
            ),
      ],
    );
  }

  // ── Advanced: the loop ────────────────────────────────────────────────────

  Widget _loop(BuildContext context) {
    final s = _s;
    final labels = AgentLabels.of(context);
    final modelWindow = widget.model.contextWindow;
    final columns = MediaQuery.sizeOf(context).width < 480 ? 1 : 2;
    final thinking = Field(
      label: 'Thinking',
      child: SelectBox<String>(
        key: const ValueKey('select-thinking'),
        semanticLabel: 'Thinking',
        value: s.thinking,
        options: [
          for (final c in settingsThinkingChoices) SelectOption(c, c == 'off' ? 'default' : c),
        ],
        onChanged: (v) => _set('thinking', v),
      ),
    );
    Widget number(String key, String label, int value, int max) => Field(
      label: label,
      child: TextBox(
        key: ValueKey('input-$key'),
        semanticLabel: label,
        number: true,
        value: '$value',
        onChanged: (v) => _set(key, (int.tryParse(v) ?? 1).clamp(1, max)),
      ),
    );
    return Gapped(
      gap: 12,
      children: [
        if (widget.remote)
          const Lead(
            'The budgets, the steps and the window: set by the server. The thinking level goes '
            'with each message.',
          ),
        FieldGrid(
          columns: columns,
          children: [
            thinking,
            if (!widget.remote) ...[
              Field(
                label: 'Tokens / run',
                child: SelectBox<int>(
                  key: const ValueKey('select-maxTotalTokens'),
                  semanticLabel: 'Tokens / run',
                  value: s.maxTotalTokens,
                  options: [
                    for (final n in {..._tokenBudgets, s.maxTotalTokens})
                      SelectOption(n, n > 0 ? shortTokens(n) : 'unlimited'),
                  ],
                  onChanged: (v) => _set('maxTotalTokens', v),
                ),
              ),
              Field(
                label: 'Tool calls / run',
                child: SelectBox<int>(
                  key: const ValueKey('select-maxToolCalls'),
                  semanticLabel: 'Tool calls / run',
                  value: s.maxToolCalls,
                  options: [
                    for (final n in {..._toolCallCaps, s.maxToolCalls})
                      SelectOption(n, n > 0 ? '$n' : 'unlimited'),
                  ],
                  onChanged: (v) => _set('maxToolCalls', v),
                ),
              ),
              number('maxIterations', 'Steps / run', s.maxIterations, 20),
              number('maxStepsPerTask', 'Rounds / step', s.maxStepsPerTask, 12),
              Field(
                label: 'Window',
                child: SelectBox<int>(
                  key: const ValueKey('select-contextWindowTokens'),
                  semanticLabel: 'Window',
                  value: s.contextWindowTokens,
                  options: [
                    SelectOption(0, 'auto (${shortTokens(modelWindow ?? demoWindow)})'),
                    for (final n in {
                      ..._windows,
                      if (s.contextWindowTokens > 0) s.contextWindowTokens,
                    })
                      SelectOption(
                        n,
                        '${shortTokens(n)}${modelWindow != null && n > modelWindow ? ' (capped at the model’s)' : ''}',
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
            'Auto-compact the conversation',
            s.autoCompact,
            lead:
                'When the conversation nears the window (85% of it, with the prompt, the tools '
                'and the skills), older turns are summarised so the run goes on.',
          ),
          _switch(
            'fastAnswers',
            'Skip the replanner and the final answer',
            s.fastAnswers,
            lead:
                'The plan and its steps only - no replanning after a failed step, no separate '
                'final answer, no decision model: 2 model calls per turn instead of 3+. The '
                'biggest speed-up on a local model, with Thinking “${labels.t('thinking.none')}”.',
          ),
        ],
      ],
    );
  }

  // ── Chat: its parts ───────────────────────────────────────────────────────

  Widget _chatUi(BuildContext context) {
    final s = _s;
    const checks = [
      ('showThoughts', 'Thoughts'),
      ('showToolCalls', 'Tool calls'),
      ('showUsage', 'Token usage'),
      ('history', 'Saved chats (on this device)'),
      ('filesPanel', 'Files panel'),
      ('messageLimit', 'Message limit (4,000 characters)'),
      ('thinkingChip', 'Thinking chip'),
      ('attachments', 'Attachments'),
      ('dictation', 'Dictation'),
      ('commands', 'Slash commands'),
      ('orchestrate', '/orchestrate'),
      ('contextMeter', 'Context meter'),
    ];
    // What an agent on a server decides itself: its files, its graph of agents.
    const serverOwned = {'filesPanel', 'orchestrate'};
    bool on(String key) => switch (key) {
      'showThoughts' => s.showThoughts,
      'showToolCalls' => s.showToolCalls,
      'showUsage' => s.showUsage,
      'history' => s.history,
      'filesPanel' => s.filesPanel,
      'thinkingChip' => s.thinkingChip,
      'attachments' => s.attachments,
      'dictation' => s.dictation,
      'commands' => s.commands,
      'orchestrate' => s.orchestrate,
      'contextMeter' => s.contextMeter,
      _ => s.messageLimit,
    };
    return AppSection(
      title: 'The chat',
      children: [
        const Lead('Every part of the chat is a switch: off, it is not there.'),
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
        if (widget.remote)
          const Lead(
            'Files and /orchestrate: set by the server.',
            key: ValueKey('chatui-by-server'),
          ),
      ],
    );
  }

  // ── MCP servers: the switches ─────────────────────────────────────────────

  Widget _mcp(BuildContext context) {
    final s = _s;
    if (widget.remote) {
      return const Lead('Set by the server.', key: ValueKey('mcp-by-server'));
    }
    return Gapped(
      gap: 0,
      children: [
        _switch(
          'mcp',
          'MCP servers',
          s.mcp,
          lead: 'Your servers’ tools go to the agent; their questions come to the chat.',
        ),
        if (s.mcp)
          _switch('mcpApps', 'MCP apps', s.mcpApps, lead: 'A server’s apps, drawn in the chat.'),
      ],
    );
  }

  // ── Skills ────────────────────────────────────────────────────────────────

  Widget _skills(BuildContext context) {
    final look = DemoLook.read(context);
    final s = _s;
    final builtin = {for (final b in builtinSkills) b.name};
    return AppSection(
      title: 'Skills',
      children: [
        const Lead(
          'Instructions the agent reads when a task calls for them. Text only: nothing in a skill '
          'is run.',
        ),
        for (final skill in s.allSkills)
          AppCard(
            child: Gapped(
              gap: 8,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        skill.name,
                        style: look.text(size: 15, weight: FontWeight.w600, mono: true),
                      ),
                    ),
                    AppBadge(builtin.contains(skill.name) ? 'Built in' : 'Yours'),
                    const SizedBox(width: 4),
                    AppSwitch(
                      key: ValueKey('skill-${skill.name}'),
                      value: s.enabledSkills.contains(skill.name),
                      onChanged: (v) => _toggleSkill(skill.name, v),
                      semanticLabel: skill.name,
                    ),
                  ],
                ),
                Lead(skill.description),
                if (!builtin.contains(skill.name))
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: AppButton(
                      key: ValueKey('remove-${skill.name}'),
                      label: 'Remove',
                      small: true,
                      danger: true,
                      onPressed: () => widget.update({
                        'customSkills': [
                          for (final c in _customMaps)
                            if ((c! as Map)['name'] != skill.name) c,
                        ],
                        'enabledSkills': [...s.enabledSkills.where((n) => n != skill.name)],
                      }),
                    ),
                  ),
              ],
            ),
          ),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: AppButton(
            label: _addOpen ? 'Close the form' : 'Add a skill (SKILL.md)',
            small: true,
            onPressed: () => setState(() => _addOpen = !_addOpen),
          ),
        ),
        if (_addOpen) ...[
          TextArea(
            key: const ValueKey('skill-draft'),
            semanticLabel: 'SKILL.md',
            value: _draft,
            placeholder: skillTemplate,
            onChanged: (v) => setState(() => _draft = v),
          ),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              AppButton(
                key: const ValueKey('skill-add'),
                label: 'Add',
                small: true,
                primary: true,
                onPressed: _draft.trim().isEmpty ? null : _addFromDraft,
              ),
              AppButton(
                label: 'Insert template',
                small: true,
                ghost: true,
                onPressed: () => setState(() => _draft = skillTemplate),
              ),
            ],
          ),
          if (widget.fetchSkill != null)
            Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: TextBox(
                    key: const ValueKey('skill-url'),
                    semanticLabel: 'SKILL.md address',
                    value: _skillUrl,
                    placeholder: '…or import https://…/SKILL.md',
                    keyboardType: TextInputType.url,
                    onChanged: (v) => setState(() => _skillUrl = v),
                  ),
                ),
                const SizedBox(width: 8),
                AppButton(
                  key: const ValueKey('skill-import'),
                  label: 'Import',
                  small: true,
                  onPressed: _skillUrl.trim().isEmpty || _importing
                      ? null
                      : () => unawaited(_addFromUrl()),
                ),
              ],
            ),
        ],
        if (_skillError != null) Note(_skillError!, tone: NoteTone.warn),
      ],
    );
  }

  /// Typed text in a form here that is not saved yet (the skill's draft, its address): what
  /// closing Settings would lose (`hasUnsavedInput`).
  bool get hasUnsavedInput => _draft.trim().isNotEmpty || _skillUrl.trim().isNotEmpty;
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
