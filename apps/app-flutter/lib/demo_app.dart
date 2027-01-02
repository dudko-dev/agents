// The demo's shell, as the app's (apps/app: Onboarding, Settings, nav.ts): home is the chat when
// a provider is connected and the start screen when none is; Settings (its pill tabs) and a
// provider's Connect screen open above it, one page per level, Back one level up, Close (and
// Esc) back to the chat, typed text not saved asked about first. Everything Settings changes
// reaches the agent: a setting that is baked in when an agent is created builds it again
// (between runs, the conversation kept); the consent mode and the thinking level are applied
// live.

// The app keeps its chats, memory, notebook, workspace and records in `AppStorage`
// (`storage/app_storage.dart`): the storage ports over SQLite on a device, sembast on the web.

import 'dart:async';
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:math' as math;
import 'dart:ui' show AppExitResponse;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/host_settings.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:dudko_agent_sqlite/sql_tools.dart';
import 'package:flutter/foundation.dart'
    show TargetPlatform, defaultTargetPlatform, kIsWeb, visibleForTesting;
import 'package:flutter/services.dart' show SystemNavigator;
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'app/about.dart';
import 'app/controls.dart';
import 'app/empty_state.dart';
import 'app/fit_history.dart';
import 'app/gateway_model.dart';
import 'app/helpers.dart';
import 'app/images.dart';
import 'app/images_ui.dart';
import 'app/key_form.dart';
import 'app/listings.dart';
import 'app/look.dart';
import 'app/mac_menu.dart';
import 'app/providers.dart';
import 'app/roles_screen.dart';
import 'app/runs.dart';
import 'app/search.dart';
import 'app/search_ui.dart';
import 'app/thinking_levels.dart';
import 'app/summariser.dart';
import 'app/site_key_form.dart';
import 'app/tools_ui.dart';
import 'app/screens.dart';
import 'app/solid.dart';
import 'app/tune_screen.dart';
import 'app/unwritten_claim.dart';
import 'app/tuning.dart';
import 'app/unavailable.dart';
import 'app/unsaved.dart';
import 'app/version_line.dart';
import 'app/voice.dart';
import 'app/voice_ui.dart';
import 'engines/live_audio/live_audio.dart';
import 'engines/live_audio/pcm_player.dart' show PcmPlayer;
import 'voice_chat/consent_dialog.dart';
import 'voice_chat/conversation.dart';
import 'voice_chat/logic.dart';
import 'voice_chat/session.dart';
import 'voice_chat/sound_check.dart';
import 'voice_chat/settings_block.dart';
import 'voice_chat/speaker_check.dart';
import 'voice_chat/speaker_player.dart';
import 'voice_chat/turns.dart';
import 'voice_chat/words.dart';
import 'app/words.dart';
import 'memory/cards.dart';
import 'memory/lessons.dart';
import 'memory/memory_section.dart';
import 'memory/store.dart';
import 'memory/tools.dart';
import 'memory/facts.dart';
import 'chat_commands.dart';
import 'device_models.dart';
import 'distribution.dart';
import 'engines/js.dart';
import 'engines/pdf_engine.dart';
import 'files/pdf.dart';
import 'engines/sql.dart';
import 'mcp_address.dart';
import 'mcp_apps.dart';
import 'mcp_screen.dart';
import 'page_context_option.dart';
import 'search/embed.dart';
import 'search/index.dart';
import 'search/semantic_ui.dart';
import 'search/device/catalog.dart';
import 'search/device/device_ui.dart';
import 'search/device/model.dart';
import 'search/device/platform.dart';
import 'decisions/classifier.dart';
import 'device_chat/built_in.dart';
import 'device_chat/web_chat.dart';
import 'decisions/decision_models.dart';
import 'decisions/decision_ui.dart';
import 'ondevice/device_option_picker.dart';
import 'pictures/device_image_line.dart';
import 'pictures/pictures.dart';
import 'pictures/refused.dart';
import 'pictures/pictures_ui.dart';
import 'search/tools.dart';
import 'self_settings.dart';
import 'backup/backup_section.dart';
import 'backup/io.dart';
import 'backup/keys.dart' show DeriveKey, deriveBackupKey;
import 'privacy/consent.dart';
import 'privacy/contact.dart';
import 'privacy/privacy_ui.dart';
import 'settings/agent_config.dart';
import 'settings/agent_settings_panel.dart';
import 'settings/controls.dart';
import 'settings/demo_settings.dart';
import 'settings/look.dart';
import 'settings/model_panel.dart';
import 'settings/models.dart';
import 'settings/site_keys.dart';
import 'settings/sites.dart';
import 'skills/import.dart';
import 'skills/skills_section.dart';
import 'skills/store.dart';
import 'storage/app_storage.dart';
import 'storage/full.dart';
import 'storage/start_types.dart' show MoveStopped;
import 'speech/stt_model.dart';
import 'speech/stt_ui.dart';
import 'tts/tts_model.dart';
import 'tts/tts_ui.dart';
import 'update/controller.dart';
import 'update/installer.dart';
import 'update/ui.dart';
import 'update/web_update.dart';
import 'app/i18n.dart';
import 'app/in_use_ui.dart';
import 'app/model_lists.dart';
import 'app/model_picker.dart';
import 'servers/gateway.dart';
import 'servers/gateway_form.dart';
import 'servers/migrate.dart';
import 'servers/in_use.dart';
import 'servers/own_server.dart';
import 'servers/plain_http.dart';
import 'servers/server_calls.dart';
import 'servers/server_edit.dart';
import 'servers/server_form.dart';
import 'servers/server_secrets.dart';

/// What the app is given by its platform (and a test by its fakes).
class DemoDeps {
  DemoDeps({
    required this.storage,
    this.storageFailed = false,
    this.storageStopped,
    required this.vault,
    required this.mcp,
    this.device,
    this.builtIn,
    this.webChat,
    this.models,
    this.recognizer,
    this.capture,
    this.speechEngine,
    this.audioPlayer,
    this.liveAudio,
    this.talkPlayer,
    this.talkOutput,
    this.checkAudio,
    this.voiceWords,
    this.options = const {},
    this.linked = const {},
    this.createAgentWith,
    this.pickSkillFile,
    this.saveBackup,
    this.pickBackup,
    this.backupDerive,
    this.openLink,
    this.remoteClient,
    this.listingClient,
    this.modelClient,
    this.listOnOpen = true,
    this.pdf,
    this.embeddingModel,
    this.speechModels,
    this.voiceModels,
    this.decisionModel,
    this.pictureModel,
    this.updater,
    this.webBuild,
    this.askBeforeLeaving,
    this.appVersion,
    Distribution? distribution,
  }) : distribution = distribution ?? Distribution.current;

  /// Which build this is (`distribution.dart`): a store build has no agent on a server, and starts
  /// with MCP Apps off.
  final Distribution distribution;

  /// Where the app keeps what it keeps: saved chats, the core's memory, the notebook, the
  /// workspace - and the settings. Replaced (with [DemoRoot]) when "Delete everything" on a launch
  /// that ran on the old database lands on the new store.
  AppStorage storage;

  /// The old database could not be moved to the new store on this launch (`storage/start_io.dart`):
  /// the app runs on the old one and tells the person once.
  bool storageFailed;

  /// Why, when [storageFailed]: the move failed, or it was not started for want of room, or because
  /// the browser would not say how much room there is (`MoveStopped`). The app logs it; null when
  /// the launch is on the new store.
  MoveStopped? storageStopped;

  /// Where the keys are kept.
  final SecretVault vault;

  /// What reads an attached PDF's text (pdfrx, `engines/pdf_engine.dart`); none, no PDF is read
  /// (the composer then refuses one for a model that does not read PDFs).
  final PdfTextEngine? pdf;

  /// The person's MCP servers: their tools go to an agent on this device.
  final McpServers mcp;

  /// The browser's built-in model (the web build).
  final LocalModelController<OnDeviceLanguageModel>? device;

  /// Which model the browser has and whether it is on this device (the web build).
  final BuiltInProbe? builtIn;

  /// WebLLM's catalogue on WebGPU (the web build; `device_chat/web_chat.dart`): its models go
  /// through [device] too.
  final WebDeviceChat? webChat;

  /// The models on this device with their picker (llama.cpp, off the web).
  final DeviceModelPicker? models;

  /// Search by meaning's model on this device (multilingual-e5-small on ONNX Runtime,
  /// `search/device/`): null where this build runs none - no "On this device" there.
  final DeviceModelController? embeddingModel;

  /// Speech to text's models on this device (Whisper base / small, Moonshine base on ONNX
  /// Runtime, `speech/`): null where this build runs none - no "On this device" in Voice there.
  final DeviceSpeech? speechModels;

  /// Reading aloud's voice models on this device (Kokoro-82M, Kitten TTS 2 Mini, Phonon 31M on
  /// ONNX Runtime, `tts/`): null where this build runs none - no "On this device" in Read by there.
  final DeviceTts? voiceModels;

  /// The Decisions role's classifier on this device (mDeBERTa-v3 XNLI on ONNX Runtime,
  /// `decisions/`): null where this build runs none - Google's decision model only.
  final DeviceDecisionController? decisionModel;

  /// The models of pictures on this device (`pictures/`: each that runs on this platform, and why
  /// the others do not): null where this build runs none - no "On this device" in Images there.
  final DevicePictures? pictureModel;

  /// Dictation through the platform's speech recognition (null: the chat's default).
  final SpeechRecognizerLike Function()? recognizer;

  /// The microphone for dictation through a provider (null: none here - dictation only by the
  /// platform's recognition).
  final CreateAudioCapture? capture;

  /// Read aloud with the device's voices (null: none here - the chat offers a provider's voice).
  final DeviceSpeechEngine? speechEngine;

  /// Plays a provider's voice, one player per reading (null: no provider's voice here).
  final SpeechAudioPlayer Function()? audioPlayer;

  /// The microphone and loudspeaker of a conversation by voice (null: the platform's,
  /// `engines/live_audio/`).
  final GeminiLiveAudio Function()? liveAudio;

  /// Plays a provider's voice in a conversation, beside the open microphone (null:
  /// [audioPlayer]).
  final SpeechAudioPlayer Function()? talkPlayer;

  /// The loudspeaker for samples a phone's conversation reads through where it can, so that the
  /// system's echo cancellation takes the reading out of the microphone (`platformTalkOutput`).
  /// Null: [talkPlayer] reads, and nothing said over a reading is taken on a loudspeaker.
  final PcmPlayer Function()? talkOutput;

  /// The microphone of the sound check (Settings → Voice, shown with [talkOutput]); null: none.
  final GeminiLiveAudio Function({required bool processing})? checkAudio;

  /// The words about the device's voices on this platform (null: the browser's).
  final DeviceVoiceWords? voiceWords;

  /// Replaces the app with a newer one from the site (`update/`); null on the web and in a debug
  /// build, and never used by a store build ([Distribution.selfUpdates]).
  final UpdateInstaller? updater;

  /// The web build's page, for the look for a newer deployment (null off the web; a test's own).
  final WebBuild? webBuild;

  /// The browser's question before the page goes (`app/leave.dart`): asked while the function
  /// given says something would be lost. Null: none (a test's own).
  final void Function()? Function(bool Function() losing)? askBeforeLeaving;

  /// The running version, for [updater] (a test's; null: the package's own).
  final Future<String> Function()? appVersion;

  /// Start-up options: `backend`, `ask`, `preset`, `theme`, `lang`, `mcp`, `mcpTry`.
  final Map<String, String> options;

  /// The names of [options] that came from the page's address - a link anybody can write - and
  /// not from the build.
  final Set<String> linked;

  /// Builds the agent (a test's scripted one).
  final Future<Agent> Function(AgentConfig config)? createAgentWith;

  /// The platform's file picker for a skill's `.md`, `.zip` or `.skill`.
  final PickSkillFile? pickSkillFile;

  /// Saves a backup (a download on the web, a save dialog elsewhere); null: no "Back up".
  final SaveBackupFile? saveBackup;

  /// The platform's file picker for a backup; null: no "Restore from a backup".
  final PickBackupFile? pickBackup;

  /// The backup passphrase's key derivation (a test's fast one; null: PBKDF2-SHA256).
  final DeriveKey? backupDerive;

  /// The HTTP client of an agent on a server (a test's; null: the platform's).
  final http.Client? remoteClient;

  /// Opens a link in the platform's browser.
  final Future<void> Function(Uri url)? openLink;

  /// The HTTP client of the providers' model listings (a test's; null: the platform's).
  final http.Client? listingClient;

  /// The HTTP client of the agent's model calls (a test's; null: the platform's) - watched for a
  /// model the key cannot use (`app/unavailable.dart`).
  final http.Client? modelClient;

  /// Read the listing of every connected provider that has none yet when the app opens (the
  /// app's `useListings`); a test turns it off and reads them through its own client.
  final bool listOnOpen;
}

class DemoApp extends StatefulWidget {
  const DemoApp({super.key, required this.deps, this.onStorage, this.onStorageLost});
  final DemoDeps deps;

  /// "Delete everything" ended on another storage than the one the page was built on (a launch
  /// that ran on the old database goes on with the new store): the page is built again on it.
  final void Function(AppStorage next)? onStorage;

  /// "Delete everything" removed the files of the storage and could not open new ones: this
  /// storage cannot be used any more, and the app starts it again (its start screens).
  final Future<void> Function()? onStorageLost;
  @override
  State<DemoApp> createState() => DemoAppState();
}

/// The page, and the storage it is built on: built again on another one when [DemoApp.onStorage]
/// says so (every store of the page is made once, from the storage it is given).
class DemoRoot extends StatefulWidget {
  const DemoRoot({super.key, required this.deps, this.restartStorage});
  final DemoDeps deps;

  /// Starts the storage again (the app's start, with its screens) and builds the page on it.
  final Future<void> Function()? restartStorage;
  @override
  State<DemoRoot> createState() => _DemoRootState();
}

class _DemoRootState extends State<DemoRoot> {
  var _built = 0;

  @override
  Widget build(BuildContext context) => DemoApp(
    key: ValueKey(_built),
    deps: widget.deps,
    onStorageLost: widget.restartStorage,
    onStorage: (next) => setState(() {
      widget.deps
        ..storage = next
        ..storageFailed = false
        ..storageStopped = null;
      _built++;
    }),
  );
}

class DemoAppState extends State<DemoApp> {
  DemoDeps get _deps => widget.deps;
  late final _keys = ProviderCredentialStore(_deps.vault, plainHttpServers: plainHttpServers);
  late final _store = SettingsStore(_deps.storage.settings);
  // The widths of the chat's side panels and the files' open folders, kept on this device.
  ChatLayout _layout = const ChatLayout();

  void _keepLayout(ChatLayout layout) {
    setState(() => _layout = layout);
    unawaited(_store.saveLayout(layout));
  }

  // The saved chats: ONE store for the app's life. A new one in each build would be a new history
  // to the chat each frame (its list read and its chat bound again on every change while a run
  // streams).
  ChatHistory get _chats => _deps.storage.chats;
  late final _listings = ModelListings(
    _deps.storage.listings,
    client: _deps.listingClient,
    picked: () => _settingsPicks,
  );

  /// The models picked by hand in Settings, each with its provider: web search, speech to text,
  /// read aloud, pictures, search by meaning.
  List<RoleModel> get _settingsPicks => [
    for (final (p, id) in [
      (_settings.searchProvider, _settings.searchModel),
      (_settings.sttProvider, _settings.sttModel),
      (_settings.ttsProvider, _settings.ttsModel),
      (_settings.imageProvider, _settings.imageModel),
      (_settings.semanticProvider, _settings.semanticModel),
    ])
      if (p.isNotEmpty && id.isNotEmpty) (provider: p, id: id),
  ];
  // The page context of a chat embedded in a host page: off unless the start-up options turn it
  // on (the web build only; `page_context_option.dart`).
  late final _pageContext = appPageContextOptions(
    web: kIsWeb,
    names: _deps.options['context'],
    frameOrigins: _deps.options['contextFrom'],
  );
  bool _showAll = false;
  late final VirtualFileSystem _files = VirtualFileSystem(
    store: _deps.storage.files,
    namespace: 'demo',
  );

  /// The index "Search my files and chats" searches (Settings → Memory): the workspace's text
  /// files and the saved chats, brought up to date by each search, and on the storage ports kept
  /// between launches.
  late final LocalSearchIndex _searchIndex = LocalSearchIndex(
    _deps.storage.searchSources(_files),
    store: _deps.storage.searchIndex,
    // Search by meaning's vectors: in the demo's database, never in a backup.
    vectorStore: _deps.storage.vectors,
  );

  /// SQL tables (`run_sql`, `sql_tables`, `sql_load_file` on the workspace): one in-memory
  /// database per run, ended when the run ends (the app's `SqlSessions.closeAll`).
  late final SqlToolSet _sql = createSqlTools(worker: sqlWorker(), files: _files);

  /// The runs going on: what is one run's is kept there, not here.
  late final _runs = AppRuns(ended: _runEnded);

  /// The models a person can pick (the providers', their servers', the device's), made again
  /// when their servers change.
  List<ModelOption> get _options {
    if (_optionsMade case (final servers, final made) when identical(servers, _choice.servers)) {
      return made;
    }
    final made = modelOptions(
      device: _deps.models != null
          ? false
          : _deps.device != null
          ? true
          : null,
      server: _deps.distribution.serverMode,
      servers: _choice.servers,
    );
    _optionsMade = (_choice.servers, made);
    return made;
  }

  (List<OwnServer>, List<ModelOption>)? _optionsMade;

  /// A link's `backend`, in use for this visit: its address, and the choice saved before it,
  /// which the link never replaces (`_kept`).
  ({String address, String id, String backend})? _link;

  /// What a link asks for was put to the person (once a visit).
  bool _linkAsked = false;
  final _navigator = GlobalKey<NavigatorState>();
  final _messenger = GlobalKey<ScaffoldMessengerState>();
  final _screensKey = GlobalKey<NavigatorState>();

  /// The Mac's menu bar; null on every other platform.
  late final MacMenu? _menu = !kIsWeb && defaultTargetPlatform == TargetPlatform.macOS
      ? MacMenu(onPick: (id) => unawaited(_menuPicked(id)))
      : null;
  final _chatActions = AgentChatActions();
  final _backupKey = GlobalKey();
  final _updatesKey = GlobalKey();

  /// The app's own updates; null where this build does not update itself.
  late final UpdateController? _updates = _createUpdates();

  /// The web build's look for a newer deployment (`update/web_update.dart`); null off the web.
  late final WebUpdate? _webUpdate = switch (_deps.webBuild) {
    null => null,
    final page => WebUpdate(build: page, busy: _reloadWouldLose, settle: _chatSaved),
  };
  final _unsaved = UnsavedInput();

  /// The screens open above home, the top one last.
  List<AppScreenEntry> _stack = const [];
  late final AppLifecycleListener _lifecycle;
  void Function()? _stopAskingToLeave;

  /// The chats being answered when the controller last told.
  int _wasAnswering = 0;

  /// Settings' tab.
  String _tab = 'providers';

  /// The list of sites "Any" replaced, in this visit of Settings (Settings → Tools).
  final _sitesBefore = SitesBefore();

  /// The searches that did not run, per run: said under its answer.
  final Map<String, List<SearchFailure>> _searchFailures = {};

  /// By run: why its pictures were not made.
  final Map<String, Set<String>> _imageRefusals = {};

  /// The models the key could not use, per run (`useUnavailableRun`).
  final Map<String, List<UnavailableModel>> _unavailable = {};

  /// The model calls' client, watched (the app's `watchModel`): a model the key cannot use is
  /// reported and never asked again.
  late final _modelClient = UnavailableWatch(
    _serverCalls(_deps.modelClient ?? http.Client()),
    providerOf: _providerOfUrl,
    onUnavailable: (provider, id) => _runs.current?.unavailable.add((provider: provider, id: id)),
  );
  bool _advancedOpen = false;

  DemoSettings _settings = DemoSettings();
  ModelChoice _choice = const ModelChoice();
  Set<String>? _savedKeys;
  bool _loaded = false;

  AgentController? _agent;
  AgentController? get _controller => _agent;
  set _controller(AgentController? next) {
    // Another chat's agent, or none: a voice mode held with this one ends first.
    if (!identical(next, _agent)) {
      _endTalk();
      _endTurns();
    }
    _agent = next;
  }

  /// The model's memory with its view for a small window, and the chats' fitting to the run's
  /// window (`app/fit_history.dart`).
  late final FittingStore _memory = FittingStore(_deps.storage.context);
  late final ChatFit _fit = ChatFit(_memory)..addListener(_fitChanged);

  /// The roles the chat was last fitted for, and the ones before them: their Smart model is the
  /// first to summarise.
  RolePicks? _fitRoles, _fitBefore;

  /// The config the agent was last given; the chat and whether it answered when last looked at.
  AgentConfig? _lastConfig;
  String? _fitChat;
  bool _fitRunning = false;

  /// The chat's host of MCP Apps (`mcp_apps.dart`), for [_appHostOf] - an agent on this device.
  McpAppHost? _appHost;
  AgentController? _appHostOf;

  /// The server the chat is connected to (an agent-protocol address), when it is.
  String? _source;
  String? _problem;

  /// What the agent in [_controller] was built with; another key = build it again.
  String _built = '';

  /// The assistant's notes (Settings → Memory), in the demo's database.
  late final FactsStore _facts = FactsStore(_deps.storage.facts);

  /// Who the person allowed to receive their messages (`privacy/consent.dart`).
  late final ConsentStore _consent = ConsentStore(_deps.storage.settings);

  /// The consent in the send path: every run, resume and compaction waits for it.
  late final ConsentGate _gate = ConsentGate(
    store: _consent,
    recipients: _recipients,
    ask: _askConsent,
  );

  /// The person's own skills (Settings → Skills), in the demo's database.
  late final UserSkillsStore _skills = UserSkillsStore(_deps.storage.skills, [
    for (final s in builtinSkills) s.name,
  ]);

  /// Settings → App and data → Backup: what it reads and writes, and how.
  late final BackupDeps _backup = BackupDeps(
    io: DemoBackupIo(
      storage: _deps.storage,
      vault: _deps.vault,
      mcpServers: _deps.mcp,
      factStore: _facts,
      skillStore: _skills,
      workspace: _files,
    ),
    save: _deps.saveBackup,
    pick: _deps.pickBackup,
    builtinSkills: [for (final s in builtinSkills) s.name],
    readLast: () => readLastBackup(_deps.storage.settings),
    writeLast: (at) => writeLastBackup(_deps.storage.settings, at),
    flush: _chatActions.save,
    hold: _holdChats,
    onRestored: _restart,
    derive: _deps.backupDerive ?? deriveBackupKey,
  );

  /// Why the last Undo of a memory card did not go through, by the card.
  final Map<String, String> _undoProblems = {};
  bool _pending = false;

  /// Requests to the person's servers and to their gateway: their keys and headers added at the
  /// call.
  ServerCalls _serverCalls(http.Client inner) => ServerCalls(
    inner,
    serverOf: _serverOf,
    secretsOf: _secretsOf,
    gateway: () => _choice.gateway,
    gatewaySecretsOf: (g) => gatewaySecretsOf(_keys, g.url),
  );

  OwnServer? _serverOf(String id) => _choice.servers.where((s) => s.id == id).firstOrNull;

  /// The server of a provider id (`local:<id>`); null for every other provider.
  OwnServer? _serverOn(String provider) =>
      isServerProvider(provider) ? _serverOf(serverIdOf(provider)) : null;

  /// The name of a server's answer: the server's, or the gateway's.
  String? _serverName(String id) => isGatewayProvider(id) ? gatewayLabel : _serverOf(id)?.name;

  /// The person's choice of a server's or the gateway's models (null: not chosen).
  ModelUse? _modelUseOf(String provider) =>
      isGatewayProvider(provider) ? _choice.gateway?.models : _serverOn(provider)?.models;

  /// The providers connected by an address of the person's own: the gateway, then the servers.
  List<String> get _ownEndpoints => [
    if (_choice.gateway != null) gatewayProvider,
    for (final s in _choice.servers) s.provider,
  ];

  Future<ServerSecrets> _secretsOf(OwnServer server) async =>
      (key: await serverKey(_keys, server) ?? '', headers: await serverHeaders(_keys, server));

  /// The model the agent in [_controller] runs on (the chosen one may still wait for its key).
  String? _activeId;

  /// The settings and the agent's config as they stand (a test reads them).
  DemoSettings get settings => _settings;
  ModelChoice get choice => _choice;
  AgentController? get controller => _controller;

  /// The conversation by voice of the chat shown, once it was offered (a test reads it).
  @visibleForTesting
  Conversation? get talk => _talk;

  /// Voice turn by turn of the chat shown (a test reads it).
  @visibleForTesting
  TurnMode? get turns => _turns;

  ModelOption get _model =>
      _options.firstWhere((m) => m.id == _choice.id, orElse: () => _options.first);

  LocalModelController<OnDeviceLanguageModel>? get _loader => _deps.models?.device ?? _deps.device;

  @override
  void initState() {
    super.initState();
    _stopHearingStorageFull = StorageFull.listen(_tellStorageFull);
    _lifecycle = AppLifecycleListener(
      // Left for another app, or minimized: nothing goes on listening where the person cannot see
      // it. A browser shows its own mark on a tab in the background, as for the web app.
      onHide: kIsWeb ? null : _letMicrophoneGo,
      onResume: () {
        if (_loaded && _deps.listOnOpen) _refreshOld();
        if (_loaded) unawaited(_deps.mcp.retryFailed());
      },
      onExitRequested: _quitAsked,
    );
    _stopAskingToLeave = _deps.askBeforeLeaving?.call(_browserWouldAsk);
    _deps.mcp.addListener(_changed);
    if (_deps.mcp case final AppMcpServers mcp) mcp.askPlainHttp = _askPlainHttp;
    _deps.device?.addListener(_changed);
    _deps.models?.addListener(_changed);
    // Search by meaning's model on this device: its state read now, and followed - a model
    // deleted turns search by meaning off, one whole on the device lets it embed.
    _deps.embeddingModel?.addListener(_embeddingModelChanged);
    unawaited(_deps.embeddingModel?.refresh());
    // Reading aloud's models on this device: their state read now, and followed - the one chosen
    // reads only while it is whole on the device (the device's voices otherwise).
    for (final c in _deps.voiceModels?.controllers.values ?? const <DeviceTtsController>[]) {
      c.addListener(_changed);
      unawaited(c.refresh());
    }
    // The Decisions role's classifier and the model of pictures on this device: their state read
    // now, and followed - each answers only while it is whole on the device.
    for (final c in <DeviceFilesController?>[
      _deps.decisionModel,
      ...?_deps.pictureModel?.controllers.values,
    ]) {
      c?.addListener(_changed);
      unawaited(c?.refresh());
    }
    _deps.models?.device.addListener(_changed);
    _listings.addListener(_listingsChanged);
    _facts.addListener(_factsChanged);
    _skills.addListener(_skillsChanged);
    systemAsksSolid.addListener(_lookChanged);
    unawaited(_open());
  }

  Future<void> _open() async {
    final o = _deps.options;
    var settings = await _store.load();
    var choice = await _store.loadModel();
    _layout = await _store.loadLayout();
    // The one server of an earlier version becomes the first of the person's servers.
    final moved = await migrateOwnServer(choice, keys: _keys, save: _store.saveModel);
    choice = moved?.choice ?? choice;
    final saved = await _readKeys();
    final sites = await _readSiteKeys();
    await _listings.load();
    _listings
      ..useServers(choice.servers)
      ..useGateway(choice.gateway);
    // The chat was on it: still on the model that was typed for it.
    if (moved?.chosen case final chosen?) await _listings.setChatModel(chosen);
    await _facts.load();
    await _consent.load();
    settings = await _moveOldSkills(settings);
    // A link's options: for this visit, on top of what is kept. A link's preset is drawn on its
    // own skin, not on the default Glass, unless the person picked a skin.
    final linkPreset = chatPresetIdOf(o['preset']);
    settings = settings.update({
      'preset': ?linkPreset,
      if (linkPreset != null && !settings.overrides.containsKey('skin')) 'skin': 'default',
      'theme': ?o['theme'],
      'lang': ?o['lang'],
    });
    // A store build has no agent on a server: its start-up option is not read.
    var backend = _deps.distribution.serverMode ? o['backend'] : null;
    // A link's address is not the person's: asked about below, and never kept.
    String? linkBackend;
    if (backend != null && _deps.linked.contains('backend')) {
      linkBackend = backend;
      backend = null;
    }
    if (backend != null) choice = choice.copyWith(id: serverModelOptionId, backend: backend);
    // The words of the language kept, read before the first screen is drawn in it.
    await loadAppLanguage(settings.lang);
    if (!mounted) return;
    setState(() {
      _settings = settings;
      _choice = choice;
      _savedKeys = saved;
      _siteKeyHosts = sites;
      _loaded = true;
    });
    final mcpLoaded = _loadMcp();
    if (_deps.storageFailed) WidgetsBinding.instance.addPostFrameCallback((_) => _tellStorage());
    if (backend != null) {
      _connectServer(backend, ask: o['ask']);
    } else {
      _leaveKeyless();
      _apply();
    }
    if (o['mcp'] != null) WidgetsBinding.instance.addPostFrameCallback((_) => _openMcp());
    if (!_linkAsked) {
      _linkAsked = true;
      unawaited(_askForLink(linkBackend, mcpLoaded));
    } else {
      unawaited(mcpLoaded);
    }
    if (_deps.listOnOpen) {
      _refreshOld();
    }
    if (_updates case final updates?) {
      updates.addListener(_drawMenu);
      unawaited(updates.checkAtLaunch());
    }
    _webUpdate?.start();
  }

  /// The listings that are missing or a day old are read again (the web app's `modelsStore.load`):
  /// at the start and when the app comes back to the front, so a provider's new models appear on
  /// their own.
  void _refreshOld() {
    final now = DateTime.now().millisecondsSinceEpoch;
    for (final p in _cloudConnected) {
      if (_listings.isReading(p)) continue;
      final listing = _listings.of(p);
      if (listing == null || isStale(listing.fetchedAt, now)) {
        _readQuietly(p);
      }
    }
  }

  /// When a listing that nobody asked for could not be read, it is read again after each of these.
  static const _readAgain = [Duration(seconds: 2), Duration(seconds: 10), Duration(minutes: 1)];
  final _readTimers = <String, Timer>{};

  /// [p]'s listing read on the app's own account (a start, a restore, a new key): a failure is
  /// shown with the provider ([_unreadNote]), and one that may pass is tried again.
  void _readQuietly(String p, [int attempt = 0]) {
    _readTimers.remove(p)?.cancel();
    unawaited(
      _refresh(p).then<void>(
        (_) {},
        onError: (Object e) {
          developer.log('The models of $p were not read: $e', name: 'models');
          final passes =
              e is! ProviderError || const {'network', 'server', 'rate-limited'}.contains(e.code);
          if (!mounted || !passes || attempt >= _readAgain.length) return;
          _readTimers[p] = Timer(_readAgain[attempt], () {
            _readTimers.remove(p);
            if (!mounted || !_cloudConnected.contains(p)) return;
            if (_listings.isReading(p) || _listings.errorOf(p) == null) return;
            _readQuietly(p, attempt + 1);
          });
        },
      ),
    );
  }

