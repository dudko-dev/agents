// What the assistant may change about the app, declared for
// `package:dudko_agent/host_settings.dart` - the port of the web app's `agent/self-settings.ts`:
// the same ids, the same order, the same words. The core makes the tools and asks the person
// before every change; this file only says WHAT there is, reads it from the settings as stored and
// writes it through what Settings calls.
//
// Never declared, and no id of them exists: the approval mode, per-tool permissions, the consent
// to an MCP server's skills, API keys and headers, "Delete everything", backup and restore,
// budgets and limits, thinking, and this feature's own switch. A key is only ever typed by the
// person, into the app's own form (`openProvider`, `openMcpForm`).

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/host_settings.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

import 'app/i18n.dart';
import 'app/images.dart';
import 'app/look.dart';
import 'app/providers.dart';
import 'app/search.dart';
import 'app/voice.dart';
import 'app/words.dart';
import 'settings/demo_settings.dart';
import 'tts/tts_catalog.dart';
import 'voice_chat/logic.dart' show chatLanguages;

/// What the app gives the declaration: what Settings shows, and what Settings calls. Every member
/// is read at the moment it is used, so nothing here goes stale between.
abstract interface class SelfControls {
  /// The settings as stored now: every value is read from here.
  DemoSettings get settings;

  /// The screens' own way to change a setting.
  void update(Map<String, Object?> patch);

  /// The language of the chat a change is for (`'app'`: none of its own), and what the app speaks.
  String get chatLanguage;
  set chatLanguage(String value);
  String get appSpeechLanguage;

  // ── the models, as the chat's menu and Settings → Models have them ──

  /// The connected providers the chat can answer with, and their listed models.
  List<String> get connected;
  List<ProviderListing> get listings;

  /// The one model chosen for everything; the models chosen per role; "Auto across providers".
  RoleModel? get chatModel;
  Map<String, RoleModel> get roleChoices;
  bool? get across;

  /// The chat's menu: Auto (or across providers), or one model for everything.
  void useAuto({required bool across});
  void useChatModel(RoleModel model);

  /// Settings → Models: a role's model (null: Automatic).
  void chooseRole(String tier, RoleModel? model);
  String nameOf(String provider);

  // ── pictures and web search ──

  /// The connected providers that make pictures, and the one that would.
  List<String> get imageMakers;
  String? get imageMaker;

  /// The model of pictures on this device is here and can run.
  bool get deviceImageReady;

  /// Who would search the web, when a connected provider can.
  String? get searchProvider;

  // ── reading aloud, as Settings → Voice has it ──

  /// The connected provider that would read (null: none can).
  String? get speechProvider;

  /// The app can play a provider's or a model's audio.
  bool get playsAudio;

  /// The app has voices that run on the device.
  bool get hasVoiceModels;

  /// The device's own voices, and what "Automatic" says when it has none to name.
  Future<List<SpeechVoice>> deviceVoices();
  String get defaultVoiceWords;

  /// The names of the skills offered now, built-in and the person's own.
  List<String> get skills;

  // ── MCP servers and the app's screens ──

  McpServers get servers;

  /// The providers whose Connect form can be opened: the ones not connected (and "add a server").
  List<({String id, String name})> get unconnected;

  /// The pages of Settings shown now.
  List<({String id, String name})> get pages;

  /// Show a page of Settings. False when that would drop text the person typed and did not save.
  bool openSettings(String page);

  /// The provider's own Connect form.
  void openProvider(String id);

  /// The add-server form with an address filled in (false as [openSettings]).
  bool openMcpForm(McpPrefill form);
}

/// The actions: their ids, and the keys of their words on the card.
const selfActions = [
  (id: 'connect_mcp_server', labelKey: 'self.connectMcp', textKey: 'self.connectMcpText'),
  (id: 'switch_mcp_server_off', labelKey: 'self.serverOff', textKey: 'self.serverOffText'),
  (id: 'connect_provider', labelKey: 'self.connectProvider', textKey: 'self.connectProviderText'),
  (id: 'open_settings', labelKey: 'self.openSettings', textKey: 'self.openSettingsText'),
];

