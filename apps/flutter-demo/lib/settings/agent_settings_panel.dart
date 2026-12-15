// The "Agent settings" card - a port of the web demo's `components/AgentSettingsPanel.tsx`:
// tool consent, what the agent can do (each capability says whether it is IN EFFECT), model
// tiers, the loop's limits, the chat's parts, skills, reset. The same groups in the same order
// with the same words; a capability this demo does not have yet (run code, web search, media)
// has no switch here - it is not faked.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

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

class AgentSettingsPanel extends StatefulWidget {
  const AgentSettingsPanel({
    super.key,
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
    this.remote = false,
    this.onDevice = false,
    this.fetchSkill,
    this.onOpenLink,
    this.initiallyOpen = false,
    this.addSkillOpen = false,
  });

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

  /// An agent on a server: its models, tools and limits are the server's.
  final bool remote;

  /// A model on this device: one direct step, no helpers, no tiers.
  final bool onDevice;

  /// Fetches a SKILL.md's text from an https address (null: no import by address).
  final Future<String> Function(Uri url)? fetchSkill;
  final ValueChanged<String>? onOpenLink;
  final bool initiallyOpen;
  final bool addSkillOpen;

  @override
  State<AgentSettingsPanel> createState() => _AgentSettingsPanelState();
}

class _AgentSettingsPanelState extends State<AgentSettingsPanel> {
  late bool _open = widget.initiallyOpen;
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
    final look = DemoLook.read(context);
    final s = _s;
    final enabledHere = s.allSkills.where((k) => s.enabledSkills.contains(k.name)).length;
    final local = !widget.remote;
    return DetailsCard(
      open: _open,
      onToggle: (now) => setState(() => _open = now),
      // The triangle is part of the line (a summary is a list item): a second line starts
      // under it, and every line is at least as tall as the title's.
      marker: false,
      summary: Text.rich(
        strutStyle: StrutStyle(
          fontFamily: look.text().fontFamily,
          fontSize: 15,
          height: webLineHeight(15) / 15,
          forceStrutHeight: true,
        ),
        TextSpan(
          children: [
            WidgetSpan(
              alignment: PlaceholderAlignment.middle,
              child: SizedBox(
                width: 17,
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: DisclosureMarker(open: _open, color: look.fg),
                ),
              ),
            ),
            const TextSpan(text: 'Agent settings '),
            // margin-left: 6px
            const WidgetSpan(child: SizedBox(width: 6)),
            TextSpan(
              text: '${s.approvalMode} · thinking ${s.thinking} · $enabledHere skill(s)',
              style: look.text(size: 12, color: look.muted),
            ),
          ],
        ),
        style: look.text(weight: FontWeight.w600),
      ),
      children: [
        KeyedSubtree(key: const ValueKey('group-consent'), child: _consent(context)),
        if (widget.remote)
          const Note(
            'An agent on a server: what it can do, its models, its limits and its skills are the '
            'server’s. The consent mode and the thinking level go with each message.',
          ),
        // What the server decides stays in its place, saying so - it does not disappear.
        KeyedSubtree(
          key: const ValueKey('group-caps'),
          child: local
              ? _capabilities(context)
              : _byServer('What the agent can do — all on by default'),
        ),
        KeyedSubtree(
          key: const ValueKey('group-tiers'),
          child: local ? _tiers(context) : _byServer('Model tiers'),
        ),
        KeyedSubtree(key: const ValueKey('group-loop'), child: _loop(context)),
        KeyedSubtree(key: const ValueKey('group-chatui'), child: _chatUi(context)),
        KeyedSubtree(
          key: const ValueKey('group-skills'),
          child: local ? _skills(context) : _byServer('Skills'),
        ),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: PanelButton(label: 'Reset settings', ghost: true, onPressed: widget.onReset),
        ),
      ],
    );
  }

  Widget _byServer(String label) =>
      Gapped(gap: 6, children: [FieldLabel(label), const Note('Set by the server.')]);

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
    return Gapped(
      gap: 6,
      children: [
        const FieldLabel('Tool consent'),
        ModeSwitch(mode: mode, onChanged: (m) => _set('approvalMode', m)),
        Note(
          '${switch (mode) {
            'autopilot' => 'Autopilot: the agent runs every tool on its own. So does an MCP App in the chat: its writes and deletes run without asking (its links, messages and files still ask). A per-tool rule still applies.',
            'ask-writes' => 'Read-only tools run freely; you approve anything that changes state (a file it writes, a write to your MCP server).',
            'ask-all' => 'You approve every single tool call.',
            _ => 'Read-only: changes are refused without asking — the agent can only look.',
          }} Switches apply instantly, even mid-run.',
        ),
        if (!widget.remote)
          Note(
            can.isEmpty
                ? 'Beyond its files and your MCP servers’ tools the agent has nothing switched on.'
                : '${mode == 'autopilot' ? 'Besides its files and your MCP servers’ tools, without asking it may' : 'Besides its files and your MCP servers’ tools it has, under the consent mode above, the means to'}: ${can.join('; ')}. Each is a switch below.',
          ),
      ],
    );
  }

  // ── What the agent can do ─────────────────────────────────────────────────

  Widget _cap({
    required String label,
    required String title,
    required bool checked,
    required ValueChanged<bool> onChanged,
    required bool on,
    required String state,
    Widget? child,
    bool first = false,
  }) {
    final look = DemoLook.read(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        border: first ? null : Border(top: BorderSide(color: look.border)),
      ),
      child: Padding(
        padding: EdgeInsets.only(top: first ? 0 : 6, bottom: 6),
        child: Gapped(
          gap: 6,
          children: [
            CapRow(
              label: CheckLabel(
                checked: checked,
                onChanged: onChanged,
                label: label,
                tooltip: title,
              ),
              state: state,
              on: on,
            ),
            ?child,
          ],
        ),
      ),
    );
  }

  Widget _capabilities(BuildContext context) {
    final s = _s;
    final e = widget.effect;
    final needsGoogleKey = !_checking && !_has(decisionCredentialRef) && s.decision;
    final googleKeyHere = needsGoogleKey && widget.model.credentialRef != decisionCredentialRef;
    return Gapped(
      gap: 6,
      children: [
        const FieldLabel('What the agent can do — all on by default'),
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _cap(
              first: true,
              label: 'Let the agent learn (save lessons as skills)',
              title:
                  'On by default in this demo (off in the library). The agent keeps a notebook: '
                  'when it solves a problem it writes the lesson down as a skill of its own, and '
                  'the planner sees it from then on. Each lesson is written with your consent, '
                  'and you can forget one here.',
              checked: s.learning,
              onChanged: (v) => _set('learning', v),
              on: s.learning,
              state: s.learning ? 'on' : 'off',
              child: s.learning
                  ? Padding(
                      // .agentset__notebook: margin-top 8px
                      padding: const EdgeInsets.only(top: 8),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          // `.awr-notebook__title`: 13px / 600, the icon 6px before it.
                          Semantics(
                            header: true,
                            child: Row(
                              children: [
                                Icon(
                                  Icons.book_outlined,
                                  size: 14,
                                  color: DemoLook.read(context).fg,
                                ),
                                const SizedBox(width: 6),
                                Text(
                                  'Notebook',
                                  style: DemoLook.read(
                                    context,
                                  ).text(size: 13, weight: FontWeight.w600),
                                ),
                                if (widget.lessons.isNotEmpty) ...[
                                  const Spacer(),
                                  Text(
                                    '${widget.lessons.length}',
                                    style: DemoLook.read(
                                      context,
                                    ).text(size: 11, color: DemoLook.read(context).muted),
                                  ),
                                ],
                              ],
                            ),
                          ),
                          LearnedSkills(
                            lessons: widget.lessons,
                            onForget: widget.onForget,
                            showTitle: false,
                            empty: Padding(
                              padding: const EdgeInsets.only(top: 8),
                              child: Text(
                                'The agent has not written any lessons down yet.',
                                style: DemoLook.read(
                                  context,
                                ).text(size: 13, color: DemoLook.read(context).muted),
                              ),
                            ),
                          ),
                        ],
                      ),
                    )
                  : null,
            ),
            _cap(
              label: 'Let it read the web (web_fetch)',
              title:
                  'On by default in this demo (off in the library), limited to the hosts below. '
                  'Off, the agent has no way to make a request of its own. On, it gets one tool, '
                  'web_fetch.',
              checked: s.egress,
              onChanged: (v) => _set('egress', v),
              on: s.egress,
              state: !s.egress
                  ? 'off'
                  : s.egressHosts.isEmpty
                  ? 'on: any host'
                  : 'on: ${s.egressHosts.length} host${s.egressHosts.length == 1 ? '' : 's'}',
              child: s.egress
                  ? Field(
                      label: 'Allowed hosts',
                      below: Builder(
                        builder: (context) => Note(
                          '',
                          spans: [
                            const TextSpan(text: 'Comma-separated; '),
                            codeSpan(context, '*.host'),
                            // A browser cannot pin DNS and reads only what CORS lets it; an
                            // app on a device has neither limit.
                            if (kIsWeb) ...[
                              const TextSpan(
                                text:
                                    ' covers subdomains. Empty = any public https host — risky '
                                    'in a browser, which cannot pin DNS; keep a list. Only sites '
                                    'that allow cross-origin reads (CORS) answer at all; for the '
                                    'rest hand ',
                              ),
                              codeSpan(context, 'egress.fetch'),
                              const TextSpan(text: ' a gateway.'),
                            ] else
                              const TextSpan(
                                text:
                                    ' covers subdomains. Empty = any public https host; keep a '
                                    'list.',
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
                    )
                  : null,
            ),
            _cap(
              label: 'Let it start helpers (spawn_subagent)',
              title:
                  'On by default in this demo (off in the library). Off, the tool does not exist. '
                  'On, the model gets spawn_subagent: for an independent sub-task it starts a '
                  'helper agent of its own, built from this agent’s models and a subset of its '
                  'tools, under the same consent mode and inside this run’s budget. Each helper '
                  'shows in the chat as a node of a tree, with a Stop button.',
              checked: s.helpers,
              onChanged: (v) => _set('helpers', v),
              on: s.helpers && !widget.onDevice,
              state: !s.helpers ? 'off' : (widget.onDevice ? 'off on a device model' : 'on'),
            ),
            _cap(
              label: 'Let it ask you (ask_user, buttons)',
              title:
                  'On by default in this demo (off in the library). Off, the agent never asks: it '
                  'picks the most reasonable reading and says what it assumed. On, the model gets '
                  'ask_user: when only you can make a choice, it asks ONE short question with 2-6 '
                  'options and waits - the chat shows the question with a button per option, '
                  'Other… when it allows your own words, and Skip. At most 3 a run; a question '
                  'waits 5 minutes, then the agent decides by itself.',
              checked: s.askUser,
              onChanged: (v) => _set('askUser', v),
              on: s.askUser,
              state: s.askUser ? 'on' : 'off',
            ),
            _cap(
              label: 'Use a decision model ($decisionModelId)',
              title:
                  'On when a Google key is saved. When a step fails or reports a blocker, the '
                  'loop asks whether to carry on, finish or revise the plan. With this on, the '
                  'question goes first to Google’s small decision model: it answers with one '
                  'option and a probability, in a fraction of the time. Its answer is used only '
                  'when the probability is at least 0.8; otherwise - and whenever a new plan is '
                  'needed - the ordinary replanner call runs as ever. The chat says which '
                  'happened. Never used for consent.',
              checked: s.decision,
              onChanged: (v) => _set('decision', v),
              on: e.decision,
              state: !s.decision
                  ? 'off'
                  : e.decision
                  ? 'on: Google'
                  : widget.onDevice
                  ? 'off on a device model'
                  : s.fastAnswers
                  ? 'off: no replanner to ask'
                  : e.decisionNeedsGoogleModel
                  ? 'off: needs a Google model in use'
                  : _missing('a Google key'),
            ),
          ],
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
                        const TextSpan(text: 'Kept in this device’s vault, sent only to Google. '),
                        linkSpan(
                          context,
                          'Get a key →',
                          () => widget.onOpenLink?.call('https://aistudio.google.com/apikey'),
                        ),
                      ],
                    ),
                  ],
                )
              : const Note(
                  'To switch these on, save your Google AI Studio key in the Model panel above.',
                ),
      ],
    );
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

  Widget _tiers(BuildContext context) {
    final s = _s;
    final auto = autoTiers(widget.model);
    Widget tier(String key, String label, bool light) {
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
                SelectOption(tierAuto, 'auto (${autoModel?.short ?? 'none here'})'),
                const SelectOption('', 'none'),
                for (final m in tierModels) SelectOption(m.id, '${m.group} · ${m.label}'),
              ],
              onChanged: (v) => _set(key, v),
            ),
          ),
          StateText(state.text, on: state.on),
        ],
      );
    }

    final e = widget.effect;
    final anyAuto = s.tierLight == tierAuto || s.tierStrong == tierAuto;
    return Gapped(
      gap: 6,
      children: [
        const FieldLabel('Model tiers'),
        FieldGrid(
          columns: 2,
          children: [
            tier('tierLight', 'Light model', true),
            tier('tierStrong', 'Strong model', false),
          ],
        ),
        Note(
          '${e.tiersOn ? 'The planner rates each step: easy ones run on the light model, hard ones on the strong one (it costs more per token), the rest on the model chosen above. A step that fails is retried once on the next stronger model.' : 'Off: every step runs on the model chosen above.'}'
          '${anyAuto ? ' Auto picks the lightest and the strongest model of the chosen model’s own provider, on the same key.' : ''}',
        ),
        // A tier of the chosen model's own provider waits for the key of the Model panel.
        for (final (tier, m) in [('light', e.lightMissingKey), ('strong', e.strongMissingKey)])
          if (m != null && m.credentialRef != widget.model.credentialRef)
            Note(
              'The $tier model is off: no ${m.keyLabel ?? 'key'} saved yet. To use it, choose a '
              'model of ${m.group} above, save its key, then switch back.',
              tone: NoteTone.warn,
            ),
      ],
    );
  }

  // ── The loop ──────────────────────────────────────────────────────────────

  Widget _loop(BuildContext context) {
    final s = _s;
    final labels = AgentLabels.of(context);
    final modelWindow = widget.model.contextWindow;
    final columns = MediaQuery.sizeOf(context).width <= 820 ? 2 : 3;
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
      gap: 6,
      children: [
        const FieldLabel('The loop'),
        if (widget.remote)
          const Note(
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
                    SelectOption(0, 'auto (${shortTokens(modelWindow ?? defaultWindow)})'),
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
        if (!widget.remote)
          Wrap(
            spacing: 14,
            runSpacing: 14,
            children: [
              CheckLabel(
                checked: s.autoCompact,
                onChanged: (v) => _set('autoCompact', v),
                label: 'Auto-compact the conversation',
                tooltip:
                    'On by default: when the conversation nears the window (85% of it, counting '
                    'the prompt, the tools and the skills), older turns are summarised so the run '
                    'goes on.',
              ),
              CheckLabel(
                checked: s.fastAnswers,
                onChanged: (v) => _set('fastAnswers', v),
                label: 'Skip the replanner and the final answer',
                tooltip:
                    'Off by default, and the one switch that takes capabilities away: the plan and '
                    'its steps only - no replanning after a failed step and no separate final '
                    'answer (the step’s own words are the answer; so no decision model either): 2 '
                    'model calls per turn instead of 3+. The biggest speed-up on a local model, '
                    'together with Thinking “${labels.t('thinking.none')}”.',
              ),
            ],
          ),
      ],
    );
  }

  // ── Chat UI ───────────────────────────────────────────────────────────────

  Widget _chatUi(BuildContext context) {
    final s = _s;
    final columns = MediaQuery.sizeOf(context).width <= 820 ? 2 : 3;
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
      ('mcp', 'MCP servers'),
      ('mcpApps', 'MCP apps'),
    ];
    // What an agent on a server decides itself: its files, its servers, its graph of agents.
    const serverOwned = {'filesPanel', 'orchestrate', 'mcp', 'mcpApps'};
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
      'mcp' => s.mcp,
      'mcpApps' => s.mcpApps,
      _ => s.messageLimit,
    };
    return Gapped(
      gap: 6,
      children: [
        const FieldLabel('Chat UI — every part is a prop'),
        Wrap(
          spacing: 14,
          runSpacing: 14,
          children: [
            for (final (key, label) in checks)
              if (!(widget.remote && serverOwned.contains(key)))
                CheckLabel(
                  key: ValueKey('check-$key'),
                  checked: on(key),
                  onChanged: (v) => _set(key, v),
                  label: label,
                ),
          ],
        ),
        if (widget.remote)
          const Note(
            'Files, MCP servers and their apps, /orchestrate: set by the server.',
            key: ValueKey('chatui-by-server'),
          ),
        FieldGrid(
          columns: columns,
          children: [
            Field(
              label: 'Chat language',
              child: SelectBox<String>(
                key: const ValueKey('select-lang'),
                semanticLabel: 'Chat language',
                value: s.lang,
                options: [
                  for (final tag in agentLabelLocales) SelectOption(tag, languageNames[tag] ?? tag),
                ],
                onChanged: (v) => _set('lang', v),
              ),
            ),
            Field(
              label: 'Chat skin',
              child: SelectBox<String>(
                key: const ValueKey('select-skin'),
                semanticLabel: 'Chat skin',
                value: s.skin,
                options: const [
                  SelectOption('default', 'Default'),
                  SelectOption('glass', 'Liquid glass'),
                ],
                onChanged: (v) => _set('skin', v),
              ),
            ),
            // The Flutter chat has what the web demo's dark-only page does not show: the seven
            // presets and the light scheme.
            Field(
              label: 'Preset',
              child: SelectBox<String>(
                key: const ValueKey('select-preset'),
                semanticLabel: 'Preset',
                value: s.preset,
                options: [
                  const SelectOption('default', 'Default'),
                  for (final id in chatPresetIds)
                    SelectOption(id, '${id[0].toUpperCase()}${id.substring(1)}'),
                ],
                onChanged: (v) => _set('preset', v),
              ),
            ),
            Field(
              label: 'Light or dark',
              child: SelectBox<String>(
                key: const ValueKey('select-theme'),
                semanticLabel: 'Light or dark',
                value: s.theme,
                options: const [
                  SelectOption('auto', 'As the device'),
                  SelectOption('light', 'Light'),
                  SelectOption('dark', 'Dark'),
                ],
                onChanged: (v) => _set('theme', v),
              ),
            ),
          ],
        ),
      ],
    );
  }

  // ── Skills ────────────────────────────────────────────────────────────────

  Widget _skills(BuildContext context) {
    final look = DemoLook.read(context);
    final s = _s;
    final builtin = {for (final b in builtinSkills) b.name};
    return Gapped(
      gap: 6,
      children: [
        const FieldLabel('Skills'),
        Gapped(
          gap: 4,
          children: [
            for (final skill in s.allSkills)
              Row(
                children: [
                  Expanded(
                    child: CheckLabel(
                      key: ValueKey('skill-${skill.name}'),
                      checked: s.enabledSkills.contains(skill.name),
                      onChanged: (v) => _toggleSkill(skill.name, v),
                      code: skill.name,
                      label: ' — ${skill.description}',
                      tooltip: skill.content.length > 600
                          ? '${skill.content.substring(0, 600)}…'
                          : skill.content,
                    ),
                  ),
                  if (!builtin.contains(skill.name)) ...[
                    const SizedBox(width: 8),
                    PanelButton(
                      key: ValueKey('remove-${skill.name}'),
                      label: 'remove',
                      ghost: true,
                      small: true,
                      onPressed: () => widget.update({
                        'customSkills': [
                          for (final c in _customMaps)
                            if ((c! as Map)['name'] != skill.name) c,
                        ],
                        'enabledSkills': [...s.enabledSkills.where((n) => n != skill.name)],
                      }),
                    ),
                  ],
                ],
              ),
          ],
        ),
        // `.agentset__add`: a <details> - its summary, then its blocks one under another.
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Semantics(
              button: true,
              expanded: _addOpen,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => setState(() => _addOpen = !_addOpen),
                child: MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: Row(
                    children: [
                      SizedBox(
                        width: 14,
                        child: Align(
                          alignment: Alignment.centerLeft,
                          child: DisclosureMarker(open: _addOpen, color: look.muted, size: 8),
                        ),
                      ),
                      Flexible(
                        child: Text(
                          'Add a skill (SKILL.md)',
                          style: look.text(size: 13, color: look.muted),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            if (_addOpen) ...[
              // `.agentset__textarea`: margin 8px 0, and it sits on a line of its own.
              const SizedBox(height: 8),
              TextArea(
                key: const ValueKey('skill-draft'),
                semanticLabel: 'SKILL.md',
                value: _draft,
                placeholder: skillTemplate,
                onChanged: (v) => setState(() => _draft = v),
              ),
              const SizedBox(height: 5),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  PanelButton(
                    key: const ValueKey('skill-add'),
                    label: 'Add',
                    onPressed: _draft.trim().isEmpty ? null : _addFromDraft,
                  ),
                  PanelButton(
                    label: 'Insert template',
                    ghost: true,
                    onPressed: () => setState(() => _draft = skillTemplate),
                  ),
                ],
              ),
              if (widget.fetchSkill != null)
                Padding(
                  padding: EdgeInsets.zero,
                  child: Row(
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
                      PanelButton(
                        key: const ValueKey('skill-import'),
                        label: 'Import',
                        onPressed: _skillUrl.trim().isEmpty || _importing
                            ? null
                            : () => unawaited(_addFromUrl()),
                      ),
                    ],
                  ),
                ),
            ],
          ],
        ),
        if (_skillError != null) Note(_skillError!, tone: NoteTone.warn),
      ],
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