  /// A connected provider whose models could not be read, and why: never read, it has nothing in
  /// the menu and answers nothing; read before and refused now, its key works no more though its
  /// models are still listed.
  Widget? _unreadNote(String p, {required String at}) {
    final error = _listings.errorOf(p);
    if (error == null || !_cloudConnected.contains(p)) return null;
    final refused = const {'unauthorized', 'forbidden', 'no-balance'}.contains(error.code);
    if (_listings.listed(p) != null && !refused) return null;
    return Gapped(
      key: ValueKey('unread-$at-$p'),
      gap: 8,
      children: [
        Note('${_nameOf(p)}: ${providerErrorText(error)}', tone: NoteTone.warn),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: AppButton(
            key: ValueKey('read-$at-$p'),
            label: tr('tiers.refresh'),
            small: true,
            onPressed: () => _readQuietly(p),
          ),
        ),
      ],
    );
  }

  /// The skills a person added before they had a store of their own (three texts in the
  /// settings): kept in the store, then taken out of the settings. One that the store refuses
  /// (its name now a built-in's, the store full) stays where it was.
  Future<DemoSettings> _moveOldSkills(DemoSettings settings) async {
    await _skills.load();
    final old = settings.customSkills;
    if (old.isEmpty) return settings;
    for (final s in old) {
      await _skills.save(SkillDraft(name: s.name, description: s.description, content: s.content));
    }
    final kept = {for (final s in _skills.skills) s.name};
    final next = settings.update({
      'customSkills': [
        for (final s in old)
          if (!kept.contains(s.name))
            {'name': s.name, 'description': s.description, 'content': s.content},
      ],
    });
    await _store.save(next);
    return next;
  }

  void _skillsChanged() {
    if (!mounted) return;
    setState(() {});
    _apply();
  }

  // ── the roles (the providers' own listings) ───────────────────────────────

  void _listingsChanged() {
    if (!mounted) return;
    setState(() {});
    _apply();
  }

  /// The providers whose models can be listed now: the app's with a key in the vault, and the
  /// gateway once connected (it may ask for none), in the start screen's order, then the
  /// person's servers.
  List<String> get _cloudConnected => [
    for (final id in listedProviders)
      if (isGatewayProvider(id)
          ? _choice.gateway != null
          : _savedKeys?.contains(_optionOf(id)?.credentialRef) ?? false)
        id,
    for (final s in _choice.servers) s.provider,
  ];

  /// [_cloudConnected] for a kind of media: a server or the gateway only when it lists a model
  /// of it.
  List<String> _connectedFor(bool Function(ModelInfo m) kind) => [
    for (final p in _cloudConnected)
      if (!isOwnEndpoint(p) || (_listings.of(p)?.models.any(kind) ?? false)) p,
  ];

  List<String> get _imageConnected => _connectedFor((m) => m.image);
  List<String> get _speechConnected => _connectedFor((m) => m.speech);

  /// The provider's own model option: its type, endpoint and key's name.
  ModelOption? _optionOf(String provider) {
    final p = _providers.where((p) => p.id == provider).firstOrNull;
    return p == null ? null : _options.where((m) => m.id == p.modelId).firstOrNull;
  }

  String _nameOf(String provider) =>
      _providers.where((p) => p.id == provider).firstOrNull?.name ?? provider;

  /// The spec of [model] on [provider]: the provider's own type, endpoint (its region's) and key.
  ProviderModelSpec? _specOn(String provider, String model) {
    final option = _optionOf(provider);
    if (option == null) return null;
    final spec = modelSpecOf(option, _choice);
    if (spec == null) return null;
    return ProviderModelSpec(
      providerType: spec.providerType,
      model: model,
      baseURL: spec.baseURL,
      credentialRef: spec.credentialRef,
      headers: spec.headers,
    );
  }

  /// Read [provider]'s listing again with its key in the vault.
  Future<void> _refresh(String provider) async {
    if (isGatewayProvider(provider)) {
      if (_choice.gateway case final gateway?) {
        await _listings.readGateway(gateway, await gatewaySecretsOf(_keys, gateway.url));
      }
      return;
    }
    if (_serverOn(provider) case final server?) {
      final secrets = await _secretsOf(server);
      await _listings.readServer(server, key: secrets.key, headers: secrets.headers);
      return;
    }
    final option = _optionOf(provider);
    final spec = option == null ? null : modelSpecOf(option, _choice);
    if (option == null || spec == null) return;
    await _listings.read(
      provider,
      keyOf: boundKeyOf(_keys, providerType: spec.providerType, baseURL: spec.baseURL),
      regions: {provider: ?_choice.regions[option.providerType]},
    );
  }

  /// [provider]'s listing read again (a test calls it: the app does once a day).
  @visibleForTesting
  Future<void> refreshModels(String provider) => _refresh(provider);

  /// The providers the chat may be on, their models in use and the one it is on (the web app's
  /// `chatting` and `operator`): every connected one whose listing is read - but a server with
  /// nothing in use that can chat is left out, unless it is the chat's own and could with all its
  /// models (it then waits for the choice: nothing else takes its place), or nothing else can
  /// chat. Null: none.
  ///
  /// Made again only when what it is made of changed: a server may list thousands of models.
  ChatLists? get _chatLists {
    final all = [
      for (final p in _cloudConnected)
        if (_listings.listed(p) != null) p,
    ];
    final m = _model;
    final made = (
      _listings.revision,
      all.join(' '),
      [for (final p in all) identityHashCode(_listings.of(p))].join(' '),
      m.listed ? _inUseId(m) : null,
      identityHashCode(_choice.servers),
      appLanguage,
    );
    if (_chatMade == made) return _chatCache;
    _chatMade = made;
    return _chatCache = _makeChatLists(all, m.listed ? _inUseId(m) : null);
  }

  Object? _chatMade;
  ChatLists? _chatCache;

  ChatLists? _makeChatLists(List<String> all, String? chosen) {
    bool can(String p, Listing? l) => l == null || tierPicksOf(p, l.models) != null;
    var connected = [
      for (final p in all)
        if (!isOwnEndpoint(p) ||
            can(p, _listings.of(p)) ||
            (p == chosen && can(p, _listings.listed(p))))
          p,
    ];
    if (connected.isEmpty) {
      connected = [
        for (final p in all)
          if (can(p, _listings.listed(p))) p,
      ];
    }
    if (connected.isEmpty) return null;
    return (
      connected: connected,
      // The models as the person tuned them (a window, the way they call tools): the roles, the
      // run's window and the helpers see them so (`tunedListings`).
      listings: tunedListings(_listings.listingsOf(connected), _listings.tunings),
      operator: connected.contains(chosen) ? chosen! : connected.first,
    );
  }

  /// What the roles screens read: null while there are no roles (no listing, or a server whose
  /// models wait to be chosen).
  RolesInput? get _rolesInput {
    final lists = _chatLists;
    if (!identical(_rolesFrom, lists)) {
      _rolesFrom = lists;
      _rolesCache = lists == null ? null : _makeRolesInput(lists);
    }
    return _rolesCache;
  }

  ChatLists? _rolesFrom;
  RolesInput? _rolesCache;

  RolesInput? _makeRolesInput(ChatLists lists) {
    final (:connected, :listings, :operator) = lists;
    final across = acrossOn(_listings.across, connected.length);
    final r = _resolve(operator, connected, listings, across: across);
    final picks = r.picks;
    if (picks == null) return null;
    return RolesInput(
      connected: connected,
      listings: listings,
      picks: picks,
      fallbacks: r.fallbacks,
      choices: _listings.choices,
      across: across,
      nameOf: _nameOf,
      single: singleRolePicks(listings, _listings.chatModel) == null ? null : _listings.chatModel,
    );
  }

  // ── the models in use (a server's) ────────────────────────────────────────

  /// Why [provider]'s models have to be chosen (`choiceProblem`); null: they need not be.
  ChoiceProblem? _choiceProblemOf(String provider) {
    final all = _listings.listed(provider);
    if (all == null || !isOwnEndpoint(provider)) return null;
    return choiceProblem(
      provider,
      all.models,
      _listings.of(provider)!.models,
      _modelUseOf(provider),
    );
  }

  /// The server the chat is on while its models have to be chosen and nothing answers.
  String? get _chatWaitsOn {
    final m = _model;
    final p = m.listed ? _inUseId(m) : null;
    return p != null && _answering?.picks == null && _choiceProblemOf(p) != null ? p : null;
  }

  void _openInUse(String provider) => _open2((name: 'inuse', provider: provider));

  /// The note of a server that waits for the choice of its models; nothing for any other.
  Widget? _chooseNote(String provider, {required String at, bool bar = false}) {
    final problem = _choiceProblemOf(provider);
    if (problem == null) return null;
    return ChooseModelsNote(
      key: ValueKey('choose-note-$at-$provider'),
      buttonKey: ValueKey('choose-$at-$provider'),
      bar: bar,
      text: choiceProblemText(
        problem,
        _nameOf(provider),
        _listings.listed(provider)!.models.length,
      ),
      onChoose: () => _openInUse(provider),
    );
  }

  /// A server's or the gateway's "Models in use" card on a Models screen; nothing for any other
  /// provider.
  Widget? _modelsInUseCard(String provider) {
    final all = _listings.listed(provider);
    if (all == null || !isOwnEndpoint(provider)) return null;
    final used = _listings.of(provider)!.models;
    return ModelsInUseCard(
      key: ValueKey('models-in-use-$provider'),
      provider: provider,
      server: _nameOf(provider),
      total: all.models.length,
      used: used.length,
      all: identical(used, all.models),
      problem: _choiceProblemOf(provider),
      onChoose: () => _openInUse(provider),
    );
  }

  /// A server's Models screens: its own card, then the note of each other server that waits.
  List<Widget> _inUseOf(String? about) => [
    if (about != null) ?_modelsInUseCard(about),
    for (final p in _ownEndpoints)
      if (p != about) ?_chooseNote(p, at: 'tiers'),
  ];

  /// The choice kept in a server's or the gateway's entry (the listing itself is not read again).
  void _setModelUse(String provider, ModelUse Function(ModelUse? stored) change) {
    final ModelChoice next;
    if (isGatewayProvider(provider)) {
      final gateway = _choice.gateway;
      if (gateway == null) return;
      next = _choice.copyWith(gateway: () => gateway.copyWith(models: change(gateway.models)));
    } else {
      final server = _serverOn(provider);
      if (server == null) return;
      next = _choice.copyWith(
        servers: [
          for (final s in _choice.servers)
            s.id == server.id ? s.copyWith(models: change(s.models)) : s,
        ],
      );
    }
    _listings
      ..useServers(next.servers)
      ..useGateway(next.gateway);
    setState(() => _choice = next);
    unawaited(_store.saveModel(_kept(next)));
    _apply();
  }

  Widget _inUseScreen(BuildContext context, String provider) {
    final connected = _ownEndpoints.contains(provider);
    final all = _listings.listed(provider);
    return AppScreen(
      key: ValueKey('inuse-screen-$provider'),
      title: tr('use.title'),
      onBack: () => unawaited(_leave()),
      onClose: () => unawaited(_leave(all: true)),
      fill: !connected || all == null
          ? null
          : ModelsInUseList(
              server: _nameOf(provider),
              listed: all.models,
              used: _listings.of(provider)!.models,
              use: _modelUseOf(provider),
              hand: _listings.handOf(provider),
              pinned: isGatewayProvider(provider),
              onChange: (change) => _setModelUse(provider, change),
            ),
      children: [if (!connected || all == null) Lead(tr('fl.rolesNoProvider'))],
    );
  }

  ({RolePicks? picks, List<RoleFallback> fallbacks}) _resolve(
    String operator,
    List<String> connected,
    List<ProviderListing> listings, {
    required bool across,
  }) {
    final r = resolveRoles(
      operator: operator,
      connected: connected,
      listings: listings,
      choices: _listings.choices,
      across: across,
    );
    return (picks: r.picks, fallbacks: r.fallbacks);
  }

  String? _inUseId(ModelOption m) {
    for (final p in _providers) {
      if (p.listed && p.modelsIn(_options).any((o) => o.id == m.id)) {
        return p.id;
      }
    }
    return null;
  }

  /// What answers in the chat (the app's `answering`): the three roles (Auto, or Auto across
  /// providers), or the ONE model chosen in the chat's menu for everything (`effectivePicks`: a
  /// chosen model that is gone falls back to Auto). Only while the chat is on a cloud provider and
  /// that provider's listing was read.
  ({RolePicks? picks, RoleModel? single})? get _answering => _answeringOn(_model);

  /// [_answering] for the chat on [m] (the chip names the model the chat is still on while the
  /// one chosen waits).
  ({RolePicks? picks, RoleModel? single})? _answeringOn(ModelOption m) {
    if (!m.listed) return null;
    final input = _rolesInput;
    if (input == null || !input.connected.contains(_inUseId(m))) return null;
    return effectivePicks(input.picks, singleRolePicks(input.listings, _listings.chatModel));
  }

  /// The roles the agent runs on (see [_answering]); null: the model chosen (your own server, a
  /// model on the device).
  RolePicks? get _roles => _answering?.picks;

  /// Who the next run sends to, as the agent is configured now: the roles' providers, the
  /// helpers' (`ask_model`), web search's, your own server, the MCP servers switched on. A model
  /// on this device sends to nobody. The consent gate asks about each one not yet allowed.
  List<Recipient> _recipients() {
    // An attached recording goes to the speech-to-text provider during the run - whatever the
    // chat runs on, a model on this device too.
    final stt = _sttChoice;
    if (_stage is OnDeviceLanguageModel) {
      return [if (stt != null) ?_recipientOf(stt.provider), if (_settings.mcp) ..._mcpRecipients()];
    }
    final m = _model;
    final providers = <String>{};
    // A provider's decision model reads the message, the plan and the results so far.
    if (_effect.decision) providers.add(_settings.decisionBy);
    // Whoever writes the summaries reads the conversation.
    if (_settings.summariser case final pick?
        when _chatLists?.connected.contains(pick.provider) ?? false) {
      providers.add(pick.provider);
    }
    final roles = _roles;
    if (roles != null) {
      for (final t in tiers) {
        providers.add(roles[t].provider);
      }
      for (final p in _helperProfiles) {
        providers.add(p.provider);
      }
    } else if (m.listed) {
      if (_inUseId(m) case final id?) providers.add(id);
    }
    if (_searchChoice case final search?) providers.add(search.provider);
    if (stt != null) providers.add(stt.provider);
    // Search by meaning: a search's query goes to the provider that makes the vectors.
    if (_semantic case SemanticOn(:final provider)) providers.add(provider);
    return [for (final p in providers) ?_recipientOf(p), if (_settings.mcp) ..._mcpRecipients()];
  }

  /// Who [provider] is to the consent gate: a provider of the app by its id, the person's server
  /// or gateway by its address.
  Recipient? _recipientOf(String provider) {
    if (isGatewayProvider(provider)) {
      final gateway = _choice.gateway;
      return gateway == null ? null : Recipient.server(gateway.url, gatewayLabel);
    }
    return switch (_serverOn(provider)) {
      final server? => Recipient.server(server.url, server.name),
      null => Recipient.provider(provider, _nameOf(provider)),
    };
  }

  List<Recipient> _mcpRecipients() => [
    for (final v in _deps.mcp.servers)
      if (v.spec.enabled) ?Recipient.mcp(v.spec.name, v.spec.url),
  ];

  /// [r] allowed: kept from before, or asked now (outside a run: a provider's voice, a recording
  /// to transcribe) and kept on a yes.
  Future<bool> _consentTo(Recipient r) async {
    if (_consent.has(r)) return true;
    if (!await _askConsent(r)) return false;
    await _consent.grant(r);
    return true;
  }

  /// Who recognises dictation now: 'provider' (recorded here, sent to the speech-to-text
  /// provider), 'platform' (the browser's or the device's own service), or null (none here, or
  /// dictation off). The setting where both are here; the one there is otherwise.
  String? get _dictationRoute {
    if (!_settings.dictation) return null;
    final provider = _deps.capture != null && (_sttChoice != null || _deviceStt != null);
    final platform = kIsWeb ? browserRecognizer() != null : _deps.recognizer != null;
    if (provider && (!platform || _settings.dictationEngine == 'provider')) return 'provider';
    return platform ? 'platform' : null;
  }

  SpeechRecognizerLike Function()? _dictateBy;

  /// The recognizer of dictation through a provider: the SAME function while the chat lives (the
  /// composer ends a dictation under way on another), reading the provider at each dictation.
  SpeechRecognizerLike Function() get _providerRecognizer => _dictateBy ??=
      createRecordingRecognizer(capture: _deps.capture!, transcribe: _transcribeDictation);

  /// A dictation to text: the provider in use asked first (once - the consent dialog), its
  /// key read from the vault at the call. A no sends nothing.
  Future<String> _transcribeDictation(
    RecordedAudio audio, {
    required String lang,
    required AbortSignal signal,
  }) async {
    // On this device: nothing is sent, nobody to ask.
    if (_deviceStt case final device?) {
      try {
        return await device.transcribe(audio.bytes, locale: _settings.lang, signal: signal);
      } on DeviceSttError catch (e) {
        throw Exception('$e');
      }
    }
    final stt = _sttChoice;
    final model = stt == null ? null : _transcriptionOf(stt.provider, stt.modelId);
    if (stt == null || model == null) throw Exception(dictationNoProvider);
    final to = _recipientOf(stt.provider)!;
    if (!await _consentTo(to)) throw Exception(dictationNotAllowed(to.name));
    if (signal.aborted) throw AbortError();
    return transcribeWith(model)(audio, lang: lang, signal: signal);
  }

  // While a conversation by voice asks: its dialogs open under the finger that pressed Start.
  bool _consentHeld = false;

  /// The consent dialog for [r] over whatever is open.
  Future<bool> _askConsent(Recipient r) async {
    final context = _navigator.currentContext;
    if (context == null || !mounted) return false;
    return askConsent(context, r, openLink: _openLink, held: _consentHeld);
  }

  /// The saved MCP servers read and connected, and the build's own added. False when what was
  /// saved could not be read (said to the person; nothing is added over it then).
  Future<bool> _loadMcp() async {
    try {
      await _deps.mcp.load();
    } catch (e, st) {
      // The type alone: a damaged record's text may be part of the message.
      developer.log(
        'The saved MCP servers could not be read: ${e.runtimeType}',
        name: 'mcp',
        stackTrace: st,
      );
      WidgetsBinding.instance.addPostFrameCallback((_) => _tellMcpUnread());
      return false;
    }
    final add = _deps.options['mcp'];
    if (add != null && add != 'open' && !_deps.linked.contains('mcp')) await _addDemo(add);
    return true;
  }

  void _tellMcpUnread() {
    if (!mounted) return;
    _messenger.currentState?.showSnackBar(
      SnackBar(content: Text(tr('fl.mcp.loadFailed')), duration: const Duration(seconds: 12)),
    );
  }

  /// The start-up option `mcp`'s address as the server `demo`, unless there is one.
  Future<void> _addDemo(String url) async {
    final mcp = _deps.mcp;
    if (mcp.server('demo') != null) return;
    final spec = McpServerSpec(name: 'demo', url: url, protocol: 'auto');
    await (mcp is AppMcpServers ? mcp.addAllowed(spec) : mcp.add(spec));
  }

  /// What a link asks for that reaches another machine, put to the person: its `backend`, then
  /// its `mcp` address.
  Future<void> _askForLink(String? backend, Future<bool> mcpLoaded) async {
    await WidgetsBinding.instance.endOfFrame;
    if (!mounted) return;
    if (backend != null) await _askLinkServer(backend);
    final add = _deps.options['mcp'];
    if (await mcpLoaded && add != null && _deps.linked.contains('mcp') && mounted) {
      await _askLinkMcp(add);
    }
  }

  /// A link's `backend`: connected to for this visit, never kept as the person's choice. An
  /// address that is not the one saved is shown and asked about first.
  Future<void> _askLinkServer(String address) async {
    final url = address.trim();
    if (serverOriginOf(url) == null) {
      setState(() => _problem = tr('fl.server.httpsOnly'));
      return;
    }
    if (url != _choice.backend.trim()) {
      final context = _navigator.currentContext;
      if (context == null) return;
      final yes = await confirmDialog(
        context,
        title: tr('fl.link.serverTitle'),
        text: tr('fl.link.serverText', {'address': url}),
        confirm: tr('key.connect'),
      );
      if (!yes || !mounted) return;
    }
    _link = (address: url, id: _choice.id, backend: _choice.backend);
    setState(() => _choice = _choice.copyWith(id: serverModelOptionId, backend: url));
    _connectServer(url, ask: _deps.options['ask']);
    unawaited(_keysChanged());
  }

  /// A link's `mcp` address: added as the server `demo`, and kept, only on the person's yes.
  Future<void> _askLinkMcp(String url) async {
    if (url == 'open' || mcpServerUrlProblem(url, McpAuthKind.none) != null) return;
    if (_deps.mcp.server('demo') != null || _deps.mcp.servers.any((s) => s.spec.url == url)) return;
    final context = _navigator.currentContext;
    if (context == null) return;
    final yes = await confirmDialog(
      context,
      title: tr('fl.link.mcpTitle'),
      text: [
        tr('fl.link.mcpText', {'address': url}),
        if (plainHttpBeyondLocal(url)) tr('fl.mcp.plainHttp', {'address': url}),
      ].join('\n\n'),
      confirm: tr('mcp.add'),
    );
    if (yes && mounted) await _addDemo(url);
  }

  /// A server on another machine over plain `http`: said, and added only on a yes.
  Future<bool> _askPlainHttp(String url) async {
    final context = _navigator.currentContext;
    if (context == null || !mounted) return false;
    return confirmDialog(
      context,
      title: tr('fl.mcp.plainHttpTitle'),
      text: tr('fl.mcp.plainHttp', {'address': url}),
      confirm: tr('mcp.add'),
    );
  }

  /// [c] as it is kept: a link's server is for this visit alone, so while the address is still
  /// the link's, what was saved before it stays.
  ModelChoice _kept(ModelChoice c) {
    final link = _link;
    if (link == null || c.backend != link.address) return c;
    return c.copyWith(backend: link.backend, id: c.id == serverModelOptionId ? link.id : c.id);
  }

  /// Which keys are in the vault, for the provider and endpoint each model names. Asked of the
  /// vault, never read: only "there is one" leaves it.
  Future<Set<String>> _readKeys() async {
    final bindings = await _keys.bindings().catchError((Object _) => <CredentialBinding>[]);
    final found = <String>{};
    for (final m in cloudModels) {
      final spec = modelSpecOf(m, _choice);
      final origin = credentialOriginOf(m.providerType!, spec?.baseURL ?? m.baseURL);
      if (bindings.any(
        (b) => b.ref == m.credentialRef && b.providerType == m.providerType && b.origin == origin,
      )) {
        found.add(m.credentialRef!);
      }
    }
    // The server's access token: there for the address typed, by its origin.
    final server = serverOriginOf(_choice.backend);
    if (server != null &&
        bindings.any(
          (b) =>
              b.ref == serverCredentialRef &&
              b.providerType == serverCredentialType &&
              b.origin == server,
        )) {
      found.add(serverCredentialRef);
    }
    return found;
  }

  Future<void> _keysChanged() async {
    final saved = await _readKeys();
    final sites = await _readSiteKeys();
    if (!mounted) return;
    setState(() {
      _savedKeys = saved;
      _siteKeyHosts = sites;
    });
    _leaveKeyless();
    // A new key under the same ref: the agent is built again with it.
    _built = '';
    _apply();
    // A provider with a key and no listing yet (a key saved in its form): its listing is read.
    for (final p in _cloudConnected) {
      if (!_listings.wasRead(p) && !_listings.isReading(p)) {
        _readQuietly(p);
      }
    }
  }

  /// The chat is on a provider whose key is gone (removed here, or missing from the vault): the
  /// next connected one answers from now on, as in the web app - and with none left the agent
  /// that still holds the old key is let go, never asked again.
  void _leaveKeyless() {
    final m = _model;
    if (m.runtime != ModelRuntime.cloud || !m.listed) return;
    final connected = _cloudConnected;
    if (connected.contains(_inUseId(m))) return;
    final next = _providers.where((p) => connected.contains(p.id)).firstOrNull;
    if (next != null) {
      _useProvider(next);
      return;
    }
    _letAgentGo();
  }

  /// The agent that is built is not to be asked again: a new one, not started, takes its place.
  void _letAgentGo() {
    final old = _controller;
    if (old is! LocalAgentController || _activeId == null) return;
    old.removeListener(_controllerChanged);
    setState(() {
      _controller = null;
      _source = null;
      _activeId = null;
      _built = '';
      _pending = false;
    });
    old.dispose();
  }

  // ── the chats being answered ──────────────────────────────────────────────

  /// The chats answered on this device now, one waiting for the person among them: the one shown
  /// and the ones left. (An agent on a server goes on without the app.)
  int get _chatsAnswering {
    final c = _controller;
    if (c is! LocalAgentController) return 0;
    return (c.value.isRunning ? 1 : 0) + c.value.chats.values.where(_goesOn).length;
  }

  static bool _goesOn(ChatActivity a) => a == ChatActivity.working || a == ChatActivity.waiting;

  /// Every chat answered on this device is stopped; the chat hears what each had answered, and
  /// saves it. (A controller's disposal does the same.) An agent on a server is not stopped: it
  /// goes on without the app. The background tasks are stopped with them.
  void _stopAllChats() {
    _turns?.stop();
    _talk?.stopTasks();
    final c = _controller;
    if (c is LocalAgentController) c.stopAll();
  }

  /// Every run of the chats on this device stopped, and waited for, the background tasks among
  /// them: nothing of theirs is written after. (A tool that does not end by itself is not waited
  /// for.)
  Future<void> _stopChats() async {
    final c = _controller;
    if (c is! LocalAgentController) return;
    final going = [
      c.value.sessionId,
      for (final e in c.value.chats.entries)
        if (_goesOn(e.value)) e.key,
    ];
    final tasks = _talk?.taskBoard.ended();
    _stopAllChats();
    await Future.wait([
      for (final id in going) c.stopSession(id),
      ?tasks,
    ]).timeout(const Duration(seconds: 10), onTimeout: () => const []);
  }

  /// Asks before the answers being written are stopped. True: go on.
  Future<bool> _askToStop(String confirm, {String? title, String? text}) async {
    final context = _navigator.currentContext;
    if (context == null || !context.mounted) return false;
    return confirmDialog(
      context,
      title: title ?? tr('fl.stop.title'),
      text: text ?? tr('fl.stop.text'),
      confirm: confirm,
      danger: true,
    );
  }

  /// A chat is answered on this device, or a background task goes.
  bool get _working => _chatsAnswering > 0 || _tasksGo;

  /// [text] of a dialog that stops the answers, saying so while one is being written.
  String _andStops(String text) => _working ? '$text ${tr('fl.stop.also')}' : text;

  /// Before a restore writes: asks while a chat is answered; then every chat is saved with what
  /// it has, nothing of them is written any more, and every run is stopped. Returns what takes the
  /// saves back, for a restore that wrote nothing; null when the person said no.
  Future<void Function()?> _holdChats() async {
    if (_working && !await _askToStop(tr('bk.restoreNow'))) return null;
    await _chatActions.save();
    final back = _chatActions.freeze();
    await _stopChats();
    return back;
  }

  /// A quit the system asks about (the window closed, the app's Quit): the person is asked while
  /// something would be lost, and what the chats hold is saved before the app goes.
  Future<AppExitResponse> _quitAsked() async {
    // Already asking: that dialog's answer decides.
    if (_askingToQuit) return AppExitResponse.cancel;
    if (mounted && _loaded && _wouldLoseSomething()) {
      _askingToQuit = true;
      try {
        final go = await _askToStop(
          tr('fl.storage.quit'),
          title: tr('fl.quit.title'),
          text: tr('fl.quit.text'),
        );
        if (!go) return AppExitResponse.cancel;
      } finally {
        _askingToQuit = false;
      }
    }
    await _endAndSave();
    return AppExitResponse.exit;
  }

  /// The app is left: what answers is stopped, and every chat is written with what it has.
  Future<void> _endAndSave() async {
    _stopAllChats();
    await _chatActions.save();
  }

  bool _askingToQuit = false;

  /// "Delete everything" is under way.
  bool _erasing = false;

  /// The system's Back: a screen up; from the chat, out of the app - asked while a chat is
  /// answered, since leaving ends it.
  Future<void> _back() async {
    if (_erasing) return;
    if (_stack.isNotEmpty) return _leave();
    if (await _askToStop(tr('fl.storage.quit'), title: tr('fl.leave.title'))) {
      await _endAndSave();
      await SystemNavigator.pop();
    }
  }

  void _embeddingModelChanged() {
    if (!mounted || !_loaded) return;
    setState(_settleSemantic);
  }

  /// The system's ask for a solid look changed (`app/solid.dart`): only the look is drawn again.
  void _lookChanged() {
    if (mounted) setState(() {});
  }

  void _changed() {
    if (!mounted) return;
    // A model loaded from its Connect screen: the chat goes to it (as a saved key does).
    final top = _stack.lastOrNull;
    if (top != null && top.name == 'connect') {
      final p = _providers.where((p) => p.id == top.provider).firstOrNull;
      if (p != null && p.kind == ProviderKind.device && _isConnected(p)) {
        _connectedFrom(p);
        return;
      }
    }
    setState(() {});
    _apply();
  }

  // ── the agent ─────────────────────────────────────────────────────────────

  SettingsEffect get _effect => effectOf(
    _settings,
    _model,
    _savedKeys ?? const {},
    modelWindow: _model.runtime == ModelRuntime.device ? _loader?.contextWindow : null,
    deviceDecisions: _deps.decisionModel?.status.ready ?? false,
    decisionConnected: _decisionModelOf(_settings.decisionBy) != null,
  );

  /// The decision model of [provider] here: its Decisions API's, or the model chosen of one of the
  /// person's servers' listing. Null: not connected, or it offers none.
  String? _decisionModelOf(String provider) {
    if (!_cloudConnected.contains(provider)) return null;
    if (decisionModels[provider] case final model?) return model;
    if (!isServerProvider(provider)) return null;
    final chosen = _settings.decisionModel;
    final listed = _listings.of(provider)?.models ?? const <ModelInfo>[];
    return listed.any((m) => m.id == chosen && canDecide(m)) ? chosen : null;
  }

  /// The chosen provider's decision model, asked only where the person allowed that provider to
  /// receive their text (`_recipients` asks before a run). Null: none connected.
  DecisionModel? _providerDecisions() {
    final provider = _settings.decisionBy;
    final model = _decisionModelOf(provider);
    final to = model == null ? null : _recipientOf(provider);
    if (model == null || to == null) return null;
    return ProviderDecisions(
      name: '$provider:$model',
      allowed: () => _consent.has(to),
      build: () => _buildDecisions(provider, model),
    );
  }

  /// The core's decision model of [provider], with its key as the vault holds it now.
  Future<DecisionModel> _buildDecisions(String provider, String model) async {
    final spec = _specOn(provider, model);
    if (spec == null) throw StateError('decisionModel: the provider is not connected');
    if (_serverOn(provider) != null) {
      // The person's own server: its key and headers are added at the call (`ServerCalls`).
      return (await resolveDecisionModel(
        DecisionModelSpec(
          providerType: 'openai-compatible',
          model: model,
          baseURL: spec.baseURL,
          headers: spec.headers,
          allowPrivateNetwork: true,
          httpClient: _decisionClient,
        ),
      ))!;
    }
    final ref = spec.credentialRef!;
    final key = await _keys.keyFor(ref, providerType: spec.providerType, baseURL: spec.baseURL);
    if (key == null) throw StateError('decisionModel: the provider is not connected');
    return (await resolveDecisionModel(
      DecisionModelSpec(
        providerType: provider,
        model: model,
        credentialRef: ref,
        // OpenRouter's Decisions API is on another path of its host than its chat models.
        baseURL: spec.baseURL?.replaceFirst(RegExp(r'/api/v1/?$'), '/api/alpha'),
        headers: spec.headers,
        httpClient: _decisionClient,
      ),
      MapCredentialStore({ref: key}),
    ))!;
  }

  late final http.Client _decisionClient = _serverCalls(_deps.modelClient ?? http.Client());

  /// Who answers the decisions, chosen in Settings. A provider receives what it is asked about, so
  /// it is allowed first - a no changes nothing. A server's model is one of its listing.
  Future<void> _chooseDecisions(String by) async {
    if (by != 'device') {
      final to = _recipientOf(by);
      if (to == null || !await _consentTo(to) || !mounted) return;
    }
    var model = '';
    if (isServerProvider(by)) {
      final listed = [for (final o in _serverDecisionModels(by)) o.value];
      model = listed.contains(_settings.decisionModel)
          ? _settings.decisionModel
          : listed.firstOrNull ?? '';
    }
    _update({'decisionBy': by, 'decisionModel': model});
  }

  /// A server's models that can answer the decisions.
  List<SelectOption<String>> _serverDecisionModels(String provider) => !isServerProvider(provider)
      ? const []
      : [
          for (final m in _listings.of(provider)?.models ?? const <ModelInfo>[])
            if (canDecide(m)) SelectOption(m.id, m.label),
        ];

  /// The model as the core takes it - or null while there is nothing to talk to (no key yet, no
  /// model loaded, no address).
  StageInput? get _stage {
    final m = _model;
    switch (m.runtime) {
      case ModelRuntime.server:
        return null;
      case ModelRuntime.device:
        return _loader?.model;
      case ModelRuntime.cloud:
        // A provider - the app's or one of the person's servers - runs on its listing's models:
        // none until it is read.
        final roles = _roles;
        return roles == null ? null : _specOn(roles.medium.provider, roles.medium.model.id);
    }
  }

  bool get _ready => _model.runtime == ModelRuntime.server ? _source != null : _stage != null;

  /// The model the chat is on while the chosen one is not ready yet (null: they are the same).
  ModelOption? get _stillOn {
    final id = _activeId;
    if (id == null || id == _choice.id || _ready || _controller is! LocalAgentController) {
      return null;
    }
    return _options.where((m) => m.id == id).firstOrNull;
  }

  AgentConfig _configFor(StageInput stage) {
    final onDevice = stage is OnDeviceLanguageModel;
    final config = configOf(
      base: AgentConfig(
        model: stage,
        credentials: _keys,
        memory: _memory,
        httpClient: _modelClient,
        // The workspace's tools: the agent reads what was attached and writes reports, pages
        // and data the person opens from the chat. Files off (Settings → Tools):
        // none of them, nor a tool on a file of it (`sql_load_file`, `search_files`).
        tools: withWorkspace({
          ...createFileTools(_files),
          // The assistant's notes, with memory on (the app's `remember_fact` / `forget_fact`).
          if (_settings.learning) ...createMemoryTools(_facts),
          // SQL tables, unless switched off in Settings → Tools.
          if (_settings.runSql) ..._sql.tools,
          // Search my files and chats (read-only, on this device; the chat this run is in left out).
          if (_settings.localSearch)
            ...createLocalSearchTools(_searchIndex, chatOf: () => _runs.current?.chat),
        }, on: _settings.workspace),
      ),
      settings: _settings,
      effect: _effect,
      choice: _choice,
      notebook: _notebook,
      onDevice: onDevice,
      userSkills: _skills.skills,
      deviceDecisionModel: _deps.decisionModel?.decisionModel(),
      onAllowHost: _allowSite,
      summariser: onDevice ? null : _summariserModel(),
      providerDecisions: onDevice ? null : _providerDecisions(),
      siteHeaders: [
        for (final site in _sitesInUse)
          siteHeadersOf(
            site,
            settings: () => (egress: _settings.egress, sites: _settings.siteKeys),
            vault: _deps.vault,
          ),
      ],
    );
    // The classifier asked from now on: loaded at once, so the first question finds it ready.
    if (config.decision != null) _deps.decisionModel?.warm();
    if (!_settings.localSearch) unawaited(_searchIndex.clear());
    final noted = _settings.learning ? _withMemory(config) : config;
    // The window the run is held to, known before its instructions are written: a small one gets
    // the short ones (`forWindow`).
    final roles = _roles;
    final compact = isSmallWindow(_windowOf(config, onDevice ? null : roles));
    // The app's order: "How you compute" (only while the tools are there), the pictures (what
    // generate_image is, the drawing, the rules of Settings → Images), the line about searching
    // the files and chats, then the notes.
    final searched = _withImages(_withLocalSearch(compact ? noted : _withSiteQuestion(noted)));
    final compute = computeInstruction(
      runJs: _settings.runJs,
      runSql: _settings.runSql,
      files: _settings.workspace,
      compact: compact,
    );
    final memory = _withFiles(
      _withSandbox(
        compute.isEmpty
            ? searched
            : searched.copyWith(systemPrompt: [compute, ?searched.systemPrompt].join('\n')),
      ),
    );
    // A model of the person's server answering alone calls tools as its form says.
    final single = !onDevice && _model.server?.nativeTools == false
        ? memory.copyWith(toolMode: 'prompted')
        : memory;
    final picked = roles == null || onDevice ? single : _withHelpers(_withRoles(memory, roles));
    final withRoles = onDevice
        ? picked
        : ownServerConfig(picked, picks: roles, server: _model.server != null);
    final withMcp = _settings.mcp ? _withoutBlocked(_deps.mcp.applyTo(withRoles)) : withRoles;
    final full = forWindow(onDevice ? withMcp : _withSearch(withMcp));
    // The assistant changes the app's settings, each change asked (`self_settings.dart`); the
    // core keeps these tools from helpers.
    return _lastConfig = _settings.selfSettings
        ? full.copyWith(tools: {...?full.tools, ..._host.tools})
        : full;
  }

  /// What fitting the open chat to the run's window takes; null: nothing here to fit.
  FitRequest? _fitRequest() {
    final c = _controller;
    final config = _lastConfig;
    if (c is! LocalAgentController || config == null || c.value.sessionId.isEmpty) return null;
    final roles = _roles;
    if (_fitRoles case final was? when was.smart.key != roles?.smart.key) _fitBefore = was;
    _fitRoles = roles;
    final window = !_settings.autoCompact
        ? null
        : _settings.contextWindowTokens > 0
        ? _settings.contextWindowTokens
        : switch (_stage) {
            final OnDeviceLanguageModel model => model.contextWindowTokens,
            _ => knownRunWindow(roles),
          };
    final overhead = overheadTokens(config.systemPrompt ?? '');
    final lists = _chatLists;
    // Who may write the summary: a model of a known window whose provider the person allowed to
    // receive their text.
    Summariser? may(String provider, String id) {
      final to = _recipientOf(provider);
      if (to == null || !_consent.has(to)) return null;
      final info = _listings.of(provider)?.models.where((m) => m.id == id).firstOrNull;
      final window = info == null ? null : knownWindow(info);
      if (window == null) return null;
      return (
        label: info!.label,
        window: window,
        model: () async {
          final spec = _specOn(provider, id);
          if (spec == null) return null;
          return isGatewayProvider(provider)
              ? _gatewayModel(spec, byHand: true, role: 'smart')
              : await _modelOf(spec);
        },
      );
    }

    Summariser? largest(String provider) {
      final models = eligibleModels(
        provider,
        _listings.of(provider)?.models ?? const [],
      ).where((m) => !m.gone && knownWindow(m) != null);
      if (models.isEmpty) return null;
      final best = models.reduce((a, b) => knownWindow(b)! > knownWindow(a)! ? b : a);
      return may(provider, best.id);
    }

    final before = _fitBefore?.smart;
    final chosen = _settings.summariser;
    return (
      sessionId: c.value.sessionId,
      window: window,
      overhead: overhead,
      ratio: window == null
          ? defaultCompactionThresholdRatio
          : thresholdShare(
              config.copyWith(thinking: thinkingRunLevelOf(_thinkingLevel)),
              window,
              overhead,
            ),
      model: roles?.smart.model.label ?? _model.label,
      onDevice: _model.runtime == ModelRuntime.device,
      previous: before == null ? null : may(before.provider, before.model.id),
      others: [for (final p in lists?.connected ?? const <String>[]) ?largest(p)],
      chosen: chosen == null ? null : may(chosen.provider, chosen.id),
    );
  }

  Future<void> _prepareFit() {
    final request = _fitRequest();
    return request == null ? Future.value() : _fit.prepare(request);
  }

  /// The open chat fitted once nothing answers in it (a switch of the models, a chat opened, a
  /// run ended).
  void _fitSoon() => scheduleMicrotask(() {
    if (mounted && !(_controller?.value.isRunning ?? true)) unawaited(_prepareFit());
  });

  void _fitChanged() {
    if (mounted) setState(() {});
  }

  /// The words "too small for this chat" for a model whose window cannot hold the open one.
  bool _tooSmall(String provider, String id) {
    final info = _listings.of(provider)?.models.where((m) => m.id == id).firstOrNull;
    final window = info == null ? null : knownWindow(info);
    final config = _lastConfig;
    if (window == null || _fit.size <= 0 || config == null) return false;
    final overhead = overheadTokens(config.systemPrompt ?? '');
    return !historyFits(_fit.size, window, overhead, thresholdShare(config, window, overhead));
  }

  /// The app as the declaration reads and changes it (`self_settings.dart`).
  late final _SelfControls _self = _SelfControls(this);

  HostSettings? _hostMade;
  String? _hostKey;

  /// The tools and the card's rows: made again when the language, the skills or the tools
  /// switched off change. Kept while the switch is off, for the lines of earlier changes.
  HostSettings get _host {
    final key = '$appLanguage|${_skills.rev}|${_settings.selfSettingsOff.join(',')}';
    if (key != _hostKey) {
      _hostKey = key;
      _hostMade = createHostSettings(selfDeclaration(_self), off: _settings.selfSettingsOff);
    }
    return _hostMade!;
  }

  /// An address the add-server form is to open with (the `connect_mcp_server` action's).
  McpPrefill? _mcpPrefill;

  /// The provider and model that search (null: web search is off, or nothing connected can).
  SearchChoice? get _searchChoice {
    final provider = resolveSearchProvider(
      enabled: _settings.webSearch,
      chosen: _settings.searchProvider.isEmpty ? null : _settings.searchProvider,
      operator: _ownProvider,
      connected: _cloudConnected,
    );
    if (provider == null) return null;
    final model = _settings.searchModel.isEmpty ? null : _settings.searchModel;
    final pick = pickSearchModel(provider, _listings.of(provider)?.models ?? const [], model);
    if (pick == null) return null;
    return SearchChoice(provider: provider, label: _nameOf(provider), modelId: pick.model.id);
  }

  /// Web search on: the core's `web_search` through the chosen provider's own search, with its
  /// own key - read from the vault bound to that provider and its endpoint, at each call.
  AgentConfig _withSearch(AgentConfig config) {
    final choice = _searchChoice;
    if (choice == null) return config;
    final spec = _specOn(choice.provider, choice.modelId);
    final credentialRef = spec?.credentialRef;
    if (spec == null || credentialRef == null) return config;
    Future<String?> key() =>
        _keys.keyFor(credentialRef, providerType: spec.providerType, baseURL: spec.baseURL);
    final search = searchConfigOf(
      choice,
      SearchDeps(key: key, baseUrl: spec.baseURL, report: _searchFailed),
    );
    if (search == null) return config;
    return withWebSearch(
      config,
      search,
      // Google's own search reads its key by name from the run's credentials: the stages' keys
      // as the controller scopes them, and Google's - bound to Google's endpoint - for it.
      choice.provider == 'google'
          ? SearchKeyStore(_keys.scopedTo(config), key)
          : config.credentials,
    );
  }

  String _searchKey() {
    final s = _searchChoice;
    return s == null ? 'off' : '${s.provider}/${s.modelId}';
  }

  /// A search that did not run: under the answer of the run that made it, with the way to its
  /// settings.
  void _searchFailed(SearchFailure failure) {
    final run = _runs.current?.id;
    if (!mounted || run == null) return;
    setState(() => (_searchFailures[run] ??= []).add(failure));
  }

  /// A picture a provider did not make: under the answer of the run that asked for it.
  void _imageRefused(String reason) {
    final run = _runs.current?.id;
    if (!mounted || run == null) return;
    setState(() => (_imageRefusals[run] ??= {}).add(reason));
  }

  /// The connected provider a model call goes to, by the origin of its endpoint (its region's).
  String? _providerOfUrl(Uri url) {
    for (final p in _cloudConnected) {
      // A server and the gateway are told by their models' marks (`servers/server_calls.dart`),
      // not by their addresses; the gateway's refusals are its models' own (`GatewayModel`).
      if (isOwnEndpoint(p)) continue;
      final option = _optionOf(p);
      final spec = option == null ? null : modelSpecOf(option, _choice);
      if (spec == null) continue;
      if (credentialOriginOf(spec.providerType, spec.baseURL) == url.origin) return p;
    }
    return null;
  }

  /// A run ended: what was opened for it goes with it, and the models its key could not use go
  /// under its answer, named with their roles. What the runs share waits until none goes.
  void _runEnded(AppRun run) {
    if (!mounted) return;
    // Its SQL databases, as the app's.
    closeDatabasesOf(_sql, run, idle: _runs.idle);
    if (run.id case final id? when run.unavailable.isNotEmpty) {
      final models = describeUnavailable(run.unavailable, _roles, _helperProfiles, run.refused);
      setState(() => _unavailable[id] = models);
    }
    // After it is said with the roles the run had: Auto picks past what is gone.
    if (_runs.idle && _goneNow.isNotEmpty) {
      unawaited(_listings.markGone(gatewayProvider, {..._goneNow}));
      _goneNow.clear();
    }
  }

  /// Memory on: the notes as the last part of the instruction (data, framed - `memoryInstruction`)
  /// and the two note tools without a consent card (the chat's card shows each with Undo).
  /// Run JavaScript on: the core's sandbox (`run_js`) with the app's limits, its guest bound to the
  /// workspace through the file tools (fs.readFile / fs.writeFile pass the consent gate as fs_read
  /// / fs_write do). Off: no sandbox at all, and `run_js` excluded as a second lock (the app's
  /// `excludedFor`).
  AgentConfig _withSandbox(AgentConfig config) => _settings.runJs
      ? config.copyWith(
          sandbox: SandboxConfig(
            worker: jsWorker(),
            timeoutMs: sandboxTimeoutMs,
            memoryLimitBytes: sandboxMemoryLimitBytes,
            maxOutputChars: sandboxMaxOutputChars,
            maxCodeChars: sandboxMaxCodeChars,
          ),
        )
      : config.copyWith(excludedTools: {...?config.excludedTools, runJsTool}.toList());

  /// Files off: what the core would mount itself of the workspace excluded as a second lock (the
  /// app's `excludedFor`: its own `transcribe_audio` over the workspace's audio files).
  AgentConfig _withFiles(AgentConfig config) => _settings.workspace
      ? config
      : config.copyWith(excludedTools: {...?config.excludedTools, ...workspaceExcluded}.toList());

  /// The image model in use (null: pictures are off, nothing connected makes them, or the key
  /// lists no image model yet).
  ImageChoice? get _imageChoice {
    // Set to this device: its model while it is whole here - never a provider instead.
    final device = _devicePictures;
    if (device != null) {
      return !device.status.ready
          ? null
          : (
              provider: deviceImageProvider,
              modelId: device.model.id,
              label: device.model.label,
              references: false,
            );
    }
    final provider = resolveImageProvider(
      enabled: _settings.imageGeneration,
      chosen: _settings.imageProvider.isEmpty ? null : _settings.imageProvider,
      operator: _ownProvider,
      connected: _imageConnected,
    );
    if (provider == null) return null;
    final model = _settings.imageModel.isEmpty ? null : _settings.imageModel;
    final pick = pickImageModel(provider, _listings.of(provider)?.models ?? const [], model);
    if (pick == null) return null;
    return (
      provider: provider,
      modelId: pick.model.id,
      label: pick.model.label,
      references: imagesTakeReferences(provider, pick.model),
    );
  }

  /// The model of pictures on this device, while Images is set to it (whether or not it is here).
  DevicePicturesController? get _devicePictures {
    final device = _deps.pictureModel;
    return device != null &&
            _settings.imageGeneration &&
            _settings.imageProvider == deviceImageProvider
        ? device.of(_settings.deviceImageModel)
        : null;
  }

  /// The image models' client: not the chat's watched one - a refused picture (a content policy's
  /// 400) is not a model the key cannot use.
  late final http.Client _imageClient = _serverCalls(_deps.modelClient ?? http.Client());

  /// The gateway's picture, speech or speech-to-text model (its Workers AI route): [make] given
  /// the gateway's address and its headers, read from the vault at each call. Null without a
  /// gateway, or for an id the route does not take.
  T? _gatewayMedia<T>(T Function(String root, GatewayHeadersReader headers) make) {
    final gateway = _choice.gateway;
    if (gateway == null) return null;
    try {
      return make(
        gatewayRootUrl(gateway.url),
        () async => gatewayHeadersOf(await gatewaySecretsOf(_keys, gateway.url)),
      );
    } on ProviderError {
      return null;
    }
  }

  SpeechModel? _gatewaySpeech(String modelId, http.Client client) => _gatewayMedia(
    (root, headers) =>
        GatewaySpeechModel(modelId: modelId, root: root, readHeaders: headers, client: client),
  );

  /// The speech-to-text model: a model the provider refuses hands the recording to the next of
  /// its list (`servedTranscriptionModel`).
  TranscriptionModel? _transcriptionOf(String provider, String modelId) => servedTranscriptionModel(
    provider,
    modelId,
    (id, client) {
      if (isGatewayProvider(provider)) {
        return _gatewayMedia(
          (root, headers) => GatewayTranscriptionModel(
            modelId: id,
            root: root,
            readHeaders: headers,
            client: client,
          ),
        );
      }
      final spec = _specOn(provider, id);
      return spec == null ? null : transcriptionModelOf(spec, _keys, client: client);
    },
    client: _imageClient,
    models: _voiceModels,
  );

  /// What a voice call asks of the lists. What it was refused is left out once nothing is being
  /// read (`_aloud`), and the list is read again.
  late final VoiceModels _voiceModels = (
    others: (kind, provider) => [
      for (final m in rankedVoiceModels(kind, provider, _listings.forVoice(provider) ?? const []))
        m.id,
    ],
    refused: (provider, ids) => _aloud.later(() {
      if (!mounted) return;
      _listings.refuseVoice(provider, ids);
      _readQuietly(provider);
    }),
  );
  final _aloud = ReadingQueue();

  /// Pictures: the lines about generate_image and drawing an SVG always (the app's files
  /// section), and with an image model the core's `generate_image` (`config.media`) - that
  /// provider's model, its key read from the vault bound to it at each call, at most four
  /// pictures a run, into the workspace's /media - with the rules of the setting.
  AgentConfig _withImages(AgentConfig config) {
    var image = _imageChoice;
    final onDevice = image?.provider == deviceImageProvider;
    final spec = image == null || onDevice ? null : _specOn(image.provider, image.modelId);
    Object? model;
    if (onDevice) {
      model = _devicePictures!.imageModel();
    } else if (image != null && isGatewayProvider(image.provider)) {
      final modelId = image.modelId;
      model = _gatewayMedia(
        (root, headers) => GatewayImageModel(
          modelId: modelId,
          root: root,
          readHeaders: headers,
          client: _imageClient,
        ),
      );
    } else if (spec != null) {
      try {
        model = buildMediaModelFromSpec(
          spec,
          'image',
          ImageKeyStore(_keys, spec),
          httpClient: _imageClient,
        );
      } on ArgumentError {
        model = null;
      }
    }
    if (model == null) image = null;
    // A provider's refusal is said under the answer; this device's model says its own.
    if (model is ImageModel && !onDevice) {
      model = WatchedImageModel(
        model,
        ownServer: isServerProvider(image!.provider),
        onRefused: _imageRefused,
      );
    }
    // Attached audio is transcribed by the speech-to-text model first
    // (`media.transcriptionModel`), its key read from the vault bound to its provider at each call.
    final stt = _sttChoice;
    final deviceStt = _deviceStt;
    final transcription = deviceStt != null
        ? deviceStt.transcriptionModel(() => _settings.lang)
        : stt == null
        ? null
        : _transcriptionOf(stt.provider, stt.modelId);
    final lines = imagesInstruction(
      choice: _settings.pictures,
      image: image,
      runJs: _settings.runJs,
      files: _settings.workspace,
      asks: _settings.askUser,
    );
    final head = config.systemPrompt;
    return config.copyWith(
      systemPrompt: head == null || head.isEmpty ? lines : '$lines\n\n$head',
      media: model == null && transcription == null
          ? config.media
          : MediaConfig(
              imageModel: model,
              // The person's pictures are files of the workspace: none with Files off.
              imageInputs: _settings.workspace ? image?.references : false,
              transcriptionModel: transcription,
              maxCalls: maxImagesPerRun,
              // A picture on this device takes minutes: its own bound comes first.
              timeoutMs: onDevice ? deviceImageTimeoutMs : null,
              files: _files,
            ),
    );
  }

  String _imageKey() {
    final i = _imageChoice;
    return i == null ? 'off' : '${i.provider}/${i.modelId}/${_settings.pictures}';
  }

  /// The speech-to-text model in use (null: nothing connected transcribes, or the key lists no
  /// such model yet).
  VoiceChoice? get _sttChoice {
    // Set to this device: no provider, whatever is connected (never one instead).
    if (_deviceStt != null) return null;
    final provider = resolveVoiceProvider(
      kind: 'transcription',
      chosen: _settings.sttProvider.isEmpty ? null : _settings.sttProvider,
      operator: _ownProvider,
      connected: _cloudConnected,
      listed: _listings.forVoice,
    );
    if (provider == null) return null;
    final model = _settings.sttModel.isEmpty ? null : _settings.sttModel;
    final pick = pickVoiceModel(
      'transcription',
      provider,
      _listings.forVoice(provider) ?? const [],
      model,
    );
    if (pick == null) return null;
    return (provider: provider, modelId: pick.model.id, label: pick.model.label, voice: '');
  }

  /// The provider's voice that reads (null: the device's voices are chosen, or nothing connected
  /// reads, or the key lists no speech model yet).
  VoiceChoice? get _ttsChoice {
    if (_settings.readAloudEngine != 'provider') return null;
    final provider = resolveVoiceProvider(
      kind: 'speech',
      chosen: _settings.ttsProvider.isEmpty ? null : _settings.ttsProvider,
      operator: _ownProvider,
      connected: _speechConnected,
      listed: _listings.forVoice,
    );
    if (provider == null) return null;
    final model = _settings.ttsModel.isEmpty ? null : _settings.ttsModel;
    final pick = pickVoiceModel(
      'speech',
      provider,
      _listings.forVoice(provider) ?? const [],
      model,
    );
    if (pick == null) return null;
    return (
      provider: provider,
      modelId: pick.model.id,
      label: pick.model.label,
      voice: providerVoice(provider, _settings.ttsVoice.isEmpty ? null : _settings.ttsVoice),
    );
  }

  /// Speech to text's model on this device, while Voice is set to it (whether or not it is here:
  /// chosen and gone, there is no speech to text until it is downloaded again).
  DeviceSpeechController? get _deviceStt {
    final models = _deps.speechModels;
    if (models == null || _settings.sttEngine != 'device') return null;
    return models.of(_settings.deviceSttModel);
  }

  String _sttKey() {
    if (_deviceStt case final device?) return 'device/${device.model.id}';
    final t = _sttChoice;
    return t == null ? 'off' : '${t.provider}/${t.modelId}';
  }

  /// What reads the answers aloud: the device's voices (the default), the provider's voice chosen
  /// or a voice model on this device - one speaker while nothing about it changes, so a reading
  /// under way goes on. With no provider voice to be had, the device's.
  ReadAloudOptions? _readAloud() {
    if (!_settings.readAloud) return null;
    final tts = _ttsChoice;
    final player = _deps.audioPlayer;
    final spec = tts == null || player == null ? null : _specOn(tts.provider, tts.modelId);
    final engine = _deps.speechEngine;
    final reader = _readModel;
    final String key;
    SpeakText Function() make;
    SpeakText deviceSpeaker() => createDeviceSpeaker(
      engine!,
      voice: _settings.deviceVoice.isEmpty ? null : _settings.deviceVoice,
    );
    final to = tts == null ? null : _recipientOf(tts.provider);
    _voiceless = _settings.readAloudEngine != 'provider' || player == null
        ? null
        : voicelessProvider(
            _settings.ttsProvider.isEmpty ? _ownProvider : _settings.ttsProvider,
            _cloudConnected,
            _listings.forVoice,
          );
    if (tts != null && spec != null && to != null) {
      key =
          'provider:${tts.provider}/${tts.modelId}/${tts.voice}/${spec.baseURL}'
          '/${_settings.deviceVoice}';
      final synthesize = synthesizeWith(
        tts,
        spec,
        _keys,
        client: _imageClient,
        build: isGatewayProvider(tts.provider) ? _gatewaySpeech : null,
        models: _voiceModels,
      );
      make = () {
        final cloud = createAudioSpeaker(
          // The answer's text goes to the provider only once the person allowed it (the consent
          // gate's question, kept as every other one); a "no" sends nothing.
          synthesize: (text, {lang, required signal}) async {
            if (!await _consentTo(to)) throw SpeechFailure(readNotAllowed(to.name));
            return synthesize(text, lang: lang, signal: signal);
          },
          player: player!,
        );
        // No speech model of it takes the text: the device's voice reads.
        return engine == null
            ? cloud
            : withVoiceFallback(cloud, deviceSpeaker(), () => _sayReplaced(tts.provider));
      };
    } else if (reader != null && player != null) {
      // A voice model on this device: nothing is sent; a language it does not have is read by
      // the device's voices, said once.
      final voice = reader.model.voiceOf(_settings.readModelVoice);
      key = 'model:${reader.model.id}/$voice/${_settings.deviceVoice}';
      make = () {
        final own = createAudioSpeaker(
          synthesize: reader.synthesize(voice, locale: _settings.lang),
          player: player,
        );
        return byModelLanguage(
          reader.model,
          own,
          engine == null ? own : deviceSpeaker(),
          _settings.lang,
          () {
            if (mounted && _readOther == null) setState(() => _readOther = reader.model.label);
          },
        );
      };
    } else if (engine != null) {
      // The device's voices - also while the model chosen is not on this device, or no provider
      // has a voice.
      key = 'device:${_settings.deviceVoice}';
      make = deviceSpeaker;
    } else {
      return null;
    }
    if (_speakKey != key) {
      _speakKey = key;
      final speak = make();
      _speak = _aloud.track((text, {lang, required onState}) {
        if (_voiceless case final provider?) _sayReplaced(provider);
        return speak(text, lang: lang, onState: onState);
      });
    }
    return ReadAloudOptions(speak: _speak!, lang: _settings.lang);
  }

  /// The provider chosen to read by while its list has no speech model (`_readAloud`).
  String? _voiceless;

  /// An answer read by another voice because [provider] has none now: said above the composer
  /// until dismissed (the app's `read-replaced`).
  String? _readReplaced;
  void _sayReplaced(String provider) {
    if (mounted) setState(() => _readReplaced = _nameOf(provider));
  }

  /// Reading aloud's model on this device, while Read by is set to it and it is here (chosen and
  /// gone, Settings says so; the answers are not read until it is downloaded again).
  DeviceTtsController? get _readModel {
    final models = _deps.voiceModels;
    if (models == null || _settings.readAloudEngine != 'model') return null;
    final c = models.of(_settings.readModel);
    return c.status.ready ? c : null;
  }

  /// A piece read by the device's voices because the model on this device does not speak its
  /// language: the model's name, said above the composer until dismissed (the app's
  /// `read-other-language`).
  String? _readOther;

  String? _speakKey;
  SpeakText? _speak;

  /// The device's voices, read once for Settings → Voice.
  Future<List<SpeechVoice>>? _deviceVoices;

  /// With a list of sites to read: the instruction says that another one can be asked for.
  AgentConfig _withSiteQuestion(AgentConfig config) {
    if (!_settings.egress || _settings.egressHosts.isEmpty) return config;
    final head = config.systemPrompt;
    return config.copyWith(
      systemPrompt: head == null || head.isEmpty ? siteAskLine : '$siteAskLine\n\n$head',
    );
  }

  /// The hosts that have their values in the vault (a site restored without its key has none).
  Set<String> _siteKeyHosts = const {};

  /// The sites whose headers an agent is given: reading on, the values here.
  List<SiteKeyRecord> get _sitesInUse => _settings.egress
      ? [
          for (final k in _settings.siteKeys)
            if (_siteKeyHosts.contains(k.host)) k,
        ]
      : const [];

  Future<Set<String>> _readSiteKeys() =>
      siteKeyHosts(_deps.vault).catchError((Object _) => <String>{});

  /// A site the person set up: its values first, so that the settings never name a key that is
  /// not there, then what of it is not secret. A run that goes on keeps its agent.
  Future<void> _saveSite(SiteKeyRecord record, Map<String, String> values) async {
    await setSiteHeaders(_deps.vault, record.host, values);
    if (!mounted) return;
    final now = _settings.siteKeys;
    final there = now.any((k) => k.host == record.host);
    _siteKeyHosts = {..._siteKeyHosts, record.host};
    _update({
      'siteKeys': [
        for (final k in now) (k.host == record.host ? record : k).toJson(),
        if (!there) record.toJson(),
      ],
    });
  }

  /// A site's access taken away: the record first - from then on nothing is sent, also by a run
  /// that goes on -, then the values.
  Future<void> _removeSite(String host) async {
    _siteKeyHosts = {..._siteKeyHosts}..remove(host);
    _update({
      'siteKeys': [
        for (final k in _settings.siteKeys)
          if (k.host != host) k.toJson(),
      ],
    });
    await deleteSiteHeaders(_deps.vault, host);
  }

  /// The hosts "Always" saved in this app's life: see [_takenBack].
  final _allowedHere = <String>{};

  /// Those of them the person has taken off the list since: the agent that was told to read them
  /// is made again, also where the list is back to the one it was built with.
  String get _takenBack {
    final listed = _settings.egressHosts;
    if (listed.isEmpty) return '';
    return [
      for (final host in _allowedHere)
        if (!listed.contains(host)) host,
    ].join(',');
  }

  /// "Always" on a site the chat asked about: onto the list of Settings → Tools. The run that
  /// asked goes on; the agent with the longer list is built after it ([_apply] waits).
  void _allowSite(String host) {
    if (!mounted) return;
    final added = allowSite(_settings.egressAllow, _settings.egressFromChat, host);
    final refused = added.refused;
    if (refused == null) {
      _allowedHere.add(host);
      if (added.patch.isNotEmpty) _update(added.patch);
      return;
    }
    _messenger.currentState?.showSnackBar(
      SnackBar(
        content: Text(
          tr(refused == SiteRefusal.full ? 'set.siteListFull' : 'set.siteNotSaved', {'host': host}),
        ),
        duration: const Duration(seconds: 12),
      ),
    );
  }

  /// With "Search my files and chats" on: the instruction says when to search - before the
  /// notes, which stay last (data about the person, as the app frames them).
  AgentConfig _withLocalSearch(AgentConfig config) {
    if (!_settings.localSearch) return config;
    final head = config.systemPrompt;
    // Files off: the chats only (no search_files).
    final line = _settings.workspace ? localSearchLine : localSearchChatsLine;
    return config.copyWith(systemPrompt: head == null || head.isEmpty ? line : '$line\n\n$head');
  }

  AgentConfig _withMemory(AgentConfig config) {
    final approval = config.toolApproval;
    return config.copyWith(
      systemPrompt: memoryInstruction(
        _facts.list(),
        window: config.compaction?.contextWindowTokens,
      ),
      toolApproval: ToolApprovalConfig(
        mode: approval?.mode ?? ToolApprovalMode.autopilot,
        rules: {...?approval?.rules, ...memoryApprovalRules},
        onRequest: approval?.onRequest,
        timeoutMs: approval?.timeoutMs,
      ),
    );
  }

  /// A note the assistant kept, changed or forgot: the package's card with Undo.
  /// On the web only: what a site that lets no browser in looks like, said in words.
  Widget? _siteBlockedNote(ToolCallView call) {
    if (!kIsWeb) return null;
    final blocked = blockedSite(
      name: call.name,
      input: call.input,
      output: call.output,
      ok: call.ok,
      keys: _settings.siteKeys,
    );
    return blocked == null
        ? null
        : SiteBlockedNote(
            key: ValueKey('site-blocked-${blocked.host}'),
            host: blocked.host,
            write: blocked.write,
          );
  }

  /// An MCP tool set to "Block" is not offered to the model at all (the web app's
  /// `withoutBlocked`); its rule stays in the consent gate, for an MCP App's calls.
  AgentConfig _withoutBlocked(AgentConfig config) {
    final mcp = _deps.mcp;
    final offered = mcp.tools;
    final blocked = {
      for (final MapEntry(:key, :value) in mcp.toolRules.entries)
        if (value == ToolPermission.deny && offered.containsKey(key)) key,
    };
    if (blocked.isEmpty) return config;
    return config.copyWith(
      tools: {
        for (final MapEntry(:key, :value) in (config.tools ?? const {}).entries)
          if (!blocked.contains(key)) key: value,
      },
    );
  }

  UndoSkillStore? _lessonStore;

  /// The notebook the agent writes to, with what the chat's lesson cards need.
  UndoSkillStore get _notebook {
    final under = _deps.storage.notebook;
    final made = _lessonStore;
    if (made != null && identical(made.notebook, under)) return made;
    return _lessonStore = UndoSkillStore(
      under,
      _deps.storage.settings,
      onChanged: () {
        if (mounted) setState(() {});
      },
    );
  }

  /// A lesson the assistant wrote down, wrote again or forgot: the card of a note, under the
  /// lessons' own words, with Undo.
  Widget? _lessonCard(BuildContext context, AgentController c, ToolCallView call) {
    final event = lessonEventOf(call);
    if (event == null) return null;
    final notebook = _notebook..read();
    final state = notebook.stateOf(event);
    final key = 'lesson:${event.kind.name}:${event.name}:${event.content}';
    return AgentLabelsScope(
      key: ValueKey('lesson-card-${event.kind.name}:${event.name}'),
      labels: AgentLabels.of(context).withOverrides({
        'memorySaved': tr('mem.lessonSaved'),
        'memoryUpdated': tr('mem.lessonUpdated'),
        'memoryForgotten': tr('mem.lessonForgotten'),
      }),
      child: MemoryCard(
        kind: event.kind,
        text: notebook.textOf(event),
        undone: state == UndoState.undone,
        problem: _undoProblems[key],
        onUndo: state != UndoState.can
            ? null
            : () async {
                String? problem;
                try {
                  problem = switch (await notebook.undo(event)) {
                    LessonUndo.done => null,
                    LessonUndo.full => tr('mem.err.lessonsFull'),
                    LessonUndo.gone => tr('mem.err.lessonChanged'),
                  };
                  if (c is LocalAgentController) await c.reloadLearnedSkills();
                } catch (_) {
                  problem = tr('mem.err.failed');
                }
                if (!mounted) return null;
                setState(() {
                  if (problem == null) {
                    _undoProblems.remove(key);
                  } else {
                    _undoProblems[key] = problem;
                  }
                });
                return null;
              },
      ),
    );
  }

  Widget? _memoryCard(ToolCallView call) {
    final event = memoryEventOf(call);
    if (event == null) return null;
    final state = undoStateOf(event, _facts.list());
    final key = '${event.kind.name}:${event.id}:${event.text}';
    return MemoryCard(
      key: ValueKey('memory-card-$key'),
      kind: event.kind,
      text: event.text,
      undone: state == UndoState.undone,
      problem: _undoProblems[key],
      onUndo: state != UndoState.can
          ? null
          : () async {
              final refused = await undoMemory(event, _facts);
              if (!mounted) return null;
              setState(() {
                if (refused == null) {
                  _undoProblems.remove(key);
                } else {
                  _undoProblems[key] = factProblemText(refused.problem!);
                }
              });
              return null;
            },
    );
  }

  // ── the gateway's models ──────────────────────────────────────────────────

  /// The gateway's models a run found retired or waiting for a licence: marked in its list once
  /// no run goes, so Auto picks past them (`markGone`).
  final Set<String> _goneNow = {};

  /// The model [id] on [provider] as a run of [roles] takes it: its spec, or - on the gateway -
  /// the model watched (`GatewayModel`), with a successor when Auto picked it. [made] keeps one
  /// object per model of one config.
  StageInput? _stageOf(String provider, String id, RolePicks? roles, Map<String, StageInput> made) {
    final spec = _specOn(provider, id);
    if (spec == null || !isGatewayProvider(provider)) return spec;
    return made.putIfAbsent(id, () {
      final holding = [
        for (final t in tiers)
          if (roles != null && roles[t].provider == provider && roles[t].model.id == id) t,
      ];
      return _gatewayModel(
        spec,
        // One the person picked is never replaced.
        byHand: holding.any((t) => roles![t].reason.code == 'override'),
        // A helper's own model (in no role) goes on with Balanced's.
        role: holding.firstOrNull ?? 'medium',
      );
    });
  }

  GatewayModel _gatewayModel(
    ProviderModelSpec spec, {
    required bool byHand,
    required String role,
  }) => GatewayModel(
    id: spec.model,
    build: () => _modelOf(spec),
    successor: (refusal) => _gatewaySuccessor(spec.model, refusal, byHand: byHand, role: role),
    onStanding: (refusal) => _gatewayStands(spec.model, refusal),
  );

  Future<LanguageModel> _modelOf(ProviderModelSpec spec) => buildModelFromStage(
    SpecStage(spec),
    credentials: _keys.scopedTo(AgentConfig(model: spec)),
    httpClient: _modelClient,
  );

  /// The gateway's model [id] is gone or waits for a licence: it is marked, and one that Auto
  /// picked gives its successor. One the person picked is never replaced, and a licence wanted of
  /// it marks nothing.
  Future<LanguageModel?> _gatewaySuccessor(
    String id,
    GatewayRefusal refusal, {
    required bool byHand,
    required String role,
  }) async {
    if (refusal == GatewayRefusal.gated && byHand) return null;
    _goneNow.add(id);
    return byHand ? null : _successorOf(role);
  }

  /// A refused call that nothing takes over: said under the answer of the run that made it.
  void _gatewayStands(String id, GatewayRefusal refusal) {
    // A model waiting for its licence that nothing takes over is said as the refusal it is.
    if (refusal == GatewayRefusal.gated || refusal == GatewayRefusal.refused) {
      _runs.current?.refused.add('$gatewayProvider|$id');
    }
    _runs.current?.unavailable.add((provider: gatewayProvider, id: id));
  }

  /// The model Auto picks for [role] with the gone ones left out (`repick`); null: none, or one
  /// of a provider the person does not allow.
  Future<LanguageModel?> _successorOf(String role) async {
    final lists = _chatLists;
    if (lists == null) return null;
    bool left(String provider, ModelInfo m) =>
        isGatewayProvider(provider) && _goneNow.contains(m.id);
    final picks = _resolve(lists.operator, lists.connected, [
      for (final l in lists.listings)
        (
          provider: l.provider,
          models: [for (final m in l.models) left(l.provider, m) ? m.copyWith(gone: true) : m],
        ),
    ], across: acrossOn(_listings.across, lists.connected.length)).picks;
    final next = picks?[role];
    if (next == null || next.model.gone || left(next.provider, next.model)) return null;
    final spec = _specOn(next.provider, next.model.id);
    if (spec == null) return null;
    // Nothing goes to a provider the person did not allow.
    final to = _recipientOf(next.provider);
    if (to != null && !await _consentTo(to)) return null;
    if (isGatewayProvider(next.provider)) return _gatewayModel(spec, byHand: false, role: role);
    try {
      return await _modelOf(spec);
    } on Object catch (e) {
      developer.log('The next model could not be built: ${e.runtimeType}', name: 'agent');
      return null;
    }
  }

  /// The window a run of [config] is held to: the person's own, else the smallest of the roles'
  /// models ([_withRoles]).
  int? _windowOf(AgentConfig config, RolePicks? roles) {
    final window = roles == null || _settings.contextWindowTokens > 0
        ? 0
        : windowOfModels([roles.smart.model, roles.medium.model, roles.cheap.model]);
    return window > 0 ? window : config.compaction?.contextWindowTokens;
  }

  /// The roles as the app gives them to the core (`agent/build.ts`): Balanced runs the steps,
  /// Smart plans and answers; with more than one model, Fast is the light executor and Smart the
  /// strong one, with escalation. Each model with ITS provider's key, bound to its endpoint.
  AgentConfig _withRoles(AgentConfig config, RolePicks roles) {
    final made = <String, StageInput>{};
    StageInput spec(RolePick p) => _stageOf(p.provider, p.model.id, roles, made)!;
    final window = windowOfModels([roles.smart.model, roles.medium.model, roles.cheap.model]);
    final tuned = tuneConfig(
      config,
      picks: roles,
      tunings: _listings.tunings,
      roleTuning: _settings.roleTuning,
      window: window > 0 ? window : null,
      chatThinking: _thinkingLevel != 'auto',
    );
    // A role that calls tools through instructions makes the run prompted: the core's tool mode
    // is one per run (`runFacts().prompted`).
    final prompted = tiers.any((t) => !roles[t].model.tools);
    return tuned.copyWith(
      model: spec(roles.medium),
      planner: spec(roles.smart),
      toolMode: prompted ? 'prompted' : null,
      synthesizer: spec(roles.smart),
      executorTiers: roles.distinct > 1
          ? {ModelTier.light: spec(roles.cheap), ModelTier.strong: spec(roles.smart)}
          : null,
      compaction: _settings.contextWindowTokens > 0 || window <= 0
          ? null
          : CompactionConfig(
              auto: _settings.autoCompact,
              contextWindowTokens: window,
              thresholdRatio: config.compaction?.thresholdRatio,
              model: config.compaction?.model,
              keepRecentTurns: 4,
            ),
      clear: {if (roles.distinct <= 1) 'executorTiers'},
    );
  }

  /// The helpers on other providers' models (`ask_model`, `app/helpers.dart`): with more than
  /// one provider connected, a profile per model the agent may hand a task to.
  List<HelperProfile> get _helperProfiles {
    final input = _rolesInput;
    return input == null ? const [] : helperProfiles(input.listings, _nameOf);
  }

  /// The model of Settings → Models → Advanced that writes the summaries; null: the answering one
  /// (Auto), also when the chosen one's provider is not connected any more. It is asked only
  /// where the person allowed that provider to receive their text (`_recipients` asks before a
  /// run).
  LanguageModel? _summariserModel() {
    final pick = _settings.summariser;
    if (pick == null || !(_chatLists?.connected.contains(pick.provider) ?? false)) return null;
    final spec = _specOn(pick.provider, pick.id);
    final to = _recipientOf(pick.provider);
    if (spec == null || to == null) return null;
    return SummaryModel(
      spec: spec,
      allowed: () => _consent.has(to),
      build: () async => isGatewayProvider(pick.provider)
          ? _gatewayModel(spec, byHand: true, role: 'smart')
          : await _modelOf(spec),
    );
  }

  /// The connected chat models, as the roles list them.
  List<SummariserOption> get _summarisers {
    final lists = _chatLists;
    if (lists == null) return const [];
    final chosen = _settings.summariser;
    return [
      for (final p in lists.connected)
        for (final row in chatListOf(
          p,
          _listings.of(p)!.models,
          showAll: false,
          keep: [if (chosen?.provider == p) chosen!.id],
        ))
          (model: (provider: p, id: row.model.id), label: row.model.label, provider: _nameOf(p)),
    ];
  }

  /// The summariser chosen in Settings; null: Auto. Its provider receives the conversation, so it
  /// is allowed first - a no changes nothing.
  Future<void> _chooseSummariser(RoleModel? model) async {
    if (model != null) {
      final to = _recipientOf(model.provider);
      if (to == null || !await _consentTo(to) || !mounted) return;
    }
    _update({
      'summariser': model == null ? '' : storedModels([model]).first,
    });
  }

  /// [config] with `ask_model`: the run's workspace tools as the helpers' host tools (each call
  /// through this run's consent gate); nothing of the memory - a helper gets no notes or lessons.
  AgentConfig _withHelpers(AgentConfig config) {
    final made = <String, StageInput>{};
    final roles = _roles;
    final tool = helperToolOf(
      _helperProfiles,
      specOf: (p) => _stageOf(p.provider, p.model.id, roles, made),
      credentials: _keys,
      tools: withWorkspace({
        ...createFileTools(_files),
        if (_settings.runSql) ..._sql.tools,
      }, on: _settings.workspace),
      perRun: _settings.helpersPerRun,
      httpClient: _modelClient,
    );
    if (tool == null) return config;
    return config.copyWith(tools: {...?config.tools, helperTool: tool});
  }

  /// The notes changed (the assistant's tools, Settings, an Undo): the agent takes the new
  /// instruction between runs, as the app's (a run's system prompt never changes under it).
  void _factsChanged() {
    if (!mounted) return;
    setState(() {});
    if (_settings.learning) _apply();
  }

  /// Bring the agent in line with the settings: build it again when something baked in at its
  /// creation changed (never in the middle of a run - then once the run ends), and hand the
  /// consent mode and the thinking level to the controller as they are.
  // ── Search by meaning (Settings → Memory) ─────────────────────────────────────────────────

  /// What search by meaning is now (the app's `resolveSemantic`): the provider and model SAVED
  /// when it was turned on - never another by itself.
  SemanticResolution get _semantic {
    final provider = _settings.semanticProvider;
    if (provider == deviceProvider) {
      final device = _deps.embeddingModel;
      final known = deviceEmbeddingModelOf(_settings.semanticModel);
      // Saved for the device but no model of it here (this build runs none, or an unknown id):
      // off, never a provider in its place.
      if (device == null || known == null || known.id != device.model.id) {
        return _settings.semanticSearch
            ? const SemanticGone(SemanticOff('device'))
            : const SemanticOffNow();
      }
      return resolveDeviceSemantic(
        on: _settings.semanticSearch,
        modelId: device.model.id,
        phase: device.status.phase,
      );
    }
    final listing = provider.isEmpty ? null : _listings.of(provider);
    return resolveSemantic(
      on: _settings.semanticSearch,
      provider: provider,
      model: _settings.semanticModel,
      connectionsKnown: _savedKeys != null,
      connected: _cloudConnected,
      listing: listing == null
          ? null
          : (
              models: listing.models,
              fetchedAt: listing.fetchedAt,
              embeddingsUnread: listing.embeddingsUnread,
            ),
      refreshing: provider.isNotEmpty && _listings.isReading(provider),
    );
  }

  /// The embedder the index was last given ('off', 'unknown' or its vectors' key).
  String? _semanticGiven;

  /// The index follows the resolution: off deletes the vectors, not known sends nothing and
  /// clears nothing, on embeds with the saved model; a model to save is saved, and one that is
  /// gone turns it OFF with the reason Settings says.
  void _settleSemantic() {
    switch (_semantic) {
      case SemanticOffNow():
        if (_semanticGiven != 'off') {
          _semanticGiven = 'off';
          unawaited(_searchIndex.setSemantic(null));
        }
      case SemanticUnknown():
        if (_semanticGiven != 'unknown') {
          _semanticGiven = 'unknown';
          unawaited(_searchIndex.setSemantic(null, known: false));
        }
      case SemanticSave(:final modelId):
        scheduleMicrotask(() {
          if (mounted) _update({'semanticModel': modelId});
        });
      case SemanticGone(:final off):
        scheduleMicrotask(() {
          if (mounted) _update({'semanticSearch': false, 'semanticOff': off.encode()});
        });
      case SemanticOn(:final provider, :final modelId):
        final device = provider == deviceProvider ? _deps.embeddingModel : null;
        final key = device != null
            ? deviceEmbeddingKey(device.model)
            : embeddingKey(provider, modelId);
        if (_semanticGiven == key) return;
        // On this device: nothing leaves it, so no provider's consent is asked for.
        final embedder = device != null ? device.embedder() : _embedderOf(provider, modelId);
        if (embedder == null) return;
        _semanticGiven = key;
        unawaited(_searchIndex.setSemantic(embedder));
    }
  }

  /// [provider]'s embedding model: its key read from the vault bound to it at each call, and
  /// nothing sent while the person has not allowed that provider to receive their text.
  Embedder? _embedderOf(String provider, String modelId) {
    final spec = _specOn(provider, modelId);
    final ref = spec?.credentialRef;
    // The gateway's request carries no key: its headers are added as it leaves (`ServerCalls`).
    final gateway = isGatewayProvider(provider);
    if (spec == null || (ref == null && !gateway)) return null;
    return httpEmbedder(
      provider: provider,
      modelId: modelId,
      baseURL: spec.baseURL,
      keyOf: gateway
          ? null
          : () => _keys.keyFor(ref!, providerType: spec.providerType, baseURL: spec.baseURL),
      headers: gateway ? spec.headers ?? const {} : const {},
      allowed: () => _consent.has(_recipientOf(provider)!),
      client: _imageClient,
    );
  }

  /// Turn search by meaning on with [provider]'s [modelId] (or switch to it): the person allows
  /// that provider to receive their text first - a no changes nothing.
  Future<void> _semanticTo(String provider, String modelId) async {
    // The model on this device sends nothing: its download was what the person was asked about.
    if (provider != deviceProvider && !await _consentTo(_recipientOf(provider)!)) {
      return;
    }
    if (!mounted) return;
    _update({
      'semanticSearch': true,
      'semanticProvider': provider,
      'semanticModel': modelId,
      'semanticOff': '',
    });
  }

  void _apply() {
    if (!_loaded) return;
    _settleSemantic();
    final model = _model;
    if (model.runtime == ModelRuntime.server) {
      _live();
      return;
    }
    final stage = _stage;
    // None of the server's models in use can answer (not chosen yet, or switched off): the agent
    // built on one of them before is not asked again.
    if (stage == null && _activeId == model.id && _chatWaitsOn != null) {
      if ((_controller?.value.isRunning ?? false) || _working) {
        _pending = true;
        return;
      }
      _letAgentGo();
    }
    final current = _controller;
    final key = stage == null
        ? ''
        : '${rebuildKeyOf(_settings, _effect, model, _choice, userSkills: _skills.skills)}'
              '|skills${_skills.rev}|mcp${_settings.mcp ? _deps.mcp.version : 'off'}'
              '|roles${[for (final t in tiers) ?_roles?[t].key].join(',')}'
              '|servers${identityHashCode(_choice.servers)}'
              '|gate${identityHashCode(_choice.gateway)}'
              '|mem${_settings.learning ? _facts.rev : 'off'}'
              '|tune${_tuneKey()}'
              '|help${[for (final p in _helperProfiles) '${p.name}:${p.provider}|${p.model.id}'].join(',')}'
              '|search${_searchKey()}'
              '|js${_settings.runJs}|sql${_settings.runSql}|files${_settings.workspace}'
              '|not$_takenBack'
              '|keys${[for (final k in _sitesInUse) '${k.host}${k.write ? '*' : ''}'].join(',')}'
              '|self${_settings.selfSettings ? '$appLanguage/${_settings.selfSettingsOff.join(',')}' : 'off'}'
              '|img${_imageKey()}|stt${_sttKey()}'
              '|${identityHashCode(stage is OnDeviceLanguageModel ? stage : model.id)}';
    if (current is LocalAgentController) {
      if (key != _built) {
        if (current.value.isRunning) {
          _pending = true;
        } else if (stage != null) {
          _built = key;
          _pending = false;
          current.update(_configFor(stage));
          if (_activeId != model.id) setState(() => _activeId = model.id);
          _fitSoon();
        }
      }
    } else {
      // Nothing to talk to yet: the chat is there, the agent is built once there is a model.
      final placeholder = ProviderModelSpec(
        providerType: model.providerType ?? 'openai',
        model: model.model,
      );
      // Nothing leaves the device before the person allowed its recipient (`_gate`).
      final created = ConsentedAgentController(
        stage == null ? AgentConfig(model: placeholder) : _configFor(stage),
        gate: _gate,
        runs: _runs,
        autoStart: stage != null,
        createAgentWith: _deps.createAgentWith,
        pageContextOptions: _pageContext,
        // A chat goes on answering while another is read.
        backgroundRuns: const BackgroundRuns(),
        // What a chat with no language of its own speaks, and its messages keep.
        appLanguage: () => _spokenLang(voiceWayChain),
      );
      _built = stage == null ? '' : key;
      _activeId = stage == null ? null : model.id;
      _swap(created, source: null);
      _fitSoon();
    }
    _live();
  }

  void _swap(AgentController next, {required String? source}) {
    final old = _controller;
    old?.removeListener(_controllerChanged);
    next.addListener(_controllerChanged);
    setState(() {
      _controller = next;
      _source = source;
    });
    old?.dispose();
  }

  /// The chat's thinking by the roles' models; null where they say nothing (an agent on a
  /// server, a list not read yet): every level is offered.
  ChatThinking? get _chatThinking {
    final stored = controllerThinkingOf(_settings.thinking);
    if (_model.runtime == ModelRuntime.device) return chatThinkingOf(const [], stored);
    final roles = _roles;
    return roles == null ? null : chatThinkingOf(chatThinkingLevels(roles), stored);
  }

  /// The level the next run is given.
  ThinkingChoice get _thinkingLevel =>
      _chatThinking?.level ?? controllerThinkingOf(_settings.thinking);

  /// The level the controller was last given: a change from it is the chat's own.
  String? _liveThinking;

  /// The consent mode and the thinking level: applied at once, mid-run even.
  void _live() {
    final c = _controller;
    if (c == null) return;
    if (c.value.approvalMode != _settings.approvalMode) c.setApprovalMode(_settings.approvalMode);
    final thinking = _thinkingLevel;
    _liveThinking = thinking;
    if (c.value.thinking != thinking) c.setThinking(thinking);
  }

  /// The chat's own switches (the composer's consent mode and thinking chips) are the same
  /// settings as the panel's; and a build that waited for a run to end is made now.
  void _controllerChanged() {
    final c = _controller;
    if (c == null || !mounted) return;
    final patch = <String, Object?>{};
    final mode = c.value.approvalMode;
    if (mode != _settings.approvalMode && approvalModes.contains(mode)) {
      patch['approvalMode'] = mode;
    }
    final thinking = settingsThinkingOf(c.value.thinking);
    // Only a level the chat itself chose: the level kept is not overwritten by the one a run
    // fell back to.
    if (_liveThinking != null &&
        c.value.thinking != _liveThinking &&
        thinking != _settings.thinking &&
        settingsThinkingChoices.contains(thinking)) {
      _liveThinking = c.value.thinking;
      patch['thinking'] = thinking;
    }
    if (patch.isNotEmpty) _update(patch, apply: false);
    _drawMenu();
    final running = c.value.isRunning;
    if (c.value.sessionId != _fitChat || (_fitRunning && !running)) _fitSoon();
    _fitChat = c.value.sessionId;
    _fitRunning = running;
    // A new level of the chip rebuilds too: the config carries the roles' and the models' own
    // thinking only while the chip is at its default.
    if (patch.containsKey('thinking') || (_pending && !c.value.isRunning)) {
      scheduleMicrotask(_apply);
    }
    final answering = (c.value.isRunning ? 1 : 0) + c.value.chats.values.where(_goesOn).length;
    // A run ended. A chat saved, a file written: search by meaning makes the vectors of what
    // changed. (What was the run's own is taken up in `_runEnded`.)
    if (answering < _wasAnswering) _searchIndex.kick();
    // The system's Back is the app's to answer while a chat is answered (`build`).
    if ((answering > 0) != (_wasAnswering > 0)) setState(() {});
    _wasAnswering = answering;
  }

  void _update(Map<String, Object?> patch, {bool apply = true, bool asked = false}) {
    // Without saved chats no other chat can be opened: what goes on there, its background tasks
    // too, and what is typed there, is asked about first.
    final others =
        (_controller?.value.chats.values.any(_goesOn) ?? false) ||
        (_talk?.tasksElsewhere.isNotEmpty ?? false);
    if (patch['history'] == false &&
        _settings.history &&
        !asked &&
        (others || _chatActions.hiddenDrafts)) {
      unawaited(_updateAfterAsking(patch, apply: apply, stops: others));
      return;
    }
    // The index off turns search by meaning off too (the app's rule).
    if (patch['localSearch'] == false) patch = {...patch, 'semanticSearch': false};
    final lang = _settings.lang;
    setState(() => _settings = _settings.update(patch));
    if (_settings.lang != lang) _rebuildAll();
    unawaited(_store.save(_settings));
    // Switched off in Settings: what goes on ends - but its tasks, listed until they are over.
    if (!_settings.voiceChat) {
      if (_tasksGo) {
        _talk?.stop();
      } else {
        _endTalk();
      }
    }
    if (apply) _apply();
  }

  Future<void> _updateAfterAsking(
    Map<String, Object?> patch, {
    required bool apply,
    required bool stops,
  }) async {
    final go = stops
        ? await _askToStop(tr('device.continue'), text: tr('fl.stop.history'))
        // Nothing answers elsewhere: only what is typed there goes.
        : await _askToStop(
            tr('device.continue'),
            title: tr('fl.drop.title'),
            text: tr('fl.drop.text'),
          );
    if (!go || !mounted) return;
    // The list is still there: each chat left is told what its run has answered, and saves it.
    // The one shown goes on.
    _controller?.stopHiddenChats();
    _talk?.stopTasksElsewhere();
    _update(patch, apply: apply, asked: true);
  }

  /// The old database could not be moved to the new store on this launch: the app runs on the old
  /// one, nothing is lost, and the next launch tries again. Said once, without blocking anything.
  void _tellStorage() {
    if (!mounted) return;
    developer.log(
      'The storage stayed on the old database: ${_deps.storageStopped?.name ?? 'failed'}',
      name: 'storage',
    );
    _messenger.currentState?.showSnackBar(
      SnackBar(content: Text(tr('fl.storage.failed')), duration: const Duration(seconds: 12)),
    );
  }

  void Function()? _stopHearingStorageFull;

  /// A save was refused for want of room (`storage/full.dart` tells it once per run, from wherever
  /// it was refused): the chat on the screen is as it was, the saved copy is not. Says whether it
  /// was shown - a page that is not on the screen yet leaves it for the next refusal.
  bool _tellStorageFull() {
    final messenger = _messenger.currentState;
    if (!mounted || messenger == null) return false;
    messenger.showSnackBar(
      SnackBar(content: Text(tr('fl.storage.full')), duration: const Duration(seconds: 12)),
    );
    return true;
  }

  /// Every widget built again, keeping its state: the app's words are read while a widget
  /// builds (`tr`), and a const one would keep the language it was built in.
  void _rebuildAll() {
    setAppLanguage(_settings.lang);
    void mark(Element e) {
      e.markNeedsBuild();
      e.visitChildren(mark);
    }

    if (mounted) (context as Element).visitChildren(mark);
  }

  void _readLanguage(String tag) {
    unawaited(
      loadAppLanguage(tag).then((_) {
        if (!mounted || tag != _settings.lang || !appLanguageLoaded(tag)) return;
        setState(() {});
        _rebuildAll();
        // The agent too: its cards of "App settings" speak the language that was just read.
        _apply();
      }),
    );
  }

  void _reset() {
    final lang = _settings.lang;
    setState(() => _settings = DemoSettings());
    if (_settings.lang != lang) _rebuildAll();
    unawaited(_store.save(_settings));
    _apply();
    if (_updates case final updates?) unawaited(updates.setChecks(true));
  }

  // ── the app's own updates ──────────────────────────────────────────────────

  UpdateController? _createUpdates() {
    final installer = _deps.updater;
    if (installer == null || !_deps.distribution.selfUpdates) return null;
    return UpdateController(
      installer: installer,
      records: _deps.storage.settings,
      currentVersion: _deps.appVersion ?? () async => (await PackageInfo.fromPlatform()).version,
      busy: _wouldInterrupt,
      quit: _quitForUpdate,
    );
  }

  /// A conversation by voice, or voice turn by turn, holds the microphone.
  bool get _talking => (_talk?.active ?? false) || (_turns?.active ?? false);

  /// Whether what the app does by itself - an update, a newer web build - has to wait: something
  /// would be lost, a voice mode is on, or an answer is on the screen as it comes from a server.
  bool _wouldInterrupt() =>
      _talking || (_controller?.value.isRunning ?? false) || _wouldLoseSomething();

  /// Whether the browser asks before the page goes: not after the person's own Reload.
  bool _browserWouldAsk() => !(_webUpdate?.leaving ?? false) && (_talking || _wouldLoseSomething());

  /// Whether quitting now would lose something: a chat being answered on this device (any of
  /// them; an agent on a server goes on without the app), a background task, a model half
  /// downloaded, anything typed or attached and not sent (in any chat).
  bool _wouldLoseSomething() {
    if (_working) return true;
    if (_unsaved.any) return true;
    if (_deps.models?.device.loading ?? false) return true;
    for (final c in <DeviceFilesController?>[
      _deps.embeddingModel,
      _deps.decisionModel,
      ...?_deps.speechModels?.controllers.values,
      ...?_deps.voiceModels?.controllers.values,
      ...?_deps.pictureModel?.controllers.values,
    ]) {
      if (c?.status.phase == 'downloading') return true;
    }
    // The message box keeps its text to itself: it is asked where it is, on any screen.
    var draft = false;
    void look(Element element) {
      if (draft) return;
      if (element case StatefulElement(state: final AgentComposerState box) when box.hasDraft) {
        draft = true;
        return;
      }
      element.visitChildren(look);
    }

    context.visitChildElements(look);
    return draft;
  }

  /// Whether loading the web page again would lose something: what quitting would
  /// ([_wouldLoseSomething]), a dialog or a menu that is open, or anything typed in any field.
  bool _reloadWouldLose() {
    if (_wouldInterrupt()) return true;
    if (_navigator.currentState?.canPop() ?? false) return true;
    // A field no form tells of ([_unsaved]): asked where it is, as the message box is.
    var typed = false;
    void look(Element element) {
      if (typed) return;
      if (element case StatefulElement(
        state: final EditableTextState field,
      ) when !field.widget.readOnly && field.widget.controller.text.trim().isNotEmpty) {
        typed = true;
        return;
      }
      element.visitChildren(look);
    }

    context.visitChildElements(look);
    return typed;
  }

  /// Every chat written, the ones answered unseen among them.
  Future<void> _chatSaved() async {
    await _chatActions.save();
  }

  /// Quits for an update: the chat saved, then the helper is told to go on, the storage is closed
  /// and the app ends.
  Future<void> _quitForUpdate(Future<void> Function() commit) async {
    await _chatSaved();
    await commit();
    try {
      await _deps.storage.close();
    } catch (e, st) {
      developer.log('closing the storage before an update', error: e, stackTrace: st);
    }
    _deps.updater!.quit();
  }

  void _setChoice(ModelChoice next) {
    _listings
      ..useServers(next.servers)
      ..useGateway(next.gateway);
    final endpointChanged =
        !identical(next.servers, _choice.servers) ||
        next.gateway?.url != _choice.gateway?.url ||
        !_sameMap(next.regions, _choice.regions) ||
        serverOriginOf(next.backend) != serverOriginOf(_choice.backend);
    setState(() {
      _choice = next;
      _problem = null;
    });
    // Another address typed: the link's is no longer in use.
    if (next.backend != _link?.address) _link = null;
    unawaited(_store.saveModel(_kept(next)));
    // A key is bound to its endpoint: another address is another key.
    if (endpointChanged) {
      unawaited(_keysChanged());
    } else {
      _apply();
    }
  }

  static bool _sameMap(Map<String, String> a, Map<String, String> b) =>
      a.length == b.length && a.entries.every((e) => b[e.key] == e.value);

  void _selectModel(String id) {
    if (id == _choice.id || !_options.any((m) => m.id == id)) return;
    final wasServer = _model.runtime == ModelRuntime.server;
    setState(() {
      _choice = _choice.copyWith(id: id);
      _problem = null;
    });
    // A model the person picks while on a link's server is theirs to keep.
    if (_link case final link? when id != serverModelOptionId) {
      _link = (address: link.address, id: id, backend: link.backend);
    }
    unawaited(_store.saveModel(_kept(_choice)));
    if (_model.runtime == ModelRuntime.server) {
      // The chat stays on its agent until a server is connected.
      return;
    }
    if (wasServer && _controller is RemoteAgentController) {
      _controller?.removeListener(_controllerChanged);
      final old = _controller;
      _controller = null;
      _source = null;
      old?.dispose();
    }
    _apply();
  }

  // ── the chat's model menu (the app's composer quick menu) ─────────────────

  /// A line of the roles' models (`rolesLine`): with [named], by provider.
  String _rolesLine(RolePicks picks, {required bool named}) {
    if (!named) return {for (final t in tiers) picks[t].model.label}.join(' · ');
    final providers = {for (final t in tiers) picks[t].provider};
    return [
      for (final p in providers)
        '${_nameOf(p)}: ${{for (final t in tiers)
          if (picks[t].provider == p) picks[t].model.label}.join(', ')}',
    ].join(' · ');
  }

  /// Who answers with [picks], in the roles' order ([operator] when there are none yet).
  String _namesOf(RolePicks? picks, String operator) => picks == null
      ? _nameOf(operator)
      : {for (final t in tiers) _nameOf(picks[t].provider)}.join(', ');

  /// An attached file as text (the composer's `convertFile`): a PDF through `files/pdf.dart`,
  /// the rest of the document read further as the settings let the model (Files off: nothing
  /// kept, `run_js` off: `fs_read`). Anything else is not converted (the composer's refusal).
  Future<ConvertedFile?> _convertFile(PickedFile f, DemoSettings s) async {
    final engine = _deps.pdf;
    if (engine == null || attachmentKindOf(f.mediaType, f.name) != 'pdf') return null;
    return convertPdf(f, engine, reader: !s.workspace ? 'none' : (s.runJs ? 'run_js' : 'fs_read'));
  }

  /// The model chip (the app's `ChatScreen` model chip and `modelOptions`): Auto, Auto across
  /// providers (with more than one), each connected provider's models in a section (the roles
  /// each has, as in the app), All models…; then your own server and the model on the device.
  ///
  /// Made again only when what it shows changed: a server may list thousands of models.
  ComposerModelChip _modelChip(ModelOption model) {
    final lists = _chatLists;
    final input = _rolesInput;
    final made = (lists, input, model.id, _listings.revision, _options, appLanguage);
    if (_chipMade == made) return _chip!;
    _chipMade = made;
    return _chip = _makeModelChip(model, lists, input);
  }

  Object? _chipMade;
  ComposerModelChip? _chip;

  ComposerModelChip _makeModelChip(ModelOption model, ChatLists? lists, RolesInput? input) {
    final answering = _answeringOn(model);
    final options = <ComposerModelOption>[];
    String? value;
    String label = model.short;
    String shortLabel = label;
    // The menu lists the models in use also while there are no roles (a server that waits).
    if (lists != null) {
      final (:connected, :listings, :operator) = lists;
      final several = connected.length > 1;
      final order = [operator, ...connected.where((p) => p != operator)];
      final chosen = _listings.chatModel;
      final plain = _resolve(operator, connected, listings, across: false).picks;
      final wide = several ? _resolve(operator, connected, listings, across: true).picks : null;
      final rows = menuRows(
        providers: [
          for (final p in order)
            if (_listings.of(p) case final listing?)
              (
                provider: p,
                eligible: [
                  for (final l in chatListOf(
                    p,
                    listing.models,
                    keep: [if (chosen?.provider == p) chosen!.id],
                  ))
                    l.model,
                ],
              ),
        ],
        picks: answering?.picks ?? input?.picks,
        chosen: chosen,
      );
      for (final row in rows) {
        switch (row.kind) {
          case 'auto':
            options.add(
              ComposerModelOption(
                id: row.id,
                label: tr('chat.auto'),
                group: plain == null ? null : _rolesLine(plain, named: several),
              ),
            );
          case 'across':
            if (wide != null) {
              options.add(
                ComposerModelOption(
                  id: row.id,
                  label: tr('chat.autoAcross'),
                  group: _rolesLine(wide, named: true),
                ),
              );
            }
          case 'model':
            final roles = row.tiers ?? const [];
            // What is known to be missing for this chat (the web app's `caveats`).
            final notes = [
              ...roles.map(tierName),
              if (unfitReason(row.provider!, row.model!) case final why?) whyText(why),
              if (_tooSmall(row.provider!, row.model!.id)) tr('chat.tooSmall'),
              if (!row.model!.tools) tr('chat.noToolCalls'),
            ];
            options.add(
              ComposerModelOption(
                id: row.id,
                label: row.model!.label,
                group: notes.isEmpty ? null : notes.join(' · '),
                section: several ? _nameOf(row.provider!) : null,
              ),
            );
          case 'all':
            options.add(ComposerModelOption(id: row.id, label: tr('chat.allModels')));
        }
      }
      if (model.listed && answering != null) {
        final single = answering.single;
        final one = single == null
            ? null
            : _listings.of(single.provider)?.models.where((m) => m.id == single.id).firstOrNull;
        final acrossInUse = one == null && acrossOn(_listings.across, connected.length) && several;
        value = one != null
            ? quickModelId(single)
            : acrossInUse
            ? Quick.across
            : Quick.auto;
        label = one != null
            ? '${_nameOf(single!.provider)} · ${one.label}'
            : acrossInUse
            ? tr('chat.autoAcross')
            // Who answers, not whose Auto it is: a role can be chosen on another provider.
            : '${_namesOf(answering.picks, operator)} · '
                  '${tr('chat.auto')}';
        shortLabel = one != null
            ? one.label
            : acrossInUse
            ? tr('chat.autoAcrossShort')
            : tr('chat.auto');
      }
    }
    for (final m in _options) {
      if (m.listed || m.runtime == ModelRuntime.server) continue;
      options.add(ComposerModelOption(id: m.id, label: m.label, section: m.group));
    }
    if (!model.listed) value = model.id;
    return ComposerModelChip(
      label: label,
      shortLabel: shortLabel,
      value: value,
      options: options,
      onSelect: _quickSelect,
    );
  }

  /// A row of the chat's menu (the app's `onSelect`): Auto or Auto across providers clears the
  /// one model and sets the switch; a model is the one model for everything, until an Auto is
  /// chosen again; All models… opens every model of every provider (`ChatModelPicker`). The chat goes to the app's providers when it was
  /// on your own server or the device. Your own server and the device are the model chosen.
  void _quickSelect(String id) {
    final q = parseQuickId(id);
    final lists = _chatLists;
    if (q == null || lists == null) {
      _selectModel(id);
      return;
    }
    switch (q.kind) {
      case 'all':
        _open2(const (name: 'pick', provider: null));
        return;
      case 'auto' || 'across':
        _useAuto(across: q.kind == 'across');
      case 'model':
        _usedModel(q.choice!);
        _useChatModel(q.choice!);
      default:
        return;
    }
  }

  /// A model the person chose, for the chat or for a role: the picker's recent ones, it first.
  void _usedModel(RoleModel model) => _update({
    'recentModels': storedModels(withRecent(_settings.recentModels, model, recentMax)),
  }, apply: false);

  /// Auto, or Auto across providers.
  void _useAuto({required bool across}) {
    unawaited(_listings.setAuto(across: across));
    _toListed(null);
  }

  /// A role's model picked on the roles' screen; null: Automatic.
  void _chooseRole(String tier, RoleModel? model) {
    if (model != null) _usedModel(model);
    unawaited(_listings.choose(tier, model));
  }

  /// One model for everything.
  void _useChatModel(RoleModel model) {
    unawaited(_listings.setChatModel(model));
    _toListed(model.provider);
  }

  /// The chat goes to the app's providers when it was on your own server or the device.
  void _toListed(String? provider) {
    final lists = _chatLists;
    if (lists == null) return;
    if (!_model.listed || !lists.connected.contains(_inUseId(_model))) {
      _selectModel(provider ?? lists.connected.first);
    }
  }

  /// Connect to an agent on a server at [address] (a test calls it: a store build never does).
  @visibleForTesting
  void connectServer(String address) => _connectServer(address);

  /// The person picks a server to answer: the agent on this device goes, and with it what it
  /// answers and what is typed in the chats not shown - asked first. (Neither: all at once.)
  Future<void> _useServer(String address) async {
    final url = address.trim();
    final stops = _working;
    final drops = _chatActions.hiddenDrafts;
    if ((stops || drops) && serverOriginOf(url) != null) {
      final go = await _askToStop(
        tr('set.connect'),
        title: stops ? null : tr('fl.drop.title'),
        text: [if (stops) tr('fl.stop.text'), if (drops) tr('fl.drop.text')].join(' '),
      );
      if (!go || !mounted) return;
    }
    if (_choice.id != serverModelOptionId) _selectModel(serverModelOptionId);
    if (url.isNotEmpty) _connectServer(url);
  }

  /// The server form's Connect: its screens close once the server is there.
  Future<void> _serverPressed(String address) async {
    // The person's own press: the address is theirs now, a link's too.
    _link = null;
    unawaited(_store.saveModel(_choice));
    await _useServer(address);
    if (mounted && _source != null) setState(() => _stack = []);
  }

  void _connectServer(String address, {String? ask}) {
    // A store build never connects to an agent on a server (`distribution.dart`).
    if (!_deps.distribution.serverMode) return;
    final url = address.trim();
    // https; http only for this computer (a token would cross the network in the clear).
    if (serverOriginOf(url) == null) {
      setState(() => _problem = tr('fl.server.httpsOnly'));
      return;
    }
    setState(() => _problem = null);
    final created = RemoteAgentController(
      baseUrl: url,
      client: _deps.remoteClient,
      pageContextOptions: _pageContext,
      // The session last open on this server: the conversation is there after a restart.
      sessionId: _choice.sessions[url],
      onSessionId: (id) => _sessionChanged(url, id),
      // The access token, asked of the vault before each request and answered only for this
      // address's origin. It goes in a header: never in the address, a log line or an error.
      headers: () async {
        final token = await _keys.keyFor(
          serverCredentialRef,
          providerType: serverCredentialType,
          baseURL: url,
        );
        return token == null ? const {} : {'authorization': 'Bearer $token'};
      },
    );
    _built = '';
    _swap(created, source: url);
    _live();
    if (ask != null) unawaited(created.run(ask));
  }

  void _sessionChanged(String url, String? id) {
    if (!mounted || _choice.sessions[url] == id) return;
    final sessions = {..._choice.sessions};
    if (id == null || id.isEmpty) {
      sessions.remove(url);
    } else {
      sessions[url] = id;
    }
    _choice = _choice.copyWith(sessions: sessions);
    unawaited(_store.saveModel(_kept(_choice)));
  }

  void _disconnectServer() {
    final old = _controller;
    old?.removeListener(_controllerChanged);
    setState(() {
      _controller = null;
      _source = null;
    });
    old?.dispose();
  }

  /// The start-up option `mcp`: Settings → MCP servers; with `mcpTry`, the screen that calls
  /// that tool of the server `demo`.
  void _openMcp() {
    openSettings('mcp');
    final tryTool = _deps.options['mcpTry'];
    if (tryTool == null) return;
    // A link never calls a tool by itself: it picks it, and the person presses Call.
    final call = !_deps.linked.contains('mcp') && !_deps.linked.contains('mcpTry');
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => _screensKey.currentState?.push(
        MaterialPageRoute<void>(
          builder: (_) => McpScreen(
            servers: _deps.mcp,
            tryAtStart: 'demo__$tryTool',
            callAtStart: call,
            asks: (id) => _controller?.asksShownChat(id) ?? true,
          ),
        ),
      ),
    );
  }

  /// The MCP Apps host of the chat's agent [c]: one per controller (the old one let go after the
  /// frame that drew it), none for an agent on a server or where this build has no MCP Apps.
  McpAppHost? _appsFor(AgentController c) {
    if (c is! LocalAgentController || !_deps.distribution.mcpApps) return null;
    if (_appHost != null && identical(_appHostOf, c)) return _appHost;
    final old = _appHost;
    if (old != null) WidgetsBinding.instance.addPostFrameCallback((_) => old.dispose());
    _appHostOf = c;
    return _appHost = appMcpAppHost(
      servers: _deps.mcp,
      controller: c,
      openUrl: (uri) async => _openLink(uri.toString()),
    );
  }

  /// Opens [href] in the platform's browser: http(s) only, and mailto for an answer's links
  /// ([mail]) - any other scheme (javascript:, file:, an app's own) is never opened.
  void _openLink(String href, {bool mail = false}) {
    final uri = Uri.tryParse(href.trim());
    if (uri == null) return;
    final web = (uri.scheme == 'https' || uri.scheme == 'http') && uri.host.isNotEmpty;
    if (!web && !(mail && uri.scheme == 'mailto' && uri.path.isNotEmpty)) return;
    unawaited((_deps.openLink ?? openElicitationLink)(uri));
  }

  @override
  void dispose() {
    _endTalk(now: true);
    _endTurns(now: true);
    _stopHearingStorageFull?.call();
    for (final t in _readTimers.values) {
      t.cancel();
    }
    _searchIndex.dispose();
    _fit.dispose();
    _deps.mcp.removeListener(_changed);
    if (_deps.mcp case final AppMcpServers mcp when mcp.askPlainHttp == _askPlainHttp) {
      mcp.askPlainHttp = null;
    }
    _deps.device?.removeListener(_changed);
    _deps.models?.removeListener(_changed);
    _deps.embeddingModel?.removeListener(_embeddingModelChanged);
    for (final c in _deps.voiceModels?.controllers.values ?? const <DeviceTtsController>[]) {
      c.removeListener(_changed);
    }
    _deps.decisionModel?.removeListener(_changed);
    for (final c in _deps.pictureModel?.controllers.values ?? const <DevicePicturesController>[]) {
      c.removeListener(_changed);
    }
    _deps.models?.device.removeListener(_changed);
    _lifecycle.dispose();
    _stopAskingToLeave?.call();
    _updates?.removeListener(_drawMenu);
    _updates?.dispose();
    _webUpdate?.dispose();
    _menu?.dispose();
    _listings.removeListener(_listingsChanged);
    _listings.dispose();
    _facts.removeListener(_factsChanged);
    _skills.removeListener(_skillsChanged);
    systemAsksSolid.removeListener(_lookChanged);
    _facts.dispose();
    _consent.dispose();
    _skills.dispose();
    _controller?.removeListener(_controllerChanged);
    _controller?.dispose();
    _appHost?.dispose();
    _sql.closeAll();
    _modelClient.close();
    super.dispose();
  }

  // ── the Mac's menu bar ────────────────────────────────────────────────────

  /// The chat is home: something is connected, or the agent is a server's.
  bool get _chatIsHome => _connected.isNotEmpty || _controller is RemoteAgentController;

  bool _hasTab(String id, bool remote) =>
      (id != 'search' || _searchTab(remote)) && (id != 'images' || !remote);

  /// The menu as things stand now.
  void _drawMenu() {
    final menu = _menu;
    if (menu == null || !_loaded) return;
    final c = _controller;
    final labels = AgentLabels.forLocale(_settings.lang);
    menu.show(
      macMenusOf(
        tabs: {
          for (final id in macMenuTabs)
            if (_hasTab(id, c is RemoteAgentController)) id,
        },
        newChat: labels.t('newChat'),
        stop: labels.t('stop'),
        canStart: c != null && _chatIsHome,
        canStop: c != null && c.value.isRunning,
        updates: _updates?.supported ?? false,
      ),
    );
  }

  Future<void> _menuPicked(String id) async {
    // A dialog waits for its answer: the menu does nothing under it.
    if (!mounted || !_loaded || _erasing || (_navigator.currentState?.canPop() ?? true)) return;
    switch (id) {
      case 'newChat':
        await _leave(all: true);
        if (mounted && _stack.isEmpty) {
          // With no saved chats there is no way back to this one: its answer is stopped.
          if (!_settings.history) _controller?.stop();
          _chatActions.newChat();
          // And its background tasks, for the same reason.
          if (!_settings.history) _talk?.stopTasksElsewhere();
        }
      case 'stop':
        _controller?.stop();
      case 'settings':
        await _menuSettings();
      case 'backup':
        await _menuSettings('app', _backupKey);
      case 'update':
        await _checkForUpdates();
      case 'about':
        final version =
            await (_deps.appVersion?.call() ??
                PackageInfo.fromPlatform().then((info) => info.version));
        final context = _navigator.currentContext;
        if (context == null || !context.mounted) return;
        await showAbout(
          context,
          version: version,
          openLink: _openLink,
          onCheck: (_updates?.supported ?? false) ? () => unawaited(_checkForUpdates()) : null,
        );
      case 'help':
        _openLink(helpUrl);
      case 'contact':
        _openLink(contactUrl);
      case 'privacy':
        _openLink(privacyPolicyUrl);
      case 'terms':
        _openLink(termsUrl);
      default:
        if (id.startsWith('tab:')) await _menuSettings(id.substring(4));
    }
  }

  Future<void> _checkForUpdates() async {
    await _menuSettings('app', _updatesKey);
    await _updates?.checkNow();
  }

  /// Settings on [tab], from any screen (typed text not saved asks first), scrolled to [part].
  Future<void> _menuSettings([String? tab, GlobalKey? part]) async {
    if (_stack.isNotEmpty && (_stack.last.name != 'settings' || _unsaved.any)) {
      await _leave(all: true);
      if (!mounted || _stack.isNotEmpty) return;
    }
    // A screen opened over Settings (a server's tools).
    _screensKey.currentState?.popUntil((route) => route.settings is Page);
    openSettings(tab);
    if (part == null) return;
    await WidgetsBinding.instance.endOfFrame;
    final context = part.currentContext;
    if (context != null && context.mounted) await Scrollable.ensureVisible(context);
  }

  // ── the screens ───────────────────────────────────────────────────────────

  /// The providers the start screen and Settings → Providers list.
  List<DemoProvider> get _providers {
    if (_providersMade case (final servers, final made) when identical(servers, _choice.servers)) {
      return made;
    }
    final made = demoProviders(
      device: _options.any((m) => m.runtime == ModelRuntime.device),
      server: _deps.distribution.serverMode,
      servers: _choice.servers,
    );
    _providersMade = (_choice.servers, made);
    return made;
  }

  (List<OwnServer>, List<DemoProvider>)? _providersMade;

  /// Which providers are connected: a key in the vault, an address, a model loaded, a server.
  Set<String> get _connected => {
    for (final p in _providers)
      if (_isConnected(p)) p.id,
  };

  bool _isConnected(DemoProvider p) => switch (p.kind) {
    // The gateway may ask for no token: connected once its address is kept.
    ProviderKind.cloud =>
      isGatewayProvider(p.id)
          ? _choice.gateway != null
          : _savedKeys?.contains(p.credentialRef) ?? false,
    ProviderKind.ownServer => p.server != null,
    ProviderKind.device => _loader?.model != null,
    ProviderKind.backend => _source != null,
  };

  /// The provider of the model the chat is on.
  DemoProvider? get _inUse {
    final m = _stillOn ?? _model;
    for (final p in _providers) {
      if (p.modelsIn(_options).any((o) => o.id == m.id)) return p;
    }
    return null;
  }

  /// "The chat's own" provider, for what follows it while the person chose none (web search,
  /// pictures, the voice): the one the chat is on, if it answers - else the one that plans and
  /// answers (the roles, or the model chosen in the menu, may all be on another).
  String? get _ownProvider {
    final own = _inUse?.id;
    final roles = _stillOn == null ? _roles : null;
    if (roles == null || tiers.any((t) => roles[t].provider == own)) return own;
    return roles.smart.provider;
  }

  void _open2(AppScreenEntry entry) => setState(() => _stack = [..._stack, entry]);

  /// Settings, on [tab] (one level above the chat).
  void openSettings([String? tab]) {
    if (tab != null) _tab = tab;
    if (_stack.isNotEmpty && _stack.last.name == 'settings') {
      setState(() {});
      return;
    }
    _sitesBefore.hosts = '';
    _open2(const (name: 'settings', provider: null));
  }

  void _openConnect(DemoProvider p) {
    // A new server gets its id as its form opens.
    if (p.addsServer) _newServerId = null;
    _open2((name: 'connect', provider: p.id));
  }

  String? _newServerId;

  /// A server's Connect, already checked: its key and headers in the vault (bound to its
  /// address), then the server among the person's, its listing kept, and the roles screen. The
  /// chat goes to a new one only when nothing answers yet, as in the web app.
  Future<String?> _saveServer(ServerEdit edit, Listing? listing) async {
    final server = edit.server;
    final before = _serverOf(server.id);
    final ready = _ready;
    try {
      await saveServerSecrets(_keys, server, key: edit.key, headers: edit.headers);
    } on CredentialRefused catch (e) {
      return e.message;
    } catch (e) {
      developer.log('A server\'s secrets could not be saved: ${e.runtimeType}', name: 'vault');
      return tr('fl.key.saveFailed');
    }
    if (listing != null) {
      await _listings.put(listing);
    } else {
      await _listings.forget(server.provider);
    }
    if (!mounted) return null;
    _setChoice(
      _choice.copyWith(
        servers: before == null
            ? [..._choice.servers, server]
            : [for (final s in _choice.servers) s.id == server.id ? server : s],
      ),
    );
    await _keysChanged();
    if (!mounted) return null;
    if (before == null && !ready) {
      _useForChat(_providers.firstWhere((p) => p.id == server.provider));
    } else if (server.model.isNotEmpty &&
        server.model != before?.model &&
        ((_model.listed && _inUseId(_model) == server.provider) ||
            _listings.chatModel?.provider == server.provider)) {
      // A model id typed (or typed anew) on the server the chat is on: it was typed to be used,
      // so it is the chat's model. A chat on another provider is not moved.
      await _listings.setChatModel((provider: server.provider, id: server.model));
      if (!mounted) return null;
    }
    setState(() {
      final below = _stack.isEmpty ? <AppScreenEntry>[] : _stack.sublist(0, _stack.length - 1);
      _stack = [...below, (name: 'tiers', provider: server.provider)];
    });
    return null;
  }

  /// The gateway's Connect, already checked: its token and Access service token in the vault
  /// (bound to its address), then its address among the person's connections, its listing kept,
  /// and the roles screen. The chat goes to it only when nothing answers yet, as in the web app.
  Future<String?> _saveGateway(
    GatewayConnection gateway,
    GatewaySecrets secrets,
    Listing listing,
  ) async {
    if (pickTiers(gatewayProvider, listing.models) == null) return tr('err.noModels');
    final ready = _ready;
    try {
      await saveGatewaySecrets(_keys, gateway.url, secrets);
    } on CredentialRefused catch (e) {
      return e.message;
    } catch (e) {
      developer.log('The gateway\'s secrets could not be saved: ${e.runtimeType}', name: 'vault');
      return tr('fl.key.saveFailed');
    }
    await _listings.put(listing);
    if (!mounted) return null;
    final before = _choice.gateway;
    // The choice of its models is kept until it is removed, as the web app's.
    _setChoice(_choice.copyWith(gateway: () => gateway.copyWith(models: before?.models)));
    await _keysChanged();
    if (!mounted) return null;
    if (before == null && !ready) {
      _useForChat(_providers.firstWhere((p) => p.id == gatewayProvider));
    }
    setState(() {
      final below = _stack.isEmpty ? <AppScreenEntry>[] : _stack.sublist(0, _stack.length - 1);
      _stack = [...below, const (name: 'tiers', provider: gatewayProvider)];
    });
    return null;
  }

  /// The gateway removed: its secrets, its address, its list and the choice of its models. The
  /// chat on it goes to the next connected provider.
  Future<void> _removeGateway() async {
    try {
      await deleteGatewaySecrets(_keys);
    } catch (e) {
      developer.log('The gateway\'s secrets could not be removed: ${e.runtimeType}', name: 'vault');
    }
    await _listings.forget(gatewayProvider);
    if (!mounted) return;
    _setChoice(_choice.copyWith(gateway: () => null));
    await _keysChanged();
  }

  /// Settings → Providers' "Check the key" of a server or the gateway: its models asked for
  /// again.
  Future<void> _check(String provider) async {
    String said;
    try {
      await _refresh(provider);
      said = tr('set.keyOk');
    } on ProviderError catch (e) {
      said = providerErrorText(e);
    }
    _messenger.currentState?.showSnackBar(SnackBar(content: Text(said)));
  }

  /// A server removed: its address, its key and headers, its models and their roles. The chat on
  /// it goes to the next connected provider.
  Future<void> _deleteServer(OwnServer server, BuildContext context) async {
    final go = await confirmDialog(
      context,
      title: tr('common.delete'),
      text: _andStops(tr('srv.removeConfirm', {'server': server.name})),
      confirm: tr('common.delete'),
      danger: true,
    );
    if (!go || !mounted) return;
    _stopAllChats();
    try {
      await deleteServerSecrets(_keys, server);
    } catch (e) {
      developer.log('A server\'s secrets could not be removed: ${e.runtimeType}', name: 'vault');
    }
    await _listings.drop(server.provider);
    if (!mounted) return;
    final left = [
      for (final s in _choice.servers)
        if (s.id != server.id) s,
    ];
    var id = _choice.id;
    if (id == server.provider) {
      // The chat was on it: the next connected provider, else the app's own first.
      final next = _providers.where((p) => p.id != server.provider && _isConnected(p)).firstOrNull;
      id = next?.modelId ?? const ModelChoice().id;
    }
    _setChoice(_choice.copyWith(id: id, servers: left));
  }

  /// Leave [levels] screens (all of them: Close); typed text not saved asks first.
  Future<void> _leave({bool all = false}) async {
    if (_stack.isEmpty) return;
    if (_unsaved.any) {
      final context = _screensKey.currentContext;
      if (context == null) return;
      final go = await confirmDialog(
        context,
        title: tr('fl.closeTitle'),
        text: tr('set.closeConfirm'),
        confirm: tr('common.close'),
        danger: true,
      );
      if (!go || !mounted) return;
    }
    setState(() => _stack = all ? [] : _stack.sublist(0, _stack.length - 1));
  }

  /// Whether a screen above the chat is open (a test reads it).
  List<String> get screens => [for (final e in _stack) e.name];

  /// The listings, the roles' choices and the models' fine settings (a test reads them).
  @visibleForTesting
  ModelListings get listings => _listings;

  /// The provider's own model becomes the chat's (unless the chat already is on one of its).
  void _useProvider(DemoProvider p) {
    if (p.modelsIn(_options).any((m) => m.id == _choice.id)) return;
    if (p.kind == ProviderKind.backend) {
      unawaited(_useServer(_choice.backend));
      return;
    }
    _selectModel(p.modelId);
  }

  /// Whose models answer in the chat: the roles' providers, or the one of the model chosen.
  Set<String> get _answeringProviders {
    if (!_ready) return const {};
    final roles = _stillOn == null ? _roles : null;
    if (roles != null) return {for (final t in tiers) roles[t].provider};
    return {?_inUse?.id};
  }

  /// "Use for the chat": [p] answers from now on, alone - no one model of another provider, no
  /// role on another provider, not Auto across providers.
  void _useForChat(DemoProvider p) {
    if (p.listed) unawaited(_listings.useOnly(p.id));
    // A server's typed model is why it was typed: the chat is on it.
    if (p.server case final server? when server.model.isNotEmpty) {
      unawaited(_listings.setChatModel((provider: p.id, id: server.model)));
    }
    _useProvider(p);
  }

  /// The connect screen's work is done: the chat is on that provider, the screens close.
  void _connectedFrom(DemoProvider p) {
    _useProvider(p);
    setState(() => _stack = []);
  }

  /// After a key was saved on a connect screen, the chat goes to it (as the app does).
  void _afterKey(DemoProvider p) {
    unawaited(
      _keysChanged().then((_) {
        if (!mounted || !_isConnected(p)) return;
        if (_stack.isNotEmpty && _stack.last.provider == p.id) _connectedFrom(p);
      }),
    );
  }

  Future<void> _removeKey(DemoProvider p, BuildContext context) async {
    final gateway = isGatewayProvider(p.id);
    final go = await confirmDialog(
      context,
      title: tr('set.remove'),
      text: _andStops(tr(gateway ? 'set.removeConfirm' : 'fl.removeKeyText', {'provider': p.name})),
      confirm: tr('set.remove'),
      danger: true,
    );
    if (!go || !mounted) return;
    // A run keeps the agent it started with: none of them goes on with what is being removed.
    _stopAllChats();
    if (gateway) return _removeGateway();
    if (p.kind == ProviderKind.backend) _disconnectServer();
    final ref = p.credentialRef;
    if (ref != null) await _keys.deleteKey(ref);
    if (p.kind == ProviderKind.cloud) await _listings.forget(p.id);
    await _keysChanged();
  }

  /// After a restore ("Restart the app"): the agent and the chat let go, and every store read
  /// again - the settings, the model choices, the keys, the listings, the notes, the skills, the
  /// MCP servers - as the app's page reload does.
  Future<void> _restart() async {
    _disconnectServer();
    _link = null;
    _lessonStore = null;
    await _facts.reload();
    await _skills.reload();
    if (!mounted) return;
    final old = _controller;
    old?.removeListener(_controllerChanged);
    setState(() {
      _controller = null;
      _source = null;
      _activeId = null;
      _built = '';
      _stack = [];
    });
    old?.dispose();
    await _open();
    await _keysChanged();
  }

  /// App and data → Delete everything on this device: the keys, the settings, the chats, the
  /// files, the notebook, the MCP servers.
  ///
  /// The stored data goes FIRST, the keys and the MCP servers after it: what can fail halfway is
  /// the data (files that will not go), and a failure then leaves the keys where they are, the
  /// page as it was, and a question - not a page that looks emptied over data that is not. The
  /// chats' saves are stopped, every run is over and the agent is let go before anything is
  /// removed: a run that was going cannot save its chat again into what was just emptied.
  Future<void> _deleteEverything(BuildContext context) async {
    final go = await confirmDialog(
      context,
      title: tr('set.deleteAll'),
      text: _andStops(tr('fl.deleteAllText')),
      confirm: tr('set.deleteAllGo'),
      danger: true,
      first: _deps.saveBackup == null
          ? null
          : (
              label: tr('bk.backUpFirst'),
              onPressed: () => unawaited(showBackupDialog(context, _backup)),
            ),
    );
    if (!go || !mounted) return;
    // No second press and no message from here on: a tool that does not end is waited for.
    setState(() => _erasing = true);
    try {
      await _erase(context);
    } finally {
      if (mounted) setState(() => _erasing = false);
    }
  }

  Future<void> _erase(BuildContext context) async {
    // No chat is written from here on, and every run is over before anything is removed.
    _chatActions.freeze();
    await _stopChats();
    if (!mounted) return;
    _disconnectServer();
    // A frame, so that what the agent held up (the chat and its binding) is let go too.
    await WidgetsBinding.instance.endOfFrame;
    while (mounted) {
      AppStorage next = _deps.storage;
      try {
        next = await _deps.storage.deleteEverything();
        await _forgetKeys();
        if (!identical(next, _deps.storage)) {
          // The launch ran on the old database: the page goes on, built again, on the new store.
          widget.onStorage?.call(next);
          return;
        }
        await _afterDeleteEverything();
        return;
      } catch (e, st) {
        developer.log('Delete everything did not finish: $e', name: 'storage', stackTrace: st);
        if (e is StorageEraseFailed) next = e.next;
        final cause = switch (e) {
          StorageEraseFailed() => e.cause,
          StorageLost() => e.cause,
          _ => e,
        };
        final again =
            context.mounted &&
            await confirmDialog(
              context,
              title: tr('fl.storage.deleteFailedTitle'),
              text: tr('fl.storage.deleteFailed', {'error': '$cause'}),
              confirm: tr('fl.storage.retry'),
            );
        if (again && mounted) continue;
        if (e is StorageLost) {
          // Its files are gone and no new ones opened: there is nothing to go on with here.
          await widget.onStorageLost?.call();
          return;
        }
        // Left as it is: the page goes on with what there is (on the new store, when the old
        // database was left for it).
        if (!identical(next, _deps.storage)) {
          widget.onStorage?.call(next);
        } else if (mounted) {
          await _restart();
        }
        return;
      }
    }
  }

  /// Every secret of the two vaults, removed. What would not go is named in the error it throws
  /// (`_deleteEverything` says it and offers to try again).
  Future<void> _forgetKeys() async {
    // The servers first: their connections are closed, their headers and sign-ins removed. A
    // removal that fails is judged by the sweep below.
    for (final s in [..._deps.mcp.servers]) {
      await _deps.mcp.remove(s.spec.name).catchError((Object _) {});
    }
    try {
      for (final b in await _keys.bindings()) {
        await _keys.deleteKey(b.ref);
      }
    } catch (_) {
      // Judged by the sweep too.
    }
    // Whatever else either vault holds, a record that could not be read among it.
    final keys = await _emptied(_deps.vault);
    final mcp = await _emptied(_deps.mcp.vault);
    final left = [
      if (keys != null) tr('fl.delete.leftKeys'),
      if (mcp != null) tr('fl.delete.leftMcp'),
    ];
    if (left.isNotEmpty) throw _SecretsLeft(left.join(', '), (keys ?? mcp)!);
    // A server whose own removal was refused stays in the list: it is read again, empty now.
    if (_deps.mcp.servers.isNotEmpty) await _deps.mcp.load();
  }

  /// Why something of [vault] could not be listed or removed, after a few tries (a keychain may
  /// refuse for a moment); null: nothing is left.
  static Future<Object?> _emptied(SecretVault vault) async {
    for (var left = 3; ; left--) {
      final cause = await _empty(vault);
      if (cause == null || left == 0) return cause;
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
  }

  static Future<Object?> _empty(SecretVault vault) async {
    Object? cause;
    try {
      for (final id in await vault.listSecretIds()) {
        try {
          await vault.deleteSecret(id);
        } catch (e) {
          developer.log('A secret could not be removed: $e', name: 'vault');
          cause = e;
        }
      }
    } catch (e) {
      developer.log('The secrets could not be listed: $e', name: 'vault');
      return e;
    }
    return cause;
  }

  /// The page after everything was deleted: every store read again (empty), the settings back to
  /// their defaults.
  Future<void> _afterDeleteEverything() async {
    _lessonStore = null;
    await _facts.reload();
    await _skills.reload();
    await _consent.load();
    if (!mounted) return;
    _listings
      ..clear()
      ..useServers(const [])
      ..useGateway(null);
    // Nothing of the old files and chats stays in memory either.
    unawaited(_searchIndex.clear());
    setState(() {
      _settings = DemoSettings();
      _choice = const ModelChoice();
      _link = null;
      _controller = null;
      _source = null;
      _activeId = null;
      _built = '';
      _stack = [];
      _tab = 'providers';
      _searchFailures.clear();
      _imageRefusals.clear();
      _unavailable.clear();
    });
    await _store.save(_settings);
    await _keysChanged();
  }

  /// Glass turns solid when the system asks for more contrast or less transparency
  /// (`app/solid.dart`): drawn as Standard - the page and the chat - while Settings keeps Glass
  /// chosen.
  bool _solidGlass(BuildContext context) =>
      _settings.skin == 'glass' &&
      ((MediaQuery.maybeHighContrastOf(context) ?? false) || systemAsksSolid.value);

  @override
  Widget build(BuildContext context) {
    final s = _settings;
    final platform = View.of(context).platformDispatcher.platformBrightness;
    final solid = _solidGlass(context);
    final chosen = appearanceOf(s);
    final appearance = solid && chosen == Appearance.glass ? Appearance.standard : chosen;
    final tokens = chatTokensOf(appearance);
    final chat = AgentChatTheme.resolve(
      platformBrightness: platform,
      preset: s.preset == 'default' ? null : s.preset,
      theme: s.theme == 'auto' ? null : s.theme,
      skin: solid ? 'default' : s.skin,
      extra: tokens,
    );
    final look = appLookOf(appearance, chat);
    final colors = ColorScheme.fromSeed(
      seedColor: look.accent,
      brightness: chat.brightness,
      surface: look.panel,
    );
    // The app's own words in the language picked (the device's until one is picked); a language
    // not read yet is read, and the app is drawn in it once it is.
    setAppLanguage(s.lang);
    if (!appLanguageLoaded(s.lang)) _readLanguage(s.lang);
    _drawMenu();
    return MaterialApp(
      navigatorKey: _navigator,
      scaffoldMessengerKey: _messenger,
      // The task switcher's name (Android), the page's title on the web.
      title: 'AI Agent by dudko.dev',
      debugShowCheckedModeBanner: false,
      // Material's own words (a text field's menu, a tooltip) in the same language; one Material
      // has no words for (ht, qu, gn) takes English's there. The direction is the language's own
      // (`builder` below), whatever Material has.
      locale: materialLocaleOf(appLanguage),
      supportedLocales: [for (final tag in appLocales) appLocaleOf(tag)],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      // The chat's catalogs and the app's look for everything drawn outside the chat too (the
      // start screen, Settings, the dialogs), in the language picked.
      builder: (context, child) => Directionality(
        textDirection: appTextDirection(appLanguage),
        child: AgentLabelsScope(
          // The MCP panel in the web app's words.
          labels: AgentLabels.forLocale(s.lang).withOverrides({
            'mcpRemove': tr('mcp.remove'),
            'mcpReadOnly': tr('mcp.readOnly'),
            'mcpDestructive': tr('mcp.tool.destructive'),
            'mcpPermission.default': tr('mcp.perm.mode'),
            'mcpPermission.allow': tr('mcp.perm.allow'),
            'mcpPermission.ask': tr('mcp.perm.ask'),
            'mcpPermission.deny': tr('mcp.perm.deny'),
          }),
          child: AgentChatThemeScope(
            theme: chat,
            child: DemoLookScope(
              look: look,
              child: AppNameScope(
                name: _deps.distribution.name,
                child: UnsavedInputScope(input: _unsaved, child: child!),
              ),
            ),
          ),
        ),
      ),
      theme: ThemeData(colorScheme: colors, brightness: chat.brightness),
      // The system's Back (the Android gesture) goes one level up, as the Back button does.
      home: PopScope(
        canPop: _stack.isEmpty && !_working,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) unawaited(_back());
        },
        child: Scaffold(
          backgroundColor: look.bg,
          body: !_loaded
              ? Center(child: CircularProgressIndicator(color: look.accent))
              // Nothing is pressed or typed while everything is deleted.
              : AbsorbPointer(
                  absorbing: _erasing,
                  child: ExcludeFocus(
                    excluding: _erasing,
                    child: Builder(builder: (context) => _screens(context, tokens)),
                  ),
                ),
        ),
      ),
    );
  }

  Widget _legal() => LegalLinks(openLink: _openLink, support: !_deps.distribution.store);

  /// Home (the chat, or the start screen while nothing is connected) and the screens above it,
  /// one page each: the system's Back (the Android gesture, the iOS swipe) goes one level up, as
  /// the Back button does.
  Widget _screens(BuildContext context, Map<String, String> tokens) {
    // A screen over the chat: a voice mode ends, its indicator would be hidden.
    if (_stack.isNotEmpty && (_talk != null || _turns != null)) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _letMicrophoneGo());
    }
    final connected = _connected;
    final home = connected.isEmpty && _controller is! RemoteAgentController
        ? StartScreen(
            providers: _providers,
            connected: connected,
            onPick: _openConnect,
            tools: [_language(compact: true)],
            restore: _deps.pickBackup == null ? null : RestoreStart(deps: _backup),
            legal: _legal(),
          )
        : _talkLabels(context, _chat(context, tokens));
    final screens = Navigator(
      key: _screensKey,
      pages: [
        _ScreenPage(
          key: const ValueKey('home'),
          child: AppBackground(child: home),
        ),
        for (final (i, e) in _stack.indexed)
          _ScreenPage(
            key: ValueKey('screen-$i-${e.name}-${e.provider}'),
            child: PopScope(
              canPop: false,
              onPopInvokedWithResult: (didPop, _) {
                if (!didPop) unawaited(_leave());
              },
              child: AppBackground(
                child: Builder(
                  builder: (context) => switch (e.name) {
                    'settings' => _settingsScreen(context),
                    'tiers' => _rolesScreen(context, about: e.provider),
                    'models' => _rolesScreen(context, provider: e.provider),
                    'inuse' => _inUseScreen(context, e.provider!),
                    'pick' => _pickScreen(context),
                    'role-pick' => _rolePickScreen(context, e.provider!),
                    'tune' => _tuneScreen(context, e.provider!),
                    _ => _connectScreen(context, e.provider!),
                  },
                ),
              ),
            ),
          ),
      ],
      onDidRemovePage: (_) {},
    );
    if (_webUpdate case final web?) return WebUpdateFrame(updates: web, child: screens);
    final updates = _updates;
    return updates == null ? screens : UpdateFrame(updates: updates, child: screens);
  }

  Widget _language({bool compact = false}) => SizedBox(
    width: compact ? 132 : null,
    child: LanguageSelect(
      key: ValueKey(compact ? 'bar-lang' : 'select-lang'),
      // Automatic: nothing kept, the device's language followed.
      value: _settings.overrides['lang'] as String?,
      detected: deviceLanguage(),
      names: appLocaleNames,
      onChanged: (v) => _update({'lang': v}),
    ),
  );

  // ── Connect {provider} ────────────────────────────────────────────────────

  Widget _connectScreen(BuildContext context, String id) {
    final p = _providers.firstWhere((p) => p.id == id);
    // Close only once a provider is connected (the app's ScreenHead): before, Back is the way.
    final VoidCallback? close = _connected.isEmpty ? null : () => unawaited(_leave(all: true));
    if (p.kind == ProviderKind.ownServer) {
      final server = p.server;
      final sid =
          server?.id ?? (_newServerId ??= newServerId([for (final s in _choice.servers) s.id]));
      return AppScreen(
        key: ValueKey('connect-$id'),
        title: p.connectTitle,
        onBack: () => unawaited(_leave()),
        onClose: close,
        children: [
          ServerForm(
            key: ValueKey('server-form-$sid'),
            servers: _choice.servers,
            id: sid,
            stored: server,
            keys: _keys,
            client: _deps.listingClient,
            onOpenLink: _openLink,
            onConnect: _saveServer,
          ),
        ],
      );
    }
    final models = p.modelsIn(_options);
    // The provider's form: the model the chat is on when it is this provider's, else its own.
    final selected = models.firstWhere(
      (m) => m.id == _choice.id,
      orElse: () => models.firstWhere((m) => m.id == p.modelId, orElse: () => models.first),
    );
    final connected = _isConnected(p);
    if (isGatewayProvider(p.id)) {
      return AppScreen(
        key: ValueKey('connect-$id'),
        title: p.connectTitle,
        onBack: () => unawaited(_leave()),
        onClose: close,
        children: [
          if (_savedKeys?.contains(p.credentialRef) ?? false)
            AppNote(tr('fl.keyStored'), key: const ValueKey('key-stored')),
          GatewayForm(client: _deps.listingClient, onOpenLink: _openLink, onConnect: _saveGateway),
        ],
      );
    }
    if (p.kind == ProviderKind.cloud) {
      return AppScreen(
        key: ValueKey('connect-$id'),
        title: p.connectTitle,
        onBack: () => unawaited(_leave()),
        onClose: close,
        children: [
          if (connected) AppNote(tr('fl.keyStored'), key: const ValueKey('key-stored')),
          KeyForm(
            provider: p,
            region: _choice.regions[modelOf(p.modelId)?.providerType],
            onOpenLink: _openLink,
            onConnect: (key, region) => _connectKey(p, key, region),
          ),
        ],
      );
    }
    return AppScreen(
      key: ValueKey('connect-$id'),
      title: p.connectTitle,
      onBack: () => unawaited(_leave()),
      onClose: close,
      children: [
        Lead(p.blurb),
        AppCard(
          child: ModelPanel(
            bare: true,
            models: _options,
            selected: selected,
            choice: _choice,
            onSelect: _selectModel,
            onChoice: _setChoice,
            credentials: _keys,
            savedKeys: _savedKeys,
            onKeyChange: () => _afterKey(p),
            ready: connected,
            device: _deps.models == null ? _deps.device : null,
            builtIn: _deps.builtIn,
            webChat: _deps.webChat,
            deviceModels: _deps.models,
            onDeviceStart: _apply,
            serverConnected: _controller is RemoteAgentController,
            onConnectServer: (address) => unawaited(_serverPressed(address)),
            onDisconnectServer: _disconnectServer,
            onOpenLink: _openLink,
            problem: _problem,
          ),
        ),
        if (p.kind != ProviderKind.backend)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: AppButton(
              key: const ValueKey('connect-use'),
              label: tr('set.useForChat'),
              primary: true,
              onPressed: connected ? () => _connectedFrom(p) : null,
            ),
          ),
      ],
    );
  }

  /// The key form's Connect (the app's `KeyForm` → `connect`): the listing read with the key as
  /// typed - nothing stored before the provider accepted it -, then the key in the vault bound to
  /// its endpoint, the listing kept, the chat on that provider, and the roles screen.
  Future<String?> _connectKey(DemoProvider p, String key, String? region) async {
    final option = modelOf(p.modelId);
    if (option == null) return providerErrorText(ProviderError('invalid-credential'));
    final type = option.providerType!;
    final Listing listing;
    try {
      listing = await _listings.read(
        p.id,
        keyOf: (_) async => key,
        regions: {p.id: ?region},
        keep: false,
      );
    } on Object catch (e) {
      return providerErrorText(e);
    }
    if (pickTiers(p.id, listing.models) == null) {
      return tr('err.noModels');
    }
    if (!mounted) return null;
    if (region != null && _choice.regions[type] != region) {
      _setChoice(_choice.copyWith(regions: {..._choice.regions, type: region}));
    }
    final spec = modelSpecOf(option, _choice);
    // A keychain that refuses (a build not signed for it, a locked keyring) is said: nothing
    // below may treat the key as saved.
    try {
      await _keys.saveKey(
        ref: option.credentialRef!,
        providerType: type,
        baseURL: spec?.baseURL,
        apiKey: key,
      );
    } on CredentialRefused catch (e) {
      return e.message;
    } catch (e) {
      developer.log('The key could not be saved: ${e.runtimeType}', name: 'vault');
      return tr('fl.key.saveFailed');
    }
    await _listings.put(listing);
    await _keysChanged();
    if (!mounted) return null;
    // Saved, and not found again: said here, not by a Models screen that asks for the key.
    if (!(_savedKeys?.contains(option.credentialRef) ?? false)) return tr('fl.key.saveFailed');
    // The chat goes to the provider whose key just landed (its roles: Auto, or across).
    _useProvider(p);
    // Where a connected key lands: the roles, every connected provider's models (the app's
    // `tiers`), in place of the Connect screen.
    setState(() {
      final below = _stack.isEmpty ? <AppScreenEntry>[] : _stack.sublist(0, _stack.length - 1);
      _stack = [...below, const (name: 'tiers', provider: null)];
    });
    return null;
  }

  // ── the roles screens ─────────────────────────────────────────────────────

  List<Widget> _listingLines(RolesInput input, {String? only}) => [
    for (final p in input.connected)
      if (only == null || p == only)
        if (_listings.of(p) case final listing?)
          // A server with a typed model alone, never read: only why, if a read failed.
          if (listing.fetchedAt > 0 || _listings.errorOf(p) != null)
            ListingLine(
              provider: p,
              listing: listing,
              named: only == null && input.several,
              name: _nameOf(p),
              refreshing: _listings.isReading(p),
              onRefresh: () => unawaited(_refresh(p).catchError((Object _) {})),
              error: _listings.errorOf(p) == null ? null : providerErrorText(_listings.errorOf(p)!),
            ),
  ];

  /// "All models…": every model of every connected provider; a press is the chat's one model.
  Widget _pickScreen(BuildContext context) {
    final input = _chatLists;
    final chosen = _answering?.single;
    return AppScreen(
      key: const ValueKey('pick-screen'),
      title: tr('picker.title'),
      onBack: () => unawaited(_leave()),
      onClose: () => unawaited(_leave(all: true)),
      fill: input == null
          ? null
          : _picker(
              input.connected,
              value: chosen,
              keep: {if (chosen != null) chosen.id},
              onPick: (choice) {
                _quickSelect(quickModelId(choice));
                setState(() => _stack = []);
              },
            ),
      children: [if (input == null) Lead(tr('fl.rolesNoProvider'))],
    );
  }

  /// A role's model from the picker: [entry] is `tier|provider` (no provider: every connected
  /// one). The pick is the role's choice, and one of the recent models.
  Widget _rolePickScreen(BuildContext context, String entry) {
    final [tier, only] = entry.split('|');
    final input = _rolesInput;
    final providers = [
      for (final p in input?.connected ?? const <String>[])
        if (only.isEmpty || p == only) p,
    ];
    final keep = {for (final c in input?.choices.values ?? const <RoleModel>[]) c.id};
    return AppScreen(
      key: ValueKey('role-pick-$tier'),
      title: tierName(tier),
      onBack: () => unawaited(_leave()),
      onClose: () => unawaited(_leave(all: true)),
      fill: providers.isEmpty
          ? null
          : _picker(
              providers,
              value: input!.choices[tier],
              keep: keep,
              onPick: (choice) {
                _chooseRole(tier, choice);
                unawaited(_leave());
              },
            ),
      children: [if (providers.isEmpty) Lead(tr('fl.rolesNoProvider'))],
    );
  }

  /// The picker over [providers]' models, [keep] listed whatever "Show all models" says.
  Widget _picker(
    List<String> providers, {
    required RoleModel? value,
    required Set<String> keep,
    required ValueChanged<RoleModel> onPick,
  }) => ChatModelPicker(
    sections: [
      for (final p in providers)
        (
          provider: p,
          name: _nameOf(p),
          models: chatListOf(p, _listings.of(p)!.models, showAll: _showAll, keep: keep),
        ),
    ],
    value: value,
    pinned: _settings.pinnedModels,
    recent: _settings.recentModels,
    onPin: (model) => _update({
      'pinnedModels': storedModels(togglePin(_settings.pinnedModels, model, pinnedMax)),
    }, apply: false),
    hidden: [
      for (final p in providers) hiddenCountOf(p, _listings.of(p)!.models),
    ].fold<int>(0, (a, b) => a + b),
    showAll: _showAll,
    onShowAll: (v) => setState(() => _showAll = v),
    onTune: _openTune,
    onPick: onPick,
  );

  /// [provider]: one provider's models; else every role, [about] the server whose models in use
  /// are shown there (the one just connected, else the chat's).
  Widget _rolesScreen(BuildContext context, {String? provider, String? about}) {
    final input = _rolesInput;
    final title = provider == null || input == null || !input.several
        ? tr('set.models')
        : tr('tiers.providerTitle', {'provider': _nameOf(provider)});
    void done() => setState(() => _stack = []);
    final server = provider ?? about ?? (_model.listed ? _inUseId(_model) : null);
    // Nothing of the roles to show: none at all, or a server left out of the chat.
    final none = input == null || (provider != null && !input.connected.contains(provider));
    final inUse = none || provider == null ? _inUseOf(server) : [?_modelsInUseCard(provider)];
    return AppScreen(
      key: ValueKey('roles-${provider ?? 'all'}'),
      title: title,
      onBack: () => unawaited(_leave()),
      onClose: () => unawaited(_leave(all: true)),
      children: [
        if (none)
          ...inUse.isEmpty ? [Lead(tr('fl.rolesNoProvider'))] : inUse
        // With one provider connected, its models ARE the roles (the app: no extra step).
        else if (provider == null || !input.several)
          ...rolesScreen(
            context,
            input: input,
            inUse: inUse,
            showAll: _showAll,
            onShowAll: (v) => setState(() => _showAll = v),
            onChoice: _chooseRole,
            onAcross: (v) => unawaited(_listings.setAcross(v)),
            listingLines: _listingLines(input),
            onContinue: done,
            onTune: _openTune,
            onSearch: (tier) => _open2((name: 'role-pick', provider: '$tier|')),
            roleTuning: _settings.roleTuning,
            onThinking: (role, level) =>
                _update({'roleTuning': withRoleThinking(_settings.roleTuning, role, level)}),
          )
        else
          ...providerModelsScreen(
            context,
            provider: provider,
            input: input,
            inUse: inUse,
            showAll: _showAll,
            onChoice: _chooseRole,
            onRoles: () => _open2(const (name: 'tiers', provider: null)),
            listingLines: _listingLines(input, only: provider),
            onContinue: done,
            onTune: _openTune,
            onSearch: (tier) => _open2((name: 'role-pick', provider: '$tier|$provider')),
          ),
      ],
    );
  }

  /// A model's fine settings (the app's `tune` screen, "Fine settings"): its entry carries
  /// `provider|model id`.
  void _openTune(String provider, ModelInfo model) =>
      _open2((name: 'tune', provider: '$provider|${model.id}'));

  /// What of the fine settings is baked into the agent: the roles' thinking, their models'
  /// overrides, and whether the chat's thinking chip overrides both.
  String _tuneKey() {
    final roles = _roles;
    final levels = _settings.roleTuning;
    if (roles == null || (_listings.tunings.isEmpty && levels.isEmpty)) return '';
    return [
      for (final t in tiers)
        jsonEncode(_listings.tunings[tuningKey(roles[t].provider, roles[t].model.id)]?.toJson()),
      jsonEncode(levels),
      _thinkingLevel != 'auto',
    ].join(',');
  }

  Widget _tuneScreen(BuildContext context, String entry) {
    final cut = entry.indexOf('|');
    final provider = entry.substring(0, cut);
    final id = entry.substring(cut + 1);
    final model =
        _listings.of(provider)?.models.where((m) => m.id == id).firstOrNull ??
        ModelInfo(id: id, label: id, tools: true);
    return AppScreen(
      key: ValueKey('tune-$entry'),
      title: tr('tune.title'),
      onBack: () => unawaited(_leave()),
      onClose: () => unawaited(_leave(all: true)),
      children: [
        TuneFields(
          provider: provider,
          providerName: _nameOf(provider),
          model: model,
          tuning: _listings.tuningOf(provider, id),
          onTune: (patch) => unawaited(_listings.tune(provider, id, patch)),
          onReset: () => unawaited(_listings.resetTuning(provider, id)),
        ),
      ],
    );
  }

  /// Settings → Models' "In use" card (`card prow` with `dl.picks`): each role's model (and its
  /// provider with several), the fallbacks, "Auto across providers", and Models.
  Widget _inUseCard(BuildContext context, RolesInput input) {
    final look = DemoLook.read(context);
    final several = input.several;
    return AppCard(
      key: const ValueKey('in-use-roles'),
      child: Gapped(
        gap: 8,
        children: [
          for (final t in tiers)
            LayoutBuilder(
              key: ValueKey('pick-$t'),
              builder: (context, box) {
                final tier = Text(tierName(t), style: look.text(size: 14, color: look.muted));
                final model = Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(input.picks[t].model.label, style: look.text(weight: FontWeight.w600)),
                    if (several) ...[
                      const SizedBox(height: 2),
                      AppBadge(_nameOf(input.picks[t].provider)),
                    ],
                  ],
                );
                final width = _tierWidth(context);
                // No room for a model's name beside the role (large text on a phone): under it.
                if (box.maxWidth - width < MediaQuery.textScalerOf(context).scale(120)) {
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [tier, model],
                  );
                }
                // The role on the line of its model's name.
                return Row(
                  crossAxisAlignment: CrossAxisAlignment.baseline,
                  textBaseline: TextBaseline.alphabetic,
                  children: [
                    SizedBox(width: width, child: tier),
                    Expanded(child: model),
                  ],
                );
              },
            ),
          for (final f in input.fallbacks)
            AppNote(
              tr('tiers.fallback', {'model': f.choice.id, 'provider': _nameOf(f.choice.provider)}),
            ),
          // The one model chosen in the chat's menu (`tiers.single`).
          if (_answering?.single case final single?)
            if (_listings.of(single.provider)?.models.where((m) => m.id == single.id).firstOrNull
                case final one?)
              AppNote(
                tr('tiers.single', {'model': one.label}),
                key: const ValueKey('single-model'),
              ),
          if (several)
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Row(
                children: [
                  Expanded(
                    child: Text(tr('chat.autoAcross'), style: look.text(weight: FontWeight.w700)),
                  ),
                  AppSwitch(
                    key: const ValueKey('auto-across'),
                    value: input.across,
                    onChanged: (v) => unawaited(_listings.setAcross(v)),
                    semanticLabel: tr('chat.autoAcross'),
                  ),
                ],
              ),
            ),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: AppButton(
              key: const ValueKey('roles-open'),
              label: tr('set.models'),
              small: true,
              onPressed: () => _open2(const (name: 'tiers', provider: null)),
            ),
          ),
        ],
      ),
    );
  }

  /// The width of the roles' names: the longest of them in this language and text size (the app's
  /// `dl.picks` column), so none is broken inside a word.
  double _tierWidth(BuildContext context) {
    final style = DefaultTextStyle.of(context).style.merge(DemoLook.read(context).text(size: 14));
    var width = 84.0;
    for (final t in tiers) {
      final painter = TextPainter(
        text: TextSpan(text: tierName(t), style: style),
        textDirection: Directionality.of(context),
        textScaler: MediaQuery.textScalerOf(context),
        maxLines: 1,
      )..layout();
      width = math.max(width, painter.width.ceilToDouble() + 8);
      painter.dispose();
    }
    return math.min(width, MediaQuery.sizeOf(context).width * 0.45);
  }

  /// A connected provider's card in Settings → Models: its own three and its "Models".
  Widget _providerCard(BuildContext context, String provider, RolesInput input) {
    final look = DemoLook.read(context);
    final listing = input.listings.firstWhere((l) => l.provider == provider);
    final own = tierPicksOf(provider, listing.models);
    return AppCard(
      key: ValueKey('provider-models-$provider'),
      child: Gapped(
        gap: 8,
        children: [
          Text(_nameOf(provider), style: look.text(weight: FontWeight.w700)),
          if (own != null)
            for (final t in tiers)
              Row(
                children: [
                  SizedBox(
                    width: _tierWidth(context),
                    child: Text(tierName(t), style: look.text(size: 14, color: look.muted)),
                  ),
                  Expanded(child: Text(own[t].model.label, style: look.text(size: 14))),
                ],
              ),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: AppButton(
              key: ValueKey('models-$provider'),
              label: tr('set.models'),
              small: true,
              onPressed: () => _open2((name: 'models', provider: provider)),
            ),
          ),
        ],
      ),
    );
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  /// Settings → MCP servers as the app has it: its lead (what a server gets, whose
  /// responsibility, its questions), then the package's list and form, with the app's own words
  /// for the form (`mcp.url`, `mcp.name`, `mcp.authHeaders`, `key.connect`, `mcp.empty`) in the
  /// app's language.
  /// The "App settings" card: built in - no address, nothing to connect or delete - with the
  /// switch of the feature and the tools one by one.
  Widget _selfCard() => HostSettingsCard(
    entries: selfEntries(),
    enabled: _settings.selfSettings,
    onEnabledChange: (on) => _update({'selfSettings': on}),
    off: _settings.selfSettingsOff,
    onOffChange: (name, off) => _update({
      'selfSettingsOff': [..._settings.selfSettingsOff.where((n) => n != name), if (off) name],
    }),
  );

  /// Settings → Tools: the same switch as the card's (one stored value), which is on the MCP
  /// servers tab, where this leads.
  Widget _selfLine(BuildContext context) {
    final look = DemoLook.read(context);
    final labels = AgentLabels.of(context);
    return AppCard(
      key: const ValueKey('self-settings-line'),
      child: Gapped(
        gap: 6,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  labels.t('hostSettingsSwitch'),
                  style: bodyText(look).copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              const SizedBox(width: 12),
              Text(
                labels.t(_settings.selfSettings ? 'valueOn' : 'valueOff'),
                key: const ValueKey('self-settings-state'),
                style: bodyText(look, color: look.muted),
              ),
            ],
          ),
          Lead(tr('self.toolsWhere')),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: AppButton(
              key: const ValueKey('self-settings-go'),
              label: tr('mcp.title'),
              onPressed: () => setState(() => _tab = 'mcp'),
            ),
          ),
        ],
      ),
    );
  }

  /// Removing an MCP server asks, in the app's words; what answers is stopped with it.
  Future<bool> _askRemoveMcp(BuildContext context, McpServerSpec server) async {
    final go = await confirmDialog(
      context,
      title: tr('mcp.remove'),
      text: _andStops(tr('mcp.removeConfirm', {'name': server.name})),
      confirm: tr('mcp.remove'),
      danger: true,
    );
    if (!go || !mounted) return false;
    // A run keeps the agent it started with: none goes on with the server's tools.
    _stopAllChats();
    return true;
  }

  /// A server switched off or signed out closes its connection as removing it does: asked about
  /// while something is answered, then every run is stopped, the background tasks by voice among
  /// them.
  Future<bool> _askCloseMcp(BuildContext context, McpServerSpec server) async {
    if (_working && !await _askToStop(tr('device.continue'))) return false;
    if (!mounted) return false;
    _stopAllChats();
    return true;
  }

  Widget _mcpPanel(BuildContext context) {
    final look = DemoLook.read(context);
    final labels = AgentLabels.of(context);
    final s = _settings;
    final panel = McpServersPanel(
      servers: _deps.mcp,
      showTitle: false,
      // "App settings": the app's own card, before the person's servers.
      builtIn: _selfCard(),
      prefill: _mcpPrefill,
      onPrefillUsed: () => _mcpPrefill = null,
      // The whole Settings screen scrolls, not a list under fixed tabs and switches.
      scrolls: false,
      confirmRemove: _askRemoveMcp,
      confirmClose: _askCloseMcp,
      // Each tool says what happens to a call now, under the chat's mode.
      approvalMode: ToolApprovalMode.parse(s.approvalMode),
      // A server's apps switch (off until the person turns it on), where this build draws them.
      offerApps: s.mcp && s.mcpApps && _deps.distribution.mcpApps,
      lead: [
        Text(tr('mcp.lead'), key: const ValueKey('mcp-lead'), style: look.text(size: 17)),
        Text(tr('mcp.questionsNote'), style: look.text(size: 14, color: look.muted)),
      ],
    );
    return AgentLabelsScope(
      labels: labels.withOverrides({
        'mcpUrl': tr('mcp.url'),
        'mcpName': tr('mcp.name'),
        'mcpAuth.headers': tr('mcp.authHeaders'),
        'mcpSave': tr('key.connect'),
        'mcpEmpty': tr('mcp.empty'),
      }),
      child: panel,
    );
  }

  Widget _settingsScreen(BuildContext context) {
    final c = _controller;
    final remote = c is RemoteAgentController;
    return AppScreen(
      key: const ValueKey('settings-screen'),
      // The app's Settings page is its wide column (`Page wide`: 44rem).
      wide: true,
      title: tr('chat.settings'),
      onBack: () => unawaited(_leave()),
      onClose: () => unawaited(_leave(all: true)),
      top: [
        PillTabs(
          tabs: [
            for (final t in settingsTabs)
              if (_hasTab(t.id, remote)) t,
          ],
          selected: _tab,
          onSelect: (id) => setState(() => _tab = id),
        ),
      ],
      children: [
        ValueListenableBuilder<AgentSnapshot?>(
          valueListenable: c ?? ValueNotifier<AgentSnapshot?>(null),
          builder: (context, snapshot, _) => Gapped(
            key: ValueKey('tab-body-$_tab'),
            gap: 20,
            children: _tabBody(context, snapshot, remote),
          ),
        ),
        if (_tab == 'mcp' && !remote && _settings.mcp) _mcpPanel(context),
      ],
    );
  }

  /// Settings → Voice (always shown, as the app's tab).
  // ── a conversation by voice (Settings → Voice → Conversation) ─────────────

  /// The conversation of the shown chat, made when the chat is first drawn with one offered.
  Conversation? _talk;

  Conversation _talkOf(AgentController chat) {
    if (_talk case final talk?) return talk;
    final talk = Conversation(
      chat: chat,
      host: ConversationHost(
        settings: () => _talkSettings,
        save: (patch) {
          if (mounted) _update(patch, apply: false);
        },
        route: () => _talkRoute,
        nameOf: _nameOf,
        approvalModeName: _modeName,
        allowed: _talkAllowed,
        allow: _allowTalk,
        soundKey: _soundKey,
        askSound: _askSound,
        transport: _talkTransport,
        toolTitle: (name) => _deps.mcp.servers
            .expand((server) => server.tools)
            .where((tool) => tool.key == name)
            .firstOrNull
            ?.title,
        // A conversation is offered only over such a controller (`build`).
        taskAgent: (chat as ConsentedAgentController).taskAgent,
        onTaskEvent: (event, task) => _runs.observe(event, chat: task.sessionId),
      ),
    );
    talk.kind.addListener(_changed);
    talk.taskBoard.going.addListener(_tasksChanged);
    // One voice mode at a time.
    talk.addListener(() {
      if (talk.active) _turns?.stop();
    });
    return _talk = talk;
  }

  // ── voice turn by turn (the waveform button of the message box) ────────────

  /// The mode of the shown chat, made when the chat is first drawn.
  TurnMode? _turns;

  TurnMode _turnsOf(AgentController chat) {
    if (_turns case final turns?) return turns;
    return _turns = TurnMode(
      chat: chat,
      host: TurnsHost(
        settings: () => _talkSettings,
        save: (patch) {
          if (mounted) _update(patch, apply: false);
        },
        route: () => _talkRoute,
        nameOf: _nameOf,
        approvalModeName: _modeName,
        soundKey: _soundKey,
        askSound: _askSound,
        allowed: _talkAllowed,
        allow: _allowTalk,
        audio: _turnsAudio,
        onSettings: () => openSettings('voice'),
      ),
    );
  }

  /// The mode switched off and let go. [now] for the app's own end, as [_endTalk].
  void _endTurns({bool now = false}) {
    final turns = _turns;
    if (turns == null) return;
    _turns = null;
    turns.stop();
    if (now) return turns.dispose();
    WidgetsBinding.instance
      ..addPostFrameCallback((_) => turns.dispose())
      ..scheduleFrame();
  }

  /// The chat left, covered or hidden: nothing goes on listening where it cannot be seen.
  void _letMicrophoneGo() {
    _talk?.stop();
    _turns?.stop();
  }

  /// A background task goes (a conversation by voice started it).
  bool get _tasksGo => _talk?.tasksGo ?? false;

  /// The first task began, or the last one is over.
  void _tasksChanged() {
    if (!mounted) return;
    // Switched off: the conversation was kept only for the tasks that went.
    if (!_settings.voiceChat && !_tasksGo) _endTalk();
    // A build that waited for them.
    if (_pending) scheduleMicrotask(_apply);
    setState(() {});
  }

  /// What a conversation says where the chat's own words are a browser's, or too vague. [child]
  /// is built before the call: it makes the conversation.
  Widget _talkLabels(BuildContext context, Widget child) {
    final labels = AgentLabels.of(context);
    final talk = _talk;
    return AgentLabelsScope(
      labels: talk == null ? labels : labels.withOverrides(talk.labelOverrides),
      child: child,
    );
  }

  /// The chat's words with voice turn by turn's for a device, handed to `AgentChat` itself: it
  /// draws in a scope of its own. Null on the web: the chat's own.
  AgentLabels? _turnsLabels(BuildContext context) {
    final overrides = turnsLabelOverrides();
    if (overrides.isEmpty) return null;
    return AgentLabels.forLocale(
      Localizations.maybeLocaleOf(context)?.toLanguageTag() ?? 'en',
    ).withOverrides(overrides);
  }

  /// The conversation closed, its microphone with it. [now] for the app's own end, when the chat
  /// that drew it is gone already.
  void _endTalk({bool now = false}) {
    final talk = _talk;
    if (talk == null) return;
    _talk = null;
    talk.kind.removeListener(_changed);
    talk.taskBoard.going.removeListener(_tasksChanged);
    talk.close();
    if (now) return talk.dispose();
    // The chat that draws it lets go of it first.
    WidgetsBinding.instance
      ..addPostFrameCallback((_) => talk.dispose())
      ..scheduleFrame();
  }

  ConversationSettings get _talkSettings => (
    on: _settings.voiceChat,
    way: _settings.voiceChatWay,
    name: _settings.voiceChatName,
    silenceMinutes: _settings.voiceChatSilenceMinutes,
    maxMinutes: _settings.voiceChatMaxMinutes,
    strict: _settings.voiceChatStrict,
    autopilot: _settings.voiceChatAutopilot,
    autopilotSeenVersion: _settings.voiceChatAutopilotSeenVersion,
    consent: _settings.voiceChatConsent,
    approvalMode: _settings.approvalMode,
    tasks: _settings.voiceChatTasks,
    taskTokens: _settings.voiceChatTaskTokens,
    turnsBargeIn: _settings.voiceTurnsBargeInMode,
  );

  /// The ways of a conversation that can work with what is connected now.
  List<String> get _talkWays {
    final route = _talkRoute;
    return waysFor(googleKey: route.googleKey, chain: route.chain, canSpeak: route.canSpeak);
  }

  /// What a conversation can run on now: Google's key for the streamed way, else the speech to
  /// text and the voice chosen above it.
  ConversationRoute get _talkRoute => (
    googleKey: _cloudConnected.contains('google'),
    chain: (stt: _talkHearing, tts: _talkReading),
    canSpeak: _deps.speechEngine != null,
  );

  Hearing? get _talkHearing {
    if (_deviceStt case final device?) {
      final phase = device.status.phase;
      return phase == 'missing' || phase == 'downloading' ? null : (provider: null, own: false);
    }
    final stt = _sttChoice;
    return stt == null ? null : (provider: stt.provider, own: isServerProvider(stt.provider));
  }

  SpeechAudioPlayer Function()? get _talkPlayer => _deps.talkPlayer ?? _deps.audioPlayer;

  Reading? get _talkReading {
    if (_talkPlayer != null) {
      if (_ttsChoice case final tts?) {
        return (engine: 'provider', provider: tts.provider, own: isServerProvider(tts.provider));
      }
      if (_readModel != null) return (engine: 'model', provider: null, own: false);
    }
    return _deps.speechEngine == null ? null : (engine: 'device', provider: null, own: false);
  }

  String _modeName() {
    final key = switch (_settings.approvalMode) {
      'ask-writes' => 'askWrites',
      'ask-all' => 'askAll',
      'read-only' => 'readOnly',
      _ => 'autopilot',
    };
    return AgentLabels.forLocale(_settings.lang).t('mode.$key');
  }

  /// Who gets the answers' text to read it in a conversation this way; none: nobody new.
  Recipient? _talkReader(String way) {
    final reading = way == voiceWayChain ? _talkReading : null;
    return reading?.engine == 'provider' ? _recipientOf(reading!.provider!) : null;
  }

  /// What a permission for [provider]'s getting sound is kept under: the person's server or
  /// gateway by its address, as the consent for messages is.
  String _soundKey(String provider) => _recipientOf(provider)?.key ?? provider;

  /// A consent withdrawn in Settings: the background tasks stop (they would go on sending with
  /// nobody asked again), and the permission for that one's sound goes with it.
  void _withdrawn(String key) {
    _talk?.stopTasks();
    final kept = _settings.voiceChatConsent;
    if (kept.contains(key)) {
      _update({
        'voiceChatConsent': [
          for (final k in kept)
            if (k != key) k,
        ],
      }, apply: false);
    }
  }

  bool _talkAllowed(String way) => [..._recipients(), ?_talkReader(way)].every(_consent.has);

  /// Everything a conversation sends text to, allowed before its microphone opens: the run's
  /// recipients and a provider's voice. A conversation takes a run that waits for one as refused.
  Future<bool> _allowTalk(String way) async {
    // Asked from a conversation's Start: a double tap on it accepts nothing.
    _consentHeld = true;
    try {
      if (!await _gate.ensure()) return false;
      final reader = _talkReader(way);
      return reader == null || await _consentTo(reader);
    } finally {
      _consentHeld = false;
    }
  }

  /// What a conversation's own gates give, for their tests: each refuses what was not allowed,
  /// whatever called it.
  @visibleForTesting
  Future<String?> talkKey() => _liveKey();
  @visibleForTesting
  Future<String> talkHeard(RecordedAudio audio, {String lang = 'en-US'}) => _transcribeTalk(
    audio,
    lang: lang,
    context: () => null,
    signal: AbortController().signal,
    onProblem: (_) {},
  );
  @visibleForTesting
  SynthesizeSpeech? talkVoice() => _talkSynthesize((_) {});

  /// The question before the first sound goes to a provider.
  Future<bool> _askSound(String way, List<String> providers) async {
    final context = _navigator.currentContext;
    if (context == null || !mounted) return false;
    final chain = _talkRoute.chain;
    return askVoiceSound(
      context,
      to: providers.map(_nameOf).join(', '),
      lines: [soundSentence(way, chain, _nameOf), readSentence(way, chain, _nameOf)],
    );
  }

  /// The players of a conversation's readings: where there is a loudspeaker for samples, through
  /// it, with the reading's echo checked by [speaker].
  SpeechAudioPlayer Function()? _readingPlayer(SpeakerCheck speaker) {
    final talk = _talkPlayer;
    final output = _deps.talkOutput;
    // A device's own voice gives no samples: it is not one the echo can be taken out of.
    final engine = _talkReading?.engine;
    speaker.capable = talk != null && output != null && engine != null && engine != 'device';
    if (talk == null || output == null) return talk;
    return () => SpeakerPlayer(check: speaker, output: output, fallback: talk);
  }

  VoiceChatTransport _talkTransport(
    String way,
    bool Function() agentSpeaks,
    void Function(String? words) onProblem,
    SpeakerCheck speaker,
  ) {
    final lang = _spokenLang(way);
    final audio = _deps.liveAudio ?? platformLiveAudio;
    if (way == voiceWayLive) {
      return liveTransport(
        apiKey: _liveKey,
        lang: lang,
        // The chat's own language where it has one, as Google's list has it.
        langNow: () {
          final own = _controller?.value.chatLanguage ?? 'app';
          return own == 'app' ? null : liveLang(own);
        },
        providerName: _nameOf('google'),
        audio: audio,
      );
    }
    final player = _readingPlayer(speaker);
    final synthesize = _talkReading?.engine == 'provider'
        ? _talkSynthesize(onProblem, wav: _deps.talkOutput != null)
        : null;
    return chainTransport(
      transcribe: _talkTranscribe(onProblem),
      synthesize: synthesize,
      createPlayer: synthesize == null ? null : player,
      speak: synthesize == null ? _talkSpeaker(player, speaker) : null,
      lang: lang,
      agentSpeaks: agentSpeaks,
      audio: audio,
      speaker: speaker,
    );
  }

  /// The person's language as it is spoken (BCP-47), for a way of talking.
  String _spokenLang(String way) => speechLang(_settings.lang, [
    for (final l in WidgetsBinding.instance.platformDispatcher.locales) l.toLanguageTag(),
  ], way);

  /// What voice turn by turn hears and speaks with: the chain's.
  TurnsAudio _turnsAudio(
    bool Function() reading,
    void Function(String? words) onProblem,
    SpeakerCheck speaker,
  ) {
    final player = _readingPlayer(speaker);
    // The loudspeaker for samples takes WAV, and so does "Smart" interruption, which compares the
    // microphone with the reading's samples.
    final synthesize = _talkReading?.engine == 'provider'
        ? _talkSynthesize(
            onProblem,
            wav: _deps.talkOutput != null || _settings.voiceTurnsBargeInMode == 'auto',
          )
        : null;
    return (
      input: turnsInput(
        audio: _deps.liveAudio ?? platformLiveAudio,
        reading: reading,
        speaker: speaker,
      ),
      transcribe: _talkTranscribe(onProblem),
      synthesize: synthesize,
      createPlayer: synthesize == null ? null : player,
      speak: synthesize == null ? _talkSpeaker(player, speaker) : null,
      lang: _spokenLang(voiceWayChain),
    );
  }

  /// Google's key for the streamed way, from the vault at each connection - and only while its
  /// sound is allowed.
  Future<String?> _liveKey() async {
    if (!_settings.voiceChatConsent.contains(_soundKey('google'))) return null;
    final spec = _specOn('google', 'live');
    final ref = spec?.credentialRef;
    if (spec == null || ref == null) return null;
    return _keys.keyFor(ref, providerType: spec.providerType, baseURL: spec.baseURL);
  }

  /// The chain's speech to text for one conversation, told what it heard before.
  TranscribeAudio _talkTranscribe(void Function(String? words) onProblem) => withContext(
    (context) =>
        (recording, {required lang, required signal}) => _transcribeTalk(
          recording,
          lang: lang,
          context: context,
          signal: signal,
          onProblem: onProblem,
        ),
  );

  /// The chain's speech to text: on this device, or a provider's - which gets no sound the person
  /// did not allow it. [lang]: the chat's language, the model is told of.
  Future<String> _transcribeTalk(
    RecordedAudio audio, {
    required String lang,
    required String? Function() context,
    required AbortSignal signal,
    required void Function(String? words) onProblem,
  }) async {
    try {
      final String text;
      if (_deviceStt case final device?) {
        text = await device.transcribe(
          audio.bytes,
          locale: lang.isEmpty ? _settings.lang : lang,
          signal: signal,
        );
      } else {
        final stt = _sttChoice;
        final model = stt == null ? null : _transcriptionOf(stt.provider, stt.modelId);
        if (stt == null || model == null) throw Exception(dictationNoProvider);
        if (!_settings.voiceChatConsent.contains(_soundKey(stt.provider))) {
          throw Exception(dictationNotAllowed(_nameOf(stt.provider)));
        }
        text = await transcribeWith(model, told: true, context: context)(
          audio,
          lang: lang,
          signal: signal,
        );
      }
      onProblem(null);
      return text;
    } catch (error) {
      if (!signal.aborted) onProblem('$error'.replaceFirst('Exception: ', ''));
      rethrow;
    }
  }

  /// A provider's voice for the chain; null when it cannot be built (the device's voices read).
  /// [wav]: as WAV where the provider is asked for a format (Google answers WAV unasked).
  SynthesizeSpeech? _talkSynthesize(void Function(String? words) onProblem, {bool wav = false}) {
    final tts = _ttsChoice;
    final spec = tts == null ? null : _specOn(tts.provider, tts.modelId);
    final to = tts == null ? null : _recipientOf(tts.provider);
    if (tts == null || spec == null || to == null) return null;
    final synthesize = synthesizeWith(
      tts,
      spec,
      _keys,
      client: _imageClient,
      build: isGatewayProvider(tts.provider) ? _gatewaySpeech : null,
      models: _voiceModels,
      format:
          wav &&
              (tts.provider == 'openai' ||
                  isServerProvider(tts.provider) ||
                  isGatewayProvider(tts.provider))
          ? 'wav'
          : null,
    );
    return (text, {lang, required signal}) async {
      // The answer's text goes to the provider only once the person allowed it (before the
      // start).
      if (!_consent.has(to)) throw SpeechFailure(readNotAllowed(to.name));
      try {
        final audio = await synthesize(text, lang: lang, signal: signal);
        onProblem(null);
        return audio;
      } catch (error) {
        if (!signal.aborted) onProblem('$error');
        rethrow;
      }
    };
  }

  /// The sound check, where a conversation has a loudspeaker for samples: on a phone.
  VoidCallback? _soundCheck() {
    final microphone = _deps.checkAudio;
    final output = _deps.talkOutput;
    if (microphone == null || output == null) return null;
    return () {
      // The check has the microphone to itself.
      _talk?.stop();
      _turns?.stop();
      final over = _navigator.currentContext;
      if (over == null) return;
      unawaited(
        showSoundCheck(
          over,
          SoundCheckDevices(microphone: microphone, output: output, ordinary: _talkPlayer),
        ),
      );
    };
  }

  /// The device's voices, or the voice model on this device, for the chain: the model's played by
  /// a player of [player]. [speaker] is told when the device's voice is the one heard.
  SpeakText _talkSpeaker(SpeechAudioPlayer Function()? player, SpeakerCheck speaker) {
    final engine = _deps.speechEngine;
    SpeakText device() {
      final say = createDeviceSpeaker(
        engine!,
        voice: _settings.deviceVoice.isEmpty ? null : _settings.deviceVoice,
      );
      return (text, {lang, required onState}) {
        speaker.elsewhere();
        return say(text, lang: lang, onState: onState);
      };
    }

    final reader = _readModel;
    if (reader == null || player == null) return device();
    final own = createAudioSpeaker(
      synthesize: reader.synthesize(
        reader.model.voiceOf(_settings.readModelVoice),
        locale: _settings.lang,
      ),
      player: player,
    );
    return byModelLanguage(reader.model, own, engine == null ? own : device(), _settings.lang, () {
      if (mounted && _readOther == null) setState(() => _readOther = reader.model.label);
    });
  }

  /// Where Settings → Voice is, for the way to it from the block under it.
  final _voiceSectionKey = GlobalKey();

  Widget _voiceSection() {
    final s = _settings;
    final stt = resolveVoiceProvider(
      kind: 'transcription',
      chosen: s.sttProvider.isEmpty ? null : s.sttProvider,
      operator: _ownProvider,
      connected: _cloudConnected,
      listed: _listings.forVoice,
    );
    final tts = resolveVoiceProvider(
      kind: 'speech',
      chosen: s.ttsProvider.isEmpty ? null : s.ttsProvider,
      operator: _ownProvider,
      connected: _speechConnected,
      listed: _listings.forVoice,
    );
    final engine = _deps.speechEngine;
    // Who recognises dictation here: the browser's own service on the web, the device's where the
    // host gave one; none on Linux.
    final recognition = kIsWeb
        ? (browserRecognizer() == null ? null : browserRecognition)
        : (_deps.recognizer == null ? null : deviceRecognition);
    return FutureBuilder<List<SpeechVoice>>(
      future: engine == null ? null : _deviceVoices ??= engine.voices(),
      builder: (context, voices) => VoiceSection(
        connected: _speechConnected,
        listed: _listings.forVoice,
        nameOf: _nameOf,
        sttProvider: stt,
        // A provider chosen keeps the model chosen: another provider's listing does not have it,
        // so there the app's pick holds (the app's `setSttProvider`).
        onSttProvider: (id) => _update({'sttProvider': id, 'sttEngine': 'provider'}),
        sttListing: stt == null ? null : _listings.forVoice(stt),
        sttModel: s.sttModel,
        onSttModel: (id) => _update({'sttModel': id}),
        dictation: s.dictation,
        onDictation: (on) => _update({'dictation': on}),
        recognition: recognition,
        dictationEngine: s.dictationEngine,
        onDictationEngine: (e) => _update({'dictationEngine': e}),
        canRecord: _deps.capture != null,
        readAloud: s.readAloud,
        onReadAloud: (on) => _update({'readAloud': on}),
        // No player here: a provider's voice cannot be offered.
        readEngine: _deps.audioPlayer == null ? 'device' : s.readAloudEngine,
        onReadEngine: (e) => _update({'readAloudEngine': e}),
        ttsProvider: _deps.audioPlayer == null ? null : tts,
        onTtsProvider: (id) => _update({'ttsProvider': id}),
        ttsListing: tts == null ? null : _listings.forVoice(tts),
        ttsModel: s.ttsModel,
        onTtsModel: (id) => _update({'ttsModel': id}),
        ttsVoice: s.ttsVoice,
        onTtsVoice: (v) => _update({'ttsVoice': v}),
        deviceVoices: engine == null ? null : (voices.data ?? const []),
        deviceWords: _deps.voiceWords ?? browserVoiceWords,
        deviceVoice: s.deviceVoice,
        onDeviceVoice: (id) => _update({'deviceVoice': id}),
        locale: s.lang,
        canProvide: _deps.audioPlayer != null,
        deviceStt: _deps.speechModels == null
            ? null
            : DeviceSttOptions(
                speech: _deps.speechModels!,
                onDevice: s.sttEngine == 'device',
                model: s.deviceSttModel,
                onPick: (id) => _update({'sttEngine': 'device', 'deviceSttModel': id}),
                runtimeNote: deviceRuntimeNote,
                keptWhere: deviceKeptWhere,
                onOpenLink: (href) => _openLink(href),
              ),
        // Its audio plays through the same player as a provider's voice: none without one.
        deviceTts: _deps.voiceModels == null || _deps.audioPlayer == null
            ? null
            : DeviceTtsOptions(
                tts: _deps.voiceModels!,
                onDevice: s.readAloudEngine == 'model',
                model: s.readModel,
                voice: s.readModelVoice,
                onPick: (id) => _update({'readAloudEngine': 'model', 'readModel': id}),
                onVoice: (v) => _update({'readModelVoice': v}),
                runtimeNote: deviceRuntimeNote,
                keptWhere: deviceKeptWhere,
                onOpenLink: (href) => _openLink(href),
              ),
      ),
    );
  }

  AgentSettingsPanel _group(SettingsGroup group, AgentSnapshot? snapshot, bool remote, {Key? key}) {
    final c = _controller;
    return AgentSettingsPanel(
      key: key,
      group: group,
      showMcpApps: _deps.distribution.mcpApps,
      settings: _settings,
      update: _update,
      onReset: _reset,
      model: _model,
      effect: _effect,
      summarisers: group == SettingsGroup.advanced && !remote ? _summarisers : const [],
      onSummariser: remote ? null : (model) => unawaited(_chooseSummariser(model)),
      answering: _roles?.smart.model.label ?? _model.label,
      runWindow: switch (_roles) {
        final r? => switch (windowOfModels([r.smart.model, r.medium.model, r.cheap.model])) {
          > 0 && final window => window,
          _ => null,
        },
        null => null,
      },
      credentials: _keys,
      savedKeys: _savedKeys,
      onKeyChange: () => unawaited(_keysChanged()),
      lessons: snapshot?.learned ?? const [],
      onForget: c is LocalAgentController ? c.forgetSkill : null,
      facts: remote ? null : _facts,
      lessonDetails: remote ? null : () async => _deps.storage.notebook.list(),
      remote: remote,
      onDevice: _model.runtime == ModelRuntime.device,
      userSkills: remote ? null : _skills,
      pickSkillFile: _deps.pickSkillFile,
      onOpenLink: _openLink,
      semantic: remote || group != SettingsGroup.memory ? null : _semanticSection(),
      decisionName: _nameOf(_settings.decisionBy),
      decisionOffered: _cloudConnected.any(
        (p) => decisionModels.containsKey(p) || isServerProvider(p),
      ),
      decisions: remote || group != SettingsGroup.abilities
          ? null
          : DecisionPicker(
              device: _deps.decisionModel,
              by: _settings.decisionBy,
              name: _nameOf(_settings.decisionBy),
              providers: [
                for (final p in _cloudConnected)
                  if (decisionModels[p] case final model?)
                    SelectOption(p, '${_nameOf(p)} · $model')
                  else if (isServerProvider(p))
                    SelectOption(p, _nameOf(p)),
              ],
              onBy: (by) => unawaited(_chooseDecisions(by)),
              models: _serverDecisionModels(_settings.decisionBy),
              model: _settings.decisionModel,
              onModel: (id) => _update({'decisionModel': id}),
              runtimeNote: deviceRuntimeNote,
              keptWhere: deviceKeptWhere,
              onOpenLink: _openLink,
            ),
    );
  }

  /// Settings → Memory's "Search by meaning" (`search/semantic_ui.dart`). Shown, it reads the
  /// index (local, free) so the estimate is of what it holds now.
  Widget _semanticSection() {
    final on = _settings.semanticSearch;
    final connected = _cloudConnected;
    final saved = _settings.semanticProvider.isEmpty ? null : _settings.semanticProvider;
    final device = _deps.embeddingModel;
    final provider = on || (saved == deviceProvider && device != null)
        ? saved
        : resolveEmbeddingProvider(chosen: saved, operator: _ownProvider, connected: connected);
    // Read the files and chats once when the section is shown, never at each build.
    return _WhenShown(
      enabled: _settings.localSearch,
      run: () => unawaited(_searchIndex.refresh().catchError((Object _) {})),
      child: SemanticSearch(
        on: on,
        connected: connected,
        provider: provider,
        // The model saved belongs to the provider saved: another provider shown starts at its own.
        model: provider == saved ? _settings.semanticModel : '',
        stopped: SemanticOff.decode(_settings.semanticOff),
        listingOf: (id) {
          final l = _listings.of(id);
          return l == null ? null : (models: l.models, unread: l.embeddingsUnread);
        },
        settled: (id) => _listings.of(id) != null && !_listings.isReading(id),
        nameOf: _nameOf,
        progress: _searchIndex.progress,
        onSuggest: (id, model) => _update({'semanticProvider': id, 'semanticModel': model}),
        onTurnOn: (id, model) => unawaited(_semanticTo(id, model)),
        onOff: () => _update({'semanticSearch': false, 'semanticOff': ''}),
        onRefresh: (id) => unawaited(_refresh(id).catchError((Object _) {})),
        onStop: _searchIndex.pause,
        onResume: _searchIndex.resume,
        onRetry: _searchIndex.retry,
        device: device == null
            ? null
            : DeviceChoice(
                controller: device,
                runtimeNote: deviceRuntimeNote,
                keptWhere: deviceKeptWhere,
                onOpenLink: (href) => _openLink(href),
              ),
      ),
    );
  }

  /// Settings → Web search: shown when a connected provider can search (an agent on the device).
  bool _searchTab(bool remote) => !remote && _cloudConnected.any(canSearch);

  List<Widget> _tabBody(BuildContext context, AgentSnapshot? snapshot, bool remote) {
    final connected = _connected;
    final answering = _answeringProviders;
    switch (_tab) {
      case 'providers':
        return [
          AppSection(
            title: tr('set.providers'),
            children: [
              for (final p in _providers)
                ProviderRow(
                  provider: p,
                  connected: connected.contains(p.id),
                  inUse: answering.contains(p.id),
                  note: isOwnEndpoint(p.id) && connected.contains(p.id)
                      ? _chooseNote(p.id, at: 'providers') ?? _unreadNote(p.id, at: 'providers')
                      : _unreadNote(p.id, at: 'providers'),
                  actions: [
                    // A server that waits for the choice of its models cannot answer yet.
                    if (connected.contains(p.id) &&
                        !(answering.length == 1 && answering.contains(p.id)) &&
                        (!isOwnEndpoint(p.id) || _choiceProblemOf(p.id) == null))
                      AppButton(
                        key: ValueKey('use-${p.id}'),
                        label: tr('set.useForChat'),
                        small: true,
                        primary: true,
                        onPressed: () => _useForChat(p),
                      ),
                    // A server's rows: its models, its form, a check, and its removal.
                    if (p.server case final server?) ...[
                      AppButton(
                        key: ValueKey('server-models-${p.id}'),
                        label: tr('set.models'),
                        small: true,
                        onPressed: () => _open2((name: 'models', provider: p.id)),
                      ),
                      AppButton(
                        key: ValueKey('connect-${p.id}'),
                        label: tr('srv.edit'),
                        small: true,
                        onPressed: () => _openConnect(p),
                      ),
                      AppButton(
                        key: ValueKey('check-${p.id}'),
                        label: tr('set.recheck'),
                        small: true,
                        onPressed: () => unawaited(_check(server.provider)),
                      ),
                      Builder(
                        builder: (context) => AppButton(
                          key: ValueKey('remove-key-${p.id}'),
                          label: tr('common.delete'),
                          small: true,
                          danger: true,
                          onPressed: () => unawaited(_deleteServer(server, context)),
                        ),
                      ),
                    ] else ...[
                      // The gateway's rows too: its models and a check.
                      if (isGatewayProvider(p.id) && connected.contains(p.id))
                        AppButton(
                          key: ValueKey('server-models-${p.id}'),
                          label: tr('set.models'),
                          small: true,
                          onPressed: () => _open2((name: 'models', provider: p.id)),
                        ),
                      AppButton(
                        key: ValueKey('connect-${p.id}'),
                        label: p.addsServer
                            ? tr('srv.add')
                            : connected.contains(p.id)
                            ? tr('fl.change')
                            : tr('key.connect'),
                        small: true,
                        onPressed: () => _openConnect(p),
                      ),
                      if (isGatewayProvider(p.id) && connected.contains(p.id))
                        AppButton(
                          key: ValueKey('check-${p.id}'),
                          label: tr('set.recheck'),
                          small: true,
                          onPressed: () => unawaited(_check(p.id)),
                        ),
                    ],
                    if (connected.contains(p.id) &&
                        (p.kind == ProviderKind.cloud || p.kind == ProviderKind.backend))
                      Builder(
                        builder: (context) => AppButton(
                          key: ValueKey('remove-key-${p.id}'),
                          label: p.kind == ProviderKind.backend
                              ? tr('fl.disconnect')
                              : tr('set.remove'),
                          small: true,
                          danger: true,
                          onPressed: () => unawaited(_removeKey(p, context)),
                        ),
                      ),
                  ],
                ),
            ],
          ),
        ];
      case 'models':
        final model = _model;
        final provider = _providers.where((p) => p.modelsIn(_options).contains(model)).firstOrNull;
        final roles = remote || _roles == null ? null : _rolesInput;
        if (roles != null) {
          return [
            AppSection(
              title: tr('tiers.inUse'),
              children: [
                _inUseCard(context, roles),
                for (final p in _ownEndpoints) ?_chooseNote(p, at: 'models'),
                for (final p in _cloudConnected) ?_unreadNote(p, at: 'models'),
                if (roles.several)
                  for (final p in roles.connected) _providerCard(context, p, roles),
              ],
            ),
            _group(SettingsGroup.abilities, snapshot, remote),
            StatefulBuilder(
              builder: (context, setLocal) => DetailsCard(
                key: const ValueKey('advanced'),
                open: _advancedOpen,
                onToggle: (v) => setLocal(() => _advancedOpen = v),
                semanticLabel: tr('adv.title'),
                summary: Text(
                  tr('adv.title'),
                  style: DemoLook.read(context).text(weight: FontWeight.w600),
                ),
                children: [_group(SettingsGroup.advanced, snapshot, remote)],
              ),
            ),
          ];
        }
        return [
          AppSection(
            title: tr('tiers.inUse'),
            children: [
              if (!remote)
                for (final p in _ownEndpoints) ?_chooseNote(p, at: 'models'),
              if (!remote)
                for (final p in _cloudConnected) ?_unreadNote(p, at: 'models'),
              if (remote)
                Lead(tr('fl.setByServer'), key: const ValueKey('tiers-by-server'))
              else
                AppCard(
                  child: Gapped(
                    gap: 12,
                    children: [
                      Field(
                        label: tr('tiers.medium'),
                        below: Lead(tr('fl.mostSteps')),
                        child: SelectBox<String>(
                          key: const ValueKey('model-select'),
                          semanticLabel: tr('tiers.medium'),
                          value: model.id,
                          options: [
                            for (final m in _options)
                              if (m.runtime != ModelRuntime.server)
                                SelectOption(m.id, m.label, group: m.group),
                          ],
                          onChanged: _selectModel,
                        ),
                      ),
                      // (Connected, and its models not read: said above, with why.)
                      if (!_ready &&
                          provider != null &&
                          _chatWaitsOn == null &&
                          !_isConnected(provider))
                        Note(
                          tr('fl.modelWaits', {'model': model.short, 'provider': provider.name}),
                          tone: NoteTone.warn,
                        ),
                      if (_stillOn case final on?)
                        Note(
                          tr('fl.stillOn', {'model': on.short}),
                          key: const ValueKey('still-on'),
                        ),
                    ],
                  ),
                ),
            ],
          ),
          _group(SettingsGroup.abilities, snapshot, remote),
          StatefulBuilder(
            builder: (context, setLocal) => DetailsCard(
              key: const ValueKey('advanced'),
              open: _advancedOpen,
              onToggle: (v) => setLocal(() => _advancedOpen = v),
              semanticLabel: tr('adv.title'),
              summary: Text(
                tr('adv.title'),
                style: DemoLook.read(context).text(weight: FontWeight.w600),
              ),
              children: [_group(SettingsGroup.advanced, snapshot, remote)],
            ),
          ),
        ];
      case 'search' when _searchTab(remote):
        final connected = _cloudConnected;
        final provider = resolveSearchProvider(
          enabled: true,
          chosen: _settings.searchProvider.isEmpty ? null : _settings.searchProvider,
          operator: _ownProvider,
          connected: connected,
        );
        return [
          SearchSection(
            connected: connected,
            enabled: _settings.webSearch,
            onEnabled: (on) => _update({'webSearch': on}),
            provider: provider,
            onProvider: (id) => _update({'searchProvider': id, 'searchModel': ''}),
            listing: provider == null ? null : _listings.of(provider)?.models,
            model: _settings.searchModel,
            onModel: (id) => _update({'searchModel': id}),
            nameOf: _nameOf,
          ),
        ];
      case 'images' when !remote:
        final pictures = _deps.pictureModel;
        final provider = _devicePictures != null
            ? deviceImageProvider
            : resolveImageProvider(
                enabled: _settings.imageGeneration,
                chosen: _settings.imageProvider.isEmpty ? null : _settings.imageProvider,
                operator: _ownProvider,
                connected: _imageConnected,
              );
        return [
          ImagesSection(
            connected: _imageConnected,
            provider: provider,
            device: pictures == null || pictures.controllers.isEmpty
                ? null
                : () {
                    final current = pictures.of(_settings.deviceImageModel);
                    DeviceChoice choiceOf(DevicePicturesController c) => pictureChoice(
                      c,
                      web: pictures.platform.web,
                      runtimeNote: deviceRuntimeNote,
                      keptWhere: deviceKeptWhere,
                      onOpenLink: _openLink,
                    );
                    return DeviceOption(
                      choice: choiceOf(current),
                      models: pictureRows(pictures, choiceOf: choiceOf),
                      onModel: (id) => _update({'deviceImageModel': id}),
                      chosen: _devicePictures != null,
                      onPick: () =>
                          _update({'imageGeneration': true, 'imageProvider': deviceImageProvider}),
                      note: pictureNote(current.model),
                    );
                  }(),
            // The app's `setImageProvider`: a provider turns pictures on with it; Off turns them
            // off and keeps the choice. The model chosen stays: another provider's listing does
            // not have it, so there the app's pick holds.
            onProvider: (id) => _update(
              id.isEmpty
                  ? {'imageGeneration': false}
                  : {'imageGeneration': true, 'imageProvider': id},
            ),
            listing: provider == null ? null : _listings.of(provider)?.models,
            model: _settings.imageModel,
            onModel: (id) => _update({'imageModel': id}),
            pictures: _settings.pictures,
            onPictures: (choice) => _update({'pictures': choice}),
            nameOf: _nameOf,
          ),
        ];
      case 'voice':
        return [
          KeyedSubtree(key: _voiceSectionKey, child: _voiceSection()),
          // The voice modes are held by an agent on this device, with the app's own keys.
          if (_controller is! RemoteAgentController)
            ConversationBlock(
              settings: _talkSettings,
              route: _talkRoute,
              nameOf: _nameOf,
              onChange: (patch) => _update(patch, apply: false),
              onVoiceSettings: () {
                if (_voiceSectionKey.currentContext case final section?) {
                  unawaited(Scrollable.ensureVisible(section));
                }
              },
              onSoundCheck: _soundCheck(),
            ),
        ];
      case 'tools':
        return [
          ToolsSection(
            runJs: _settings.runJs,
            onRunJs: (on) => _update({'runJs': on}),
            runSql: _settings.runSql,
            onRunSql: (on) => _update({'runSql': on}),
            workspace: _settings.workspace,
            onWorkspace: (on) => _update({'workspace': on}),
            web: remote
                ? null
                : (
                    on: _settings.egress,
                    hosts: _settings.egressAllow,
                    fromChat: _settings.egressFromChat,
                    access: (
                      sites: _settings.siteKeys,
                      present: _siteKeyHosts,
                      read: (record) => readSiteHeaders(_deps.vault, record),
                      save: _saveSite,
                      remove: _removeSite,
                    ),
                    before: _sitesBefore,
                    onSwitch: (on) => _update({'egress': on}),
                    onHosts: (text) => _update({
                      'egressAllow': text,
                      if (_settings.egressFromChat.isNotEmpty)
                        'egressFromChat': keptChatSites(
                          _settings.egressFromChat,
                          _settings.egressAllow,
                          text,
                        ),
                    }),
                  ),
            askUser: remote
                ? null
                : (value: _settings.askUser, onChanged: (on) => _update({'askUser': on})),
            approvals: (
              mode: _settings.approvalMode,
              onChanged: (mode) => _update({'approvalMode': mode}),
            ),
          ),
          if (!remote) _selfLine(context),
        ];
      case 'memory':
        return [_group(SettingsGroup.memory, snapshot, remote)];
      case 'skills':
        return [_group(SettingsGroup.skills, snapshot, remote)];
      case 'mcp':
        return [
          _group(SettingsGroup.mcp, snapshot, remote),
          // With MCP off there is no list of servers: the app's own card is still here.
          if (!remote && !_settings.mcp) _selfCard(),
        ];
      default:
        final current = appearanceOf(_settings);
        final platform = View.of(context).platformDispatcher.platformBrightness;
        return [
          AppSection(title: tr('set.language'), children: [_language()]),
          AppSection(
            title: tr('set.appearance'),
            children: [
              LayoutBuilder(
                builder: (context, box) {
                  // A card wide enough for its name at the person's text size.
                  final card = 146 * MediaQuery.textScalerOf(context).scale(14) / 14;
                  final columns = (box.maxWidth / card).floor().clamp(1, 4);
                  final w = (box.maxWidth - 10 * (columns - 1)) / columns;
                  return Wrap(
                    spacing: 10,
                    runSpacing: 10,
                    children: [
                      for (final a in Appearance.values)
                        SizedBox(
                          width: w,
                          child: LookCard(
                            key: ValueKey('look-${a.name}'),
                            name: a.label,
                            selected: current == a,
                            onSelect: () => _update(a.patch),
                            glass: a == Appearance.glass,
                            contrast: a == Appearance.contrast,
                            chip: a.chip(
                              AgentChatTheme.resolve(
                                platformBrightness: platform,
                                preset: a.patch['preset'] == 'default'
                                    ? null
                                    : a.patch['preset']! as String,
                                theme: a.patch['theme']! as String,
                              ),
                            ),
                          ),
                        ),
                    ],
                  );
                },
              ),
              // A browser says when it is asked for less transparency; a device says only more
              // contrast (`app/solid.dart`), so that is all the apps say.
              Note(kIsWeb ? tr('set.appearanceNote') : tr('fl.appearanceNote')),
            ],
          ),
          _group(SettingsGroup.chatUi, snapshot, remote),
          BackupSection(key: _backupKey, deps: _backup),
          if (_updates case final updates?) UpdateSection(key: _updatesKey, updates: updates),
          AppSection(
            title: tr('set.data'),
            children: [
              PrivacyParts(consent: _consent, openLink: _openLink, onWithdraw: _withdrawn),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  AppButton(
                    key: const ValueKey('reset'),
                    label: tr('fl.resetSettings'),
                    small: true,
                    onPressed: _reset,
                  ),
                  Builder(
                    builder: (context) => AppButton(
                      key: const ValueKey('delete-all'),
                      label: tr('set.deleteAll'),
                      small: true,
                      danger: true,
                      onPressed: () => unawaited(_deleteEverything(context)),
                    ),
                  ),
                ],
              ),
              _legal(),
              const AppVersionLine(key: ValueKey('app-version')),
            ],
          ),
        ];
    }
  }

  // ── the chat ──────────────────────────────────────────────────────────────

  /// A failed answer's words (the app's `RunError`): named after the model that plans and
  /// answers (the Smart role's), with its known window.
  Widget _runError(BuildContext context, AgentController c, ChatMessageView m) {
    final look = DemoLook.read(context);
    final smart = _roles?.smart;
    final messages = c.value.messages;
    final at = messages.indexWhere((x) => x.id == m.id);
    final firstTurn = !messages.take(at < 0 ? 0 : at).any((x) => !x.isUser);
    final window = smart?.model.contextWindow;
    final said = runErrorWords(
      m.content,
      model: smart?.model.label,
      window: window != null && window > 0 ? window : null,
      firstTurn: firstTurn,
      serverName: _serverName,
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          said.text,
          key: ValueKey('run-error-${m.id}'),
          style: look.text(color: look.danger),
        ),
        if (said.tune && smart != null) ...[
          const SizedBox(height: 8),
          AppButton(
            key: const ValueKey('run-error-tune'),
            label: tr('tune.openFor', {'model': smart.model.label}),
            small: true,
            onPressed: () => _openTune(smart.provider, smart.model),
          ),
        ],
      ],
    );
  }

  /// The chat's thinking chip with the levels the roles' models take; null: the package's own.
  ComposerThinkingChip? _thinkingChip(BuildContext context) {
    final thinking = _chatThinking;
    if (thinking == null || thinking.offered.length < 2) return null;
    final l = AgentLabels.of(context);
    return ComposerThinkingChip(
      value: thinking.level,
      options: [
        for (final id in thinking.offered)
          (id: id, label: thinkingChoiceLabel(l, id, fellBack: thinking.fellBack)),
      ],
      onChange: (level) => _update({'thinking': settingsThinkingOf(level)}),
    );
  }

  Widget _chat(BuildContext context, Map<String, String> tokens) {
    final look = DemoLook.read(context);
    final c = _controller;
    final s = _settings;
    // The chip names the model the chat is ON: the chosen one once it is ready.
    final model = _stillOn ?? _model;
    final width = MediaQuery.sizeOf(context).width;
    final inset = width >= 641 ? 20.0 : 12.0;
    final gear = AppIconButton(
      key: const ValueKey('open-settings'),
      icon: AppIcons.gear,
      label: tr('chat.settings'),
      onPressed: () => openSettings(),
    );
    final brand = Padding(
      padding: const EdgeInsetsDirectional.only(start: 12, end: 4),
      // Under 360 px the mark alone: the bar keeps its buttons.
      child: width < 360 ? const AppMark() : AppBrand(size: 24, compact: width < 430),
    );
    // `.app .awr-chat__header`: the service bar - 62 px, 12 px from the top, a pill.
    final headerStyle = ChatHeaderStyle(
      margin: EdgeInsets.fromLTRB(inset, 12, inset, 0),
      // The chats' button sits in the pill's round end: as far from its side as from its top. A
      // phone keeps the room for the name.
      padding: EdgeInsetsDirectional.only(start: width < 430 ? 4 : 12, end: 8),
      height: 62,
      buttonRadius: 999,
      decoration: BoxDecoration(
        color: look.panel.withValues(alpha: 0.72),
        border: Border.all(color: look.borderStrong),
        borderRadius: BorderRadius.circular(999),
      ),
    );
    if (c == null) {
      // An agent on a server, not connected yet.
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppBar62(
            children: [
              AppBrand(compact: width < 430),
              const Spacer(),
              gear,
            ],
          ),
          Expanded(
            child: Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(
                  tr('fl.serverEmpty'),
                  textAlign: TextAlign.center,
                  style: look.text(size: 14, color: look.muted),
                ),
              ),
            ),
          ),
        ],
      );
    }
    final route = _dictationRoute;
    final recognizer = route == 'provider' ? _providerRecognizer : _deps.recognizer;
    final waits = c is RemoteAgentController
        ? null
        : switch (_chatWaitsOn) {
            final server? => _chooseNote(server, at: 'chat', bar: true),
            null => null,
          };
    // A conversation by voice with an agent on this device, where one of its ways can work here
    // and Settings → Voice has not switched it off. Its button only offers: a tap starts it.
    // While its background tasks go it stays, whatever the settings say now: they are listed.
    final talk =
        c is ConsentedAgentController &&
            (_tasksGo || _settings.voiceChat && (_talk?.active == true || _talkWays.isNotEmpty))
        ? _talkOf(c)
        : null;
    // Voice turn by turn with an agent on this device, whether a conversation is on or not.
    final turns = c is ConsentedAgentController ? _turnsOf(c) : null;
    // What the settings and the chat say now: after this frame, as it draws the chat again.
    if (talk != null || turns != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (talk != null && identical(_talk, talk)) talk.refresh();
        if (turns != null && identical(_turns, turns)) turns.refresh();
      });
    }
    return Builder(
      builder: (context) => AgentChat(
        key: ValueKey(c),
        voice: talk,
        voiceTurns: turns,
        labels: turns == null ? null : _turnsLabels(context),
        actions: _chatActions,
        // The app's readable column on a wide screen (`.app .awr-chat__body`: 52rem).
        columnMaxWidth: 832,
        // The consent asked before the box lets the message go: Cancel keeps it there. The send
        // path asks again (`ConsentedAgentController`), answered at once once it is given. Then
        // the chat fitted to the run's window, when a switch to a smaller model left it too long.
        beforeSend: c is ConsentedAgentController
            ? (_) async {
                if (!await _gate.ensure()) return false;
                await _prepareFit();
                return true;
              }
            : null,
        // A link of an answer opens in the platform's browser (a new tab on the web), as the
        // app's `target="_blank"`: only http(s) and mailto, on the person's tap.
        onOpenLink: (href) => _openLink(href, mail: true),
        // The assistant's notes: each change a card with Undo (the app's memory cards).
        toolCardBuilder: (context, call, _) =>
            _memoryCard(call) ?? _lessonCard(context, c, call) ?? _siteBlockedNote(call),
        // A change the assistant made to the app: a line with Undo.
        hostSettings: c is RemoteAgentController ? null : _host,
        // A run that failed says so in the app's words (`RunError`), never the provider's text;
        // one about the window or the output cap leads to that model's fine settings.
        // A search that did not run: the app's notice under the answer (`SearchFailed`).
        // A model the key could not use (`Unavailable`): in place of the run's error, or above
        // the answer when the run went on without it.
        contentBuilder: (context, m, fallback) {
          final run = m.isUser ? null : m.runId;
          final gone = _unavailable[run] ?? const <UnavailableModel>[];
          final unavailable = gone.isEmpty
              ? null
              : UnavailableNotice(
                  models: gone,
                  named: (_rolesInput?.connected.length ?? 0) > 1,
                  nameOf: _nameOf,
                  onModels: () => _open2(const (name: 'tiers', provider: null)),
                );
          // A model of the person's server that it does not serve: what it said, too.
          final saidToo = unavailable != null && serverSaidWords(m.content, _serverName) != null;
          final content = !m.error
              ? fallback
              : saidToo
              ? Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [unavailable, const SizedBox(height: 8), _runError(context, c, m)],
                )
              : (unavailable ?? _runError(context, c, m));
          final above = m.error ? null : unavailable;
          final failed = _searchFailures[run];
          final refused = _imageRefusals[run];
          // It says it saved a file this answer never wrote (`app/unwritten_claim.dart`).
          final claimed =
              !m.isUser &&
              !m.pending &&
              !m.error &&
              unwrittenClaims(m.content, writtenPaths(m)).isNotEmpty;
          if (failed == null && refused == null && above == null && !claimed) return content;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              if (above != null) ...[above, const SizedBox(height: 8)],
              content,
              if (claimed) ...[
                const SizedBox(height: 8),
                Note(tr('chat.noFileWritten'), key: const ValueKey('no-file-written')),
              ],
              if (refused != null) ...[
                const SizedBox(height: 8),
                Semantics(
                  key: const ValueKey('image-refused'),
                  liveRegion: true,
                  child: Gapped(
                    gap: 8,
                    children: [
                      for (final reason in refused) AppNote(tr('img.refused', {'reason': reason})),
                    ],
                  ),
                ),
              ],
              if (failed != null) ...[
                const SizedBox(height: 8),
                SearchFailedNotice(
                  failures: failed,
                  nameOf: _nameOf,
                  onSettings: () => openSettings('search'),
                ),
              ],
            ],
          );
        },
        // A step the person's server failed: what it said, in the chat's words.
        blockedText: (summary) => blockedStepWords(summary, _serverName),
        // A web search's results under its row: the query, each result's title as a link
        // (opened in the platform's browser), its site and date, its snippet.
        toolCallBuilder: (context, call, fallback) {
          if (call.name != 'web_search' || call.calling || call.ok == false) return fallback;
          final search = webSearchOf(call.output);
          if (search == null) return fallback;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              fallback,
              SearchResultsView(search: search, onOpen: _openLink),
            ],
          );
        },
        // Before the first message, the app's empty state: a greeting and three things to try,
        // each sent as the message (`EmptyState`); dimmed until the agent is ready.
        emptyState: ValueListenableBuilder<AgentSnapshot>(
          valueListenable: c,
          builder: (context, v, _) => ChatEmptyState(
            enabled: v.isReady && !v.isRunning && c.runRefusal() == null,
            onPick: (words) => unawaited(c.run(words)),
          ),
        ),
        controller: c,
        headerStart: brand,
        headerEnd: gear,
        headerStyle: headerStyle,
        // The model chip: the app's quick menu - Auto, Auto across providers, one model of any
        // connected provider for everything, All models… - then your own server and the model
        // on the device. The agent is built again on the choice, the conversation kept.
        model: c is RemoteAgentController ? null : _modelChip(model),
        // The thinking chip: the controller's level for the NEXT run - the same setting as
        // Settings → Models → Advanced.
        // No chip where no model can be told to think (on this device).
        showThinking: s.thinkingChip && _chatThinking?.offered.isEmpty != true,
        thinking: s.thinkingChip ? _thinkingChip(context) : null,
        showCommands: s.commands,
        commands: s.orchestrate
            ? chatCommands(c, onDevice: c is LocalAgentController ? c.config.model : null)
            : const [],
        textOnly: !s.attachments,
        // Files off: the whole text goes (nothing is kept to read the rest from).
        longText: s.messageLimit
            ? ComposerLongText(maxInputChars: 4000, excerptChars: s.workspace ? 4000 : null)
            : null,
        showMic: s.dictation,
        // A Listen button on each answer (Settings → Voice): the device's voices, a provider's,
        // or a voice model on this device.
        readAloud: _readAloud(),
        // A picture being made on this device: how far it is, with Stop (the app's
        // `DeviceImageLine`). A piece the model on this device could not read (another
        // language): said above the composer until dismissed.
        composerBuilder:
            _readOther == null &&
                _readReplaced == null &&
                _devicePictures == null &&
                waits == null &&
                _fit.notice == null
            ? null
            : (context, _, fallback) => Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // A server's models have to be chosen before it answers.
                  ?waits,
                  // The chat summarised to fit a smaller window, or too long for it.
                  if (_fit.notice case final notice?)
                    ComposerNotice(
                      boxKey: const ValueKey('fit-notice'),
                      dismissKey: const ValueKey('fit-notice-dismiss'),
                      text: fitWords(notice),
                      onDismiss: _fit.dismiss,
                    ),
                  if (_devicePictures case final pictures?) DeviceImageLine(device: pictures),
                  if (_readOther != null)
                    ReadOtherNotice(
                      model: _readOther!,
                      onDismiss: () => setState(() => _readOther = null),
                    ),
                  if (_readReplaced case final provider?)
                    ReadReplacedNotice(
                      provider: provider,
                      onDismiss: () => setState(() => _readReplaced = null),
                    ),
                  Flexible(child: fallback),
                ],
              ),
        speech: recognizer == null || route == null
            ? null
            : ComposerSpeechOptions(createRecognizer: recognizer),
        files: c is LocalAgentController ? _files : null,
        // Every PDF read as text, as the app's (`convert: 'always'`): short whole in the message,
        // long kept whole in the workspace with its beginning in the message (`files/pdf.dart`).
        // An agent on a server gets the file itself.
        convertFile: c is LocalAgentController && _deps.pdf != null
            ? (f) => _convertFile(f, s)
            : null,
        convert: 'always',
        // Files off (Settings → Tools): no Files panel nor its button, and an
        // attachment goes with its message only; the pictures an answer made still show.
        showFilesPanel: s.filesPanel && s.workspace,
        showChatSearch: s.chatSearch,
        showFileSearch: s.fileSearch,
        keepAttachments: s.workspace,
        historyWidth: _layout.historyWidth,
        filesWidth: _layout.filesWidth,
        onHistoryWidthChange: (w) => _keepLayout(_layout.withHistoryWidth(w)),
        onFilesWidthChange: (w) => _keepLayout(_layout.withFilesWidth(w)),
        openFolders: _layout.openFolders,
        onOpenFoldersChange: (folders) => _keepLayout(_layout.withOpenFolders(folders)),
        // Their questions come here; an agent on a server has its own servers.
        mcp: _source == null && s.mcp ? _deps.mcp : null,
        // MCP Apps: where the build draws them (`distribution.dart`: every build), a server's apps
        // on an origin of their own (`mcp_apps.dart`) - in the chat, or in a window of their own
        // on Linux / Windows.
        showApps: s.mcp && s.mcpApps && _deps.distribution.mcpApps,
        mcpApps: _source == null && s.mcp && s.mcpApps ? _appsFor(c) : null,
        onOpenElicitationLink: openElicitationLink,
        history: s.history ? _chats : null,
        historySource: _source,
        transcript: TranscriptOptions(
          showThoughts: s.showThoughts,
          showToolCalls: s.showToolCalls,
          showUsage: s.showUsage,
          // The lesson cards say it.
          showLearned: false,
        ),
        showTotalUsage: s.showUsage,
        showContext: s.contextMeter && s.maxTotalTokens > 0 ? s.maxTotalTokens : null,
        preset: s.preset == 'default' ? null : s.preset,
        theme: s.theme,
        skin: _solidGlass(context) ? 'default' : s.skin,
        tokens: tokens,
        locale: s.lang,
      ),
    );
  }
}