/// The rows of the built-in "App settings" card (Settings → MCP servers), in the person's words:
/// what the tools say to the model stays in English.
List<HostSettingsEntry> selfEntries() => [
  const HostSettingsEntry(name: getAppSettingsTool, changes: false),
  const HostSettingsEntry(name: setAppSettingTool, changes: true),
  for (final a in selfActions)
    HostSettingsEntry(name: a.id, changes: true, label: tr(a.labelKey), description: tr(a.textKey)),
];

/// The app's declaration. Made again when the UI's language or the list of skills changes: the
/// names on the cards are the language's, one setting per skill.
HostSettingsDeclaration selfDeclaration(SelfControls c) =>
    HostSettingsDeclaration(settings: _settingsOf(c), actions: _actionsOf(c));

// ── the settings ─────────────────────────────────────────────────────────────

String _modelKey(RoleModel m) => '${m.provider}/${m.id}';

/// The chat's own language, as the assistant reads and changes it.
const chatLanguageSetting = 'chat_language';

/// "Русский (ru-RU)": the app's own name of the language, and the tag.
String _languageName(String tag) {
  final name = appLocaleNames[tag] ?? appLocaleNames[tag.split('-').first];
  return name == null ? tag : '$name ($tag)';
}

/// A setting's id: letters, digits, `_`, `.`, `-`, at most 64 (the core's rule).
final _settingId = RegExp(r'^[a-z][a-z0-9_.-]{0,63}$', caseSensitive: false);

