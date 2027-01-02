// Everything the settings panels control - a port of the web demo's `settings.ts`: the same
// fields with the same meaning, the defaults, and what is kept on the device.
//
// Kept in the demo's database (`AppStorage.settings`, the record `settings`: the settings port's
// `main` namespace on a device, sembast's main store on the web): `{ v, set }`, where `set` holds
// only what the person changed, so a later change of the defaults reaches a returning person by
// itself. NEVER a key: keys are in the vault (`ProviderCredentialStore`). What is written is
// built field by field from the known settings (`storableSettings`), and a text that looks like
// a credential is not written at all - a guard, tested in `test/settings_store_test.dart`.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show
        agentLabelLocales,
        chatPresetIds,
        credentialOriginOf,
        pinnedMax,
        recentMax,
        thinkingChoices;

import '../app/i18n.dart' show deviceLanguage;
import '../app/images.dart' show imageProviderIds, pictureChoices;
import '../app/tuning.dart' show parseRoleTuning, storedRoleTuning;
import '../app/voice.dart' show sttProviderIds, ttsProviderIds;
import '../decisions/decision_models.dart' show decisionModels;
import '../search/embed.dart' show embeddingProviderIds;
import '../distribution.dart';
import '../servers/gateway.dart';
import '../servers/own_server.dart';
import '../voice_chat/logic.dart' show voiceNameChars, voiceWayChain, voiceWayLive;
import '../pictures/picture_catalog.dart' show deviceImageModels;
import '../speech/stt_catalog.dart' show deviceSpeechModels;
import '../storage/records.dart' show Records;
import '../tts/tts_catalog.dart' show deviceTtsModels;
import 'models.dart';
import 'site_keys.dart' show SiteKeyRecord, parseSiteKeys;
import 'sites.dart' show chatSitesMax, isChatSite;

/// The panel's thinking levels: the web demo's seven, in menu order. `off` leaves the provider's
/// default, `none` turns thinking off.
const settingsThinkingChoices = ['off', 'none', 'low', 'medium', 'high', 'xhigh', 'max'];

/// A panel level as the chat's controllers name it (`'auto'` sends nothing, `'off'` = none).
String controllerThinkingOf(String choice) => switch (choice) {
  'off' => 'auto',
  'none' => 'off',
  _ => thinkingChoices.contains(choice) ? choice : 'auto',
};

/// The settings' word for one of the controller's levels (`controllerThinkingOf` the other way).
String settingsThinkingOf(String level) => switch (level) {
  'auto' => 'off',
  'off' => 'none',
  _ => level,
};

const approvalModes = ['autopilot', 'ask-writes', 'ask-all', 'read-only'];
const chatSkins = ['default', 'glass'];
const chatThemes = ['auto', 'light', 'dark'];

/// The budgets of a conversation's background tasks offered, in tokens (0: none), and the
/// standard one.
const voiceChatTaskTokenChoices = [250000, 500000, 1000000, 2000000, 5000000, 0];
const voiceChatTaskTokensStandard = 1000000;

/// The model's window when it is not known.
const demoWindow = 128000;

/// Example skills (agentskills.io shape): the web demo's one that is not about its board or its
/// chess game.
final List<Skill> builtinSkills = [
  Skill(
    name: 'precise-answers',
    description: 'Answer from tool results precisely: quote numbers and ids, name the source tool.',
    content:
        'When answering from tool results:\n'
        '- Quote the exact numbers, names and ids the tools returned; never round or paraphrase '
        'them away.\n'
        '- Mention which tool (or server) each fact came from in a few words.\n'
        '- If tools disagree, say so and show both values.',
    files: [
      SkillFile(
        path: 'citation-format.md',
        content: 'Cite like: "… 42 open tickets (support__count_tickets)".',
      ),
    ],
  ),
];

/// The skills a person added BEFORE they had a store of their own (`skills/store.dart`): kept
/// in the settings, at most this many characters each. Read only to move them there.
const maxSkillMarkdownChars = 20000;

/// At most this many of those.
const maxCustomSkills = 24;

/// Everything the panels control.
class DemoSettings {
  const DemoSettings._(this._set);

  /// The defaults with [overrides] (only known, well-formed fields are taken).
  factory DemoSettings([Map<String, Object?> overrides = const {}]) =>
      DemoSettings._(Map.unmodifiable(_knownOnly(overrides)));

  final Map<String, Object?> _set;

  /// What the person changed (what is stored).
  Map<String, Object?> get overrides => _set;

  T _v<T>(String key) => (_set[key] ?? defaultSettings[key]) as T;

  String get approvalMode => _v('approvalMode');
  String get thinking => _v('thinking');

  /// A thinking level per role: role → level; a role that is not there is Auto.
  Map<String, String> get roleTuning => parseRoleTuning(_v<Object>('roleTuning'));
  bool get showThoughts => _v('showThoughts');

  /// Run budget (input + output tokens); 0 = unlimited.
  int get maxTotalTokens => _v('maxTotalTokens');

  /// Tool calls per run; 0 = unlimited.
  int get maxToolCalls => _v('maxToolCalls');

  /// Executed steps per run.
  int get maxIterations => _v('maxIterations');

  /// Tool-calling rounds inside one step.
  int get maxStepsPerTask => _v('maxStepsPerTask');
  bool get autoCompact => _v('autoCompact');