/// A screen above the chat: its name and, for Connect, the provider.
typedef AppScreenEntry = ({String name, String? provider});

/// The providers the chat may be on, their models in use and the one it is on.
typedef ChatLists = ({List<String> connected, List<ProviderListing> listings, String operator});

/// The declaration's view of the app (`self_settings.dart`): what Settings shows and calls.
class _SelfControls implements SelfControls {
  _SelfControls(this.app);
  final DemoAppState app;

  @override
  DemoSettings get settings => app._settings;
  @override
  void update(Map<String, Object?> patch) => app._update(patch);

  /// The chat a change is for: the one whose run is asking, else the one in view.
  String? get _asking {
    final run = app._runs.current;
    return run?.chat ?? run?.session ?? app._controller?.value.sessionId;
  }

  @override
  String get chatLanguage => app._controller?.getChatLanguage(sessionId: _asking) ?? 'app';
  @override
  set chatLanguage(String value) {
    app._controller?.setChatLanguage(value, sessionId: _asking);
  }

  @override
  String get appSpeechLanguage => app._spokenLang(voiceWayChain);

  @override
  List<String> get connected => app._chatLists?.connected ?? const [];
  @override
  List<ProviderListing> get listings => app._chatLists?.listings ?? const [];
  @override
  RoleModel? get chatModel => app._listings.chatModel;
  @override
  Map<String, RoleModel> get roleChoices => app._listings.choices;
  @override
  bool? get across => app._listings.across;
  @override
  void useAuto({required bool across}) => app._useAuto(across: across);
  @override
  void useChatModel(RoleModel model) => app._useChatModel(model);
  @override
  void chooseRole(String tier, RoleModel? model) => unawaited(app._listings.choose(tier, model));
  @override
  String nameOf(String provider) => app._nameOf(provider);