List<HostSetting> _settingsOf(SelfControls c) {
  DemoSettings s() => c.settings;

  // The chat's own, else what the app speaks.
  String chatLanguageNow() {
    final own = c.chatLanguage;
    return own == 'app' ? c.appSpeechLanguage : own;
  }

  // ── the models ──
  Iterable<ProviderListing> listed() => c.listings.where((l) => c.connected.contains(l.provider));

  ModelInfo? found(RoleModel? choice) => choice == null
      ? null
      : listed()
            .where((l) => l.provider == choice.provider)
            .firstOrNull
            ?.models
            .where((m) => m.id == choice.id)
            .firstOrNull;

  /// The connected providers' listed models, and [also] - the one in use, to go back to.
  List<({RoleModel model, String label})> models(RoleModel? also) {
    final several = c.connected.length > 1;
    ({RoleModel model, String label}) row(String provider, String id, String name) => (
      model: (provider: provider, id: id),
      label: several ? '$name · ${c.nameOf(provider)}' : name,
    );
    final out = [
      for (final l in listed())
        for (final m in eligibleModels(l.provider, l.models)) row(l.provider, m.id, m.label),
    ];
    final current = found(also);
    if (also != null && current != null && !out.any((o) => o.model == also)) {
      out.add(row(also.provider, also.id, current.label));
    }
    return out;
  }

  List<HostChoice> modelChoices(RoleModel? also) => [
    for (final m in models(also)) HostChoice(_modelKey(m.model), m.label),
  ];
  RoleModel? picked(RoleModel? also, String value) =>
      models(also).where((m) => _modelKey(m.model) == value).firstOrNull?.model;
  HostChoice auto() => HostChoice('auto', tr('chat.auto'));

  final chatModel = HostSetting.choice(
    id: 'chat_model',
    label: tr('self.chatModel'),
    description:
        'The one model that answers in the chat; "auto" picks a model per role (model_smart, model_medium, model_cheap).',
    applies: HostApplies.nextMessage,
    choices: () => [
      auto(),
      if (c.connected.length > 1) HostChoice('auto_across', tr('chat.autoAcross')),
      ...modelChoices(c.chatModel),
    ],
    read: () {
      final chosen = c.chatModel;
      if (chosen != null && found(chosen) != null) return _modelKey(chosen);
      return acrossOn(c.across, c.connected.length) ? 'auto_across' : 'auto';
    },
    write: (value) {
      if (value == 'auto') return c.useAuto(across: false);
      if (value == 'auto_across') return c.useAuto(across: true);
      if (picked(c.chatModel, value) case final model?) c.useChatModel(model);
    },
  );
  const roleTexts = {
    'smart': 'The model that plans and writes the answer, while chat_model is auto.',
    'medium': 'The model that does the steps, while chat_model is auto.',
    'cheap': 'The model for quick, simple steps, while chat_model is auto.',
  };
  final roles = [
    for (final tier in tiers)
      HostSetting.choice(
        id: 'model_$tier',
        label: tr('self.roleModel', {'role': tierName(tier)}),
        description: roleTexts[tier],
        applies: HostApplies.nextMessage,
        choices: () => [auto(), ...modelChoices(c.roleChoices[tier])],
        read: () {
          final chosen = c.roleChoices[tier];
          return chosen != null && found(chosen) != null ? _modelKey(chosen) : 'auto';
        },
        write: (value) {
          if (value == 'auto') return c.chooseRole(tier, null);
          if (picked(c.roleChoices[tier], value) case final model?) c.chooseRole(tier, model);
        },
      ),
  ];

  // ── appearance: a combination no card is (a link's `preset`) is kept, so it can be put back ──
  Map<String, Object?>? custom;
  String appearance() {
    if (appearanceOf(s()) case final look?) return look.name;
    custom = {'preset': s().preset, 'skin': s().skin, 'theme': s().theme};
    return 'custom';
  }

  // ── pictures ──
  String imageMaker() {
    final now = s();
    if (!now.imageGeneration) return 'off';
    if (now.imageProvider == deviceImageProvider) return deviceImageProvider;
    return c.imageMakers.contains(now.imageProvider) ? now.imageProvider : c.imageMaker ?? 'off';
  }

  // ── read aloud: whose voices Settings → Voice shows ──
  String reader() {
    if (!c.playsAudio) return 'device';
    if (s().readAloudEngine == 'provider' && c.speechProvider != null) return 'provider';
    if (s().readAloudEngine == 'model' &&
        c.hasVoiceModels &&
        deviceTtsModelOf(s().readModel) != null) {
      return 'model';
    }
    return 'device';
  }

  Future<List<HostChoice>> voices() async {
    List<HostChoice> named(List<String> names) => [for (final n in names) HostChoice(n, n)];
    switch (reader()) {
      case 'provider':
        return named(speechDefOf(c.speechProvider!)?.voices ?? const []);
      case 'model':
        return named(deviceTtsModelOf(s().readModel)!.voices);
      default:
        final all = await c.deviceVoices();
        final picks = voiceFor(all, s().lang)?.name ?? c.defaultVoiceWords;
        return [
          HostChoice('auto', tr('img.auto', {'model': picks})),
          for (final v in voicesOf(all, s().lang))
            HostChoice(
              v.id,
              v.localService == false ? '${v.name} · ${tr('voice.online')}' : v.name,
            ),
        ];
    }
  }

  Future<String> voice() async {
    final all = [for (final v in await voices()) v.value];
    switch (reader()) {
      case 'provider':
        final chosen = s().ttsVoice;
        return providerVoice(c.speechProvider!, chosen.isEmpty ? null : chosen);
      case 'model':
        return all.contains(s().readModelVoice) ? s().readModelVoice : all.firstOrNull ?? '';
      default:
        return all.contains(s().deviceVoice) ? s().deviceVoice : 'auto';
    }
  }

  void setVoice(String value) => switch (reader()) {
    'provider' => c.update({'ttsVoice': value}),
    'model' => c.update({'readModelVoice': value}),
    _ => c.update({'deviceVoice': value == 'auto' ? '' : value}),
  };

  HostSetting toggle(
    String id,
    String label,
    String description,
    String key,
    bool Function(DemoSettings s) read, {
    HostApplies applies = HostApplies.nextMessage,
  }) => HostSetting.boolean(
    id: id,
    label: label,
    description: description,
    applies: applies,
    read: () => read(s()),
    write: (on) => c.update({key: on}),
  );

  String pictureLabel(String choice) => switch (choice) {
    'generate' => tr('img.picturesGenerate'),
    'draw' => tr('img.picturesDraw'),
    _ => tr('img.picturesAsk'),
  };

  return [
    HostSetting.choice(
      id: 'appearance',
      label: tr('set.appearance'),
      description: 'The look of the app.',
      choices: () {
        appearance();
        return [
          for (final a in Appearance.values) HostChoice(a.name, a.label),
          if (custom case final look?) HostChoice('custom', '${look['preset']} · ${look['theme']}'),
        ];
      },
      read: appearance,
      write: (value) {
        final look = Appearance.values.asNameMap()[value];
        if (look != null) {
          c.update(look.patch);
        } else if (custom case final kept?) {
          c.update(kept);
        }
      },
    ),
    HostSetting.choice(
      id: 'language',
      label: tr('set.language'),
      description: "The app's language.",
      choices: () => [
        for (final tag in agentLabelLocales) HostChoice(tag, appLocaleNames[tag] ?? tag),
      ],
      read: () => s().lang,
      write: (value) => c.update({'lang': value}),
    ),
    HostSetting.choice(
      id: chatLanguageSetting,
      label: tr('self.chatLanguage'),
      description:
          'The language THIS CHAT speaks and listens in (speech recognition and reading aloud). '
          'Change it only when the person asks to speak or hear another language - not because '
          'one message or one heard phrase was in another. Other chats and the app\'s language '
          'stay.',
      choices: () => [
        for (final tag in {...chatLanguages, chatLanguageNow()}.toList()..sort())
          HostChoice(tag, _languageName(tag)),
      ],
      read: chatLanguageNow,
      write: (value) => c.chatLanguage = value,
    ),
    chatModel,
    ...roles,
    HostSetting.choice(
      id: 'image_maker',
      label: tr('img.title'),
      description: 'Who makes pictures, or "off".',
      applies: HostApplies.nextMessage,
      choices: () => [
        HostChoice('off', tr('img.off')),
        for (final id in c.imageMakers) HostChoice(id, c.nameOf(id)),
        if (c.deviceImageReady || imageMaker() == deviceImageProvider)
          HostChoice(deviceImageProvider, tr('od.title')),
      ],
      read: imageMaker,
      // The app's `setImageProvider`: a provider turns pictures on with it, Off keeps the choice.
      write: (value) => c.update(
        value == 'off'
            ? {'imageGeneration': false}
            : {'imageGeneration': true, 'imageProvider': value},
      ),
    ),
    HostSetting.choice(
      id: 'pictures',
      label: tr('img.pictures'),
      description: 'When the user asks for a picture: ask, generate one, or draw it.',
      applies: HostApplies.nextMessage,
      choices: () => [for (final p in pictureChoices) HostChoice(p, pictureLabel(p))],
      read: () => s().pictures,
      write: (value) => c.update({'pictures': value}),
    ),
    HostSetting.boolean(
      id: 'web_search',
      label: tr('search.on'),
      description: 'Web search. It can cost money.',
      applies: HostApplies.nextMessage,
      note: (on) => on ? searchCost[c.searchProvider] : null,
      check: (on) =>
          on && c.searchProvider == null ? 'no connected provider can search the web' : null,
      read: () => s().webSearch,
      write: (on) => c.update({'webSearch': on}),
    ),
    toggle(
      'read_aloud',
      tr('voice.read'),
      'A Listen button on each answer.',
      'readAloud',
      (s) => s.readAloud,
      applies: HostApplies.now,
    ),
    HostSetting.choice(
      id: 'voice',
      label: tr('voice.voice'),
      description: 'The voice that reads answers aloud, of the reader chosen in Settings.',
      choices: voices,
      read: voice,
      write: setVoice,
    ),
    toggle(
      'dictation',
      tr('voice.dictation'),
      'The microphone in the message box.',
      'dictation',
      (s) => s.dictation,
      applies: HostApplies.now,
    ),
    toggle(
      'memory',
      tr('mem.on'),
      'Keeping notes about the user between chats.',
      'learning',
      (s) => s.learning,
    ),
    toggle(
      'helper_agents',
      tr('fl.caps.helpers'),
      'Starting helper agents for parts of a task.',
      'helpers',
      (s) => s.helpers,
    ),
    toggle(
      'run_js',
      tr('set.runJs'),
      'The tool that runs JavaScript in a sandbox.',
      'runJs',
      (s) => s.runJs,
    ),
    toggle('sql_tables', tr('set.runSql'), 'The tools for SQL tables.', 'runSql', (s) => s.runSql),
    toggle(
      'files',
      tr('set.workspace'),
      'The files kept on this device and their tools.',
      'workspace',
      (s) => s.workspace,
    ),
    for (final name in c.skills)
      if (_settingId.hasMatch('skill.$name'))
        HostSetting.boolean(
          id: 'skill.$name',
          label: tr('self.skill', {'name': name}),
          description: 'A skill on or off.',
          applies: HostApplies.nextMessage,
          read: () => s().enabledSkills.contains(name),
          write: (on) => c.update({
            'enabledSkills': [...s().enabledSkills.where((n) => n != name), if (on) name],
          }),
        ),
  ];
}