  /// The share of the window a conversation fills before it is summarised, in percent.
  int get compactionThreshold => _v('compactionThreshold');

  /// The model that writes the summaries; null: the one that writes the answers.
  RoleModel? get summariser => parseModelList([_set['summariser']], 1).firstOrNull;

  /// The steps of a plan, and the revisions of one answer's plan.
  int get maxPlanSteps => _v('maxPlanSteps');
  int get maxRevisions => _v('maxRevisions');

  /// Other models asked (`ask_model`) per answer; 0: none.
  int get helpersPerRun => _v('helpersPerRun');

  /// One step's time limit, in seconds.
  int get stepTimeoutSec => _v('stepTimeoutSec');

  /// No replanning and no separate final answer.
  bool get fastAnswers => _v('fastAnswers');

  /// The window compaction works with; 0 = the model's own.
  int get contextWindowTokens => _v('contextWindowTokens');
  List<String> get enabledSkills => List<String>.from(_v<List<Object?>>('enabledSkills'));

  /// The skills kept here before they had a store of their own: moved there at start-up.
  List<Skill> get customSkills => [for (final s in _v<List<Object?>>('customSkills')) ?_skillOf(s)];

  /// The agent writes lessons down as skills of its own (the notebook).
  bool get learning => _v('learning');

  /// Search over the person's files and chats (Settings → Memory, "Search my files and chats"):
  /// `search_files` / `search_chats` over an index on this device only (`search/`). ON unless
  /// turned off - it is local and free; off, no tool and the index holds nothing.
  bool get localSearch => _v('localSearch');

  /// "Search by meaning" (Settings → Memory, under the index): OFF unless turned on - it sends the
  /// text of the indexed files and chats to a connected provider's embedding model, with the
  /// person's key. Only with [localSearch].
  bool get semanticSearch => _v('semanticSearch') && localSearch;

  /// The provider and model that embed: SAVED when it was turned on (and only changed by the
  /// person's switch); while off, Settings' suggestion ('' : the app's pick).
  String get semanticProvider => _v('semanticProvider');
  String get semanticModel => _v('semanticModel');

  /// Why it turned itself off (`SemanticOff.encode`; '' : it did not), until it is on again.
  String get semanticOff => _v('semanticOff');

  /// The composer's thinking chip.
  bool get thinkingChip => _v('thinkingChip');

  /// Files and pictures attached to a message.
  bool get attachments => _v('attachments');

  /// The composer's microphone (the platform's speech recognition).
  bool get dictation => _v('dictation');

  /// The composer's slash commands.
  bool get commands => _v('commands');

  /// `/orchestrate`: a message run as a graph of agents.
  bool get orchestrate => _v('orchestrate');

  /// The context meter (shown when a token budget is set).
  bool get contextMeter => _v('contextMeter');

  /// The person's MCP servers: their tools, their questions, their panel.
  bool get mcp => _v('mcp');

  /// The model may search the web (`web_search`) through a connected provider's own search.
  bool get webSearch => _v('webSearch');

  /// Run JavaScript (`run_js`, the core's sandbox): Settings → Tools, as the app's
  /// `runJs` - on unless switched off; off, the agent gets no sandbox at all.
  bool get runJs => _v('runJs');

  /// SQL tables (`run_sql`, `sql_tables`, `sql_load_file`): Settings → Tools, as
  /// the app's `runSql` - on unless switched off; off, the agent does not get them at all.
  bool get runSql => _v('runSql');

  /// Files (the workspace: the `fs_*` tools and every tool on a file of it, the Files panel,
  /// attachments kept as files): Settings → Tools, as the app's `workspace` - on
  /// unless switched off. Off, an attachment still goes with its message but is not kept, and the
  /// files already there are NOT deleted (on again, every one is back).
  bool get workspace => _v('workspace');

  /// The provider that searches ('' : the chat's own when it can, else the first that can).
  String get searchProvider => _v('searchProvider');

  /// Its model that searches ('' : the app's pick from its listing).
  String get searchModel => _v('searchModel');

  /// Pictures (Settings → Images): on unless the person picked Off; the provider that makes them
  /// ('' : the app's pick), its image model ('' : the app's pick) and what the assistant does when
  /// asked for a picture ('ask' | 'generate' | 'draw').
  bool get imageGeneration => _v('imageGeneration');
  String get imageProvider => _v('imageProvider');
  String get imageModel => _v('imageModel');
  String get pictures => _v('pictures');

  /// The model of pictures on this device while [imageProvider] is 'device' (the app's
  /// `deviceImageModel`; LCM-Dreamshaper, the one that runs everywhere, by default). A model this
  /// platform does not run is kept (a backup from another device) and LCM-Dreamshaper used here.
  String get deviceImageModel => _v('deviceImageModel');

  /// Settings → Voice → Conversation, as the app's: talking hands free. Offered from the start;
  /// the way ('' : the first that works), the assistant's name, the two limits, and what approvals
  /// do while talking. [voiceChatConsent]: whom the person agreed to send the SOUND to (asked
  /// before the first sound, forgotten when the conversation is switched off).
  /// [voiceChatTasks]: several requests go on at once, as background tasks, with one budget of
  /// [voiceChatTaskTokens] tokens for all of them (0: none).
  bool get voiceChat => _v('voiceChat');
  String get voiceChatWay => _v('voiceChatWay');
  String get voiceChatName => _v('voiceChatName');
  int get voiceChatSilenceMinutes => _v('voiceChatSilenceMinutes');
  int get voiceChatMaxMinutes => _v('voiceChatMaxMinutes');
  bool get voiceChatStrict => _v('voiceChatStrict');