  @override
  List<String> get imageMakers => app._imageConnected.where(canMakeImages).toList();
  @override
  String? get imageMaker => resolveImageProvider(
    enabled: true,
    chosen: settings.imageProvider.isEmpty ? null : settings.imageProvider,
    operator: app._ownProvider,
    connected: app._imageConnected,
  );
  @override
  bool get deviceImageReady =>
      app._deps.pictureModel?.of(settings.deviceImageModel).status.ready ?? false;
  @override
  String? get searchProvider => resolveSearchProvider(
    enabled: true,
    chosen: settings.searchProvider.isEmpty ? null : settings.searchProvider,
    operator: app._ownProvider,
    connected: app._cloudConnected,
  );

  @override
  String? get speechProvider => resolveVoiceProvider(
    kind: 'speech',
    chosen: settings.ttsProvider.isEmpty ? null : settings.ttsProvider,
    operator: app._ownProvider,
    connected: app._speechConnected,
    listed: app._listings.forVoice,
  );
  @override
  bool get playsAudio => app._deps.audioPlayer != null;
  @override
  bool get hasVoiceModels => app._deps.voiceModels != null;
  @override
  Future<List<SpeechVoice>> deviceVoices() async {
    final engine = app._deps.speechEngine;
    return engine == null ? const [] : await (app._deviceVoices ??= engine.voices());
  }