// ── the actions ──────────────────────────────────────────────────────────────

/// An address as two writings of it compare: the form keeps what was typed.
String _address(String url) {
  final u = Uri.tryParse(url.trim());
  if (u == null) return url;
  final bare = u.removeFragment();
  return (bare.path.isEmpty ? bare.replace(path: '/') : bare).toString();
}

McpServerView? _serverAt(SelfControls c, String url) {
  final wanted = _address(url);
  return c.servers.servers.where((s) => _address(s.spec.url) == wanted).firstOrNull;
}

String _nameFor(SelfControls c, String typed, String url) =>
    mcpServerNameOf(typed, url, [for (final s in c.servers.servers) s.spec.name], reserve: true);

/// Why a server is not connected, for the model: fixed words, nothing a server sent.
String _failureOf(String? error) {
  final status = RegExp(r'^(?:SSE error: )?HTTP (\d)\d\d').firstMatch(error ?? '')?.group(1);
  if (error != null && error.startsWith('connect timed out')) {
    return 'the server did not answer in time';
  }
  if (status == '3') return 'the address redirects somewhere else';
  if (status != null) return 'the server answered with an error';
  return 'no usable answer: a wrong address, or a server that cannot be reached from this app';
}

const _connected = HostActionOutcome.done('connected: its tools are there from the next message');
const _notSaved = HostActionOutcome.notFinished('the list could not be saved');