  /// Voice turn by turn: what the person's voice does to a reading, one of
  /// [voiceTurnsBargeInChoices] (the package's `VoiceTurnsBargeIn` names).
  String get voiceTurnsBargeInMode => _v('voiceTurnsBargeInMode');

  /// Whether that choice is "Always": the switch that versions before there were three choices
  /// know, written beside it so that one of them can still read what is stored or backed up.
  bool get voiceTurnsBargeIn => _v('voiceTurnsBargeIn');
  bool get voiceChatAutopilot => _v('voiceChatAutopilot');
  int get voiceChatAutopilotSeenVersion => _v('voiceChatAutopilotSeenVersion');
  List<String> get voiceChatConsent => List<String>.from(_v<List<Object?>>('voiceChatConsent'));
  bool get voiceChatTasks => _v('voiceChatTasks');
  int get voiceChatTaskTokens => _v('voiceChatTaskTokens');

  /// Voice (Settings → Voice), as the app has it: the provider that turns speech into text and
  /// its model ('' : the app's pick; an attached recording is transcribed by that model before
  /// the assistant reads it); a Listen button on each answer, read by this device's
  /// voices ('device', the default: free, on the device) or a provider's ('provider': its key,
  /// its cost) - that provider, model and voice ('' : the app's pick) -, and the device's voice
  /// ('' : one of the text's language).
  String get sttProvider => _v('sttProvider');
  String get sttModel => _v('sttModel');

  /// Who turns speech into text: 'provider' (the default: the provider above, with your key) or
  /// 'device' (a model on this device, [deviceSttModel] - nothing sent). Chosen and gone, it needs
  /// a download, and there is no speech to text until then - never a provider instead.
  String get sttEngine => _v('sttEngine');
  String get deviceSttModel => _v('deviceSttModel');

  /// Who recognises dictation: 'provider' (the default, as the app's: the speech-to-text
  /// provider above, with your key - the voice recorded, then sent) or 'platform' (the browser's
  /// or the device's own speech service).
  String get dictationEngine => _v('dictationEngine');
  bool get readAloud => _v('readAloud');

  /// Who reads aloud: 'device' (the device's voices), 'provider' (a provider's voice) or 'model'
  /// (a voice model on this device, [readModel] in its voice [readModelVoice] - nothing sent; a
  /// language it does not have is read by the device's voices).
  String get readAloudEngine => _v('readAloudEngine');
  String get readModel => _v('readModel');

  /// One of [readModel]'s voices ('' : its first).
  String get readModelVoice => _v('readModelVoice');
  String get ttsProvider => _v('ttsProvider');
  String get ttsModel => _v('ttsModel');
  String get ttsVoice => _v('ttsVoice');
  String get deviceVoice => _v('deviceVoice');

  /// The apps of MCP servers, drawn in the chat.
  bool get mcpApps => _v('mcpApps');

  /// The assistant may change the app's settings, each change asked (`self_settings.dart`); off,
  /// it gets none of those tools.
  bool get selfSettings => _v('selfSettings');

  /// The tools and actions of that switched off one by one (the "App settings" card's list).
  List<String> get selfSettingsOff => List<String>.from(_v<List<Object?>>('selfSettingsOff'));

  /// The model may fetch from the network (`web_fetch`), from [egressHosts] only.
  bool get egress => _v('egress');

  /// The hosts as the person typed them (commas or spaces between).
  String get egressAllow => _v('egressAllow');

  /// The allowed hosts; none = any public https host.
  List<String> get egressHosts => egressHostsOf(egressAllow);

  /// The hosts of [egressAllow] that "Always" in a chat added: Settings → Tools says so by each.
  List<String> get egressFromChat => List<String>.from(_v<List<Object?>>('egressFromChat'));

  /// The sites with access set up (Settings → Tools): names and permissions, never a value (the
  /// values are in the vault, `site_keys.dart`).
  List<SiteKeyRecord> get siteKeys => parseSiteKeys(_v<List<Object?>>('siteKeys')) ?? const [];

  /// The model may start helpers of its own (`spawn_subagent`).
  bool get helpers => _v('helpers');

  /// The model may ask ONE closed question with buttons (`ask_user`).
  bool get askUser => _v('askUser');

  /// A decision model answers the agent's closed questions (does a message need a plan, continue
  /// or finish): see [decisionBy].
  bool get decision => _v('decision');

  /// Who answers them: a connected provider that has a decision model ('google', 'openai',
  /// 'openrouter', or one of the person's servers, `local:<id>`), or 'device' (the classifier
  /// downloaded to this device: nothing sent).
  String get decisionBy => _v('decisionBy');

  /// The model of a server's listing that answers, where [decisionBy] is one of the person's
  /// servers (a cloud provider has its one decision model).
  String get decisionModel => _v('decisionModel');

  /// The models pinned in the picker, newest first, and the ones chosen there last (the app's
  /// `pinnedModels` / `recentModels`).
  List<RoleModel> get pinnedModels => parseModelList(_v<Object>('pinnedModels'), pinnedMax);
  List<RoleModel> get recentModels => parseModelList(_v<Object>('recentModels'), recentMax);