  @override
  String get defaultVoiceWords => (app._deps.voiceWords ?? browserVoiceWords).defaultVoice;
  @override
  List<String> get skills => [
    for (final s in builtinSkills) s.name,
    for (final s in app._skills.skills) s.name,
  ];

  @override
  McpServers get servers => app._deps.mcp;
  @override
  List<({String id, String name})> get unconnected => [
    for (final p in app._providers)
      if ((p.kind == ProviderKind.cloud || p.addsServer) && !app._isConnected(p))
        (id: p.id, name: p.name),
  ];
  @override
  List<({String id, String name})> get pages => [
    for (final t in settingsTabs)
      if (app._hasTab(t.id, false)) (id: t.id, name: t.label),
  ];

  @override
  bool openSettings(String page) {
    // Another page of Settings would drop what is typed there and not saved.
    if (app._unsaved.any) return false;
    app.openSettings(page);
    return true;
  }

  @override
  void openProvider(String id) {
    final p = app._providers.where((p) => p.id == id).firstOrNull;
    if (p != null) app._openConnect(p);
  }

  @override
  bool openMcpForm(McpPrefill form) {
    if (app._unsaved.any) return false;
    app._mcpPrefill = form;
    app.openSettings('mcp');
    return true;
  }
}

/// A screen of the app: it replaces the one under it at once, as the web app's screens do (no
/// slide, no fade).
class _ScreenPage extends Page<void> {
  const _ScreenPage({required LocalKey super.key, required this.child});
  final Widget child;