/// Add the server and connect it: with nothing first, then a sign-in if it asks for one; a server
/// that wants a key gets the app's own form. No key ever passes through here.
Future<HostActionOutcome> _connect(SelfControls c, String url, String typed) async {
  if (_serverAt(c, url) case final s?) {
    return HostActionOutcome.notFinished('that server is already added as "${s.spec.name}"');
  }
  final servers = c.servers;
  Future<McpServerView?> attempt(McpAuthKind auth) async {
    final name = _nameFor(c, typed, url);
    try {
      await servers.add(McpServerSpec(name: name, url: url, auth: auth));
    } catch (_) {
      return null;
    }
    return servers.server(name);
  }

  var got = await attempt(McpAuthKind.none);
  if (got == null) return _notSaved;
  if (got.status == McpServerStatus.connected) return _connected;
  await servers.remove(got.spec.name);
  if (got.status != McpServerStatus.needsAuthorization) {
    return HostActionOutcome.notFinished(_failureOf(got.error));
  }
  if (mcpServerUrlProblem(url, McpAuthKind.oauth) == null) {
    got = await attempt(McpAuthKind.oauth);
    if (got != null) {
      if (got.status == McpServerStatus.connected) return _connected;
      if (got.status == McpServerStatus.needsAuthorization) {
        return HostActionOutcome.notFinished(
          c.openSettings('mcp')
              ? 'added; it needs a sign-in: the app opened Settings → MCP servers, where the user presses "Sign in"'
              : 'added; it needs a sign-in: the user presses "Sign in" in Settings → MCP servers',
        );
      }
      await servers.remove(got.spec.name);
    }
  }
  return HostActionOutcome.notFinished(
    c.openMcpForm((url: url, name: typed))
        ? 'the server needs a key: the app opened its own form with the address, the user fills it in there'
        : 'the server needs a key: the user adds it in Settings → MCP servers',
  );
}