  bool get showToolCalls => _v('showToolCalls');
  bool get showUsage => _v('showUsage');

  /// Saved chats on the device + the sidebar.
  bool get history => _v('history');
  bool get filesPanel => _v('filesPanel');

  /// The search field of the chats' panel (`showChatSearch`).
  bool get chatSearch => _v('chatSearch');

  /// The search field of the files' panel (`showFileSearch`).
  bool get fileSearch => _v('fileSearch');

  /// The message box holds 4,000 characters; a longer text becomes a file.
  bool get messageLimit => _v('messageLimit');

  /// The language of the app's words and the chat's labels: the one picked, else the device's
  /// (`detectAppLocale` over its preferred languages), else English.
  String get lang => (_set['lang'] as String?) ?? deviceLanguage();
  String get skin => _v('skin');

  /// A preset of the chat's look; 'default' = none.
  String get preset => _v('preset');

  /// 'auto' | 'light' | 'dark'.
  String get theme => _v('theme');

  DemoSettings update(Map<String, Object?> patch) =>
      // (Of barge-in, what the patch says is the later choice, by either name.)
      DemoSettings({..._set, ...patch, ..._bargeIn(patch)});

  /// The enabled skills an agent gets: the built-in examples and the person's own ([user]).
  List<Skill> activeSkillsWith(List<Skill> user) => [
    for (final s in [...builtinSkills, ...user])
      if (enabledSkills.contains(s.name)) s,
  ];

  /// What `put` writes: only this.
  Map<String, Object?> toStored() => {'v': settingsVersion, 'set': storableSettings(_set)};
}

/// 2: the chat's feature switches (the thinking chip, attachments, dictation, commands,
/// `/orchestrate`, the context meter, MCP and its apps). A version 1 record is read as it is: what
/// it does not have follows the defaults ([migrateSettings]).
const settingsVersion = 2;

/// A stored record of any version this build knows, as this version's settings map - or null
/// (another shape, a newer version): then the defaults.
Map<String, Object?>? migrateSettings(Object? raw) {
  if (raw is! Map || raw['set'] is! Map) return null;
  final v = raw['v'];
  if (v != 1 && v != settingsVersion) return null;
  // 1 -> 2 added fields only: every one of them has a default, nothing is renamed.
  return Map<String, Object?>.from(raw['set'] as Map);
}

/// The defaults of this build: [baseSettings], with what a store build starts with off
/// (`distribution.dart`).
final Map<String, Object?> defaultSettings = Map.unmodifiable(
  Distribution.current.defaultsOver(baseSettings),
);

/// The demo shows the most the library can do, so every capability the Dart core has is ON by
/// default (the web demo's rule). Consent stays as this demo had it: ask before a change.
final Map<String, Object?> baseSettings = Map.unmodifiable({
  'approvalMode': 'ask-writes',
  'thinking': 'off',
  // A thinking level for the Smart and the Balanced role (Settings → Models); none: Auto.
  'roleTuning': const <String, Object?>{},
  'showThoughts': true,
  'maxTotalTokens': 0,
  'maxToolCalls': 0,
  // Steps run per answer and the fine settings below: the web app's "Auto" values (`BOUNDS`).
  'maxIterations': 8,
  'maxStepsPerTask': 4,
  'autoCompact': true,
  'compactionThreshold': 85,
  'summariser': '',
  'maxPlanSteps': 8,
  'maxRevisions': 2,
  'helpersPerRun': 4,
  'stepTimeoutSec': 120,
  'fastAnswers': false,
  'contextWindowTokens': 0,
  'enabledSkills': [for (final s in builtinSkills) s.name],
  'customSkills': const <Object?>[],
  'learning': true,
  'localSearch': true,
  // Search by meaning: off until turned on (it sends the index's text to a provider and costs).
  'semanticSearch': false,
  'semanticProvider': '',
  'semanticModel': '',
  'semanticOff': '',
  'egress': true,
  'egressAllow': defaultEgressAllow,
  'egressFromChat': const <Object?>[],
  // Sites with keys: what is not secret of each. Only a person sets one up.
  'siteKeys': const <Object?>[],
  'helpers': true,
  'askUser': true,
  // Off until turned on, as in the web app (a record from before keeps it: [SettingsStore.load]).
  'decision': false,
  'decisionBy': 'google',
  'decisionModel': '',
  'pinnedModels': const <Object?>[],
  'recentModels': const <Object?>[],
  'showToolCalls': true,
  'showUsage': true,
  'history': true,
  'filesPanel': true,
  'chatSearch': true,
  'fileSearch': true,
  'messageLimit': true,
  // The chat's own features, each a switch (version 2 of the record).
  'thinkingChip': true,
  'attachments': true,
  'dictation': true,
  'commands': true,
  'orchestrate': true,
  'contextMeter': true,
  'mcp': true,
  'mcpApps': true,
  // The assistant changes the app's settings, each change asked on a card: on by default.
  'selfSettings': true,
  'selfSettingsOff': const <String>[],
  // Web search, as the app has it: off until the person turns it on (a search costs their
  // provider), the provider and the model that search ('' : the app's pick).
  'webSearch': false,
  'searchProvider': '',
  'searchModel': '',
  // The app's tools the person can switch off (Settings → Tools): on by default.
  'runJs': true,
  'runSql': true,
  'workspace': true,
  // Pictures, as the app has them (Settings → Images): on, the provider and model the app's
  // pick, and the assistant asks once per chat whether to generate or to draw.
  'imageGeneration': true,
  'imageProvider': '',
  'imageModel': '',
  'pictures': 'ask',
  // Voice, as the app has it (Settings → Voice): a Listen button on, read by this device's
  // voices; the providers, models and voices the app's pick.
  'sttProvider': '',
  'sttModel': '',
  'sttEngine': 'provider',
  'deviceSttModel': 'whisper-base',
  'deviceImageModel': 'lcm-dreamshaper-v7',
  'dictationEngine': 'provider',
  'readAloud': true,
  'readAloudEngine': 'device',
  'readModel': 'kokoro-82m-en',
  'readModelVoice': '',
  'ttsProvider': '',
  'ttsModel': '',
  'ttsVoice': '',
  'deviceVoice': '',
  // A conversation by voice: offered from the start, and nothing agreed to.
  'voiceChat': true,
  'voiceChatWay': '',
  'voiceChatName': '',
  'voiceChatSilenceMinutes': 3,
  'voiceChatMaxMinutes': 30,
  'voiceChatStrict': false,
  // Off: over a loudspeaker the reading could be heard as the person.
  'voiceTurnsBargeInMode': 'off',
  'voiceTurnsBargeIn': false,
  'voiceChatAutopilot': true,
  'voiceChatAutopilotSeenVersion': 0,
  'voiceChatConsent': const <String>[],
  'voiceChatTasks': true,
  'voiceChatTaskTokens': voiceChatTaskTokensStandard,
  'lang': 'en',
  // Glass is the look of a first start (`Appearance.glass`: this skin, no preset, dark). Only what
  // the person changed is stored, so someone who never picked a look gets Glass too; a look picked
  // (Standard among them) is stored and kept. Drawn solid when the system asks for more contrast
  // or less transparency (`app/solid.dart`).
  'skin': 'glass',
  'preset': 'default',
  // The web demo and the site it lives on are dark.
  'theme': 'dark',
});