  @override
  Route<void> createRoute(BuildContext context) => _ScreenRoute(this);
}

class _ScreenRoute extends PageRoute<void> {
  _ScreenRoute(_ScreenPage page) : super(settings: page);

  // The page as it is now: a rebuild of the shell hands a new one under the same key.
  Widget get _child => (settings as _ScreenPage).child;

  @override
  Duration get transitionDuration => Duration.zero;

  @override
  Duration get reverseTransitionDuration => Duration.zero;

  @override
  bool get maintainState => true;

  @override
  Color? get barrierColor => null;

  @override
  String? get barrierLabel => null;

  @override
  Widget buildPage(BuildContext context, Animation<double> animation, Animation<double> _) =>
      _child;
}

/// Secrets "Delete everything" could not remove: [what] is still on this device.
class _SecretsLeft implements Exception {
  const _SecretsLeft(this.what, this.cause);
  final String what;

  /// What the system's store of secrets said: never a secret, only its error.
  final Object cause;
  @override
  String toString() {
    final said = '$cause';
    return '${tr('fl.delete.left', {'what': what})} '
        '(${said.length > 200 ? '${said.substring(0, 200)}…' : said})';
  }
}

/// Calls [run] when it is first shown with [enabled] true, and each time [enabled] turns true
/// while it is shown - not at each build.
class _WhenShown extends StatefulWidget {
  const _WhenShown({required this.enabled, required this.run, required this.child});
  final bool enabled;
  final VoidCallback run;
  final Widget child;

  @override
  State<_WhenShown> createState() => _WhenShownState();
}

class _WhenShownState extends State<_WhenShown> {
  @override
  void initState() {
    super.initState();
    if (widget.enabled) widget.run();
  }

  @override
  void didUpdateWidget(_WhenShown old) {
    super.didUpdateWidget(old);
    if (widget.enabled && !old.enabled) widget.run();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