List<HostAction> _actionsOf(SelfControls c) {
  String label(String id) => tr(selfActions.firstWhere((a) => a.id == id).labelKey);
  String text(String? name, List<HostChoice> choices) =>
      choices.where((p) => p.value == name).firstOrNull?.label ?? '';
  List<HostChoice> providerChoices() => [
    for (final p in c.unconnected)
      HostChoice(p.id, p.id == addServerProviderId ? tr('srv.add') : p.name),
  ];
  List<HostChoice> pageChoices() => [for (final p in c.pages) HostChoice(p.id, p.name)];

  return [
    HostAction(
      id: 'connect_mcp_server',
      label: label('connect_mcp_server'),
      description:
          "Add a remote MCP server by its address. A sign-in or a key is entered by the user in the app's own form.",
      input: const {
        'url': HostField.url(description: "The server's address (https)"),
        'name': HostField.string(optional: true, maxLength: 40, description: 'A short name for it'),
      },
      note: tr('self.connectMcpNote'),
      describe: (input) {
        final url = '${input['url']}';
        if (!c.settings.mcp) {
          return const HostActionView.problem('MCP servers are switched off in this app');
        }
        if (mcpServerUrlProblem(url, McpAuthKind.none) != null) {
          return const HostActionView.problem('that address cannot be used');
        }
        if (_serverAt(c, url) case final s?) {
          return HostActionView.problem('that server is already added as "${s.spec.name}"');
        }
        return HostActionView(
          lines: [(label: tr('self.server'), value: _nameFor(c, '${input['name'] ?? ''}', url))],
        );
      },
      run: (input) => _connect(c, '${input['url']}', '${input['name'] ?? ''}'),
      undo: HostActionUndo(
        state: (input) =>
            _serverAt(c, '${input['url']}') != null ? HostUndoState.applied : HostUndoState.undone,
        run: (input) async {
          if (_serverAt(c, '${input['url']}') case final s?) await c.servers.remove(s.spec.name);
        },
      ),
    ),
    HostAction(
      id: 'switch_mcp_server_off',
      label: label('switch_mcp_server_off'),
      description: 'Switch off one of the MCP servers: its tools are no longer offered.',
      input: {
        'server': HostField.choice(
          description: "The server's name",
          choices: () => [
            for (final s in c.servers.servers)
              if (s.spec.enabled) HostChoice(s.spec.name, s.spec.name),
          ],
        ),
      },
      describe: (input) {
        final s = c.servers.server('${input['server']}');
        return s == null
            ? const HostActionView.problem('no such server')
            : HostActionView(
                lines: [
                  (label: tr('self.server'), value: s.spec.name),
                  (label: tr('mcp.url'), value: s.spec.url),
                ],
              );
      },
      run: (input) async {
        final name = '${input['server']}';
        if (c.servers.server(name) == null) {
          return const HostActionOutcome.notFinished('no such server');
        }
        try {
          await c.servers.setEnabled(name, false);
        } catch (_) {
          return _notSaved;
        }
        return const HostActionOutcome.done();
      },
      undo: HostActionUndo(
        state: (input) => switch (c.servers.server('${input['server']}')) {
          null => HostUndoState.unavailable,
          final s => s.spec.enabled ? HostUndoState.undone : HostUndoState.applied,
        },
        run: (input) => c.servers.setEnabled('${input['server']}', true),
      ),
    ),
    HostAction(
      id: 'connect_provider',
      label: label('connect_provider'),
      description:
          "Open the app's form to connect a model provider; the user types the key there themselves.",
      input: {
        'provider': HostField.choice(description: 'Which provider', choices: providerChoices),
      },
      describe: (input) => HostActionView(
        lines: [
          (label: tr('self.provider'), value: text('${input['provider']}', providerChoices())),
        ],
      ),
      run: (input) {
        c.openProvider('${input['provider']}');
        return const HostActionOutcome.notFinished(
          'the form is open: the user enters the key there',
        );
      },
    ),
    HostAction(
      id: 'open_settings',
      label: label('open_settings'),
      description: 'Show one page of Settings to the user.',
      input: {'page': HostField.choice(description: 'Which page', choices: pageChoices)},
      describe: (input) => HostActionView(
        lines: [(label: tr('self.page'), value: text('${input['page']}', pageChoices()))],
      ),
      run: (input) => c.openSettings('${input['page']}')
          ? const HostActionOutcome.done('the page is open')
          : const HostActionOutcome.notFinished(
              'the user is typing in Settings: ask them to open that page',
            ),
    ),
  ];
}