/// The sites `web_fetch` reads until the person chooses others.
const defaultEgressAllow = 'en.wikipedia.org, api.github.com';

/// The most of the hosts' text that is kept (the web app's bound).
const egressAllowMax = 500;

/// The hosts' text as it may be kept: bounded, never something that looks like a secret, and
/// either empty (the person's "Any") or naming a host. A text that has something in it and names
/// none - a damaged record, an edited backup - would read as "any site", so it is not one: the
/// default list is read in its place.
bool isEgressAllow(Object? value) =>
    value is String &&
    value.length <= egressAllowMax &&
    findSecret(value) == null &&
    (value.trim().isEmpty || egressHostsOf(value).isNotEmpty);

/// "a.com, *.b.org c.net" as a list of host patterns (the web demo's rule).
List<String> parseHosts(String text) => [
  for (final h in text.split(RegExp(r'[\s,;]+')))
    if (h.trim().isNotEmpty) h.trim(),
];

/// The hosts the policy holds: an entry of nothing but dots and brackets names no host (the core
/// drops it).
List<String> egressHostsOf(String text) => [
  for (final host in parseHosts(text))
    if (RegExp(r'[^.\[\]]').hasMatch(host)) host,
];

Skill? _skillOf(Object? raw) {
  if (raw is! Map) return null;
  final name = raw['name'];
  final description = raw['description'];
  final content = raw['content'];
  if (name is! String || description is! String || content is! String) return null;
  if (!skillNameRe.hasMatch(name) || description.trim().isEmpty) return null;
  if (content.length > maxSkillMarkdownChars) return null;
  return Skill(name: name, description: description, content: content);
}

/// The providers that can search the web (the app's `search` of each; DeepSeek has none).
const searchProviderIds = ['google', 'anthropic', 'openai', 'openrouter', 'kimi', 'qwen'];

final _toolName = RegExp(r'^[a-z][a-z0-9_.-]{0,63}$', caseSensitive: false);

/// The app's `VOICE_TURNS_BARGE_IN`: the microphone closed over a reading, and "Always".
const voiceTurnsBargeInChoices = ['off', 'confirmed'];

/// A stored or restored choice: [mode], or where it says nothing, the switch from before there were
/// three choices ([was]: on is "Always"). Null where neither says anything.
String? voiceTurnsBargeInOf(Object? mode, Object? was) => switch ((mode, was)) {
  (final String choice, _) when voiceTurnsBargeInChoices.contains(choice) => choice,
  // (`auto`, which the library still takes, is not offered here: off.)
  ('auto', _) => 'off',
  (_, true) => 'confirmed',
  (_, false) => 'off',
  _ => null,
};

/// Barge-in as [value] says it: the choice, and the old switch written from it. Nothing where
/// [value] says neither.
Map<String, Object?> _bargeIn(Map<Object?, Object?> value) {
  final choice = voiceTurnsBargeInOf(value['voiceTurnsBargeInMode'], value['voiceTurnsBargeIn']);
  return choice == null
      ? const {}
      : {'voiceTurnsBargeInMode': choice, 'voiceTurnsBargeIn': choice == 'confirmed'};
}

bool _oneOf(Object? v, List<String> allowed) => v is String && allowed.contains(v);
bool _intIn(Object? v, int min, int max) => v is int && v >= min && v <= max;

/// Whether [value] is a value the field [key] can hold. A stored value that is not (another
/// version's, a hand-edited database) follows the default.
bool _valid(String key, Object? value) => switch (key) {
  'approvalMode' => _oneOf(value, approvalModes),
  'thinking' => _oneOf(value, settingsThinkingChoices),
  'roleTuning' => value is Map,
  'maxTotalTokens' => _intIn(value, 0, 100000000),
  'maxToolCalls' => _intIn(value, 0, 10000),
  'maxIterations' => _intIn(value, 1, 50),
  'compactionThreshold' => _intIn(value, 50, 95),
  // A model, or '' (Auto): judged where it is read.
  'summariser' => value == '' || value is Map,
  'maxPlanSteps' => _intIn(value, 1, 30),
  'maxRevisions' => _intIn(value, 0, 10),
  'helpersPerRun' => _intIn(value, 0, 10),
  'stepTimeoutSec' => _intIn(value, 30, 1800),
  'maxStepsPerTask' => _intIn(value, 1, 12),
  'contextWindowTokens' => _intIn(value, 0, 100000000),
  'enabledSkills' =>
    value is List &&
        value.length <= 64 &&
        value.every((n) => n is String && skillNameRe.hasMatch(n)),
  'customSkills' =>
    value is List && value.length <= maxCustomSkills && value.every((s) => _skillOf(s) != null),
  // Names of tools and actions.
  'selfSettingsOff' =>
    value is List && value.length <= 50 && value.every((n) => n is String && _toolName.hasMatch(n)),
  // Host names: short, and never a credential pasted into the wrong box.
  'egressAllow' => isEgressAllow(value),
  'egressFromChat' => value is List && value.length <= chatSitesMax && value.every(isChatSite),
  // Each entry is judged where it is read (`parseSiteKeys`).
  'siteKeys' => value is List,
  // Likewise (`parseModelList`).
  'pinnedModels' || 'recentModels' => value is List,
  'searchProvider' => value == '' || _oneOf(value, searchProviderIds),
  // A model id: short, and never a credential pasted into the wrong box.
  'searchModel' => value is String && value.length <= 200 && findSecret(value) == null,
  // A provider of pictures, or 'device': the model of pictures on this device.
  'imageProvider' =>
    value == '' || value == 'device' || isServerProvider(value) || _oneOf(value, imageProviderIds),
  'decisionBy' => value == 'device' || decisionModels.containsKey(value) || isServerProvider(value),
  'decisionModel' => value is String && value.length <= 200 && findSecret(value) == null,
  'semanticProvider' => value == '' || value == 'device' || _oneOf(value, embeddingProviderIds),
  'semanticModel' => value is String && value.length <= 200 && findSecret(value) == null,
  'semanticOff' => value is String && value.length <= 300 && findSecret(value) == null,
  'imageModel' => value is String && value.length <= 200 && findSecret(value) == null,
  'pictures' => _oneOf(value, pictureChoices),
  'sttProvider' => value == '' || _oneOf(value, sttProviderIds),
  'ttsProvider' => value == '' || isServerProvider(value) || _oneOf(value, ttsProviderIds),
  'readAloudEngine' => _oneOf(value, const ['device', 'provider', 'model']),
  'readModel' => _oneOf(value, [for (final m in deviceTtsModels) m.id]),
  // One of a model's voices, by name.
  'readModelVoice' => value == '' || _oneOf(value, [for (final m in deviceTtsModels) ...m.voices]),
  'dictationEngine' => _oneOf(value, const ['provider', 'platform']),
  'sttEngine' => _oneOf(value, const ['provider', 'device']),
  'deviceSttModel' => _oneOf(value, [for (final m in deviceSpeechModels) m.id]),
  'deviceImageModel' => _oneOf(value, [for (final m in deviceImageModels) m.id]),
  // A model id, a voice's name or a device voice's id: short, and never a credential pasted
  // into the wrong box.
  'sttModel' ||
  'ttsModel' ||
  'ttsVoice' ||
  'deviceVoice' => value is String && value.length <= 200 && findSecret(value) == null,
  'voiceChatWay' => _oneOf(value, const ['', voiceWayLive, voiceWayChain]),
  'voiceTurnsBargeInMode' => _oneOf(value, voiceTurnsBargeInChoices),
  'voiceChatName' => value is String && value.length <= voiceNameChars && findSecret(value) == null,
  'voiceChatSilenceMinutes' => _intIn(value, 1, 60),
  'voiceChatMaxMinutes' => _intIn(value, 1, 120),
  'voiceChatAutopilotSeenVersion' => _intIn(value, 0, 1000),
  'voiceChatTaskTokens' => value == 0 || _intIn(value, 10000, 100000000),
  'voiceChatConsent' =>
    value is List &&
        value.length <= 16 &&
        value.every((p) => p is String && p.length <= 300 && findSecret(p) == null),
  'lang' => _oneOf(value, agentLabelLocales),
  'skin' => _oneOf(value, chatSkins),
  'preset' => value == 'default' || _oneOf(value, chatPresetIds),
  'theme' => _oneOf(value, chatThemes),
  _ => defaultSettings[key] is bool && value is bool,
};

/// A list of models as stored: each a provider and an id; anything else is left out.
List<RoleModel> parseModelList(Object? raw, int max) => raw is! List
    ? const []
    : [
        for (final m in raw)
          if (m case {
            'provider': final String provider,
            'id': final String id,
          } when _modelPart(provider, 64) && _modelPart(id, 200))
            (provider: provider, id: id),
      ].take(max).toList();

/// [models] as written.
List<Map<String, String>> storedModels(Iterable<RoleModel> models) => [
  for (final m in models) {'provider': m.provider, 'id': m.id},
];

bool _modelPart(String text, int max) =>
    text.isNotEmpty &&
    text.length <= max &&
    !text.contains(_controlChars) &&
    findSecret(text) == null;

final _controlChars = RegExp(r'[\x00-\x1f\x7f]');

Map<String, Object?> _knownOnly(Map<Object?, Object?> value) => {
  for (final key in defaultSettings.keys)
    if (value.containsKey(key) && _valid(key, value[key])) key: value[key],
  ..._bargeIn(value),
};

/// What of [set] may be written to the database: the known settings, each a plain value of its
/// own kind - and a person's skill only as its three texts, never one that holds a credential.
/// Nothing else can ride along: an unknown field (a key someone put into the map) is dropped.
Map<String, Object?> storableSettings(Map<String, Object?> set) {
  final known = _knownOnly(set);
  if (known['roleTuning'] case final roles?) {
    known['roleTuning'] = storedRoleTuning(parseRoleTuning(roles));
  }
  for (final (key, max) in const [('pinnedModels', pinnedMax), ('recentModels', recentMax)]) {
    if (known[key] case final list?) known[key] = storedModels(parseModelList(list, max));
  }
  if (known['summariser'] case final chosen?) {
    known['summariser'] = storedModels(parseModelList([chosen], 1)).firstOrNull ?? '';
  }
  // Of a site with a key, only its host, its headers' names and its two choices are written.
  if (known['siteKeys'] case final sites?) {
    known['siteKeys'] = [for (final k in parseSiteKeys(sites)!) k.toJson()];
  }
  final skills = known['customSkills'];
  if (skills is List) {
    known['customSkills'] = [
      for (final s in skills)
        if (_skillOf(s) case final skill?)
          if (findSecret('${skill.description}\n${skill.content}') == null)
            {'name': skill.name, 'description': skill.description, 'content': skill.content},
    ];
  }
  return known;
}

/// The model picked and what the person typed beside it. Addresses and ids, never a key.
class ModelChoice {
  const ModelChoice({
    this.id = defaultModelId,
    this.customModelIds = const {},
    this.ownServerUrl = '',
    this.backend = '',
    this.sessions = const {},
    this.regions = const {},
    this.servers = const [],
    this.gateway,
  });

  /// A [ModelOption.id].
  final String id;

  /// The model ids typed by an earlier version, by option id (only `own-server`, moved into its
  /// server at the next start).
  final Map<String, String> customModelIds;

  /// The address of the one server of an earlier version, or of a backup of it: moved into
  /// [servers] at the next start (`servers/migrate.dart`), then empty.
  final String ownServerUrl;

  /// The person's OpenAI-compatible servers, in their order: at most [maxServers], nothing secret.
  final List<OwnServer> servers;

  /// Their Cloudflare AI Gateway, when connected: nothing secret.
  final GatewayConnection? gateway;

  /// An agent-protocol server's address.
  final String backend;

  /// The session last open on each server, by the server's address: reopened after a restart.
  /// An id, never a credential.
  final Map<String, String> sessions;

  /// The region of a provider that has them (`qwen`, `kimi`): one of the core's region values
  /// (`regionBaseUrl`); absent = its first. Not a secret: the host a key is sent to.
  final Map<String, String> regions;

  ModelChoice copyWith({
    String? id,
    Map<String, String>? customModelIds,
    String? ownServerUrl,
    String? backend,
    Map<String, String>? sessions,
    Map<String, String>? regions,
    List<OwnServer>? servers,
    GatewayConnection? Function()? gateway,
  }) => ModelChoice(
    id: id ?? this.id,
    customModelIds: customModelIds ?? this.customModelIds,
    ownServerUrl: ownServerUrl ?? this.ownServerUrl,
    backend: backend ?? this.backend,
    sessions: sessions ?? this.sessions,
    regions: regions ?? this.regions,
    servers: servers ?? this.servers,
    gateway: gateway == null ? this.gateway : gateway(),
  );

  Map<String, Object?> toStored() => {
    'id': id,
    'customModelIds': {for (final e in customModelIds.entries) e.key: ?storableText(e.value)},
    'ownServerUrl': storableAddress(ownServerUrl) ?? '',
    'backend': storableAddress(backend) ?? '',
    'sessions': {
      for (final e in sessions.entries)
        if (storableAddress(e.key) != null) e.key: ?storableText(e.value),
    },
    'regions': {
      for (final e in regions.entries)
        if (regionProviders.contains(e.key) && regionValid(e.key, e.value)) e.key: e.value,
    },
    // Only when there are any: a record without them reads, and is written, as it always was.
    if (servers.isNotEmpty) 'servers': [for (final s in servers) s.toStored()],
    'gateway': ?gateway?.toStored(),
  };

  static ModelChoice fromStored(Object? raw) {
    if (raw is! Map) return const ModelChoice();
    final ids = raw['customModelIds'];
    return ModelChoice(
      // An id of an earlier version (one entry per model) is its provider's entry now.
      id: raw['id'] is String ? currentModelId(raw['id'] as String) : defaultModelId,
      customModelIds: {
        if (ids is Map)
          for (final e in ids.entries)
            if (e.key is String && e.value is String) e.key as String: e.value as String,
      },
      ownServerUrl: raw['ownServerUrl'] is String ? raw['ownServerUrl'] as String : '',
      backend: raw['backend'] is String ? raw['backend'] as String : '',
      sessions: {
        if (raw['sessions'] case final Map<Object?, Object?> sessions)
          for (final e in sessions.entries)
            if (e.key is String && e.value is String) e.key as String: e.value as String,
      },
      regions: {
        if (raw['regions'] case final Map<Object?, Object?> regions)
          for (final e in regions.entries)
            if (e.key case final String k when regionProviders.contains(k))
              if (e.value case final String v when regionValid(k, v)) k: v,
      },
      servers: OwnServer.listFromStored(raw['servers']),
      gateway: GatewayConnection.fromStored(raw['gateway']),
    );
  }
}

/// The providers with a region (the core's `regionBaseUrl`).
const regionProviders = {'qwen', 'kimi'};

/// A region the core knows for [provider]: anything else never reaches a URL.
bool regionValid(String provider, String value) {
  try {
    regionBaseUrl(provider, value);
    return true;
  } catch (_) {
    return false;
  }
}

/// The access token of an agent on a server: its name in the vault and the kind it is saved as.
/// The vault binds it to the server's origin and answers it for no other.
const serverCredentialRef = 'agent-server';
const serverCredentialType = 'agent-server';

/// The origin a server's token is bound to - null when [address] is not an address a token may
/// go to: https, or http on this computer only, no `user:password@`.
String? serverOriginOf(String address) => credentialOriginOf(serverCredentialType, address);

/// A typed id as it may be stored: short, and not a credential (a key pasted into the wrong box
/// is not written down).
String? storableText(String text) {
  final t = text.trim();
  if (t.isEmpty || t.length > 200 || findSecret(t) != null) return null;
  return t;
}

/// An address as it may be stored: http(s), no `user:password@` part, no credential in it.
String? storableAddress(String text) {
  final t = text.trim();
  final uri = Uri.tryParse(t);
  if (uri == null || !(uri.scheme == 'https' || uri.scheme == 'http') || uri.host.isEmpty) {
    return null;
  }
  if (uri.userInfo.isNotEmpty || t.length > 500 || findSecret(t) != null) return null;
  return t;
}

/// The settings on the device (`AppStorage.settings`: the `main` namespace of the settings port,
/// or sembast's main store).
class SettingsStore {
  SettingsStore(this.records);
  final Records records;

  /// Beside a record's `set`: written since the decision model is off by default. A record without
  /// it was saved while that model was on, and keeps it unless it says otherwise.
  static const _decisionMark = 'decisionDefault';

  Future<DemoSettings> load() async {
    final raw = await records.get('settings');
    final set = migrateSettings(raw);
    if (set == null) return DemoSettings();
    if ((raw! as Map)[_decisionMark] != 'off') set.putIfAbsent('decision', () => true);
    return DemoSettings(set);
  }

  Future<void> save(DemoSettings settings) =>
      records.put('settings', {...settings.toStored(), _decisionMark: 'off'});

  Future<ModelChoice> loadModel() async => ModelChoice.fromStored(await records.get('model'));

  Future<void> saveModel(ModelChoice choice) => records.put('model', choice.toStored());

  Future<ChatLayout> loadLayout() async => ChatLayout.fromStored(await records.get('layout'));

  Future<void> saveLayout(ChatLayout layout) => records.put('layout', layout.toStored());
}

/// How a person arranged the chat on this device: the side panels' widths (null: the default) and
/// the folders of the files panel they opened or closed.
class ChatLayout {
  const ChatLayout({this.historyWidth, this.filesWidth, this.openFolders = const {}});

  factory ChatLayout.fromStored(Object? raw) {
    if (raw is! Map) return const ChatLayout();
    double? width(Object? v) => v is num && v.isFinite && v > 0 ? v.toDouble() : null;
    final folders = raw['openFolders'];
    return ChatLayout(
      historyWidth: width(raw['historyWidth']),
      filesWidth: width(raw['filesWidth']),
      openFolders: {
        if (folders is Map)
          for (final e in folders.entries)
            if (e.value case final bool open) '${e.key}': open,
      },
    );
  }

  final double? historyWidth;
  final double? filesWidth;
  final Map<String, bool> openFolders;

  Map<String, Object?> toStored() => {
    'historyWidth': ?historyWidth,
    'filesWidth': ?filesWidth,
    if (openFolders.isNotEmpty) 'openFolders': openFolders,
  };

  ChatLayout withHistoryWidth(double? width) =>
      ChatLayout(historyWidth: width, filesWidth: filesWidth, openFolders: openFolders);

  ChatLayout withFilesWidth(double? width) =>
      ChatLayout(historyWidth: historyWidth, filesWidth: width, openFolders: openFolders);

  ChatLayout withOpenFolders(Map<String, bool> folders) =>
      ChatLayout(historyWidth: historyWidth, filesWidth: filesWidth, openFolders: folders);
}
