// The app's shell: the start screen while nothing is connected, a provider's Connect screen,
// Settings with its tabs - each control changing the config the agent is BUILT with
// (`createAgentWith` records it) or the chat's own props -, the model chip switching the model
// without a new chat, a model on this device through the scripted runtime, the settings kept
// across a restart, and no overflow at 320 px.
//
// GUARD (with `settings_store_test.dart`): a key typed into the page goes to the vault and
// nowhere else - not the demo's database, not a log line.

// The app keeps its chats, memory, notebook and workspace in the sembast stores of
// dudko_agent_flutter (deprecated: the storage ports replace them, and the app moves to them in
// a later change).
// ignore_for_file: deprecated_member_use

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/gestures.dart' show TapGestureRecognizer;
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/voice_session.dart' show GeminiLiveAudio;
import 'package:dudko_agent_app/device_chat/built_in.dart';
import 'package:dudko_agent_app/device_chat/web_chat.dart';
import 'package:dudko_agent_app/tts/tts_model.dart' show DeviceTts;
import 'package:dudko_agent_app/decisions/classifier.dart' show DeviceDecisionController;
import 'package:dudko_agent_app/pictures/pictures.dart' show DevicePictures;
import 'package:dudko_agent_app/search/device/model.dart' show DeviceModelController;
import 'package:dudko_agent_app/app/images.dart';
import 'package:dudko_agent_app/app/images_ui.dart';
import 'package:dudko_agent_app/app/tools_ui.dart';
import 'package:dudko_agent_app/app/voice.dart'
    show readNotAllowed, dictationNotAllowed, dictationFailedText;
import 'package:dudko_agent_app/app/voice_ui.dart';
import 'package:dudko_agent_sqlite/sql_tools.dart';
import 'package:dudko_agent_app/app/controls.dart';
import 'package:dudko_agent_app/app/look.dart';
import 'package:dudko_agent_app/app/empty_state.dart';
import 'package:dudko_agent_app/app/screens.dart';
import 'package:dudko_agent_app/app/search_ui.dart' show SearchSection;
import 'package:dudko_agent_app/backup/backup_section.dart';
import 'package:dudko_agent_app/backup/keys.dart';
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/device_models.dart';
import 'package:dudko_agent_app/distribution.dart';
import 'package:dudko_agent_app/search/tools.dart';
import 'package:dudko_agent_app/servers/own_server.dart';
import 'package:dudko_agent_app/app/helpers.dart' show helperTool;
import 'package:dudko_agent_app/settings/agent_config.dart';
import 'package:dudko_agent_app/settings/controls.dart';
import 'package:dudko_agent_app/settings/models.dart';
import 'package:dudko_agent_app/update/installer.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_app/engines/pdf_engine.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/skills/skills_section.dart';
import 'package:dudko_agent_app/speech/stt_model.dart' show DeviceSpeech;
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/update/web_update.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'helpers/fake_device.dart';
import 'helpers/fake_listings.dart';
import 'helpers/scripted_gemini.dart';

/// The device's voices, scripted: what was read, in order.
class FakeSpeechEngine implements DeviceSpeechEngine {
  final said = <String>[];
  var cancelled = 0;
  @override
  Future<List<SpeechVoice>> voices() async => const [
    SpeechVoice(id: 'Samantha|en-US', name: 'Samantha', lang: 'en-US'),
    SpeechVoice(id: 'Daniel|en-GB', name: 'Daniel', lang: 'en-GB'),
  ];
  @override
  Future<void> say(
    String text, {
    String? lang,
    SpeechVoice? voice,
    double rate = 1,
    void Function()? onStart,
  }) async {
    said.add('${voice?.id ?? '-'}: $text');
    onStart?.call();
  }

  @override
  void cancel() => cancelled++;
  @override
  bool pause() => false;
  @override
  void resume() {}
}

/// A player that plays nothing (a provider's voice offered).
class SilentPlayer extends SpeechAudioPlayer {
  @override
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  }) async => onEnded();
  @override
  void pause() {}
  @override
  Future<void> resume() async {}
  @override
  Future<void> stop() async {}
}

/// A microphone that hands back a second of silence as WAV, counting what it was told.
class FakeCapture implements AudioCaptureLike {
  static final made = <FakeCapture>[];
  FakeCapture() {
    made.add(this);
  }
  var started = 0;
  var stopped = 0;
  var cancelled = 0;
  @override
  Future<void> start() async => started += 1;
  @override
  Future<CapturedAudio> stop() async {
    stopped += 1;
    return CapturedAudio(bytes: Uint8List(32000), mediaType: 'audio/wav');
  }

  @override
  Future<void> cancel() async => cancelled += 1;
}

// Shaped like a key, made here: no real credential is in this file.
final fakeKey = 'AIza${'Zz09' * 9}';
final fakeToken = 'tok-${'q7Wx' * 8}';

/// The image model the app picks from Google's recorded listing.
const ImageChoice nanoBanana = (
  provider: 'google',
  modelId: 'gemini-3.1-flash-image',
  label: 'Nano Banana 2',
  references: true,
);

class Harness {
  Harness(this.db, this.vault, {this.storage});
  final Database db;

  /// Where the app keeps its data when it is not sembast over [db] (the storage ports).
  final AppStorage? storage;
  final MemoryVaultForTests vault;
  final built = <AgentConfig>[];
  final logs = <String>[];
  final listings = FakeListings();
  late final keys = ProviderCredentialStore(vault);

  AgentConfig get config => built.last;

  Future<String> dump() async {
    final records = await StoreRef<String, Object?>.main().find(db);
    return jsonEncode({for (final r in records) r.key: '${r.value}'});
  }
}

var _dbs = 0;

Future<Harness> harness(WidgetTester tester, {bool googleKey = true, AppStorage? storage}) async {
  final db = (await tester.runAsync(() => databaseFactoryMemory.openDatabase('app-${_dbs++}')))!;
  final h = Harness(db, MemoryVaultForTests(), storage: storage);
  if (googleKey) {
    await h.keys.saveKey(ref: 'google', providerType: 'google', apiKey: fakeKey);
  }
  return h;
}

Future<DemoAppState> pumpApp(
  WidgetTester tester,
  Harness h, {
  Size size = const Size(390, 844),
  DeviceModelPicker? models,
  LocalModelController<OnDeviceLanguageModel>? device,
  BuiltInProbe? builtIn,
  WebDeviceChat? webChat,
  Map<String, String> options = const {},
  // The names of [options] a link gave.
  Set<String> linked = const {},
  PickSkillFile? pickSkillFile,
  SaveBackupFile? saveBackup,
  PickBackupFile? pickBackup,
  http.Client? remoteClient,
  McpServers? servers,
  http.Client? listingClient,
  bool listOnOpen = true,
  Distribution? distribution,
  AgentConfig Function(AgentConfig config)? alter,
  Future<void> Function(Uri url)? openLink,
  http.Client? modelClient,
  DeviceSpeechEngine? speechEngine,
  SpeechAudioPlayer Function()? audioPlayer,
  // A conversation by voice: its microphone and loudspeaker, and the player of a provider's voice.
  GeminiLiveAudio Function()? liveAudio,
  SpeechAudioPlayer Function()? talkPlayer,
  DeviceVoiceWords? voiceWords,
  CreateAudioCapture? capture,
  PdfTextEngine? pdf,
  DeviceModelController? embeddingModel,
  DeviceSpeech? speechModels,
  DeviceTts? voiceModels,
  DeviceDecisionController? decisionModel,
  DevicePictures? pictureModel,
  DeriveKey? backupDerive,
  bool storageFailed = false,
  // Under the root that builds the page again on another storage (`DemoRoot`), as the app runs.
  bool root = false,
  // What the root does when the storage was lost (only under [root]).
  Future<void> Function()? restartStorage,
  UpdateInstaller? updater,
  Future<String> Function()? appVersion,
  WebBuild? webBuild,
  void Function()? Function(bool Function() losing)? askBeforeLeaving,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final mcp =
      servers ??
      McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
      );
  final print = debugPrint;
  debugPrint = (String? message, {int? wrapWidth}) => h.logs.add('$message');
  addTearDown(() => debugPrint = print);
  final deps = DemoDeps(
    storage: h.storage ?? SembastStorage(h.db),
    storageFailed: storageFailed,
    vault: h.vault,
    mcp: mcp,
    models: models,
    device: device,
    builtIn: builtIn,
    webChat: webChat,
    options: options,
    linked: linked,
    pickSkillFile: pickSkillFile,
    saveBackup: saveBackup,
    pickBackup: pickBackup,
    // One round of the key derivation (the real 600,000 run in `backup_test.dart`).
    backupDerive: backupDerive ?? (p, salt, _) => pbkdf2Sha256(p, salt, 1),
    remoteClient: remoteClient,
    openLink: openLink ?? (_) async {},
    distribution: distribution,
    listingClient: listingClient ?? h.listings.client,
    modelClient: modelClient,
    speechEngine: speechEngine,
    audioPlayer: audioPlayer,
    liveAudio: liveAudio,
    talkPlayer: talkPlayer,
    capture: capture,
    voiceWords: voiceWords,
    listOnOpen: listOnOpen,
    pdf: pdf,
    embeddingModel: embeddingModel,
    speechModels: speechModels,
    voiceModels: voiceModels,
    decisionModel: decisionModel,
    pictureModel: pictureModel,
    updater: updater,
    appVersion: appVersion,
    webBuild: webBuild,
    askBeforeLeaving: askBeforeLeaving,
    createAgentWith: (config) {
      h.built.add(config);
      return createAgent(alter?.call(config) ?? config);
    },
  );
  await tester.pumpWidget(
    root
        ? DemoRoot(key: UniqueKey(), deps: deps, restartStorage: restartStorage)
        : DemoApp(key: UniqueKey(), deps: deps),
  );
  await settle(tester);
  return tester.state<DemoAppState>(find.byType(DemoApp));
}

/// The page's own work (the database, the vault, the agent's creation) is real async.
Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

/// Settings on [tab], from the chat's gear (or the tab of Settings already open).
Future<void> openSettings(WidgetTester tester, String tab) async {
  // From a Connect screen above Settings: one level up.
  if (find.byKey(const ValueKey('settings-screen')).evaluate().isEmpty &&
      find.byKey(const ValueKey('open-settings')).evaluate().isEmpty) {
    await tap(tester, find.byKey(const ValueKey('screen-back')));
  }
  if (find.byKey(const ValueKey('settings-screen')).evaluate().isEmpty) {
    await tap(tester, find.byKey(const ValueKey('open-settings')));
  }
  await tap(tester, find.byKey(ValueKey('tab-$tab')));
}

/// A provider's Connect screen, from Settings → Providers.
Future<void> openConnect(WidgetTester tester, String provider) async {
  await openSettings(tester, 'providers');
  await tap(tester, find.byKey(ValueKey('connect-$provider')));
}

Future<void> tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder.first);
  await tester.pump();
  await tester.tap(finder.first);
  await settle(tester);
}

Future<void> choose(WidgetTester tester, String key, String label) async {
  await tap(tester, find.byKey(ValueKey(key)));
  // A long menu unfolds item by item: its last rows once it is open.
  await tester.pump(const Duration(milliseconds: 400));
  await tester.ensureVisible(find.text(label).last);
  await tester.pump();
  await tester.tap(find.text(label).last);
  await settle(tester);
}

Future<void> type(WidgetTester tester, String key, String text) async {
  final field = find.descendant(of: find.byKey(ValueKey(key)), matching: find.byType(TextField));
  await tester.ensureVisible(field);
  await tester.enterText(field, text);
  await settle(tester);
}

/// A provider's key typed into its Connect screen's form and connected: checked by its listing,
/// stored, then the roles screen - and "Start chatting" back to the chat.
Future<void> connectKey(WidgetTester tester, String key, {bool start = true}) async {
  await type(tester, 'key-input', key);
  await tap(tester, find.byKey(const ValueKey('key-connect')));
  await settle(tester);
  if (start && find.byKey(const ValueKey('roles-continue')).evaluate().isNotEmpty) {
    await tap(tester, find.byKey(const ValueKey('roles-continue')));
  }
}

/// The chat, also under a screen above it.
/// Send [text] and wait for its run to end (the scripted provider answers at once; a retry's
/// wait runs on the test's clock, 100 ms a turn).
Future<ChatMessageView> runTo(WidgetTester tester, AgentController c, String text) async {
  unawaited(c.run(text));
  // At least a few frames after the last consent answered: the next one may follow it.
  var least = 2;
  for (var i = 0; i < 600 && (i < least || c.value.isRunning); i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
    await tester.pump(const Duration(milliseconds: 100));
    // The consent before the first message to each recipient (privacy_test.dart): Continue.
    final consent = find.byKey(const ValueKey('consent-continue'));
    if (consent.evaluate().isNotEmpty) {
      // Scrolled into view first, whatever the screen's size (the buttons stay under the words).
      await tester.ensureVisible(consent);
      await tester.pump();
      await tester.tap(consent);
      await tester.pump();
      least = i + 4;
    }
  }
  expect(c.value.isRunning, isFalse);
  return c.value.messages.lastWhere((m) => !m.isUser);
}

AgentChat chatOf(WidgetTester tester) =>
    tester.widget<AgentChat>(find.byType(AgentChat, skipOffstage: false));

/// The look chosen in Settings → App and data → Appearance (its card's name), or null.
String? lookChosen(WidgetTester tester) => [
  for (final a in Appearance.values)
    if (tester.widget<LookCard>(find.byKey(ValueKey('look-${a.name}'))).selected) a.name,
].singleOrNull;

/// The name in the bar, as it reads.
String appName(WidgetTester tester) =>
    tester.widget<Text>(find.byKey(const ValueKey('app-name')).first).textSpan!.toPlainText();

/// Searches the web in its first request, then answers in words.
class _SearchesOnce extends LanguageModel {
  var _searched = false;

  @override
  String get provider => 'anthropic.messages';

  @override
  String get modelId => 'searches-once';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    if (!_searched && (options.tools ?? const []).any((t) => t.name == 'web_search')) {
      _searched = true;
      yield const ToolCallStreamPart(
        toolCallId: 'search-1',
        toolName: 'web_search',
        inputText: '{"query": "paris"}',
      );
      yield const FinishPart(finishReason: 'tool-calls', usage: Usage.empty);
      return;
    }
    yield const TextDeltaPart('Here is what I know.');
    yield const FinishPart(finishReason: 'stop', usage: Usage.empty);
  }
}

/// Reads [url] with web_fetch in each run's first request, then says so - once [held] is done.
class _Reads extends LanguageModel {
  _Reads(this.url);
  final String url;
  Completer<void>? held;
  var _calls = 0;

  /// The system prompt of each run's first request.
  final systems = <String>[];

  @override
  String get provider => 'google.generative-ai';

  @override
  String get modelId => 'reads';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    if (options.messages.last.role != 'tool') {
      systems.add(options.system ?? '');
      yield ToolCallStreamPart(
        toolCallId: 'read-${_calls++}',
        toolName: 'web_fetch',
        inputText: jsonEncode({'url': url}),
      );
      yield const FinishPart(finishReason: 'tool-calls', usage: Usage.empty);
      return;
    }
    await held?.future;
    yield const TextDeltaPart('I have read it.');
    yield const FinishPart(finishReason: 'stop', usage: Usage.empty);
  }
}

/// The app's config with [model] answering in one step, and a transport of the test's own in place
/// of the network ([read] gets each address requested). The policy is the app's otherwise.
AgentConfig Function(AgentConfig) _reading(_Reads model, List<String> read) => (c) {
  final e = c.egress as EgressPolicy?;
  return c.copyWith(
    model: model,
    planner: model,
    synthesizer: model,
    planning: false,
    synthesize: false,
    clear: const {'executorTiers'},
    egress: e == null
        ? null
        : EgressPolicy(
            allow: e.allow,
            ask: e.ask,
            onAllowHost: e.onAllowHost,
            fetch: (request) async {
              read.add('${request.url}');
              return EgressResponse(
                status: 200,
                headers: const {'content-type': 'text/plain'},
                url: '${request.url}',
                body: Stream.value(utf8.encode('The page.')),
              );
            },
          ),
  );
};

/// Frames until [done], the consent before the first message to a recipient answered on the way.
Future<void> _until(WidgetTester tester, bool Function() done, String what) async {
  for (var i = 0; i < 300 && !done(); i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
    await tester.pump(const Duration(milliseconds: 100));
    final consent = find.byKey(const ValueKey('consent-continue'));
    if (consent.evaluate().isNotEmpty) {
      await tester.ensureVisible(consent);
      await tester.pump();
      await tester.tap(consent);
      await tester.pump();
    }
  }
  expect(done(), isTrue, reason: what);
}

/// A button of the site card: `approve-` (Once), `always-` or `deny-`.
Finder _siteButton(String which) => find.descendant(
  of: find.byType(SiteConsentCard),
  matching: find.byWidgetPredicate(
    (w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith(which),
  ),
);

Future<void> _answer(WidgetTester tester, String which) async {
  // The card rises in, and the chat scrolls to its end: still before the tap.
  await settle(tester);
  await tester.ensureVisible(_siteButton(which));
  await settle(tester);
  await tester.tap(_siteButton(which));
  await tester.pump();
}

void main() {
  group('a site off the list is asked about in the chat', () {
    const page = 'https://example.com/page';
    const listed = 'en.wikipedia.org, api.github.com';
    List<String> allow(AgentConfig c) => (c.egress! as EgressPolicy).allow!;

    Future<void> send(WidgetTester tester, String text) async {
      unawaited(chatOf(tester).controller.run(text));
      await tester.pump();
    }

    Future<void> asked(WidgetTester tester) => _until(
      tester,
      () => find.byType(SiteConsentCard).evaluate().isNotEmpty,
      'no question about the site',
    );
    Future<void> over(WidgetTester tester) =>
        _until(tester, () => !chatOf(tester).controller.value.isRunning, 'the run goes on');

    testWidgets('"Always": stored and marked; the run that asked is not rebuilt under; the next '
        'one, also after a reload, reads with no question', (tester) async {
      final h = await harness(tester);
      final model = _Reads(page);
      final read = <String>[];
      final app = await pumpApp(tester, h, alter: _reading(model, read));
      model.held = Completer<void>();
      await send(tester, 'Read the page');
      await asked(tester);
      // The model was told it may try: the same words whatever the list holds.
      expect(model.systems.single, contains(siteAskLine));
      final built = h.built.length;
      await _answer(tester, 'always-');
      await _until(tester, () => read.isNotEmpty, 'the page was not read');
      await settle(tester);
      // GUARD: stored at once, but the agent is not made again while the run goes.
      expect(app.settings.egressAllow, '$listed, example.com');
      expect(app.settings.egressFromChat, ['example.com']);
      expect(chatOf(tester).controller.value.isRunning, isTrue);
      expect(h.built.length, built);
      model.held!.complete();
      await over(tester);
      await settle(tester);
      expect(chatOf(tester).controller.value.messages.last.content, 'I have read it.');
      // After it, the next agent has the site on its list.
      expect(h.built.length, built + 1);
      expect(allow(h.config), ['en.wikipedia.org', 'api.github.com', 'example.com']);
      await openSettings(tester, 'tools');
      expect(find.byKey(const ValueKey('site-example.com')), findsOneWidget);
      expect(find.byKey(const ValueKey('site-from-chat-example.com')), findsOneWidget);
      expect(find.byKey(const ValueKey('site-from-chat-api.github.com')), findsNothing);
      expect(find.text('added from chat'), findsOneWidget);
      expect(
        find.text('For a site that is not on the list, the assistant asks in the chat.'),
        findsOneWidget,
      );
      await tap(tester, find.byKey(const ValueKey('screen-back')));
      await send(tester, 'Read it again');
      await over(tester);
      expect(read, [page, page]);
      expect(find.byType(SiteConsentCard), findsNothing);

      // The app opened again.
      await tester.pumpWidget(const SizedBox());
      await settle(tester);
      final again = await pumpApp(tester, h, alter: _reading(model, read));
      expect(again.settings.egressFromChat, ['example.com']);
      await send(tester, 'And once more');
      await over(tester);
      expect(read, [page, page, page]);
      expect(find.byType(SiteConsentCard), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('"Once" reads and keeps nothing; "No" reads nothing; autopilot asks too', (
      tester,
    ) async {
      final h = await harness(tester);
      final model = _Reads(page);
      final read = <String>[];
      final app = await pumpApp(tester, h, alter: _reading(model, read));
      chatOf(tester).controller.setApprovalMode('autopilot');
      await settle(tester);
      expect(app.settings.approvalMode, 'autopilot');
      await send(tester, 'Read the page');
      await asked(tester);
      await _answer(tester, 'approve-');
      await over(tester);
      expect(read, [page]);
      await send(tester, 'Read it again');
      await asked(tester);
      await _answer(tester, 'deny-');
      await over(tester);
      expect(read, [page]);
      expect(app.settings.egressAllow, listed);
      expect(app.settings.egressFromChat, isEmpty);
      expect(tester.takeException(), isNull);
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('"Any": no question about a site; a request is asked as a change is', (
      tester,
    ) async {
      final h = await harness(tester);
      final model = _Reads(page);
      final read = <String>[];
      await pumpApp(tester, h, alter: _reading(model, read));
      await openSettings(tester, 'tools');
      await tap(tester, find.byKey(const ValueKey('sites-any')));
      expect(find.byKey(const ValueKey('site-ask-note')), findsNothing);
      await tap(tester, find.byKey(const ValueKey('screen-back')));
      await send(tester, 'Read the page');
      await _until(
        tester,
        () => chatOf(tester).controller.value.pendingApprovals.isNotEmpty,
        'not asked',
      );
      expect(find.byType(SiteConsentCard), findsNothing);
      expect(model.systems.single, isNot(contains(siteAskLine)));
      chatOf(tester).controller.deny(chatOf(tester).controller.value.pendingApprovals.single.id);
      await over(tester);
      expect(read, isEmpty);
      expect(tester.takeException(), isNull);
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('a site "Always" saved and the person takes off while the run goes is asked '
        'about again', (tester) async {
      final h = await harness(tester);
      final model = _Reads(page);
      final read = <String>[];
      final app = await pumpApp(tester, h, alter: _reading(model, read));
      model.held = Completer<void>();
      await send(tester, 'Read the page');
      await asked(tester);
      await _answer(tester, 'always-');
      await _until(tester, () => read.isNotEmpty, 'the page was not read');
      await openSettings(tester, 'tools');
      await tap(tester, find.byKey(const ValueKey('site-remove-example.com')));
      expect(app.settings.egressAllow, listed);
      expect(app.settings.egressFromChat, isEmpty);
      await tap(tester, find.byKey(const ValueKey('screen-back')));
      model.held!.complete();
      model.held = null;
      await over(tester);
      await settle(tester);
      await send(tester, 'Read it again');
      // GUARD: the agent that was told to read it is gone, though the list is as it built with.
      await asked(tester);
      await _answer(tester, 'deny-');
      await over(tester);
      expect(read, [page]);
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('a full list: the site is read, and the person is told it was not saved', (
      tester,
    ) async {
      final h = await harness(tester);
      final model = _Reads(page);
      final read = <String>[];
      final app = await pumpApp(tester, h, alter: _reading(model, read));
      await openSettings(tester, 'tools');
      await type(tester, 'input-site', '${'a' * 450}.example');
      await tap(tester, find.byKey(const ValueKey('site-add')));
      final full = app.settings.egressAllow;
      await tap(tester, find.byKey(const ValueKey('screen-back')));
      await send(tester, 'Read the page');
      await asked(tester);
      await _answer(tester, 'always-');
      await over(tester);
      await settle(tester);
      expect(read, [page]);
      expect(app.settings.egressAllow, full);
      expect(app.settings.egressFromChat, isEmpty);
      expect(
        find.text(
          'The list of sites is full, so example.com was not saved. The assistant can read it '
          'for now and asks again later.',
        ),
        findsOneWidget,
      );
      // The agent going still has it: no question in the next run.
      await send(tester, 'Read it again');
      await over(tester);
      expect(read, [page, page]);
      await tester.pump(const Duration(minutes: 3));
    });
  });

  testWidgets('opens on the start screen while nothing is connected', (tester) async {
    final h = await harness(tester, googleKey: false);
    final app = await pumpApp(tester, h);
    expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
    expect(find.byType(AgentChat), findsNothing);
    for (final id in [
      'google',
      'anthropic',
      'openai',
      'openrouter',
      'deepseek',
      'qwen',
      'kimi',
      'add-server',
      'backend',
    ]) {
      expect(find.byKey(ValueKey('provider-$id')), findsOneWidget, reason: id);
    }
    expect(h.built, isEmpty, reason: 'no key, no agent yet');
    // A provider's card opens its Connect screen; its key, saved, opens the chat on it.
    await tap(tester, find.byKey(const ValueKey('provider-anthropic')));
    expect(find.text('Connect Anthropic'), findsOneWidget);
    await connectKey(tester, 'test-anthropic');
    expect(app.screens, isEmpty);
    expect(find.byType(AgentChat), findsOneWidget);
    expect((h.config.model as ProviderModelSpec).providerType, 'anthropic');
    expect(app.choice.id, 'anthropic');
  });

  testWidgets('a key typed into the page is in the vault and nowhere else', (tester) async {
    final h = await harness(tester, googleKey: false);
    await pumpApp(tester, h);
    await tap(tester, find.byKey(const ValueKey('provider-google')));
    await connectKey(tester, fakeKey);
    expect(h.vault.raw.values.join('\n'), contains(fakeKey), reason: 'the vault has it');
    expect(await tester.runAsync(h.dump), isNot(contains(fakeKey)), reason: 'the database');
    expect(h.logs.join('\n'), isNot(contains(fakeKey)), reason: 'the log');
    expect(find.textContaining(fakeKey, findRichText: true), findsNothing, reason: 'the screen');
    // And the agent is built on the model the key is for, the key by its name in the vault.
    final model = h.config.model as ProviderModelSpec;
    expect(model.providerType, 'google');
    expect(model.credentialRef, 'google');
    expect('${h.config}', isNot(contains(fakeKey)));
    // The provider says so in Settings; its form says the key is kept, and its field is empty.
    await openSettings(tester, 'providers');
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('prow-google')),
        matching: find.text('Connected'),
      ),
      findsOneWidget,
    );
    await tap(tester, find.byKey(const ValueKey('connect-google')));
    expect(find.byKey(const ValueKey('key-stored')), findsOneWidget);
    for (final field in tester.widgetList<EditableText>(find.byType(EditableText))) {
      expect(field.controller.text, isNot(contains(fakeKey)), reason: 'a field on the screen');
    }
    // Changing settings afterwards writes none of it either.
    await openSettings(tester, 'app');
    await tap(tester, find.byKey(const ValueKey('check-showUsage')));
    expect(await tester.runAsync(h.dump), isNot(contains(fakeKey)));
  });

  testWidgets('Settings: Back one level up, Close and Esc back to the chat', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await tap(tester, find.byKey(const ValueKey('open-settings')));
    expect(app.screens, ['settings']);
    await tap(tester, find.byKey(const ValueKey('tab-skills')));
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    expect(app.screens, isEmpty);
    expect(find.byType(AgentChat), findsOneWidget);
    // Two levels: Back goes to Settings, Close to the chat.
    await openConnect(tester, 'openai');
    expect(app.screens, ['settings', 'connect']);
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    expect(app.screens, ['settings']);
    expect(find.byKey(const ValueKey('settings-screen')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('connect-openai')));
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    expect(app.screens, isEmpty);
    // The system's Back (Android's gesture) is one level too.
    await openConnect(tester, 'openai');
    await tester.binding.handlePopRoute();
    await settle(tester);
    expect(app.screens, ['settings']);
    // Esc closes as Close does.
    await tap(tester, find.byKey(const ValueKey('connect-openai')));
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await settle(tester);
    expect(app.screens, isEmpty);
  });

  testWidgets('typed text not saved: leaving asks first', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await openConnect(tester, 'openai');
    await tester.enterText(find.byType(TextField).first, 'sk-not-saved');
    await tester.pump();
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    expect(find.byKey(const ValueKey('confirm-dialog')), findsOneWidget);
    expect(
      find.text('Close without saving? What you typed in the form will be lost.'),
      findsOneWidget,
    );
    // Esc answers the dialog, not the screen: still there, the text kept.
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await settle(tester);
    expect(find.byKey(const ValueKey('confirm-dialog')), findsNothing);
    expect(app.screens, ['settings', 'connect']);
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    expect(find.byKey(const ValueKey('confirm-dialog')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    expect(app.screens, ['settings']);
    // A skill's review form is typed text too.
    await pumpApp(tester, h, pickSkillFile: _pick('tone.md', _toneMd));
    await openSettings(tester, 'skills');
    await tap(tester, find.byKey(const ValueKey('skill-add')));
    expect(find.byKey(const ValueKey('skill-review')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    expect(find.byKey(const ValueKey('confirm-dialog')), findsOneWidget);
    await tap(tester, find.text('Cancel'));
    // Cancelled form: no question.
    await tap(tester, find.byKey(const ValueKey('skill-review-cancel')));
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    expect(find.byKey(const ValueKey('confirm-dialog')), findsNothing);
  });

  for (final size in const [Size(2000, 1100), Size(1280, 800), Size(390, 844), Size(320, 640)]) {
    final w = size.width;
    testWidgets('${w.toInt()} px: the model menu, a confirm and Settings keep their width', (
      tester,
    ) async {
      final h = await harness(tester);
      await pumpApp(tester, h, size: size);
      // The composer's model menu (`.awr-menu`): as wide as its rows, at its chip - never the
      // window's width (it was 1,984 px in a 2,000 px window).
      final chip = tester.getRect(find.byKey(const ValueKey('model-chip')));
      await tap(tester, find.byKey(const ValueKey('model-chip')));
      expect(tester.takeException(), isNull, reason: 'the menu');
      final menu = tester.getRect(find.byKey(const ValueKey('model-menu')));
      // Its rows' width (the test's font is wider than the web's Inter), not the window's.
      expect(menu.width, lessThanOrEqualTo(w < 600 ? w - 16 : 720));
      expect(menu.left, greaterThanOrEqualTo(8));
      expect(menu.right, lessThanOrEqualTo(w - 8));
      if (w >= 600) expect(menu.left, moreOrLessEquals(chip.left, epsilon: 1));
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await settle(tester);
      // Settings: one column (`.screen`: 544, 704 on a wide one), whatever the window.
      await openConnect(tester, 'openai');
      expect(tester.takeException(), isNull, reason: 'Connect');
      final field = tester.getRect(find.byType(TextField).first);
      expect(field.width, lessThanOrEqualTo(704));
      expect(field.right, lessThanOrEqualTo(w));
      // The app's confirm (`.dialog`, its frame of 440 here; the web's is 560): never wider.
      await tester.enterText(find.byType(TextField).first, 'sk-not-saved');
      await tester.pump();
      await tap(tester, find.byKey(const ValueKey('screen-close')));
      final dialog = tester.getRect(find.byKey(const ValueKey('confirm-dialog')));
      expect(dialog.width, lessThanOrEqualTo(math.min(440, w - 32)));
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('web search: off until turned on, then Google\'s own with its bound key', (
    tester,
  ) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    expect(h.config.search, isNull);
    await openSettings(tester, 'search');
    expect(find.text('Search the web'), findsWidgets);
    // Off: what a search would send, to whom, and its cost - no model picker yet.
    expect(find.byKey(const ValueKey('search-sends')), findsOneWidget);
    expect(find.byKey(const ValueKey('search-cost')), findsOneWidget);
    expect(find.byKey(const ValueKey('search-model')), findsNothing);
    await tap(tester, find.byKey(const ValueKey('search-on')));
    expect(app.settings.webSearch, isTrue);
    // Beside `web_fetch` (on by default) the app mounts the tool itself (`withWebSearch`).
    expect(h.config.search, isNull);
    expect(h.config.tools!.keys, contains(webSearchTool));
    expect(find.byKey(const ValueKey('search-model')), findsOneWidget);
    // Google's key by name, from the vault - bound to Google - and never in the config's text.
    expect(await h.config.credentials!.getApiKey('google'), fakeKey);
    expect('${h.config}', isNot(contains(fakeKey)));
    await tap(tester, find.byKey(const ValueKey('search-on')));
    expect(h.config.tools?.keys ?? const [], isNot(contains(webSearchTool)));
    // Without `web_fetch` it is the core's own `search`.
    await openSettings(tester, 'tools');
    await tap(tester, find.byKey(const ValueKey('check-egress')));
    await openSettings(tester, 'search');
    await tap(tester, find.byKey(const ValueKey('search-on')));
    final search = h.config.search!;
    expect((search.provider, search.credentialRef), ('google', 'google'));
  });

  testWidgets('Images: Google\'s image model with its bound key, four a run; Off means absent', (
    tester,
  ) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    // On by default: the app's pick of the connected provider's listing, through the core's media.
    expect(app.settings.imageGeneration, isTrue);
    final media = h.config.media!;
    final model = media.imageModel! as ImageModel;
    expect((model.provider, model.modelId), ('google.image', 'gemini-3.1-flash-image'));
    expect((media.maxCalls, media.imageInputs), (4, true));
    expect(media.files, isNotNull);
    // The picture rule of "Ask me" with the model's name, and the one about the person's photo.
    expect(h.config.systemPrompt, contains(pictureRule('ask', 'Nano Banana 2')));
    expect(h.config.systemPrompt, contains(referenceRule('Nano Banana 2', true)));
    expect('${h.config}', isNot(contains(fakeKey)));

    await openSettings(tester, 'images');
    expect(find.text(imagesLead), findsOneWidget);
    expect(find.text('Automatic: Nano Banana 2'), findsOneWidget);
    expect(find.text(imagesReferences('Google AI')), findsOneWidget);
    expect(find.text(imagesPicturesNote), findsOneWidget);
    // "Always generate": the rule changes, the agent is built again.
    final built = h.built.length;
    await tap(tester, find.byKey(const ValueKey('image-pictures-generate')));
    expect(app.settings.pictures, 'generate');
    expect(h.built.length, greaterThan(built));
    expect(h.config.systemPrompt, contains(pictureRule('generate', 'Nano Banana 2')));
    // Another of the provider's image models.
    await choose(tester, 'image-model', 'Nano Banana Pro · gemini-3-pro-image');
    expect(app.settings.imageModel, 'gemini-3-pro-image');
    expect((h.config.media!.imageModel! as ImageModel).modelId, 'gemini-3-pro-image');
    // Off: no generate_image, no rule - the drawing stays - and the choice is kept.
    await choose(tester, 'image-provider', 'Off');
    expect(app.settings.imageGeneration, isFalse);
    // The media stays for voice messages (Settings → Voice): only the image model goes.
    expect(h.config.media?.imageModel, isNull);
    expect(h.config.media?.transcriptionModel, isNotNull);
    expect(h.config.systemPrompt, isNot(contains('When the user asks for a picture, make it')));
    expect(h.config.systemPrompt, contains(generateSentence));
    expect(find.text(imagesLeadOff), findsOneWidget);
    expect(find.byKey(const ValueKey('image-model')), findsNothing);
    expect(find.byKey(const ValueKey('image-pictures')), findsNothing);
    await choose(tester, 'image-provider', 'Google AI');
    expect(app.settings.imageModel, 'gemini-3-pro-image');
    expect((h.config.media!.imageModel! as ImageModel).modelId, 'gemini-3-pro-image');
  });

  testWidgets('a picture a provider refused is said under the answer, in the app\'s words', (
    tester,
  ) async {
    final h = await harness(tester);
    final gemini = ScriptedGemini();
    var asked = false;
    var pictures = 0;
    final client = MockClient((r) async {
      if (r.url.path.contains('-image')) {
        pictures++;
        return http.Response('{"error":{"message":"words of the provider"}}', 429);
      }
      if (!asked && r.body.contains('You are the EXECUTOR') && r.body.contains('generate_image')) {
        asked = true;
        final chunk = jsonEncode({
          'candidates': [
            {
              'content': {
                'role': 'model',
                'parts': [
                  {
                    'functionCall': {
                      'name': 'generate_image',
                      'args': {'prompt': 'a bicycle'},
                    },
                  },
                ],
              },
              'finishReason': 'STOP',
            },
          ],
        });
        return r.url.path.contains('stream')
            ? http.Response('data: $chunk\n\n', 200, headers: {'content-type': 'text/event-stream'})
            : http.Response(chunk, 200, headers: {'content-type': 'application/json'});
      }
      final copy = http.Request(r.method, r.url)
        ..headers.addAll(r.headers)
        ..bodyBytes = r.bodyBytes;
      return http.Response.fromStream(await gemini.client.send(copy));
    });
    await pumpApp(tester, h, modelClient: client);
    // The picture without being asked about each.
    chatOf(tester).controller.setApprovalMode('autopilot');
    await runTo(tester, chatOf(tester).controller, 'Draw a bicycle');
    await settle(tester);
    expect(pictures, 1);
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('image-refused')),
        matching: find.text(
          'The picture was not made. The provider refused for now (429): too many requests, '
          'or the quota is used up.',
        ),
      ),
      findsOneWidget,
    );
    expect(find.textContaining('words of the provider'), findsNothing);
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('Voice: voice messages through OpenAI\'s speech-to-text, with its bound key', (
    tester,
  ) async {
    final h = await harness(tester);
    final openaiKey = 'sk-${'Hv8r' * 10}';
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: openaiKey);
    final app = await pumpApp(tester, h, audioPlayer: SilentPlayer.new);
    // On by default, on the chat's provider: the app's pick of Google's listing.
    expect(app.settings.voiceMessages, isTrue);
    final google = h.config.media!.transcriptionModel! as TranscriptionModel;
    expect((google.provider, google.modelId), ('google.transcription', 'gemini-3.5-transcribe'));
    await openSettings(tester, 'voice');
    expect(find.byKey(const ValueKey('stt-none')), findsNothing);
    // OpenAI chosen: the app's pick of its listing as `media.transcriptionModel`, built again.
    await choose(tester, 'stt-provider', 'OpenAI');
    expect(app.settings.sttProvider, 'openai');
    final stt = h.config.media!.transcriptionModel! as TranscriptionModel;
    expect((stt.provider, stt.modelId), ('openai.transcription', 'gpt-transcribe'));
    expect('${h.config}', isNot(contains(openaiKey)));
    expect(find.text(sttSends('OpenAI')), findsOneWidget);
    // Another of its models: the agent is built again with it.
    await choose(tester, 'stt-model', 'whisper-1');
    expect(app.settings.sttModel, 'whisper-1');
    expect((h.config.media!.transcriptionModel! as TranscriptionModel).modelId, 'whisper-1');
    // Off: no transcription model (the image model stays).
    final built = h.built.length;
    await tap(tester, find.byKey(const ValueKey('voice-messages')));
    expect(app.settings.voiceMessages, isFalse);
    expect(h.built.length, greaterThan(built));
    expect(h.config.media?.transcriptionModel, isNull);
    // Read by OpenAI's voice: the words of what it sends, its voices.
    await choose(tester, 'tts-provider', readProviderLabel('OpenAI'));
    expect((app.settings.readAloudEngine, app.settings.ttsProvider), ('provider', 'openai'));
    expect(find.text(readSends('OpenAI')), findsOneWidget);
    expect(find.byKey(const ValueKey('tts-voice')), findsOneWidget);
    expect(chatOf(tester).readAloud, isNotNull);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Voice: a key that turns no speech into text says so; nothing that reads, said so', (
    tester,
  ) async {
    final h = await harness(tester, googleKey: false);
    await h.keys.saveKey(
      ref: 'anthropic',
      providerType: 'anthropic',
      apiKey: 'sk-ant-${'Wm5p' * 9}',
    );
    await pumpApp(tester, h);
    await openSettings(tester, 'voice');
    expect(find.text(sttNone), findsOneWidget);
    // No device engine and no player: nothing reads, said so.
    expect(find.text(browserVoiceWords.cannotRead), findsOneWidget);
    expect(find.byKey(const ValueKey('tts-provider')), findsNothing);
  });

  testWidgets('Voice: Listen reads the answer with the device voice chosen; off means no button', (
    tester,
  ) async {
    final h = await harness(tester);
    final engine = FakeSpeechEngine();
    final gemini = ScriptedGemini();
    final app = await pumpApp(
      tester,
      h,
      modelClient: gemini.client,
      speechEngine: engine,
      voiceWords: linuxVoiceWords,
      size: const Size(1280, 900),
    );
    // The device's voices are the default; the platform's words about them.
    await openSettings(tester, 'voice');
    expect(find.text(linuxVoiceWords.note), findsOneWidget);
    await choose(tester, 'device-voice', 'Daniel');
    expect(app.settings.deviceVoice, 'Daniel|en-GB');
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    expect(app.screens, isEmpty);
    final speak = chatOf(tester).readAloud!.speak;
    final c = chatOf(tester).controller;
    final answer = await runTo(tester, c, 'What is the capital of France?');
    await settle(tester);
    // The same speaker while nothing about it changed (a run rebuilds the chat).
    expect(identical(chatOf(tester).readAloud!.speak, speak), isTrue);
    await tap(tester, find.byKey(ValueKey('read-aloud-${answer.id}')));
    for (var i = 0; i < 5; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump();
    }
    expect(engine.said, isNotEmpty);
    expect(engine.said.first, startsWith('Daniel|en-GB: '));
    expect(engine.said.join(' '), contains('Paris'));
    // Off: no Listen button at all.
    await openSettings(tester, 'voice');
    await tap(tester, find.byKey(const ValueKey('read-aloud')));
    expect(app.settings.readAloud, isFalse);
    expect(chatOf(tester).readAloud, isNull);
    expect(tester.takeException(), isNull);
    await tester.pump(const Duration(minutes: 3));
  });

  /// [f] shown, within a few frames of real time (a consent asked from a future).
  Future<void> waitFor(WidgetTester tester, Finder f) async {
    for (var i = 0; i < 40 && f.evaluate().isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(f, findsWidgets);
  }

  Finder askedFor(String name) => find.descendant(
    of: find.byKey(const ValueKey('consent-dialog')),
    matching: find.textContaining(name),
  );

  testWidgets('GUARD: Listen by a provider\'s voice asks first; a no sends it nothing', (
    tester,
  ) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'sk-${'Hv8r' * 10}');
    final gemini = ScriptedGemini();
    final hosts = <String>[];
    final client = MockClient((r) async {
      hosts.add(r.url.host);
      final copy = http.Request(r.method, r.url)
        ..headers.addAll(r.headers)
        ..bodyBytes = r.bodyBytes;
      return http.Response.fromStream(await gemini.client.send(copy));
    });
    final app = await pumpApp(
      tester,
      h,
      modelClient: client,
      audioPlayer: SilentPlayer.new,
      size: const Size(1280, 900),
    );
    await openSettings(tester, 'voice');
    await choose(tester, 'tts-provider', readProviderLabel('OpenAI'));
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    chatOf(tester).model!.onSelect!(Quick.auto);
    await settle(tester);
    final answer = await runTo(tester, chatOf(tester).controller, 'What is the capital of France?');
    await settle(tester);
    // OpenAI's consent (its models help the chat) withdrawn: the next text to it asks again.
    await openSettings(tester, 'app');
    if (find.byKey(const ValueKey('withdraw-provider:openai')).evaluate().isNotEmpty) {
      await tap(tester, find.byKey(const ValueKey('withdraw-provider:openai')));
    }
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    expect(app.screens, isEmpty);
    hosts.clear();
    await tap(tester, find.byKey(ValueKey('read-aloud-${answer.id}')));
    await waitFor(tester, askedFor('OpenAI'));
    await tap(tester, find.byKey(const ValueKey('consent-cancel')));
    await waitFor(tester, find.text(readNotAllowed('OpenAI')));
    expect(hosts, isEmpty);
    // Allowed: the text goes, once, to OpenAI's speech endpoint.
    await tap(
      tester,
      find.descendant(
        of: find.byKey(ValueKey('read-aloud-${answer.id}')),
        matching: find.text('Listen'),
      ),
    );
    await waitFor(tester, askedFor('OpenAI'));
    await tap(tester, find.byKey(const ValueKey('consent-continue')));
    for (var i = 0; i < 20 && hosts.isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(hosts, ['api.openai.com']);
    expect(tester.takeException(), isNull);
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('GUARD: dictation by a provider asks first; a no sends it nothing', (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'sk-${'Hv8r' * 10}');
    final gemini = ScriptedGemini();
    final hosts = <String>[];
    final client = MockClient((r) async {
      hosts.add(r.url.host);
      if (r.url.host == 'api.openai.com' && r.url.path.endsWith('/audio/transcriptions')) {
        return http.Response(
          jsonEncode({'text': ' hello   from the mic '}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      final copy = http.Request(r.method, r.url)
        ..headers.addAll(r.headers)
        ..bodyBytes = r.bodyBytes;
      return http.Response.fromStream(await gemini.client.send(copy));
    });
    FakeCapture.made.clear();
    final app = await pumpApp(
      tester,
      h,
      modelClient: client,
      capture: FakeCapture.new,
      size: const Size(1280, 900),
    );
    await openSettings(tester, 'voice');
    await choose(tester, 'stt-provider', 'OpenAI');
    // No recognition of this platform in the test (as on Linux): the provider's, said why.
    expect(find.byKey(const ValueKey('dictation-provider')), findsOneWidget);
    expect(find.byKey(const ValueKey('dictation-platform')), findsNothing);
    expect(find.text(noRecognitionNote), findsOneWidget);
    while (app.screens.isNotEmpty) {
      await tap(tester, find.byKey(const ValueKey('screen-back')));
    }
    final mic = find.byKey(const ValueKey('composer-mic'));
    expect(mic, findsOneWidget);
    expect(FakeCapture.made, isEmpty, reason: 'the microphone is asked for on the tap');
    hosts.clear();
    await tap(tester, mic);
    expect(FakeCapture.made.single.started, 1);
    await tap(tester, mic);
    await waitFor(tester, askedFor('OpenAI'));
    expect(FakeCapture.made.single.stopped, 1, reason: 'the microphone goes before the ask');
    await tap(tester, find.byKey(const ValueKey('consent-cancel')));
    await waitFor(tester, find.text(dictationNotAllowed('OpenAI')));
    expect(hosts, isEmpty);
    // Allowed: the recording goes, once, to OpenAI's speech-to-text; the words into the box.
    await tap(tester, mic);
    await tap(tester, mic);
    await waitFor(tester, askedFor('OpenAI'));
    await tap(tester, find.byKey(const ValueKey('consent-continue')));
    for (var i = 0; i < 20 && hosts.isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump(const Duration(milliseconds: 50));
    }
    await settle(tester);
    expect(hosts, ['api.openai.com']);
    final box = tester.widget<TextField>(find.byKey(const ValueKey('composer-input')));
    expect(box.controller!.text, 'hello from the mic');
    // Asked once: the next dictation goes without a dialog.
    hosts.clear();
    await tap(tester, mic);
    await tap(tester, mic);
    for (var i = 0; i < 20 && hosts.isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(find.byKey(const ValueKey('consent-dialog')), findsNothing);
    expect(hosts, ['api.openai.com']);
    expect(dictationFailedText(StateError('x')), startsWith('Speech to text did not work: '));
    expect(tester.takeException(), isNull);
  });

  testWidgets('dictation: the platform\'s or the provider\'s, as chosen; voice messages', (
    tester,
  ) async {
    final h = await harness(tester);
    FakeCapture.made.clear();
    final app = await pumpApp(tester, h, capture: FakeCapture.new, size: const Size(1280, 900));
    // Voice messages on (the default) and a provider that transcribes: the wave button.
    expect(find.byKey(const ValueKey('composer-voice')), findsOneWidget);
    await openSettings(tester, 'voice');
    expect(app.settings.dictationEngine, 'provider');
    expect(find.text(engineProviderLabel('Google AI')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('voice-messages')));
    while (app.screens.isNotEmpty) {
      await tap(tester, find.byKey(const ValueKey('screen-back')));
    }
    expect(find.byKey(const ValueKey('composer-voice')), findsNothing);
    expect(FakeCapture.made, isEmpty);
  });

  testWidgets('no microphone in this build: no wave, dictation says what it needs', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h, size: const Size(1280, 900));
    expect(find.byKey(const ValueKey('composer-voice')), findsNothing);
    expect(find.byKey(const ValueKey('composer-mic')), findsNothing);
    await openSettings(tester, 'voice');
    expect(find.byKey(const ValueKey('no-dictation')), findsOneWidget);
    expect(app.settings.dictation, isTrue);
  });

  testWidgets('GUARD: a model on this device - voice messages ask before the first run', (
    tester,
  ) async {
    final h = await harness(tester);
    final device = LocalModelController('tiny', createOnDeviceEngine(FakeHost()));
    addTearDown(device.dispose);
    final app = await pumpApp(tester, h, device: device, size: const Size(1280, 900));
    await openConnect(tester, 'device');
    await tap(tester, find.text('Start the built-in model'));
    await settle(tester);
    expect(h.config.model, same(device.model));
    if (app.screens.isNotEmpty) await tap(tester, find.byKey(const ValueKey('screen-back')));
    // Voice messages on (the default): a recording would go to Google's speech-to-text.
    expect(h.config.media?.transcriptionModel, isNotNull);
    final c = chatOf(tester).controller;
    unawaited(c.run('Hello'));
    await waitFor(tester, askedFor('Google AI'));
    await tap(tester, find.byKey(const ValueKey('consent-cancel')));
    expect(c.value.isRunning, isFalse);
    // Off: the model on this device sends to nobody - nothing asked.
    await openSettings(tester, 'voice');
    await tap(tester, find.byKey(const ValueKey('voice-messages')));
    while (app.screens.isNotEmpty) {
      await tap(tester, find.byKey(const ValueKey('screen-back')));
    }
    final again = chatOf(tester).controller;
    unawaited(again.run('Hello'));
    for (var i = 0; i < 100 && (i < 4 || again.value.isRunning); i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.byKey(const ValueKey('consent-dialog')), findsNothing);
    }
    expect(again.value.messages.where((m) => !m.isUser), isNotEmpty);
  });

  testWidgets('Images: a key that can make none says so', (tester) async {
    final h = await harness(tester, googleKey: false);
    await h.keys.saveKey(
      ref: 'anthropic',
      providerType: 'anthropic',
      apiKey: 'sk-ant-${'Wm5p' * 9}',
    );
    await pumpApp(tester, h);
    await openSettings(tester, 'images');
    expect(find.text(imagesNone), findsOneWidget);
    expect(find.byKey(const ValueKey('image-provider')), findsNothing);
  });

  testWidgets('backup: made under a passphrase, restored into a new copy of the app', (
    tester,
  ) async {
    const passphrase = 'correct horse battery staple';
    final h = await harness(tester);
    Uint8List? file;
    await pumpApp(
      tester,
      h,
      saveBackup: (name, bytes) async {
        expect(name, endsWith('.zip'));
        file = bytes;
        return true;
      },
    );
    // A setting of the person's own, to see it come back.
    await openSettings(tester, 'tools');
    await tap(tester, find.byKey(const ValueKey('approval-autopilot')));
    await openSettings(tester, 'app');
    expect(find.text('Last backup: never'), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('backup-open')));
    expect(find.textContaining('Without a passphrase the keys are not'), findsOneWidget);
    await tester.enterText(_secret('backup-passphrase'), passphrase);
    await tester.enterText(_secret('backup-passphrase-again'), 'something else entirely');
    await settle(tester);
    expect(find.textContaining('encrypted with this passphrase'), findsOneWidget);
    expect(find.text('Strength: strong'), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('backup-download')));
    expect(find.text('The two passphrases are not the same.'), findsOneWidget);
    expect(file, isNull);
    await tester.enterText(_secret('backup-passphrase-again'), passphrase);
    await tap(tester, find.byKey(const ValueKey('backup-download')));
    await settle(tester);
    expect(file, isNotNull);
    expect(find.byKey(const ValueKey('backup-saved')), findsOneWidget);
    // The passphrase leaves its fields.
    expect(tester.widget<EditableText>(_secret('backup-passphrase')).controller.text, isEmpty);
    await tap(tester, find.byKey(const ValueKey('backup-cancel')));
    expect(find.text('Last backup: never'), findsNothing);
    expect(find.textContaining('Last backup: '), findsOneWidget);

    // A new copy: nothing connected, the start screen offers the restore.
    final h2 = await harness(tester, googleKey: false);
    final app2 = await pumpApp(tester, h2, pickBackup: () async => file);
    expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('restore-start-open')));
    await tap(tester, find.byKey(const ValueKey('restore-choose')));
    expect(find.byKey(const ValueKey('restore-made')), findsOneWidget);
    expect(find.text('Settings (yours are replaced)'), findsOneWidget);
    expect(find.text('Keys are in this backup, under a passphrase.'), findsOneWidget);
    // A wrong passphrase: refused, and nothing written.
    await tester.enterText(_secret('restore-passphrase'), 'not the passphrase');
    await tap(tester, find.byKey(const ValueKey('restore-now')));
    expect(
      find.text('This passphrase does not open the keys of this backup. Nothing was restored.'),
      findsOneWidget,
    );
    expect(await tester.runAsync(h2.keys.bindings), isEmpty);
    expect(
      await tester.runAsync(() => StoreRef<String, Object?>.main().record('settings').get(h2.db)),
      isNull,
    );
    await tester.enterText(_secret('restore-passphrase'), passphrase);
    await tap(tester, find.byKey(const ValueKey('restore-now')));
    await settle(tester);
    expect(find.text('Restored. Restart the app to see everything.'), findsOneWidget);
    expect(find.text('Keys: 1 restored, 0 kept (this device has its own).'), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('restore-restart')));
    await settle(tester);
    // The key is here again: the chat, not the start screen.
    expect(find.byKey(const ValueKey('start-screen')), findsNothing);
    expect(app2.settings.approvalMode, 'autopilot');
    expect(await tester.runAsync(() => h2.keys.keyFor('google', providerType: 'google')), fakeKey);
  });

  test('backup: a file the system would not read is named by its error, never by its path', () {
    const err = FileSystemException('Cannot open', '/Users/me/a.zip', OSError('Not permitted', 1));
    expect(restoreReason(err), 'FileSystemException: errno 1, Not permitted');
  });

  testWidgets('backup: a file dialog that fails is not a damaged backup', (tester) async {
    // file_picker in an app without its entitlement: no dialog, only this.
    await pumpApp(
      tester,
      await harness(tester, googleKey: false),
      pickBackup: () async => throw PlatformException(code: 'ENTITLEMENT_NOT_FOUND'),
    );
    expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('restore-start-open')));
    await tap(tester, find.byKey(const ValueKey('restore-choose')));
    expect(find.text('The file could not be opened. Nothing was restored.'), findsOneWidget);
    expect(find.textContaining('damaged'), findsNothing);
    expect(find.text('PlatformException: ENTITLEMENT_NOT_FOUND'), findsOneWidget);
  });

  testWidgets('backup: a backup of the web app, with its keys, restored into a new copy', (
    tester,
  ) async {
    // A real web backup, made by the web app's writer (tool/gen_web_backups.mjs, fake keys).
    final file = File('test/fixtures/web_backup/v3_keys.zip').readAsBytesSync();
    final h = await harness(tester, googleKey: false);
    // The real key derivation: the web's file was made with 600,000 rounds.
    final app = await pumpApp(tester, h, pickBackup: () async => file, backupDerive: pbkdf2Sha256);
    expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('restore-start-open')));
    await tap(tester, find.byKey(const ValueKey('restore-choose')));
    expect(find.byKey(const ValueKey('restore-made')), findsOneWidget);
    expect(find.text('Keys are in this backup, under a passphrase.'), findsOneWidget);
    // What this app does not have is said, in words, before anything is written.
    expect(find.byKey(const ValueKey('restore-web-left-out')), findsOneWidget);
    expect(find.textContaining('A backup of the web app'), findsOneWidget);
    expect(find.textContaining('address comes back only with the keys'), findsOneWidget);
    expect(find.textContaining('the chats come back without them'), findsOneWidget);
    // A wrong passphrase: refused, and nothing written.
    await tester.enterText(_secret('restore-passphrase'), 'not the passphrase');
    await tap(tester, find.byKey(const ValueKey('restore-now')));
    expect(
      find.text('This passphrase does not open the keys of this backup. Nothing was restored.'),
      findsOneWidget,
    );
    expect(await tester.runAsync(h.keys.bindings), isEmpty);
    await tester.enterText(_secret('restore-passphrase'), 'fake passphrase for tests only');
    await tap(tester, find.byKey(const ValueKey('restore-now')));
    await settle(tester);
    expect(find.text('Restored. Restart the app to see everything.'), findsOneWidget);
    expect(find.text('Keys: 4 restored, 0 kept (this device has its own).'), findsOneWidget);
    // Every key has its place here, the servers' among them.
    expect(find.textContaining('does not have were left out'), findsNothing);
    await tap(tester, find.byKey(const ValueKey('restore-restart')));
    await settle(tester);
    // A key is here: the chat, not the start screen; the web's settings, mapped.
    expect(find.byKey(const ValueKey('start-screen')), findsNothing);
    expect(app.settings.approvalMode, 'ask-all');
    // Both of the web's servers came over.
    expect(
      [for (final s in app.choice.servers) (s.name, s.url)],
      [('Home', 'https://llm.example.test/v1'), ('Office', 'http://localhost:11434/v1')],
    );
    expect(
      await tester.runAsync(() => h.keys.keyFor('anthropic', providerType: 'anthropic')),
      'FAKE-anthropic-key-not-real-0001',
    );
  });

  testWidgets('delete everything offers "Back up first"', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h, saveBackup: (_, _) async => true);
    await openSettings(tester, 'app');
    await tap(tester, find.byKey(const ValueKey('delete-all')));
    await tap(tester, find.byKey(const ValueKey('confirm-first')));
    expect(find.byKey(const ValueKey('confirm-dialog')), findsNothing);
    expect(find.byKey(const ValueKey('backup-dialog')), findsOneWidget);
    expect(await tester.runAsync(h.keys.bindings), hasLength(1));
  });

  testWidgets('SQL tables: on by default, the app\'s words; off means absent', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    // On: the three tools (sql_load_file on the workspace), read-only, and the app's lines.
    expect(app.settings.runSql, isTrue);
    for (final name in sqlTools) {
      expect(h.config.tools![name]?.readOnly, isTrue, reason: name);
    }
    expect(h.config.systemPrompt, contains(computeAllInstruction));
    expect(h.config.tools![runSqlTool]!.description, runSqlDescription());
    await openSettings(tester, 'tools');
    expect(find.byKey(const ValueKey('tools-setting')), findsOneWidget);
    expect(find.text(toolsTitle.toUpperCase()), findsOneWidget);
    expect(find.text(toolsLead), findsOneWidget);
    expect(find.text(runSqlName), findsOneWidget);
    expect(find.text(runSqlLead), findsOneWidget);
    // Off: no tool, no word of it in the instruction - and the agent built again without them.
    final built = h.built.length;
    await tap(tester, find.byKey(const ValueKey('runsql-switch')));
    expect(app.settings.runSql, isFalse);
    expect(h.built.length, greaterThan(built));
    for (final name in sqlTools) {
      expect(h.config.tools!.containsKey(name), isFalse, reason: name);
    }
    expect(h.config.systemPrompt ?? '', isNot(contains('run_sql')));
    expect(h.config.systemPrompt, contains(computeInstruction(runJs: true, runSql: false)));
    await tap(tester, find.byKey(const ValueKey('runsql-switch')));
    expect(h.config.tools!.keys, containsAll(sqlTools));
  });

  testWidgets('Run JavaScript: on by default with the app\'s limits; off means no sandbox', (
    tester,
  ) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    // On: the core's sandbox with the app's limits and an engine of this platform, the app's lines.
    expect(app.settings.runJs, isTrue);
    final sandbox = h.config.sandbox! as SandboxConfig;
    expect(
      (sandbox.timeoutMs, sandbox.memoryLimitBytes, sandbox.maxOutputChars, sandbox.maxCodeChars),
      (10000, 64 * 1024 * 1024, 8000, 20000),
    );
    expect(sandbox.worker, isNotNull);
    expect(h.config.excludedTools ?? const <String>[], isNot(contains(runJsTool)));
    expect(h.config.systemPrompt, contains(computeAllInstruction));
    await openSettings(tester, 'tools');
    expect(find.text(runJsName), findsOneWidget);
    expect(find.text(runJsLead), findsOneWidget);
    // The app's order: Run JavaScript, then SQL tables.
    expect(
      tester.getTopLeft(find.byKey(const ValueKey('runjs-setting'))).dy,
      lessThan(tester.getTopLeft(find.byKey(const ValueKey('runsql-setting'))).dy),
    );
    // Off: no sandbox, run_js excluded as a second lock, not a word of it in the instruction -
    // and the agent built again.
    final built = h.built.length;
    await tap(tester, find.byKey(const ValueKey('runjs-switch')));
    expect(app.settings.runJs, isFalse);
    expect(h.built.length, greaterThan(built));
    expect(h.config.sandbox, isNull);
    expect(h.config.excludedTools, contains(runJsTool));
    expect(h.config.systemPrompt ?? '', isNot(contains('run_js')));
    expect(h.config.systemPrompt, contains(sqlInstruction));
    // Both off: no "How you compute" at all.
    await tap(tester, find.byKey(const ValueKey('runsql-switch')));
    expect(h.config.systemPrompt ?? '', isNot(contains('How you compute')));
    await tap(tester, find.byKey(const ValueKey('runjs-switch')));
    await tap(tester, find.byKey(const ValueKey('runsql-switch')));
    expect(h.config.sandbox, isA<SandboxConfig>());
    expect(h.config.systemPrompt, contains(computeAllInstruction));
  });

  testWidgets('PDFs: every one read as text, the rest read as the settings let the model', (
    tester,
  ) async {
    final h = await harness(tester);
    await pumpApp(tester, h, pdf: _PdfPages());
    final pdf = PickedFile(
      name: 'big.pdf',
      mediaType: 'application/pdf',
      bytes: Uint8List.fromList(utf8.encode('%PDF-1.7')),
    );
    Future<String> converted() async =>
        (await tester.runAsync(() => chatOf(tester).convertFile!(pdf)))!.text;
    expect(chatOf(tester).convert, 'always');
    expect(await converted(), contains("with run_js (await fs.readFile('/attachments/big.md')"));
    // run_js off: fs_read.
    await openSettings(tester, 'tools');
    await tap(tester, find.byKey(const ValueKey('runjs-switch')));
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    expect(await converted(), contains("with fs_read ('/attachments/big.md', a range of lines)"));
    // Files off: nothing kept.
    await openSettings(tester, 'tools');
    await tap(tester, find.byKey(const ValueKey('workspace-switch')));
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    expect(await converted(), contains('The rest is not kept: files are off'));
    // Anything but a PDF is not the converter's.
    final other = PickedFile(
      name: 'a.bin',
      mediaType: 'application/octet-stream',
      bytes: Uint8List(3),
    );
    expect(await tester.runAsync(() => chatOf(tester).convertFile!(other)), isNull);
  });

  testWidgets('PDFs: no engine, no converter', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    expect(chatOf(tester).convertFile, isNull);
  });

  testWidgets('Files: on by default, the app\'s words; off means absent, and deletes nothing', (
    tester,
  ) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    // On: the workspace's tools, sql_load_file, search_files; attachments kept, the Files panel.
    expect(app.settings.workspace, isTrue);
    expect(h.config.tools!.keys, containsAll(['fs_list', 'fs_read', 'fs_write', 'sql_load_file']));
    expect(h.config.tools!.keys, contains(searchFilesTool));
    expect(h.config.excludedTools ?? const <String>[], isNot(contains('transcribe_audio')));
    expect(h.config.systemPrompt, contains(computeAllInstruction));
    expect(h.config.systemPrompt, contains(picturesLines(runJs: true)));
    expect(h.config.systemPrompt, contains(localSearchLine));
    expect(h.config.media!.imageInputs, isTrue);
    var chat = chatOf(tester);
    expect(chat.files, isNotNull);
    expect((chat.showFilesPanel, chat.keepAttachments), (true, true));
    expect(chat.longText?.excerptChars, 4000);
    await tester.runAsync(() => chat.files!.write('/notes/kept.md', 'mine'));
    await openSettings(tester, 'tools');
    expect(find.text(workspaceName), findsOneWidget);
    expect(find.text(workspaceLead), findsOneWidget);
    // The app's order: Run JavaScript, SQL tables, Files.
    expect(
      tester.getTopLeft(find.byKey(const ValueKey('runsql-setting'))).dy,
      lessThan(tester.getTopLeft(find.byKey(const ValueKey('workspace-setting'))).dy),
    );
    // Off: no tool on a file, the core's own transcribe_audio excluded, the app's files-off lines,
    // no panel, attachments not kept - and the agent built again.
    final built = h.built.length;
    await tap(tester, find.byKey(const ValueKey('workspace-switch')));
    expect(app.settings.workspace, isFalse);
    expect(h.built.length, greaterThan(built));
    final tools = h.config.tools!.keys;
    expect(tools.where((n) => n.startsWith('fs_')), isEmpty);
    expect(tools, isNot(contains('sql_load_file')));
    expect(tools, isNot(contains(searchFilesTool)));
    expect(tools, containsAll(['run_sql', 'sql_tables', searchChatsTool, readChatTool]));
    expect(h.config.excludedTools, contains('transcribe_audio'));
    final prompt = h.config.systemPrompt!;
    expect(prompt, contains(noFilesLines));
    expect(prompt, contains(noFilesPictureRule('Nano Banana 2')));
    expect(prompt, contains(noFilesReferenceLine));
    expect(prompt, contains(localSearchChatsLine));
    expect(prompt, contains(computeInstruction(runJs: true, runSql: true, files: false)));
    for (final gone in ['fs_list', 'fs_write', 'sql_load_file', 'search_files', '/media']) {
      expect(prompt, isNot(contains(gone)), reason: gone);
    }
    expect(h.config.media!.imageInputs, isFalse);
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    chat = chatOf(tester);
    expect((chat.showFilesPanel, chat.keepAttachments), (false, false));
    expect(chat.longText?.excerptChars, isNull);
    // Deletes nothing: the file is there, and back in the tools when Files is on again.
    expect(chat.files, isNotNull);
    expect((await tester.runAsync(() => chat.files!.read('/notes/kept.md')))!.content, 'mine');
    await openSettings(tester, 'tools');
    await tap(tester, find.byKey(const ValueKey('workspace-switch')));
    expect(h.config.tools!.keys, containsAll(['fs_read', 'sql_load_file', searchFilesTool]));
    expect(h.config.systemPrompt, contains(computeAllInstruction));
  });

  testWidgets('tool consent: applied live, the agent is not built again', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    final built = h.built.length;
    expect(built, greaterThan(0));
    expect(h.config.toolApproval?.mode, ToolApprovalMode.askWrites);
    await openSettings(tester, 'tools');
    bool chosen(String mode) =>
        tester.widget<RadioOption>(find.byKey(ValueKey('approval-$mode'))).selected;
    String hint() => tester.widget<Note>(find.byKey(const ValueKey('approvals-hint'))).text;
    expect([for (final m in approvalModes) chosen(m)], [false, true, false, false]);
    // The chat's words.
    for (final word in ['Auto', 'Ask', 'Ask always', 'Read only']) {
      expect(find.text(word), findsOneWidget, reason: word);
    }
    await tap(tester, find.byKey(const ValueKey('approval-autopilot')));
    expect(app.settings.approvalMode, 'autopilot');
    expect(app.controller!.value.approvalMode, 'autopilot');
    expect(hint(), contains('a rule set for a tool still applies'));
    expect(h.built, hasLength(built));
    // The chat's own switch is the same setting, seen here at once.
    app.controller!.setApprovalMode('read-only');
    await settle(tester);
    expect(app.settings.approvalMode, 'read-only');
    expect([for (final m in approvalModes) chosen(m)], [false, false, false, true]);
    expect(hint(), startsWith('Only tools that read'));
  });

  testWidgets('Search my files and chats: on by default, its switch takes the tools away', (
    tester,
  ) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    expect(app.settings.localSearch, isTrue);
    expect(h.config.tools!.keys, containsAll(localSearchTools));
    for (final name in localSearchTools) {
      expect(h.config.tools![name]!.readOnly, isTrue, reason: name);
    }
    expect(h.config.systemPrompt, contains(localSearchLine));
    await openSettings(tester, 'memory');
    expect(find.byKey(const ValueKey('local-search')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('check-localSearch')));
    expect(app.settings.localSearch, isFalse);
    expect(h.config.tools!.keys, isNot(contains('search_files')));
    expect(h.config.systemPrompt ?? '', isNot(contains(localSearchLine)));
    expect(find.textContaining('Off: the assistant cannot search your files'), findsOneWidget);
  });

  for (final (window, helpers) in [(compactWindow, false), (compactWindow + 1, true)]) {
    testWidgets('helpers in a window of $window tokens: ${helpers ? 'offered' : 'none'}', (
      tester,
    ) async {
      final h = await harness(tester);
      await tester.runAsync(
        () => SembastRecords.main(h.db).put('settings', {
          'v': settingsVersion,
          'set': {'contextWindowTokens': window},
        }),
      );
      final app = await pumpApp(tester, h);
      expect(app.settings.helpers, isTrue);
      expect(h.config.compaction?.contextWindowTokens, window);
      expect(h.config.subagents, helpers ? isNotNull : isNull);
      expect(h.config.learning, helpers ? isNotNull : isNull);
      expect(h.config.egress, helpers ? isNotNull : isNull);
      final prompt = h.config.systemPrompt!;
      // The short instruction of a small window, the full one above it.
      expect(prompt.contains('run a small JavaScript program with run_js'), !helpers);
      expect(prompt.contains('When a result must be exact'), helpers);
    });
  }

  testWidgets('a small context window takes the newest notes only, and says how many not', (
    tester,
  ) async {
    final h = await harness(tester);
    await tester.runAsync(() async {
      await SembastRecords.main(h.db).put('settings', {
        'v': settingsVersion,
        'set': {'contextWindowTokens': 8000},
      });
      final notes = SembastRecords.named(h.db, 'memory_facts');
      for (var i = 0; i < 300; i++) {
        final id = 'f${'$i'.padLeft(8, '0')}';
        final note = {'id': id, 'text': 'Note $i of what was said', 'at': i, 'by': 'person'};
        await notes.put(id, note);
      }
    });
    await pumpApp(tester, h);
    final prompt = h.config.systemPrompt!;
    expect(prompt, contains('- Note 299 of what was said'));
    expect(prompt, isNot(contains('- Note 0 of what was said')));
    expect(prompt, contains('Older notes not shown here, to leave room for the conversation:'));
    // No lessons notebook in a small window, as in the web app.
    expect(h.config.learning, isNull);
  });

  testWidgets('what the agent can do: each switch in its tab reaches the config', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    expect(h.config.learning, isNotNull);
    final helpers = h.config.subagents?.dynamic as DynamicSubagentsConfig?;
    expect((helpers?.maxChildren, helpers?.maxConcurrent, helpers?.maxDepth), (4, 2, 1));
    expect(helpers?.defaultTools, 'read-only');
    expect(h.config.askUser, isNotNull);
    expect(h.config.decisionModel, isNull);
    expect(h.config.tools!.keys, containsAll(['remember_fact', 'forget_fact']));
    // The app's order: how it computes, the pictures, the search line, the notes last (data about
    // the person).
    final pictures = imagesInstruction(choice: 'ask', image: nanoBanana, runJs: true);
    expect(
      h.config.systemPrompt,
      startsWith('$computeAllInstruction\n$pictures\n\n$localSearchLine\n\n$siteAskLine\n\n'),
    );
    expect(h.config.systemPrompt, contains('\n\nHow you keep notes:'));
    expect(h.config.toolApproval!.rules!['remember_fact'], ToolPermission.allow);
    await openSettings(tester, 'memory');
    await tap(tester, find.byKey(const ValueKey('check-learning')));
    expect(h.config.learning, isNull);
    // Off: no notes in the instruction (only the compute lines and the search's), no note tools.
    expect(h.config.tools!.keys, isNot(contains('remember_fact')));
    expect(
      h.config.systemPrompt,
      '$computeAllInstruction\n$pictures\n\n$localSearchLine\n\n$siteAskLine',
    );
    await openSettings(tester, 'models');
    await tap(tester, find.byKey(const ValueKey('check-helpers')));
    expect(h.config.subagents, isNull);
    await tap(tester, find.byKey(const ValueKey('check-decision')));
    expect((h.config.decisionModel! as DecisionModel).name, 'google:gemini-decision-1');
    // Reading the web and asking are tools: on their tab, not among the models.
    const tools = ['check-egress', 'check-askUser', 'approvals-setting'];
    for (final key in tools) {
      expect(find.byKey(ValueKey(key)), findsNothing, reason: key);
    }
    await openSettings(tester, 'tools');
    for (final key in tools) {
      expect(find.byKey(ValueKey(key)), findsOneWidget, reason: key);
    }
    await tap(tester, find.byKey(const ValueKey('check-askUser')));
    expect(h.config.askUser, isNull);
  });

  testWidgets('Reading sites: a row each; a site is pasted, refused and removed; the last stays; '
      '"Any" is only chosen, and the list comes back', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    List<String> allow() => (h.config.egress! as EgressPolicy).allow!;
    final rows = find.byWidgetPredicate(
      (w) =>
          w.key is ValueKey<String> &&
          (w.key! as ValueKey<String>).value.startsWith('site-') &&
          w is Container,
    );
    List<String> listed() => [
      for (final w in tester.widgetList(rows)) (w.key! as ValueKey<String>).value.substring(5),
    ];
    Finder radio(String key) => find.byKey(ValueKey(key));
    bool chosen(String key) => tester.widget<RadioOption>(radio(key)).selected;
    String? refused() {
      final note = find.byKey(const ValueKey('site-refused'));
      return note.evaluate().isEmpty ? null : tester.widget<Note>(note).text;
    }

    Future<void> add(String text) async {
      await type(tester, 'input-site', text);
      await tap(tester, find.byKey(const ValueKey('site-add')));
    }

    String typed() => tester
        .widget<EditableText>(
          find.descendant(
            of: find.byKey(const ValueKey('input-site')),
            matching: find.byType(EditableText),
          ),
        )
        .controller
        .text;
    Future<void> remove(String site) => tap(tester, find.byKey(ValueKey('site-remove-$site')));

    await openSettings(tester, 'tools');
    expect(listed(), ['en.wikipedia.org', 'api.github.com']);
    expect(allow(), listed());
    expect((chosen('sites-listed'), chosen('sites-any')), (true, false));
    // Refused, and said: a key, what is no site, a site listed already.
    final secret = 'sk-ant-api03-${'Tq4w' * 10}';
    await add(secret);
    expect(refused(), 'This looks like a password or a key.');
    expect(typed(), secret);
    await add('nonsense');
    expect(refused(), startsWith('Enter a site address'));
    await add('API.github.com');
    expect(refused(), 'API.github.com is already on the list.');
    expect(listed(), ['en.wikipedia.org', 'api.github.com']);
    // A pasted address is cut to its host.
    await add('https://Example.org:443/some/page?x=1#top');
    expect(refused(), isNull);
    expect(typed(), '');
    expect(listed(), ['en.wikipedia.org', 'api.github.com', 'example.org']);
    expect(allow(), listed());
    expect(app.settings.egressAllow, 'en.wikipedia.org, api.github.com, example.org');
    // The last site is not removed: a list with none would mean any site.
    await remove('en.wikipedia.org');
    await remove('api.github.com');
    await remove('example.org');
    expect(refused(), startsWith('The last site stays on the list.'));
    expect(listed(), ['example.org']);
    expect(allow(), ['example.org']);
    expect(app.settings.egressAllow, 'example.org');
    expect(chosen('sites-listed'), isTrue);
    // "Any": said with a warning; the list comes back in the same visit of Settings.
    await tap(tester, radio('sites-any'));
    expect(allow(), isEmpty);
    expect(app.settings.egressAllow, '');
    expect(find.byKey(const ValueKey('any-site-warning')), findsOneWidget);
    expect(find.byKey(const ValueKey('input-site')), findsNothing);
    await openSettings(tester, 'memory');
    await openSettings(tester, 'tools');
    await tap(tester, radio('sites-listed'));
    expect(allow(), ['example.org']);
    // Off: no tool.
    await tap(tester, find.byKey(const ValueKey('check-egress')));
    expect(h.config.egress, isNull);
    expect(radio('sites-any'), findsNothing);
    expect(find.byKey(const ValueKey('input-site')), findsNothing);
  });

  testWidgets('the roles: Fast and Smart as the tiers, escalation from one to the other', (
    tester,
  ) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    final tiers = h.config.executorTiers!;
    expect((tiers[ModelTier.light]! as ProviderModelSpec).model, isNot(isEmpty));
    expect(tiers.keys, containsAll([ModelTier.light, ModelTier.strong]));
    expect(
      (tiers[ModelTier.strong]! as ProviderModelSpec).model,
      (h.config.planner! as ProviderModelSpec).model,
    );
  });

  testWidgets('Advanced: what Auto gives beside each limit, and Reset all to Auto', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await openSettings(tester, 'models');
    await tap(tester, find.text('Advanced'));
    final reset = find.byKey(const ValueKey('loop-reset-all'));
    expect(reset, findsNothing);
    expect(
      find.text(
        'Limits of one answer. A run that reaches one stops at the next step and still answers.',
      ),
      findsOneWidget,
    );
    // Steps in a plan, and steps run per answer.
    expect(find.text('Auto: 8'), findsNWidgets(2));
    expect(find.text('Auto: no limit'), findsNWidgets(2));
    expect(find.text('TOKEN BUDGET PER ANSWER'), findsOneWidget);
    await type(tester, 'input-maxPlanSteps', '5');
    await choose(tester, 'select-thinking', 'High');
    expect(reset, findsOneWidget);
    await tap(tester, reset);
    expect(app.settings.maxPlanSteps, 8);
    expect(app.settings.thinking, 'off');
    expect(h.config.maxPlanSteps, 8);
    expect(app.controller!.value.thinking, 'auto');
    expect(reset, findsNothing);
  });

  testWidgets('a level the models do not take: not sent, the chip says so, the choice kept', (
    tester,
  ) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    final app = await pumpApp(tester, h);
    String? chosenOn(String provider) => chatOf(
      tester,
    ).model!.options.where((o) => parseQuickId(o.id)?.choice?.provider == provider).firstOrNull?.id;
    // On a Google model: Extra high is not offered.
    chatOf(tester).model!.onSelect!(chosenOn('google')!);
    await settle(tester);
    List<String> levels() => [for (final o in chatOf(tester).thinking!.options!) o.id];
    expect(levels(), ['auto', 'off', 'low', 'medium', 'high']);
    await openSettings(tester, 'models');
    await tap(tester, find.text('Advanced'));
    await choose(tester, 'select-thinking', 'Extra high');
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    expect(app.settings.thinking, 'xhigh', reason: 'the choice is kept');
    expect(app.controller!.value.thinking, 'auto');
    expect(chatOf(tester).thinking!.value, 'auto');
    expect(
      chatOf(tester).thinking!.options!.first.label,
      'Default (Extra high not available for these models)',
    );
    expect(h.config.thinking, isNull);
    // A model that takes it: sent as chosen.
    chatOf(tester).model!.onSelect!(chosenOn('anthropic')!);
    await settle(tester);
    expect(levels(), ['auto', 'off', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(app.controller!.value.thinking, 'xhigh');
    expect(chatOf(tester).thinking!.options!.first.label, 'Default');
    // Chosen on the chip itself: kept as the setting.
    chatOf(tester).thinking!.onChange('low');
    await settle(tester);
    expect(app.settings.thinking, 'low');
    expect(app.controller!.value.thinking, 'low');
  });

  testWidgets('Advanced: thinking live, the limits in the config', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await openSettings(tester, 'models');
    await tap(tester, find.text('Advanced'));
    final before = h.built.length;
    await choose(tester, 'select-thinking', 'High');
    expect(app.controller!.value.thinking, 'high');
    expect(h.built, hasLength(before), reason: 'thinking is applied live');
    await choose(tester, 'select-maxTotalTokens', '100k');
    expect(h.config.limits?.maxTotalTokens, 100000);
    await choose(tester, 'select-maxToolCalls', '25');
    expect(h.config.maxToolCalls, 25);
    await type(tester, 'input-maxIterations', '9');
    expect(h.config.maxIterations, 9);
    await type(tester, 'input-maxPlanSteps', '5');
    expect(h.config.maxPlanSteps, 5);
    await type(tester, 'input-maxRevisions', '0');
    expect(h.config.maxRevisions, 0);
    await type(tester, 'input-stepTimeoutSec', '300');
    expect(h.config.chatTimeoutMs, 300000);
    await type(tester, 'input-compactionThreshold', '70');
    expect(h.config.compaction?.thresholdRatio, 0.7);
    // Below the bound, left there: the bound.
    await type(tester, 'input-compactionThreshold', '5');
    FocusManager.instance.primaryFocus?.unfocus();
    await settle(tester);
    expect(app.settings.compactionThreshold, 50);
    final rounds0 = h.config.maxStepsPerTask;
    await type(tester, 'input-maxStepsPerTask', '2');
    expect(h.config.maxStepsPerTask, 2);
    // Erased to type another: the field stays empty, and left empty it is what it was.
    final rounds = find.byKey(const ValueKey('input-maxStepsPerTask'));
    String shown() => tester
        .widget<EditableText>(find.descendant(of: rounds, matching: find.byType(EditableText)))
        .controller
        .text;
    await type(tester, 'input-maxStepsPerTask', '');
    expect(shown(), isEmpty);
    expect(h.config.maxStepsPerTask, 2);
    await type(tester, 'input-maxStepsPerTask', '6');
    expect(h.config.maxStepsPerTask, 6);
    await type(tester, 'input-maxStepsPerTask', '');
    FocusManager.instance.primaryFocus?.unfocus();
    await settle(tester);
    expect(shown(), '$rounds0', reason: 'as it was before the field was edited');
    expect(h.config.maxStepsPerTask, rounds0);
    await choose(tester, 'select-contextWindowTokens', '32k');
    expect(h.config.compaction?.contextWindowTokens, 32000);
    await tap(tester, find.byKey(const ValueKey('check-autoCompact')));
    expect(h.config.compaction?.auto, isFalse);
    await tap(tester, find.byKey(const ValueKey('check-fastAnswers')));
    expect(h.config.replan, isFalse);
    expect(h.config.synthesize, isFalse);
  });

  testWidgets('Advanced: helpers per answer, and who writes the summaries', (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'sk-${'Hv8r' * 10}');
    final app = await pumpApp(tester, h, size: const Size(1280, 900));
    expect(h.config.tools?[helperTool]?.description, contains('At most 4 per answer'));
    await openSettings(tester, 'models');
    await tap(tester, find.text('Advanced'));
    await type(tester, 'input-helpersPerRun', '1');
    expect(h.config.tools?[helperTool]?.description, contains('At most 1 per answer'));
    await type(tester, 'input-helpersPerRun', '0');
    expect(h.config.tools?[helperTool], isNull);

    expect(h.config.compaction?.model, isNull);
    final other = tester
        .widget<SelectBox<String>>(find.byKey(const ValueKey('select-summariser')))
        .options
        .firstWhere((o) => o.value.startsWith('openai|'));
    // Its provider receives the conversation: asked first, and a no changes nothing.
    await choose(tester, 'select-summariser', other.label);
    expect(find.byKey(const ValueKey('consent-dialog')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('consent-cancel')));
    expect(app.settings.summariser, isNull);
    expect(h.config.compaction?.model, isNull);
    await choose(tester, 'select-summariser', other.label);
    await tap(tester, find.byKey(const ValueKey('consent-continue')));
    final chosen = app.settings.summariser!;
    expect((chosen.provider, 'openai|${chosen.id}'), ('openai', other.value));
    expect(h.config.compaction?.model?.modelId, chosen.id);
    expect(h.config.compaction?.model?.provider, 'openai.chat');
    await choose(tester, 'select-summariser', 'Auto');
    expect(app.settings.summariser, isNull);
    expect(h.config.compaction?.model, isNull);
  });

  testWidgets('a smaller window: the chat is summarised to fit it, and said so', (tester) async {
    final h = await harness(tester);
    final gemini = ScriptedGemini();
    final sent = <String>[];
    final client = MockClient((r) async {
      sent.add(r.body);
      final copy = http.Request(r.method, r.url)
        ..headers.addAll(r.headers)
        ..bodyBytes = r.bodyBytes;
      return http.Response.fromStream(await gemini.client.send(copy));
    });
    final app = await pumpApp(tester, h, modelClient: client, size: const Size(1280, 900));
    final c = chatOf(tester).controller;
    final long = 'pelican ' * 5000;
    await runTo(tester, c, long);
    await runTo(tester, c, 'What did I write?');
    await settle(tester);
    expect(find.byKey(const ValueKey('fit-notice')), findsNothing, reason: 'it fits');

    await openSettings(tester, 'models');
    await tap(tester, find.text('Advanced'));
    await choose(tester, 'select-contextWindowTokens', '8k');
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    expect(app.screens, isEmpty);
    for (var i = 0; i < 20 && find.byKey(const ValueKey('fit-notice')).evaluate().isEmpty; i++) {
      await settle(tester);
    }
    expect(find.textContaining('the earlier conversation was summarised by'), findsOneWidget);
    expect(find.textContaining('window ~8k tokens'), findsOneWidget);

    // The next run reads the summary, not the long message; the transcript keeps it.
    sent.clear();
    await runTo(tester, c, 'And now?');
    await settle(tester);
    expect(sent, isNotEmpty);
    expect(sent.where((b) => b.contains('pelican pelican')), isEmpty);
    expect(sent.first, contains('Summary of earlier conversation'));
    final stored = (await tester.runAsync(
      () => app.widget.deps.storage.context.load(c.value.sessionId),
    ))!;
    expect(stored.first.content, contains('pelican pelican'));
    await tap(tester, find.byKey(const ValueKey('fit-notice-dismiss')));
    expect(find.byKey(const ValueKey('fit-notice')), findsNothing);
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('GUARD: the decisions of another connected provider are allowed first, and asked '
      'with its own key', (tester) async {
    final h = await harness(tester);
    final key = 'sk-${'Hv8r' * 10}';
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: key);
    final gemini = ScriptedGemini();
    final asked = <(String, String?)>[];
    final client = MockClient((r) async {
      if (r.url.host == 'api.openai.com') {
        asked.add((r.url.path, r.headers['authorization']));
        return http.Response('{"error":{"message":"not here"}}', 500);
      }
      final copy = http.Request(r.method, r.url)
        ..headers.addAll(r.headers)
        ..bodyBytes = r.bodyBytes;
      return http.Response.fromStream(await gemini.client.send(copy));
    });
    final app = await pumpApp(tester, h, modelClient: client, size: const Size(1280, 900));
    chatOf(tester).model!.onSelect!(Quick.auto);
    await settle(tester);
    await openSettings(tester, 'models');
    await tap(tester, find.byKey(const ValueKey('check-decision')));
    // Google's decision model, the default: the chat's provider.
    expect((h.config.decisionModel! as DecisionModel).name, 'google:gemini-decision-1');
    final picker = tester.widget<SelectBox<String>>(
      find.byKey(const ValueKey('decision-provider')),
    );
    expect([for (final o in picker.options) o.value], ['google', 'openai']);
    expect(picker.options.last.label, 'OpenAI · gpt-6-luna');

    // A no changes nothing.
    picker.onChanged!('openai');
    await waitFor(tester, askedFor('OpenAI'));
    await tap(tester, find.byKey(const ValueKey('consent-cancel')));
    expect(app.settings.decisionBy, 'google');

    tester.widget<SelectBox<String>>(find.byKey(const ValueKey('decision-provider'))).onChanged!(
      'openai',
    );
    await waitFor(tester, askedFor('OpenAI'));
    await tap(tester, find.byKey(const ValueKey('consent-continue')));
    await settle(tester);
    expect(app.settings.decisionBy, 'openai');
    expect((h.config.decisionModel! as DecisionModel).name, 'openai:gpt-6-luna');
    expect(h.config.planning, 'auto');
    expect(find.byKey(const ValueKey('decision-sends-to')), findsOneWidget);

    await tap(tester, find.byKey(const ValueKey('screen-back')));
    expect(asked, isEmpty);
    await runTo(tester, chatOf(tester).controller, 'What is the capital of France?');
    await settle(tester);
    // Asked with the key saved for OpenAI; its failure leaves the question to the chat's model.
    expect(asked.first, ('/v1/decisions', 'Bearer $key'));
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('an answer that says it saved a file it never wrote is marked', (tester) async {
    final h = await harness(tester);
    final gemini = ScriptedGemini()..answer = 'I saved the bicycle to /media/bicycle.svg.';
    await pumpApp(tester, h, modelClient: gemini.client);
    await runTo(tester, chatOf(tester).controller, 'Draw a bicycle and save it');
    await settle(tester);
    expect(find.byKey(const ValueKey('no-file-written')), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('App and data: the chat\'s parts, its language and its look', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    final built = h.built.length;
    var chat = chatOf(tester);
    expect(chat.transcript.showThoughts, isTrue);
    expect(chat.transcript.showToolCalls, isTrue);
    expect(chat.transcript.showUsage, isTrue);
    expect(chat.history, isNotNull);
    expect(chat.showFilesPanel, isTrue);
    expect(chat.longText?.maxInputChars, 4000);
    expect(chat.locale, 'en');
    await openSettings(tester, 'app');
    // Glass is the look of a first visit, nothing stored for it.
    expect(lookChosen(tester), 'glass');
    expect(chatOf(tester).skin, 'glass');
    expect(app.settings.overrides.containsKey('skin'), isFalse);
    for (final key in [
      'showThoughts',
      'showToolCalls',
      'showUsage',
      'history',
      'filesPanel',
      'messageLimit',
    ]) {
      await tap(tester, find.byKey(ValueKey('check-$key')));
    }
    expect(h.built, hasLength(built), reason: 'the chat\'s parts build no agent');
    await choose(tester, 'select-lang', 'Deutsch');
    // One more: the cards of the assistant's "App settings" tools speak the app's language, as
    // the web app's do.
    expect(h.built, hasLength(built + 1));
    // Automatic again: nothing is kept, and the device's language is followed.
    expect(app.settings.overrides['lang'], 'de');
    await choose(tester, 'select-lang', 'Automatisch: English');
    expect(app.settings.overrides.containsKey('lang'), isFalse);
    expect(app.settings.lang, 'en');
    await choose(tester, 'select-lang', 'Deutsch');
    expect(h.built, hasLength(built + 3));
    await tap(tester, find.byKey(const ValueKey('look-standard')));
    expect(app.settings.skin, 'default');
    expect(lookChosen(tester), 'standard');
    await tap(tester, find.byKey(const ValueKey('look-glass')));
    expect(app.settings.skin, 'glass');
    await tap(tester, find.byKey(const ValueKey('look-paper')));
    // What Glass does by itself, said under the looks (on a device: more contrast only).
    expect(
      find.text('Glas wird von selbst deckend, wenn dein Gerät mehr Kontrast verlangt.'),
      findsOneWidget,
    );
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    chat = chatOf(tester);
    expect(chat.transcript.showThoughts, isFalse);
    expect(chat.transcript.showToolCalls, isFalse);
    expect(chat.transcript.showUsage, isFalse);
    expect(chat.showTotalUsage, isFalse);
    expect(chat.history, isNull);
    expect(chat.showFilesPanel, isFalse);
    expect(chat.longText, isNull);
    expect(chat.locale, 'de');
    expect(chat.preset, 'paper');
    expect(chat.skin, 'default');
    expect(chat.theme, 'light');
    expect(h.built, hasLength(built + 3), reason: 'the chat\'s look builds no agent');
  });

  testWidgets('App and data: the app\'s version, without the build number', (tester) async {
    PackageInfo.setMockInitialValues(
      appName: 'AI Agent by dudko.dev',
      packageName: 'dev.dudko.agent',
      version: '0.0.2',
      buildNumber: '16', // not shown
      buildSignature: '',
    );
    final h = await harness(tester);
    await pumpApp(tester, h);
    await openSettings(tester, 'app');
    final line = find.byKey(const ValueKey('app-version'));
    await tester.ensureVisible(line);
    expect(find.descendant(of: line, matching: find.text('Version 0.0.2')), findsOneWidget);
  });

  testWidgets('Glass is drawn solid while the system asks for more contrast; Glass stays chosen', (
    tester,
  ) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    expect(chatOf(tester).skin, 'glass');
    tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(
      highContrast: true,
    );
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await settle(tester);
    expect(chatOf(tester).skin, 'default', reason: 'no blur, no see-through panes');
    expect(app.settings.skin, 'glass');
    await openSettings(tester, 'app');
    expect(lookChosen(tester), 'glass');
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    tester.platformDispatcher.clearAccessibilityFeaturesTestValue();
    await settle(tester);
    expect(chatOf(tester).skin, 'glass');
  });

  testWidgets('the bar names the app "AI Agent" on a device, "Agent Flutter" on the web', (
    tester,
  ) async {
    final h = await harness(tester, googleKey: false);
    // A store web build with BRAND_NATIVE (the stores' screenshots) is named as the apps are;
    // BRAND_NATIVE without STORE is not honoured.
    final cases = <(Distribution, String, String)>[
      for (final p in [
        TargetPlatform.iOS,
        TargetPlatform.android,
        TargetPlatform.macOS,
        TargetPlatform.windows,
        TargetPlatform.linux,
      ]) ...[
        (Distribution(store: false, platform: p), 'AI Agent', 'AI Agent'),
        (Distribution(store: true, platform: p), 'AI Agent', 'AI Agent'),
      ],
      (const Distribution(store: true, platform: null, brandNative: true), 'AI Agent', 'AI Agent'),
      if (!storeBuild) ...[
        (const Distribution(store: false, platform: null), 'Agent Flutter', 'Agent'),
        (
          const Distribution(store: false, platform: null, brandNative: true),
          'Agent Flutter',
          'Agent',
        ),
      ],
    ];
    for (final (d, wide, narrow) in cases) {
      await pumpApp(tester, h, distribution: d, size: const Size(800, 900));
      expect(appName(tester), wide, reason: '${d.platform} store ${d.store}');
      await pumpApp(tester, h, distribution: d, size: const Size(390, 844));
      expect(appName(tester), narrow, reason: '${d.platform} store ${d.store} narrow');
    }
  });

  testWidgets('the legal line: on the start screen and in App and data; no support in a store', (
    tester,
  ) async {
    final opened = <Uri>[];
    final h = await harness(tester, googleKey: false);
    Future<void> openLink(Uri uri) async => opened.add(uri);
    List<String> links() {
      final found = <String>[];
      final line = tester.widget<Text>(find.byKey(const ValueKey('legal')));
      line.textSpan!.visitChildren((span) {
        if (span case TextSpan(:final recognizer?, :final text?)) {
          found.add(text);
          (recognizer as TapGestureRecognizer).onTap!();
        }
        return true;
      });
      return found;
    }

    await pumpApp(tester, h, openLink: openLink);
    expect(links(), ['Terms of use', 'Support the project']);
    expect(opened.map((u) => '$u'), [
      'https://agent.dudko.dev/terms/',
      'https://agent.dudko.dev/support/',
    ]);
    // A store build asks for nothing.
    await pumpApp(
      tester,
      h,
      openLink: openLink,
      distribution: const Distribution(store: true, platform: TargetPlatform.iOS),
    );
    expect(links(), ['Terms of use']);
    final keyed = await harness(tester);
    await pumpApp(tester, keyed, openLink: openLink, size: const Size(1280, 900));
    await openSettings(tester, 'app');
    expect(links(), ['Terms of use', 'Support the project']);
  });

  testWidgets('skills: switched off, added from a file after a review, removed', (tester) async {
    final h = await harness(tester);
    var picked = _pick('tone.md', _toneMd);
    await pumpApp(tester, h, pickSkillFile: () => picked());
    expect(h.config.skills?.map((s) => s.name), ['precise-answers']);
    await openSettings(tester, 'skills');
    await tap(tester, find.byKey(const ValueKey('skill-precise-answers')));
    expect(h.config.skills, isNull);
    await tap(tester, find.byKey(const ValueKey('skill-add')));
    expect(find.byKey(const ValueKey('skill-review')), findsOneWidget);
    expect(h.config.skills, isNull, reason: 'nothing added before the review is saved');
    await tap(tester, find.byKey(const ValueKey('skill-review-save')));
    expect(h.config.skills?.map((s) => s.name), ['tone']);
    expect(h.config.skills!.single.content, 'Short answers.');
    // The same name again: not kept until "Replace" is ticked.
    await tap(tester, find.byKey(const ValueKey('skill-add')));
    expect(find.byKey(const ValueKey('skill-draft-replace-0')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('skill-review-save')));
    expect(find.byKey(const ValueKey('skill-review')), findsOneWidget, reason: 'Add is off');
    await tap(tester, find.byKey(const ValueKey('skill-review-cancel')));
    // A file that is no skill is refused in words and changes nothing.
    picked = _pick('notes.txt', 'hello');
    await tap(tester, find.byKey(const ValueKey('skill-add')));
    expect(find.byKey(const ValueKey('skill-error')), findsOneWidget);
    expect(find.text('Choose a .md, .zip or .skill file.'), findsOneWidget);
    expect(h.config.skills?.map((s) => s.name), ['tone']);
    await tap(tester, find.byKey(const ValueKey('skill-delete-tone')));
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    expect(h.config.skills, isNull);
  });

  testWidgets('reset brings the defaults back', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await openSettings(tester, 'models');
    await tap(tester, find.text('Advanced'));
    await type(tester, 'input-maxIterations', '9');
    await openSettings(tester, 'tools');
    await tap(tester, find.byKey(const ValueKey('approval-autopilot')));
    await openSettings(tester, 'app');
    expect(h.config.maxIterations, 9);
    await tap(tester, find.byKey(const ValueKey('reset')));
    expect(app.settings.overrides, isEmpty);
    expect(h.config.maxIterations, 8);
    expect(app.controller!.value.approvalMode, 'ask-writes');
  });

  testWidgets('delete everything: keys, settings, chats and servers leave the device', (
    tester,
  ) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await openSettings(tester, 'tools');
    await tap(tester, find.byKey(const ValueKey('approval-autopilot')));
    await openSettings(tester, 'app');
    await tap(tester, find.byKey(const ValueKey('delete-all')));
    expect(find.byKey(const ValueKey('confirm-dialog')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    await settle(tester);
    expect(h.vault.raw, isEmpty, reason: 'no key is left');
    expect(app.settings.overrides, isEmpty);
    expect(await tester.runAsync(() => StoreRef<String, Object?>('settings').count(h.db)), 0);
    expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
  });

  // The chat's model menu at the BOTTOM of the chat (the app's composer quick menu). Before it
  // took the app's shape, a model picked there named a static entry ("Gemini 3.1 Pro") while the
  // agent kept running on the listing's Auto roles (`_roles` won over the choice whenever a
  // listing was read): the chip said one model, every call went to another.
  testWidgets('the chat\'s menu: one model for everything, the next run on it, kept', (
    tester,
  ) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    final app = await pumpApp(tester, h);
    final controller = app.controller;
    var chip = chatOf(tester).model!;
    expect(chip.value, Quick.across, reason: 'two providers: Auto across by default');
    final ids = chip.options.map((o) => o.id).toList();
    expect(ids.take(2), [Quick.auto, Quick.across]);
    expect(ids, contains(Quick.all));
    // A Google model that is none of the roles: it answers everything.
    final auto = h.config;
    final rows = [
      for (final o in chip.options)
        if (parseQuickId(o.id) case (kind: 'model', :final choice?)) (option: o, choice: choice),
    ];
    final roleIds = {
      for (final spec in [auto.model, auto.planner, ...?auto.executorTiers?.values])
        (spec! as ProviderModelSpec).model,
    };
    final pick = rows.firstWhere(
      (r) => r.choice.provider == 'google' && !roleIds.contains(r.choice.id),
    );
    chip.onSelect!(pick.option.id);
    await settle(tester);
    for (final spec in [h.config.model, h.config.planner, h.config.synthesizer]) {
      final s = spec! as ProviderModelSpec;
      expect(s.model, pick.choice.id, reason: 'every call on the model chosen');
      expect(s.providerType, 'google');
      expect(s.credentialRef, 'google');
    }
    expect(h.config.executorTiers, isNull, reason: 'one model: no tiers');
    expect(app.controller, same(controller), reason: 'the same chat: no new controller');
    chip = chatOf(tester).model!;
    expect(chip.value, pick.option.id);
    expect(chip.label, 'Google AI · ${pick.option.label}');
    // Another provider's model, with ITS key.
    final claude = rows.firstWhere((r) => r.choice.provider == 'anthropic');
    chip.onSelect!(claude.option.id);
    await settle(tester);
    final c = h.config.model as ProviderModelSpec;
    expect(
      (c.providerType, c.model, c.credentialRef),
      ('anthropic', claude.choice.id, 'anthropic'),
    );
    // Settings → Models says so.
    await openSettings(tester, 'models');
    expect(find.byKey(const ValueKey('single-model')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    // Kept across a restart: the listing too, no request.
    final requests = h.listings.requests.length;
    await pumpApp(tester, h);
    expect((h.config.model as ProviderModelSpec).model, claude.choice.id);
    expect(chatOf(tester).model!.value, claude.option.id);
    expect(h.listings.requests.length, requests);
  });

  testWidgets('a server behind a header: connected on its form, its listed id chatted with', (
    tester,
  ) async {
    // What a gateway behind an access check does: nothing without the header, ids of several parts.
    final secret = 'sec-${'k9Qz' * 6}';
    const listed = 'alibaba/alibaba/x';
    final asked = <({String path, String? model, String? secret})>[];
    final server = MockClient((request) async {
      final sent = request.body.isEmpty ? null : jsonDecode(request.body) as Map<String, Object?>;
      asked.add((
        path: request.url.path,
        model: sent?['model'] as String?,
        secret: request.headers['x-access-secret'],
      ));
      if (request.headers['x-access-secret'] != secret) {
        return http.Response('{"error":{"message":"Forbidden"}}', 403);
      }
      const json = {'content-type': 'application/json'};
      if (request.url.path == '/compat/models') {
        return http.Response(
          jsonEncode({
            'data': [
              {'id': listed},
            ],
          }),
          200,
          headers: json,
        );
      }
      final system = ((sent!['messages'] as List).first as Map)['content'];
      final answer = '$system'.contains('You are the PLANNER')
          ? jsonEncode({
              'thought': 'One step.',
              'steps': [
                {'description': 'Answer', 'complexity': 'medium'},
              ],
            })
          : 'Paris.';
      if (sent['stream'] != true) {
        return http.Response(
          jsonEncode({
            'choices': [
              {
                'message': {'role': 'assistant', 'content': answer},
                'finish_reason': 'stop',
              },
            ],
          }),
          200,
          headers: json,
        );
      }
      return http.Response(
        'data: ${jsonEncode({
          'choices': [
            {
              'index': 0,
              'delta': {'role': 'assistant', 'content': answer},
              'finish_reason': 'stop',
            },
          ],
        })}\n\ndata: [DONE]\n\n',
        200,
        headers: {'content-type': 'text/event-stream'},
      );
    });
    final h = await harness(tester, googleKey: false);
    final app = await pumpApp(tester, h, listingClient: server, modelClient: server);
    await tap(tester, find.byKey(const ValueKey('provider-add-server')));
    await type(tester, 'server-url', 'https://gateway.test/compat');
    await tap(tester, find.byKey(const ValueKey('server-header-add')));
    await type(tester, 'server-header-name-0', 'X-Access-Secret');
    await type(tester, 'server-header-value-0', secret);
    await tap(tester, find.byKey(const ValueKey('server-connect')));
    final connected = app.choice.servers.single;
    expect(connected.url, 'https://gateway.test/compat');
    expect(app.choice.id, connected.provider, reason: 'nothing else answered');
    expect(await tester.runAsync(h.dump), isNot(contains(secret)));
    if (app.screens.isNotEmpty) await tap(tester, find.byKey(const ValueKey('screen-close')));
    expect(app.screens, isEmpty);
    final answer = await runTo(tester, chatOf(tester).controller, 'The capital of France?');
    expect(answer.error, isFalse);
    expect(answer.content, contains('Paris.'));
    final calls = asked.where((a) => a.path == '/compat/chat/completions').toList();
    expect(calls, isNotEmpty);
    expect({for (final c in calls) c.model}, {listed});
    expect({for (final c in asked) c.secret}, {secret});
    expect(h.logs.join(), isNot(contains(secret)));
  });

  testWidgets('a server on another computer over plain http: the one of before, and a new one', (
    tester,
  ) async {
    // Ollama or LM Studio on another machine of the home network.
    const lan = 'http://192.168.1.5:11434/v1';
    const unencrypted = 'Plain http: the key and the chat travel unencrypted over this network.';
    final asked = <({String url, String? model})>[];
    final server = MockClient((request) async {
      final sent = request.body.isEmpty ? null : jsonDecode(request.body) as Map<String, Object?>;
      asked.add((url: '${request.url}', model: sent?['model'] as String?));
      const json = {'content-type': 'application/json'};
      // Its list does not have the model typed for it before.
      if (sent == null) {
        return http.Response('{"data":[{"id":"llama3.2:latest"}]}', 200, headers: json);
      }
      final system = ((sent['messages'] as List).first as Map)['content'];
      final answer = '$system'.contains('You are the PLANNER')
          ? jsonEncode({
              'thought': 'One step.',
              'steps': [
                {'description': 'Answer', 'complexity': 'medium'},
              ],
            })
          : 'Paris.';
      final choice = {
        'index': 0,
        'finish_reason': 'stop',
        sent['stream'] == true ? 'delta' : 'message': {'role': 'assistant', 'content': answer},
      };
      final body = jsonEncode({
        'choices': [choice],
      });
      return sent['stream'] == true
          ? http.Response(
              'data: $body\n\ndata: [DONE]\n\n',
              200,
              headers: {'content-type': 'text/event-stream'},
            )
          : http.Response(body, 200, headers: json);
    });
    final h = await harness(tester, googleKey: false);
    await tester.runAsync(
      () => SettingsStore(SembastRecords.main(h.db)).saveModel(
        const ModelChoice(
          id: 'own-server',
          ownServerUrl: lan,
          customModelIds: {'own-server': 'qwen3:8b'},
        ),
      ),
    );
    final app = await pumpApp(tester, h, listingClient: server, modelClient: server);
    final kept = app.choice.servers.single;
    expect((app.choice.id, kept.url, kept.model), ('local:main', lan, 'qwen3:8b'));
    expect(chatOf(tester).model!.label, '192.168.1.5:11434 · qwen3:8b');
    final answer = await runTo(tester, chatOf(tester).controller, 'The capital of France?');
    expect(answer.error, isFalse);
    expect(answer.content, contains('Paris.'));
    final calls = asked.where((a) => a.url == '$lan/chat/completions').toList();
    expect(calls, isNotEmpty);
    expect({for (final c in calls) c.model}, {'qwen3:8b'});

    // Its form says what plain http means there - and only there.
    await openConnect(tester, 'local:main');
    expect(find.text(unencrypted), findsOneWidget);
    expect(find.textContaining('Plain http only at localhost'), findsNothing);
    for (final url in ['http://127.0.0.1:11434/v1', 'https://gateway.test/v1']) {
      await type(tester, 'server-url', url);
      expect(find.text(unencrypted), findsNothing, reason: url);
    }

    // A new one, with a key: connected with no dialog, its key in the vault for its address.
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    // What was typed and not saved is left behind.
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    await tap(tester, find.byKey(const ValueKey('connect-add-server')));
    await type(tester, 'server-url', 'http://10.0.0.7:1234/v1');
    expect(find.text(unencrypted), findsOneWidget);
    final key = 'key-${'A1b2' * 5}';
    await type(tester, 'server-key', key);
    await tap(tester, find.byKey(const ValueKey('server-connect')));
    final added = app.choice.servers.last;
    expect((app.choice.servers.length, added.url), (2, 'http://10.0.0.7:1234/v1'));
    expect((await h.keys.bindings()).map((b) => b.origin), contains('http://10.0.0.7:1234'));
    expect(await tester.runAsync(h.dump), isNot(contains(key)));
    expect(h.logs.join(), isNot(contains(key)));
  });

  testWidgets('the chat\'s menu: Auto and Auto across providers give the roles back', (
    tester,
  ) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    final app = await pumpApp(tester, h);
    final across = h.config;
    // With an address and a model typed, the chip names that model, not the list's "Any model".
    app.openSettings('providers');
    await settle(tester);
    await tap(tester, find.byKey(const ValueKey('connect-add-server')));
    expect(find.text('Connect Your server (OpenAI-compatible)'), findsOneWidget);
    await type(tester, 'server-url', 'http://127.0.0.1:9/v1');
    await type(tester, 'server-model', 'qwen3:8b');
    await tap(tester, find.byKey(const ValueKey('server-connect')));
    // Something answered already: the chat stays where it was until the server is picked.
    expect(app.choice.id, 'google');
    final server = app.choice.servers.single;
    await openSettings(tester, 'providers');
    await tap(tester, find.byKey(ValueKey('use-${server.provider}')));
    expect(app.choice.id, server.provider);
    if (app.screens.isNotEmpty) await tap(tester, find.byKey(const ValueKey('screen-close')));
    expect(chatOf(tester).model!.label, '127.0.0.1:9 · qwen3:8b');
    final one = chatOf(
      tester,
    ).model!.options.firstWhere((o) => parseQuickId(o.id)?.kind == 'model');
    chatOf(tester).model!.onSelect!(one.id);
    await settle(tester);
    expect(h.config.executorTiers, isNull);
    // Auto is the chat provider's: the server's own now, every role at its address.
    chatOf(tester).model!.onSelect!(Quick.auto);
    await settle(tester);
    expect(chatOf(tester).model!.label, '127.0.0.1:9 · Auto');
    for (final s in [h.config.model, h.config.planner, h.config.synthesizer]) {
      expect((s! as ProviderModelSpec).baseURL, 'http://127.0.0.1:9/v1');
    }
    await openSettings(tester, 'providers');
    await tap(tester, find.byKey(const ValueKey('use-google')));
    if (app.screens.isNotEmpty) await tap(tester, find.byKey(const ValueKey('screen-close')));
    // Auto: the chat provider's own three - Google's, every one with Google's key.
    chatOf(tester).model!.onSelect!(Quick.auto);
    await settle(tester);
    expect(chatOf(tester).model!.value, Quick.auto);
    expect(chatOf(tester).model!.label, 'Google AI · Auto');
    final c = h.config;
    for (final s in [c.model, c.planner, c.synthesizer].cast<ProviderModelSpec>()) {
      expect((s.providerType, s.credentialRef), ('google', 'google'));
    }
    expect((c.planner! as ProviderModelSpec).model, isNot((c.model as ProviderModelSpec).model));
    // Auto across providers: the roles picked from both, as before the one model.
    chatOf(tester).model!.onSelect!(Quick.across);
    await settle(tester);
    expect(chatOf(tester).model!.value, Quick.across);
    String ids(AgentConfig c) => [
      for (final s in [c.model, c.planner, c.synthesizer]) (s! as ProviderModelSpec).model,
    ].join(',');
    expect(ids(h.config), ids(across));
    // "All models…" opens every model of both providers: one pressed answers, back in the chat.
    chatOf(tester).model!.onSelect!(Quick.all);
    await settle(tester);
    expect(app.screens, ['pick']);
    await type(tester, 'picker-search', 'haiku');
    final row = find.byWidgetPredicate(
      (w) => w.key is ValueKey && '${(w.key! as ValueKey).value}'.startsWith('pick-model-'),
    );
    expect(row, findsWidgets);
    final id = '${(tester.widget(row.first).key! as ValueKey).value}'.split('|').last;
    expect(id, contains('haiku'));
    await tap(tester, row);
    expect(app.screens, isEmpty);
    expect((h.config.model as ProviderModelSpec).model, id);
    expect(app.listings.chatModel?.provider, 'anthropic');
  });

  testWidgets('the picker pins models, keeps the recent ones on top, and stores both', (
    tester,
  ) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    List<String> rows() => [
      for (final w in tester.widgetList(
        find.byWidgetPredicate((w) => '${w.key}'.startsWith("[<'pick-model-")),
      ))
        (w.key! as ValueKey<String>).value.substring('pick-model-'.length),
    ];
    String said(Iterable<({String provider, String id})> models) =>
        models.map((m) => '${m.provider}|${m.id}').join(',');
    Future<void> openPicker() async {
      chatOf(tester).model!.onSelect!(Quick.all);
      await settle(tester);
      expect(app.screens, ['pick']);
    }

    // A press scrolls its row to the top: the headings are looked for from the list's start.
    Future<void> toTop() async {
      await tester.drag(find.byKey(const ValueKey('picker-list')), const Offset(0, 9000));
      await settle(tester);
    }

    await openPicker();
    // What is known of a model stands under its name: its window, that it takes tools.
    expect(find.textContaining(RegExp(r'\d[KM] · tools')), findsWidgets);
    final second = rows()[1];
    expect(find.text('Pinned'), findsNothing);
    await tap(tester, find.byKey(ValueKey('pin-model-$second')));
    expect(said(app.settings.pinnedModels), second);
    await toTop();
    expect(find.text('Pinned'), findsOneWidget);
    expect(rows().first, 'pinned:$second');
    await tap(tester, find.byKey(ValueKey('pin-model-pinned:$second')));
    expect(app.settings.pinnedModels, isEmpty);
    await toTop();
    expect(find.text('Pinned'), findsNothing);
    // A model chosen is a recent one, on top the next time.
    await tap(tester, find.byKey(ValueKey('pick-model-$second')));
    expect(app.screens, isEmpty);
    expect(said(app.settings.recentModels), second);
    await openPicker();
    expect(rows().first, 'recent:$second');
    expect(find.text('Recent'), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    // A role's model too, before it.
    await openSettings(tester, 'models');
    await tap(tester, find.byKey(const ValueKey('roles-open')));
    final select = tester.widget<SelectBox<String>>(
      find.byKey(const ValueKey('tier-select-smart')),
    );
    final other = select.options.map((o) => o.value).firstWhere((v) => v.isNotEmpty && v != second);
    select.onChanged!(other);
    await settle(tester);
    expect(said(app.settings.recentModels), '$other,$second');
    // Stored: read again on the next start.
    final stored = await tester.runAsync(() => SettingsStore(SembastRecords.main(h.db)).load());
    expect(said(stored!.recentModels), '$other,$second');
  });

  testWidgets('a model chosen that cannot take tools says so in the menu', (tester) async {
    // A server of the person's own that lists a model with no tool calls.
    final server = MockClient((request) async {
      if (request.url.path != '/v1/models') return http.Response('not here', 404);
      return http.Response(
        jsonEncode({
          'data': [
            {'id': 'able-70b'},
            {
              'id': 'plain-70b',
              'supported_parameters': ['temperature'],
            },
          ],
        }),
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    final h = await harness(tester, googleKey: false);
    final app = await pumpApp(tester, h, listingClient: server);
    await tap(tester, find.byKey(const ValueKey('provider-add-server')));
    await type(tester, 'server-url', 'https://gateway.test/v1');
    await tap(tester, find.byKey(const ValueKey('server-connect')));
    if (app.screens.isNotEmpty) await tap(tester, find.byKey(const ValueKey('screen-close')));
    chatOf(tester).model!.onSelect!(Quick.all);
    await settle(tester);
    await tap(tester, find.byKey(const ValueKey('picker-show-all')));
    final provider = app.choice.servers.single.provider;
    await tap(tester, find.byKey(ValueKey('pick-model-$provider|plain-70b')));
    final row = chatOf(
      tester,
    ).model!.options.firstWhere((o) => parseQuickId(o.id)?.choice?.id == 'plain-70b');
    expect(row.group, contains('no tool calling'));
    expect(row.group, contains('tools through instructions'));
  });

  testWidgets('Settings → Providers names who answers; "Use for the chat" makes it so', (
    tester,
  ) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    final app = await pumpApp(tester, h);
    // The chat is on Google; one Anthropic model is chosen in the menu, and a role pinned to it.
    final claude = chatOf(
      tester,
    ).model!.options.firstWhere((o) => parseQuickId(o.id)?.choice?.provider == 'anthropic');
    final choice = parseQuickId(claude.id)!.choice!;
    await tester.runAsync(() => app.listings.choose('smart', choice));
    chatOf(tester).model!.onSelect!(claude.id);
    await settle(tester);
    Finder badge(String p) => find.descendant(
      of: find.byKey(ValueKey('prow-$p')),
      matching: find.text('Answers in the chat'),
    );
    await openSettings(tester, 'providers');
    expect(badge('anthropic'), findsOneWidget);
    expect(badge('google'), findsNothing);
    expect(find.byKey(const ValueKey('use-anthropic')), findsNothing);
    await tap(tester, find.byKey(const ValueKey('use-google')));
    expect(badge('google'), findsOneWidget);
    expect(badge('anthropic'), findsNothing);
    for (final s in [h.config.model, h.config.planner, h.config.synthesizer]) {
      expect((s! as ProviderModelSpec).providerType, 'google');
    }
  });

  testWidgets("the chat's menu: Auto names who answers, not the chat's provider", (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    final app = await pumpApp(tester, h);
    chatOf(tester).model!.onSelect!(Quick.auto);
    await settle(tester);
    expect(chatOf(tester).model!.label, 'Google AI · Auto');
    final choice = parseQuickId(
      chatOf(
        tester,
      ).model!.options.firstWhere((o) => parseQuickId(o.id)?.choice?.provider == 'anthropic').id,
    )!.choice!;
    // One role on Anthropic: both are named. All three: only Anthropic.
    await tester.runAsync(() => app.listings.choose('smart', choice));
    await settle(tester);
    expect(chatOf(tester).model!.label, 'Anthropic, Google AI · Auto');
    for (final t in ['medium', 'cheap']) {
      await tester.runAsync(() => app.listings.choose(t, choice));
    }
    await settle(tester);
    expect(chatOf(tester).model!.label, 'Anthropic · Auto');
    expect(chatOf(tester).model!.value, Quick.auto);
  });

  testWidgets('the decision model answers whatever provider the chat is on', (tester) async {
    final h = await harness(tester);
    await tester.runAsync(
      () => SembastRecords.main(h.db).put('settings', {
        'v': settingsVersion,
        'set': {'decision': true},
      }),
    );
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    await pumpApp(tester, h);
    AgentConfig config() => (chatOf(tester).controller as LocalAgentController).config;
    // On Google, and all on Anthropic: Google's decision model is there - its key read at each
    // question, not one of the run's.
    expect(config().decisionModel, isNotNull);
    final menu = chatOf(tester).model!;
    menu.onSelect!(
      menu.options.firstWhere((o) => parseQuickId(o.id)?.choice?.provider == 'anthropic').id,
    );
    await settle(tester);
    expect(chatOf(tester).model!.label, startsWith('Anthropic · '));
    expect((config().decisionModel! as DecisionModel).name, 'google:gemini-decision-1');
    await tester.runAsync(
      () => createAgent(
        config().copyWith(
          credentials: (config().credentials! as ProviderCredentialStore).scopedTo(config()),
        ),
      ),
    );
    chatOf(tester).model!.onSelect!(Quick.auto);
    await settle(tester);
    expect(config().decisionModel, isNotNull);
  });

  testWidgets("the chat's own provider for a search is the one that answers", (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    final app = await pumpApp(tester, h);
    app.openSettings('search');
    await settle(tester);
    String provider() => tester.widget<SearchSection>(find.byType(SearchSection)).provider!;
    expect(provider(), 'google');
    final claude = app.listings.of('anthropic')!.models.first;
    await tester.runAsync(() => app.listings.setChatModel((provider: 'anthropic', id: claude.id)));
    await settle(tester);
    expect(provider(), 'anthropic');
    // Esc right after a screen opens closes it, with nothing in it touched.
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await settle(tester);
    expect(app.screens, isEmpty);
    // One model for everything: the roles' screens say so and call no other model "in use".
    app.openSettings('models');
    await settle(tester);
    await tap(tester, find.byKey(const ValueKey('roles-open')));
    expect(find.byKey(const ValueKey('tiers-single')), findsOneWidget);
    expect(find.textContaining('The chat is set to ${claude.label}'), findsOneWidget);
  });

  testWidgets("the chat's key removed: the next provider answers, and with none left nobody", (
    tester,
  ) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    final app = await pumpApp(tester, h);
    Future<void> remove(String provider) async {
      app.openSettings('providers');
      await settle(tester);
      await tap(tester, find.byKey(ValueKey('remove-key-$provider')));
      await tap(tester, find.byKey(const ValueKey('confirm-yes')));
      await settle(tester);
    }

    final old = app.controller! as LocalAgentController;
    expect((old.config.model as ProviderModelSpec).providerType, 'google');
    await remove('google');
    final now = app.controller! as LocalAgentController;
    expect((now.config.model as ProviderModelSpec).providerType, 'anthropic');
    await remove('anthropic');
    // The agent that held the last key is gone with it.
    expect(app.controller, isNot(same(now)));
  });

  testWidgets('a listing a day old is read again when the app opens or comes back', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    Future<void> age() => tester.runAsync(() async {
      final l = app.listings.of('google')!;
      await app.listings.put(
        Listing(
          provider: 'google',
          models: l.models,
          fetchedAt: DateTime.now().millisecondsSinceEpoch - listingMaxAgeMs - 1000,
        ),
      );
    });
    Future<void> back() async {
      for (final s in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(s);
      }
      await settle(tester);
    }

    var n = h.listings.requests.length;
    await back();
    expect(h.listings.requests.length, n, reason: 'fresh: not read');
    await age();
    await back();
    expect(h.listings.requests.length, greaterThan(n));
    expect(
      isStale(app.listings.of('google')!.fetchedAt, DateTime.now().millisecondsSinceEpoch),
      isFalse,
    );
    n = h.listings.requests.length;
    await age();
    await pumpApp(tester, h);
    expect(h.listings.requests.length, greaterThan(n));
  });

  testWidgets('the chat\'s menu: your own server\'s model, and back to a provider\'s', (
    tester,
  ) async {
    final h = await harness(tester);
    await tester.runAsync(
      () => SettingsStore(SembastRecords.main(h.db)).saveModel(
        const ModelChoice(
          servers: [
            OwnServer(id: 'main', name: 'Home', url: 'http://127.0.0.1:9/v1', model: 'qwen3:8b'),
          ],
        ),
      ),
    );
    final app = await pumpApp(tester, h);
    final chip = chatOf(tester).model!;
    final own = chip.options.firstWhere(
      (o) => parseQuickId(o.id)?.choice?.provider == 'local:main',
    );
    expect(chip.options.map((o) => o.id), isNot(contains('anthropic')), reason: 'not connected');
    chip.onSelect!(own.id);
    await settle(tester);
    // One model for everything, as with any provider: the server's, its calls marked as its own.
    expect(chatOf(tester).model!.label, 'Home · qwen3:8b');
    final spec = h.config.model as ProviderModelSpec;
    expect((spec.model, spec.baseURL), ('qwen3:8b', 'http://127.0.0.1:9/v1'));
    expect(spec.headers, isNotEmpty);
    expect(spec.credentialRef, isNull);
    expect(h.config.toolMode, 'prompted');
    final one = chatOf(
      tester,
    ).model!.options.firstWhere((o) => parseQuickId(o.id)?.choice?.provider == 'google');
    chatOf(tester).model!.onSelect!(one.id);
    await settle(tester);
    expect(app.choice.id, 'google', reason: 'the chat goes back to the provider');
    expect((h.config.model as ProviderModelSpec).model, parseQuickId(one.id)!.choice!.id);
    expect(h.config.toolMode, isNull);
  });

  testWidgets('your own server: a thinking stage gets a cap there, on no other provider', (
    tester,
  ) async {
    final h = await harness(tester);
    await tester.runAsync(
      () => SettingsStore(SembastRecords.main(h.db)).saveModel(
        const ModelChoice(
          servers: [
            OwnServer(id: 'main', name: 'Home', url: 'http://127.0.0.1:9/v1', model: 'qwen3:8b'),
          ],
        ),
      ),
    );
    await pumpApp(tester, h);
    expect(h.config.limits?.whenThinking, isNull);
    final own = chatOf(
      tester,
    ).model!.options.firstWhere((o) => parseQuickId(o.id)?.choice?.provider == 'local:main');
    chatOf(tester).model!.onSelect!(own.id);
    await settle(tester);
    expect((h.config.model as ProviderModelSpec).baseURL, 'http://127.0.0.1:9/v1');
    expect(h.config.limits?.whenThinking, 'ceiling');
    final one = chatOf(
      tester,
    ).model!.options.firstWhere((o) => parseQuickId(o.id)?.choice?.provider == 'google');
    chatOf(tester).model!.onSelect!(one.id);
    await settle(tester);
    expect(h.config.limits?.whenThinking, isNull);
  });

  testWidgets('a region: Qwen\'s key and calls go to the region chosen', (tester) async {
    // Qwen alone (with a second provider, Auto across may pick the other's models).
    final h = await harness(tester, googleKey: false);
    final app = await pumpApp(tester, h);
    await tap(tester, find.byKey(const ValueKey('provider-qwen')));
    await choose(tester, 'key-region', 'China (Beijing)');
    await connectKey(tester, 'test-qwen');
    expect(app.choice.regions, {'qwen': 'cn'});
    expect(h.listings.requests.where((r) => r.key == 'test-qwen').map((r) => r.host).toSet(), {
      Uri.parse(regionBaseUrl('qwen', 'cn')).host,
    }, reason: 'the key checked at its region only');
    final model = h.config.model as ProviderModelSpec;
    expect(model.providerType, 'qwen');
    expect(model.baseURL, regionBaseUrl('qwen', 'cn'));
    final binding = (await tester.runAsync(h.keys.bindings))!.firstWhere((b) => b.ref == 'qwen');
    expect(binding.origin, Uri.parse(regionBaseUrl('qwen', 'cn')).origin);
  });

  testWidgets('a model on this device: the scripted runtime, one direct step', (tester) async {
    final h = await harness(tester);
    final device = LocalModelController('tiny', createOnDeviceEngine(FakeHost()));
    addTearDown(device.dispose);
    final app = await pumpApp(tester, h, device: device);
    await openConnect(tester, 'device');
    expect(find.text('Start the built-in model'), findsOneWidget);
    final before = h.built.length;
    await tap(tester, find.text('Start the built-in model'));
    await settle(tester);
    expect(h.built.length, greaterThan(before));
    expect(h.config.model, same(device.model));
    expect(h.config.planning, isFalse);
    expect(h.config.subagents, isNull);
    expect(h.config.executorTiers, isNull);
    expect(app.choice.id, deviceModelOptionId);
  });

  testWidgets(
    'the models on this device: the picker on its Connect screen, the loaded one the chat',
    (tester) async {
      final h = await harness(tester);
      final smol = curatedDeviceModels[0];
      final host = FakeHost()
        ..disk[smol.id] = DeviceModelOnDisk(DeviceModelPresence.ready, smol.bytes);
      final models = DeviceModelPicker(host: host);
      addTearDown(models.dispose);
      await pumpApp(tester, h, size: const Size(320, 640), models: models);
      await openConnect(tester, 'device');
      expect(find.text('API key'), findsNothing, reason: 'no key for a model on the device');
      expect(find.text('Models on this device'), findsOneWidget);
      expect(host.loads, isEmpty, reason: 'opening the screen loads nothing');
      final before = h.built.length;
      await tap(tester, find.text('Load'));
      await settle(tester);
      expect(h.built.length, greaterThan(before));
      expect(h.config.model, same(models.device.model));
      expect(selectToolMode(models.device.model!), 'prompted');
      expect(h.config.planning, isFalse);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('the empty chat: three things to try, each sent; a failure in the app\'s words', (
    tester,
  ) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    expect(find.text('How can I help?'), findsOneWidget);
    for (final words in chatSuggestions) {
      expect(find.text(words), findsOneWidget);
    }
    final c = chatOf(tester).controller;
    expect(c.value.isReady, isTrue);
    await tap(tester, find.byKey(const ValueKey('try-0')));
    // The first message to Google: the consent first (`privacy_test.dart`).
    expect(find.byKey(const ValueKey('consent-dialog')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('consent-continue')));
    // The provider is not reachable from a test (every request answers 400): the run fails.
    for (var i = 0; i < 20 && c.value.isRunning; i++) {
      await settle(tester);
    }
    expect(find.text(chatSuggestions[0]), findsOneWidget, reason: 'sent as the message');
    expect(find.text('How can I help?'), findsNothing);
    final failed = c.value.messages.lastWhere((m) => !m.isUser);
    expect(failed.error, isTrue);
    final said = find.byKey(ValueKey('run-error-${failed.id}'));
    expect(said, findsOneWidget);
    expect(tester.widget<Text>(said).data, startsWith('The answer could not be finished.'));
    expect(find.textContaining('Error: '), findsNothing, reason: 'never the raw text');
    expect(tester.takeException(), isNull);
    // The model calls' own time limits run out with the test's clock.
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets(
    'a model the free key cannot use (Gemini\'s 429, limit 0): said as the app says it, asked once',
    (tester) async {
      final h = await harness(tester);
      final gemini = ScriptedGemini(refused: {'gemini-4-carbon'});
      final app = await pumpApp(tester, h, modelClient: gemini.client);
      expect((h.config.planner as ProviderModelSpec).model, 'gemini-4-carbon');
      final c = chatOf(tester).controller;
      final failed = await runTo(tester, c, 'What is the capital of France?');
      await settle(tester);
      expect(failed.error, isTrue);
      // GUARD: no retry of a quota that is zero - the planner's call and its prompted salvage,
      // as the app's two (the core used to ask six times, 2 s and 4 s apart: 14 s for nothing).
      expect(gemini.callsTo('gemini-4-carbon'), 2);
      expect(gemini.calls.map((x) => x.stage).toSet(), {'planner'});
      // GUARD: the app's words, the model and its role named - in place of the general sentence.
      expect(find.text('Gemini 4 Carbon (Smart) is not available with this key.'), findsOneWidget);
      expect(find.byKey(ValueKey('run-error-${failed.id}')), findsNothing);
      // Never the provider's text, on the screen or in what the chat keeps.
      expect(find.textContaining('quota'), findsNothing);
      expect(failed.content, isNot(contains('quota')));
      expect(failed.content, contains('not available with this key [provider google 429'));
      // The way out: the roles, to choose another model.
      await tap(tester, find.byKey(const ValueKey('model-unavailable-choose')));
      expect(app.screens, ['tiers']);
      expect(tester.takeException(), isNull);
      // The model calls' own time limits run out with the test's clock.
      await tester.pump(const Duration(minutes: 3));
    },
  );

  testWidgets('an ordinary rate limit is still asked again, and said in the general words', (
    tester,
  ) async {
    final h = await harness(tester);
    final gemini = ScriptedGemini(limited: {'gemini-4-carbon'});
    await pumpApp(tester, h, modelClient: gemini.client);
    final c = chatOf(tester).controller;
    final failed = await runTo(tester, c, 'What is the capital of France?');
    await settle(tester);
    expect(failed.error, isTrue);
    // GUARD: a quota above zero is not "unavailable": the core's retry rule (two more tries)
    // for the planner's call and again for its salvage.
    expect(gemini.callsTo('gemini-4-carbon'), 6);
    expect(find.byKey(const ValueKey('model-unavailable')), findsNothing);
    expect(
      tester.widget<Text>(find.byKey(ValueKey('run-error-${failed.id}'))).data,
      startsWith('The answer could not be finished.'),
    );
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('a role the key cannot use while the run goes on: said above the answer', (
    tester,
  ) async {
    final h = await harness(tester);
    final gemini = ScriptedGemini(refused: {'gemini-4-neon'});
    await pumpApp(tester, h, modelClient: gemini.client, size: const Size(1280, 900));
    final c = chatOf(tester).controller;
    final answer = await runTo(tester, c, 'What is the capital of France?');
    await settle(tester);
    expect(answer.error, isFalse);
    expect(answer.content, contains('Paris'));
    // Asked once; the step went on on the stronger model (the core's escalation).
    expect(gemini.callsTo('gemini-4-neon'), 1);
    expect(find.text('Gemini 4 Neon (Balanced) is not available with this key.'), findsOneWidget);
    expect(find.byKey(const ValueKey('model-unavailable-choose')), findsOneWidget);
    // The next run starts clean: nothing of this one under its answer.
    gemini.refused.clear();
    await runTo(tester, c, 'And of Italy?');
    await settle(tester);
    expect(find.byKey(const ValueKey('model-unavailable')), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('a search that did not run: said under the answer of the run that made it', (
    tester,
  ) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    final model = _SearchesOnce();
    // The search itself goes to the provider: every request of a test is answered 400.
    final app = await pumpApp(
      tester,
      h,
      size: const Size(1280, 900),
      alter: (c) => c.copyWith(
        model: model,
        planner: model,
        synthesizer: model,
        planning: false,
        synthesize: false,
        clear: const {'executorTiers'},
      ),
    );
    final claude = app.listings.of('anthropic')!.models.first;
    await tester.runAsync(() => app.listings.setChatModel((provider: 'anthropic', id: claude.id)));
    await settle(tester);
    app.openSettings('search');
    await settle(tester);
    await tap(tester, find.byKey(const ValueKey('search-on')));
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await settle(tester);
    expect(h.config.tools?.keys, contains(webSearchTool));
    final c = chatOf(tester).controller;
    await runTo(tester, c, 'What is new in Paris?');
    await settle(tester);
    expect(find.byKey(const ValueKey('search-failed')), findsOneWidget);
    // The next run made no search: the notice stays under the first answer alone.
    await runTo(tester, c, 'And in Rome?');
    await settle(tester);
    expect(find.byKey(const ValueKey('search-failed')), findsOneWidget);
    expect(
      tester.getTopLeft(find.byKey(const ValueKey('search-failed'))).dy,
      lessThan(tester.getTopLeft(find.textContaining('And in Rome?')).dy),
    );
    expect(tester.takeException(), isNull);
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('a lesson written down or changed is a card with Undo', (tester) async {
    final h = await harness(tester);
    final gemini = ScriptedGemini();
    Map<String, Object?>? call;
    final client = MockClient((r) async {
      final save = call;
      if (save != null && r.body.contains('You are the EXECUTOR')) {
        call = null;
        final chunk = jsonEncode({
          'candidates': [
            {
              'content': {
                'role': 'model',
                'parts': [
                  {
                    'functionCall': {'name': 'save_skill', 'args': save},
                  },
                ],
              },
              'finishReason': 'STOP',
            },
          ],
        });
        return r.url.path.contains('stream')
            ? http.Response('data: $chunk\n\n', 200, headers: {'content-type': 'text/event-stream'})
            : http.Response(chunk, 200, headers: {'content-type': 'application/json'});
      }
      final copy = http.Request(r.method, r.url)
        ..headers.addAll(r.headers)
        ..bodyBytes = r.bodyBytes;
      return http.Response.fromStream(await gemini.client.send(copy));
    });
    await pumpApp(tester, h, modelClient: client, size: const Size(1280, 1800));
    final c = chatOf(tester).controller..setApprovalMode('autopilot');
    Future<List<String>> lessons() async => [
      for (final s in (await tester.runAsync(() async => SembastSkillStore(h.db).list()))!)
        '${s.name}: ${s.content.trim()}',
    ];
    const first = 'Wait ten seconds, then ask once more.';
    const second = 'Wait a minute, then ask once more.';
    Future<void> teach(String steps) async {
      call = {
        'name': 'retry-on-429',
        'description': 'When a provider says 429',
        'instructions': steps,
      };
      await runTo(tester, c, 'Remember how');
      await settle(tester);
    }

    await teach(first);
    expect(await lessons(), ['retry-on-429: $first']);
    Finder cards() => find.byType(MemoryCard);
    Finder on(int i, String text) => find.descendant(of: cards().at(i), matching: find.text(text));
    expect(on(0, 'Learned'), findsOneWidget);
    expect(on(0, 'When a provider says 429'), findsOneWidget);
    expect(find.textContaining('learned:'), findsNothing);
    await teach(second);
    expect(await lessons(), ['retry-on-429: $second']);
    expect(on(1, 'Lesson updated'), findsOneWidget);
    // The first card's lesson has changed since: nothing to undo there.
    expect(on(0, 'Undo'), findsNothing);
    await tap(tester, on(1, 'Undo'));
    await settle(tester);
    expect(await lessons(), ['retry-on-429: $first']);
    expect(on(1, 'Undone'), findsOneWidget);
    // As it was written again, the first card's Undo takes it away.
    await tap(tester, on(0, 'Undo'));
    await settle(tester);
    expect(await lessons(), isEmpty);
    expect(on(0, 'Undone'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('Settings → Memory: a note told, a refused one said, deleted; the agent reads them', (
    tester,
  ) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    await openSettings(tester, 'memory');
    expect(find.text('Remember between chats'), findsOneWidget);
    expect(find.text('Notes: 0 of 300'), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('memory-add')));
    await type(tester, 'memory-add-input', 'my card 4111 1111 1111 1111');
    await tap(tester, find.byKey(const ValueKey('memory-add-save')));
    expect(find.text('This looks like a card number. Memory never keeps one.'), findsOneWidget);
    await type(tester, 'memory-add-input', 'I use metric units');
    await tap(tester, find.byKey(const ValueKey('memory-add-save')));
    expect(find.text('I use metric units'), findsOneWidget);
    expect(find.textContaining('Told by you'), findsOneWidget);
    // The form stays open for the next note, its field cleared (the app's `AddNote`).
    expect(find.byKey(const ValueKey('memory-add-input')), findsOneWidget);
    expect(find.text('Notes: 1 of 300'), findsOneWidget);
    // The agent is built again on the new instruction (between runs).
    expect(h.config.systemPrompt, contains('- I use metric units'));
    expect(find.text('Lessons: 0 of 150'), findsOneWidget);
    // Edit in place, through the same checks: a key refused, a correction kept.
    Finder byPrefix(String prefix) => find.byWidgetPredicate(
      (w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith(prefix),
    );
    await tap(tester, byPrefix('memory-edit-'));
    final edit = byPrefix('memory-edit-input-');
    await tester.enterText(
      find.descendant(of: edit, matching: find.byType(TextField)),
      'sk-${'q7Wx' * 10}',
    );
    await settle(tester);
    await tap(tester, byPrefix('memory-edit-save-'));
    expect(
      find.text('This looks like a password or a key. Memory never keeps one.'),
      findsOneWidget,
    );
    await tester.enterText(
      find.descendant(of: byPrefix('memory-edit-input-'), matching: find.byType(TextField)),
      'I use metric units and Celsius',
    );
    await settle(tester);
    await tap(tester, byPrefix('memory-edit-save-'));
    expect(find.text('I use metric units and Celsius'), findsOneWidget);
    expect(h.config.systemPrompt, contains('- I use metric units and Celsius'));
    await tap(
      tester,
      find.byWidgetPredicate(
        (w) =>
            w.key is ValueKey<String> &&
            (w.key! as ValueKey<String>).value.startsWith('memory-delete-'),
      ),
    );
    expect(find.text('I use metric units'), findsNothing);
    expect(h.config.systemPrompt, isNot(contains('metric')));
    expect(tester.takeException(), isNull);
  });

  testWidgets('the saved chats: the latest open at launch, a row opens that chat on the first '
      'tap, a rebuild of the app keeps it; never the agent\'s default session', (tester) async {
    final h = await harness(tester);
    const picked = '0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f';
    final chats = ChatStore(h.db);
    await tester.runAsync(() async {
      // A chat once saved under the core's default session (what earlier builds did at launch).
      await chats.save('default', [
        {'id': 'msg-0', 'role': 'user', 'content': 'an older chat'},
        {'id': 'msg-1', 'role': 'assistant', 'content': 'Older answer.'},
      ], now: () => 1000);
      await chats.save(picked, [
        {'id': 'msg-0', 'role': 'user', 'content': 'the latest chat'},
        {'id': 'msg-1', 'role': 'assistant', 'content': 'Latest answer.'},
      ], now: () => 2000);
    });
    await pumpApp(tester, h);
    final c = chatOf(tester).controller;
    // At launch: the latest chat, not an empty one while a row says it is open.
    expect(c.value.sessionId, picked);
    expect(find.text('Latest answer.'), findsOneWidget);
    expect(find.text('How can I help?'), findsNothing);
    final history = chatOf(tester).history;
    // The app builds again (it does on every change of the controller while a run streams): the
    // chat is handed the same history, and the chat open stays open.
    for (var i = 0; i < 3; i++) {
      tester.element(find.byType(DemoApp)).markNeedsBuild();
      await settle(tester);
    }
    expect(
      identical(chatOf(tester).history, history),
      isTrue,
      reason: 'one store, not one a build',
    );
    await tap(tester, find.byKey(const ValueKey('history-toggle')));
    ChatHistoryList list() => tester.widget<ChatHistoryList>(find.byType(ChatHistoryList));
    expect(list().activeId, picked);
    expect([for (final r in list().chats) r.id], [picked, 'default']);
    await tap(tester, find.text('an older chat'));
    expect(c.value.sessionId, 'default');
    expect(find.text('Older answer.'), findsOneWidget, reason: 'the row picked, on the first tap');
    tester.element(find.byType(DemoApp)).markNeedsBuild();
    await settle(tester);
    await tap(tester, find.byKey(const ValueKey('history-toggle')));
    await tap(tester, find.text('the latest chat'));
    expect(c.value.sessionId, picked);
    expect(find.text('Latest answer.'), findsOneWidget);
    expect(tester.takeException(), isNull);
    // A device with no chat saved: a chat of its own id, never 'default'.
    await tester.pumpWidget(const SizedBox());
    final fresh = await harness(tester);
    await pumpApp(tester, fresh);
    final id = chatOf(tester).controller.value.sessionId;
    expect(isChatId(id), isTrue, reason: id);
    expect(find.text('How can I help?'), findsOneWidget);
    await tester.pump(const Duration(minutes: 3));
  });

  testWidgets('the settings and the model are kept across a restart', (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    await pumpApp(tester, h);
    final claude = chatOf(
      tester,
    ).model!.options.firstWhere((o) => parseQuickId(o.id)?.choice?.provider == 'anthropic');
    chatOf(tester).model!.onSelect!(claude.id);
    await settle(tester);
    await openSettings(tester, 'models');
    await tap(tester, find.byKey(const ValueKey('check-helpers')));
    await tap(tester, find.text('Advanced'));
    await type(tester, 'input-maxIterations', '9');
    await openSettings(tester, 'app');
    await choose(tester, 'select-lang', 'Deutsch');
    await tester.pumpWidget(const SizedBox());
    h.built.clear();
    final again = await pumpApp(tester, h);
    expect(chatOf(tester).model!.value, claude.id);
    expect(again.settings.maxIterations, 9);
    expect(again.settings.helpers, isFalse);
    expect(chatOf(tester).locale, 'de');
    expect((h.config.model as ProviderModelSpec).providerType, 'anthropic');
    expect(h.config.maxIterations, 9);
    expect(h.config.subagents, isNull);
  });

  testWidgets('how the chat was arranged is kept across a restart', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h);
    expect(chatOf(tester).filesWidth, isNull);
    chatOf(tester).onFilesWidthChange!(420);
    chatOf(tester).onHistoryWidthChange!(312);
    chatOf(tester).onOpenFoldersChange!({'/notes': false});
    await settle(tester);
    await tester.pumpWidget(const SizedBox());
    await pumpApp(tester, h);
    expect(chatOf(tester).filesWidth, 420);
    expect(chatOf(tester).historyWidth, 312);
    expect(chatOf(tester).openFolders, {'/notes': false});
    // A double click gives the default back: that is kept too.
    chatOf(tester).onFilesWidthChange!(null);
    await settle(tester);
    await tester.pumpWidget(const SizedBox());
    await pumpApp(tester, h);
    expect(chatOf(tester).filesWidth, isNull);
    expect(chatOf(tester).historyWidth, 312);
  });

  testWidgets('a server: its address connects the chat; what it decides says so', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await openConnect(tester, 'backend');
    await type(tester, 'backend', 'ftp://agents.example');
    await tap(tester, find.text('Connect'));
    expect(app.controller, isA<LocalAgentController>(), reason: 'not an http(s) address');
    await type(tester, 'backend', 'https://agents.example/api');
    await tap(tester, find.text('Connect'));
    expect(app.controller, isA<RemoteAgentController>());
    expect(app.screens, isEmpty, reason: 'connected: the chat');
    // What the server decides stays in its place and says so.
    await openSettings(tester, 'models');
    expect(find.byKey(const ValueKey('tiers-by-server')), findsOneWidget);
    expect(find.byKey(const ValueKey('check-helpers')), findsNothing);
    expect(find.text('Set by the server.'), findsNWidgets(2));
    await tap(tester, find.text('Advanced'));
    expect(find.byKey(const ValueKey('select-thinking')), findsOneWidget);
    expect(find.byKey(const ValueKey('select-maxTotalTokens')), findsNothing);
    for (final tab in ['memory', 'skills', 'mcp']) {
      await openSettings(tester, tab);
      expect(find.text('Set by the server.'), findsOneWidget, reason: tab);
    }
    expect(find.byKey(const ValueKey('mcp-by-server')), findsOneWidget);
    expect(find.byType(McpServersPanel), findsNothing);
    await openSettings(tester, 'tools');
    expect(find.byKey(const ValueKey('approvals-setting')), findsOneWidget);
    expect(find.byKey(const ValueKey('check-egress')), findsNothing);
    expect(find.byKey(const ValueKey('check-askUser')), findsNothing);
    await openSettings(tester, 'app');
    expect(find.byKey(const ValueKey('check-orchestrate')), findsNothing);
    expect(find.byKey(const ValueKey('check-filesPanel')), findsNothing);
    expect(find.byKey(const ValueKey('chatui-by-server')), findsOneWidget);
  });

  testWidgets('a server: http only on this computer', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h);
    await openConnect(tester, 'backend');
    await type(tester, 'backend', 'http://agents.example/api');
    await tap(tester, find.text('Connect'));
    expect(app.controller, isA<LocalAgentController>(), reason: 'a token would go in the clear');
    expect(find.textContaining('http only for this computer'), findsOneWidget);
    await type(tester, 'backend', 'http://127.0.0.1:8787');
    await tap(tester, find.text('Connect'));
    expect(app.controller, isA<RemoteAgentController>());
  });

  testWidgets('a server\'s token: in the vault, in the header, nowhere else', (tester) async {
    final h = await harness(tester);
    final seen = <http.BaseRequest>[];
    final client = MockClient((request) async {
      seen.add(request);
      return http.Response('{"error":{"code":"unauthorized","message":"no"}}', 401);
    });
    final app = await pumpApp(tester, h, remoteClient: client);
    await openConnect(tester, 'backend');
    const url = 'https://agents.example/api';
    await type(tester, 'backend', url);
    // The token is typed into the page, like a key.
    await tester.enterText(
      find.descendant(of: find.byType(ApiKeyForm), matching: find.byType(TextField)),
      fakeToken,
    );
    await tester.pump();
    await tap(tester, find.text('Save'));
    expect(h.vault.raw.values.join('\n'), contains(fakeToken), reason: 'the vault has it');
    await tap(tester, find.text('Connect'));
    final remote = app.controller! as RemoteAgentController;
    await tester.runAsync(() async {
      try {
        await remote.run('hello');
      } on Object catch (_) {}
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    await settle(tester);
    expect(seen, isNotEmpty);
    for (final request in seen) {
      expect(request.headers['authorization'], 'Bearer $fakeToken');
      expect('${request.url}', isNot(contains(fakeToken)), reason: 'never in the address');
    }
    expect(await tester.runAsync(h.dump), isNot(contains(fakeToken)), reason: 'the database');
    expect(h.logs.join('\n'), isNot(contains(fakeToken)), reason: 'the log');
    expect('${remote.value.error}', isNot(contains(fakeToken)));
    expect(find.textContaining(fakeToken, findRichText: true), findsNothing, reason: 'the screen');
    for (final field in tester.widgetList<EditableText>(find.byType(EditableText))) {
      expect(field.controller.text, isNot(contains(fakeToken)));
    }
  });

  testWidgets('a server\'s token goes to its own server only', (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(
      ref: serverCredentialRef,
      providerType: serverCredentialType,
      baseURL: 'https://agents.example/api',
      apiKey: fakeToken,
    );
    final seen = <http.BaseRequest>[];
    final client = MockClient((request) async {
      seen.add(request);
      return http.Response('{}', 500);
    });
    final app = await pumpApp(tester, h, remoteClient: client);
    await openConnect(tester, 'backend');
    await type(tester, 'backend', 'https://other.example/api');
    await tap(tester, find.text('Connect'));
    final remote = app.controller! as RemoteAgentController;
    await tester.runAsync(() async {
      try {
        await remote.run('hello');
      } on Object catch (_) {}
      await Future<void>.delayed(const Duration(milliseconds: 50));
    });
    expect(seen, isNotEmpty);
    for (final request in seen) {
      expect(request.headers.containsKey('authorization'), isFalse);
    }
  });

  testWidgets('a server: the session last open is asked for again', (tester) async {
    final h = await harness(tester);
    const url = 'https://agents.example/api';
    await tester.runAsync(
      () => SettingsStore(SembastRecords.main(h.db)).saveModel(
        const ModelChoice(id: serverModelOptionId, backend: url, sessions: {url: 'sess-1'}),
      ),
    );
    final seen = <String>[];
    final client = MockClient((request) async {
      seen.add(request.url.path);
      return http.Response('{}', 500);
    });
    final app = await pumpApp(tester, h, remoteClient: client);
    await openConnect(tester, 'backend');
    await tap(tester, find.text('Connect'));
    expect(app.controller, isA<RemoteAgentController>());
    await settle(tester);
    expect(seen.where((p) => p.contains('/sessions/sess-1/')), isNotEmpty);
  });

  testWidgets("removing an MCP server asks, in the app's words", (tester) async {
    final h = await harness(tester);
    final servers = McpServers(
      vault: MemoryVaultForTests(),
      redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
      httpClient: MockClient((_) async => http.Response('', 500)),
    );
    await tester.runAsync(() async {
      try {
        await servers.add(const McpServerSpec(name: 'notes', url: 'https://mcp.example/mcp'));
      } on Object catch (_) {}
    });
    await pumpApp(tester, h, servers: servers);
    await openSettings(tester, 'mcp');
    final dialog = find.byKey(const ValueKey('confirm-dialog'));
    await tap(tester, find.text('Remove'));
    expect(
      find.descendant(
        of: dialog,
        matching: find.text('Remove notes from this device, with its headers and sign-in?'),
      ),
      findsOneWidget,
    );
    await tap(tester, find.descendant(of: dialog, matching: find.text('Cancel')));
    expect(servers.server('notes'), isNotNull);
    await tap(tester, find.text('Remove'));
    await tap(tester, find.descendant(of: dialog, matching: find.text('Remove')).last);
    expect(servers.server('notes'), isNull);
  });

  testWidgets('an MCP tool set to Block is not offered to the model', (tester) async {
    final h = await harness(tester);
    Map<String, Object?> result(String method) => method == 'initialize'
        ? {
            'protocolVersion': '2025-06-18',
            'capabilities': {'tools': <String, Object?>{}},
            'serverInfo': {'name': 'fake', 'version': '1'},
          }
        : {
            'tools': [
              for (final name in ['look', 'wipe'])
                {
                  'name': name,
                  'inputSchema': {'type': 'object'},
                },
            ],
          };
    final servers = McpServers(
      vault: MemoryVaultForTests(),
      redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
      httpClient: MockClient((r) async {
        if (r.method != 'POST') return http.Response('', r.method == 'DELETE' ? 200 : 405);
        final message = jsonDecode(r.body) as Map;
        if (message['id'] == null) return http.Response('', 202);
        return http.Response(
          jsonEncode({
            'jsonrpc': '2.0',
            'id': message['id'],
            'result': result(message['method'] as String),
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }),
    );
    await tester.runAsync(
      () => servers.add(const McpServerSpec(name: 'notes', url: 'https://mcp.example/mcp')),
    );
    await pumpApp(tester, h, servers: servers);
    expect(h.config.tools!.keys, containsAll(['notes__look', 'notes__wipe']));
    await tester.runAsync(
      () => servers.setToolPermission('notes', 'notes__wipe', ToolPermission.deny),
    );
    await settle(tester);
    expect(h.config.tools!.keys, contains('notes__look'));
    expect(h.config.tools!.keys, isNot(contains('notes__wipe')));
    expect(h.config.toolApproval!.rules!['notes__wipe'], ToolPermission.deny);
  });

  testWidgets('every feature of the chat has a switch in its tab that takes it away', (
    tester,
  ) async {
    final h = await harness(tester);
    // A server of the person's with a rule for one of its tools: the rule is in the agent's
    // consent gate while MCP is on.
    final servers = McpServers(
      vault: MemoryVaultForTests(),
      redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
      httpClient: MockClient((_) async => http.Response('', 500)),
    );
    await tester.runAsync(() async {
      try {
        await servers.add(
          const McpServerSpec(
            name: 'notes',
            url: 'https://mcp.example/mcp',
            toolPermissions: {'notes__write': ToolPermission.ask},
          ),
        );
      } on Object catch (_) {}
    });
    await pumpApp(tester, h, size: const Size(1280, 800), servers: servers);
    expect(h.config.toolApproval?.rules?.keys, contains('notes__write'));
    await openSettings(tester, 'models');
    await tap(tester, find.text('Advanced'));
    await choose(tester, 'select-maxTotalTokens', '20k');
    var chat = chatOf(tester);
    expect(chat.showThinking, isTrue);
    expect(chat.textOnly, isFalse);
    expect(chat.showMic, isTrue);
    expect(chat.showCommands, isTrue);
    expect(chat.commands.map((c) => c.name), contains('orchestrate'));
    expect(chat.showContext, 20000);
    expect(chat.mcp, isNotNull);
    expect(chat.showApps, isTrue);
    final built = h.built.length;
    await openSettings(tester, 'app');
    for (final key in [
      'thinkingChip',
      'attachments',
      'dictation',
      'commands',
      'orchestrate',
      'contextMeter',
    ]) {
      await tap(tester, find.byKey(ValueKey('check-$key')));
    }
    await openSettings(tester, 'mcp');
    expect(find.byType(McpServersPanel), findsOneWidget);
    // The app's lead and its words for the form (English).
    expect(find.byKey(const ValueKey('mcp-lead')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('mcp-add-open')));
    await tester.ensureVisible(find.byKey(const ValueKey('mcp-save')));
    await tester.pump();
    expect(find.text('Address'), findsOneWidget);
    expect(find.text('Name (optional)'), findsOneWidget);
    expect(find.text('Connect'), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('mcp-cancel')));
    await tap(tester, find.byKey(const ValueKey('check-mcpApps')));
    chat = chatOf(tester);
    expect(chat.showThinking, isFalse);
    expect(chat.textOnly, isTrue);
    expect(chat.showMic, isFalse);
    expect(chat.speech, isNull);
    expect(chat.showCommands, isFalse);
    expect(chat.commands, isEmpty);
    expect(chat.showContext, isNull);
    expect(chat.showApps, isFalse);
    expect(h.built.length, built, reason: 'the chat\'s parts: the agent is not built again');
    // MCP off: no questions, no panel, and the agent is built without its servers.
    await tap(tester, find.byKey(const ValueKey('check-mcp')));
    chat = chatOf(tester);
    expect(chat.mcp, isNull);
    expect(find.byType(McpServersPanel), findsNothing);
    expect(find.byKey(const ValueKey('check-mcpApps')), findsNothing);
    expect(h.built.length, built + 1);
    expect(h.config.toolApproval?.rules?.keys ?? const <String>[], isNot(contains('notes__write')));
  });

  // ── the roles, from the providers' own listings ───────────────────────────

  Future<RolePicks> picksOf(Harness h, String provider, String key) async {
    final listing = await listModels(
      provider,
      ListingConfig(
        enabled: {provider},
        credentials: MapCredentialStore({provider: key}),
        client: h.listings.client,
      ),
    );
    return providerPicks(provider, listing.models)!;
  }

  testWidgets('GUARD: a key the provider refuses is said in words and never stored', (
    tester,
  ) async {
    final h = await harness(tester, googleKey: false);
    final app = await pumpApp(tester, h);
    await tap(tester, find.byKey(const ValueKey('provider-google')));
    // Nothing typed: the field asks for it, nothing is sent.
    await tap(tester, find.byKey(const ValueKey('key-connect')));
    expect(find.text('Fill in this field.'), findsOneWidget);
    expect(h.listings.requests, isEmpty);
    await connectKey(tester, 'bad-key-${'x' * 8}', start: false);
    expect(
      find.text('The provider did not accept the key (401). Check that it was copied whole.'),
      findsOneWidget,
    );
    expect(h.vault.raw, isEmpty, reason: 'a refused key never reaches the vault');
    expect(await tester.runAsync(h.dump), isNot(contains('model_listings')));
    expect(app.screens, ['connect'], reason: 'the form stays, with the error');
    // The key went to Google only, in its header.
    expect(h.listings.requests.map((r) => r.host).toSet(), {'generativelanguage.googleapis.com'});
  });

  testWidgets('a key checked by its listing: stored, the roles screen, the roles in the config', (
    tester,
  ) async {
    final h = await harness(tester, googleKey: false);
    final app = await pumpApp(tester, h, size: const Size(1280, 1800));
    await tap(tester, find.byKey(const ValueKey('provider-google')));
    // No provider yet: no chat to close back to - Back only (the app's ScreenHead).
    expect(find.byKey(const ValueKey('screen-close')), findsNothing);
    expect(find.byKey(const ValueKey('screen-back')), findsOneWidget);
    // The key is hidden until the eye shows it.
    await type(tester, 'key-input', fakeKey);
    expect(tester.widget<TextField>(find.byType(TextField).first).obscureText, isTrue);
    await tap(tester, find.byKey(const ValueKey('key-reveal')));
    expect(tester.widget<TextField>(find.byType(TextField).first).obscureText, isFalse);
    await tap(tester, find.byKey(const ValueKey('key-connect')));
    expect(app.screens, ['tiers'], reason: 'where a connected key lands');
    expect(h.vault.raw.values.join(), contains(fakeKey));
    final picks = (await tester.runAsync(() => picksOf(h, 'google', fakeKey)))!;
    for (final t in tiers) {
      expect(
        tester.widget<Text>(find.byKey(ValueKey('tier-model-$t'))).data,
        picks[t].model.label,
        reason: t,
      );
    }
    expect(find.text('Start chatting'), findsOneWidget);
    expect(find.byKey(const ValueKey('listing-google')), findsOneWidget);
    expect(find.byKey(const ValueKey('screen-close')), findsOneWidget);
    // "Fine-tune <model>" opens that model's fine settings; Back returns to the roles.
    expect(find.text('Fine-tune ${picks.smart.model.label}'), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('tune-smart')));
    expect(app.screens, ['tiers', 'tune']);
    expect(find.text('Fine settings'), findsOneWidget);
    expect(find.text(picks.smart.model.label.toUpperCase()), findsOneWidget);
    expect(find.text('GOOGLE AI'), findsOneWidget);
    // Every field on Auto, each saying what Auto gives; nothing to reset yet.
    for (final f in ['window', 'thinking', 'cap', 'tools']) {
      expect(find.byKey(ValueKey('tune-$f')), findsOneWidget, reason: f);
    }
    expect(find.byKey(const ValueKey('tune-reset-all')), findsNothing);
    // A number that is not one, or out of its bounds, is refused in words and not kept.
    await type(tester, 'window-input', 'lots');
    await tap(tester, find.byKey(const ValueKey('window-save')));
    expect(find.text('Type a whole number.'), findsOneWidget);
    await type(tester, 'window-input', '100');
    await tap(tester, find.byKey(const ValueKey('window-save')));
    expect(find.text('Use a number from 2,048 to 10,000,000.'), findsOneWidget);
    expect(app.listings.tunings, isEmpty);
    // A window and an output cap saved: kept, "Reset to Auto" beside them.
    await type(tester, 'window-input', '50,000');
    await tap(tester, find.byKey(const ValueKey('window-save')));
    await type(tester, 'outputCap-input', '4096');
    await tap(tester, find.byKey(const ValueKey('outputCap-save')));
    final key = 'google|${picks.smart.model.id}';
    expect(app.listings.tunings[key]?.toJson(), {'window': 50000, 'outputCap': 4096});
    expect(find.byKey(const ValueKey('window-reset')), findsOneWidget);
    expect(find.byKey(const ValueKey('tune-reset-all')), findsOneWidget);
    // Thinking: a level, then a token budget with its own field.
    await choose(tester, 'thinking-select', 'Low');
    expect(app.listings.tunings[key]?.thinking, 'low');
    await choose(tester, 'thinking-select', 'A token budget');
    expect(app.listings.tunings[key]?.toJson()['thinking'], {'budget': 8000});
    expect(find.byKey(const ValueKey('tune-budget')), findsOneWidget);
    await choose(tester, 'thinking-select', 'Auto');
    expect(app.listings.tunings[key]?.thinking, isNull);
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    expect(app.screens, ['tiers']);
    await tap(tester, find.byKey(const ValueKey('roles-continue')));
    expect(app.screens, isEmpty);
    // Balanced runs the steps, Smart plans and answers, Fast and Smart are the tiers.
    final c = h.config;
    expect((c.model as ProviderModelSpec).model, picks.medium.model.id);
    expect((c.planner! as ProviderModelSpec).model, picks.smart.model.id);
    expect((c.synthesizer! as ProviderModelSpec).model, picks.smart.model.id);
    if (picks.distinct > 1) {
      expect((c.executorTiers![ModelTier.light]! as ProviderModelSpec).model, picks.cheap.model.id);
      expect(
        (c.executorTiers![ModelTier.strong]! as ProviderModelSpec).model,
        picks.smart.model.id,
      );
    }
    for (final spec in [c.model, c.planner, c.synthesizer]) {
      expect((spec! as ProviderModelSpec).credentialRef, 'google');
    }
    // The Smart model's fine settings reach the stages it runs: its output cap, and the run's
    // window is never over the one typed.
    expect(c.limits?.perCall?.planner, 4096);
    expect(c.limits?.perCall?.synthesizer, 4096);
    expect(c.compaction?.contextWindowTokens, lessThanOrEqualTo(50000));
    expect(c.stageThinking, isNull, reason: 'thinking went back to Auto');
    // Settings → Models: the In use card names the three; a role chosen by hand reaches the
    // config, and Automatic gives it back.
    await openSettings(tester, 'models');
    expect(find.byKey(const ValueKey('in-use-roles')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('roles-open')));
    final other = picks.cheap.model;
    await choose(tester, 'tier-select-smart', other.label);
    expect((h.config.planner! as ProviderModelSpec).model, other.id);
    expect(find.textContaining('your choice'), findsWidgets);
    await choose(tester, 'tier-select-smart', 'Automatic');
    expect((h.config.planner! as ProviderModelSpec).model, picks.smart.model.id);
    // The choice is kept across a restart (the listing too: no request).
    await choose(tester, 'tier-select-smart', other.label);
    final before = h.listings.requests.length;
    await pumpApp(tester, h, size: const Size(1280, 1800));
    expect((h.config.planner! as ProviderModelSpec).model, other.id);
    expect(h.listings.requests.length, before);
  });

  testWidgets('the roles: among many models a role has Search…, pinned and recent on top', (
    tester,
  ) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'sk-${'Hv8r' * 10}');
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'test-anthropic');
    final app = await pumpApp(tester, h, size: const Size(1280, 1800));
    await openSettings(tester, 'models');
    await tap(tester, find.byKey(const ValueKey('roles-open')));
    await tap(tester, find.byKey(const ValueKey('search-smart')));
    expect(app.screens.last, 'role-pick');
    Finder row(String id) => find.byKey(ValueKey('pick-model-$id'));
    final rows = find.byWidgetPredicate((w) {
      final key = w.key;
      return key is ValueKey<String> && key.value.startsWith('pick-model-');
    });
    final first = tester.widgetList(rows).first.key! as ValueKey<String>;
    final id = first.value.substring('pick-model-'.length);
    await tap(tester, find.byKey(ValueKey('pin-model-$id')));
    expect(app.settings.pinnedModels, hasLength(1));
    // (Above the fold: the press scrolled its row to the top.)
    expect(find.text('Pinned', skipOffstage: false), findsOneWidget);
    // Its fine settings from its row, and back.
    await tap(tester, find.byKey(ValueKey('tune-model-$id')));
    expect(app.screens.last, 'tune');
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    await tap(tester, row(id).first);
    expect(app.screens.last, 'tiers', reason: 'back on the roles');
    final choice = app.listings.choices['smart']!;
    expect(app.settings.pinnedModels, [choice]);
    expect(app.settings.recentModels.first, choice);
    expect((h.config.planner! as ProviderModelSpec).model, choice.id);
  });

  testWidgets('the chat\'s thinking level is over a model\'s fine setting at once', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h, size: const Size(1280, 1800));
    await openSettings(tester, 'models');
    await tap(tester, find.byKey(const ValueKey('roles-open')));
    await tap(tester, find.byKey(const ValueKey('tune-smart')));
    await choose(tester, 'thinking-select', 'Low');
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    await tap(tester, find.byKey(const ValueKey('roles-continue')));
    expect(h.config.stageThinking?['planner'], 'low');
    // Picked in the chat: nothing else changes, and the agent asks for no level of its own.
    app.controller!.setThinking('high');
    await settle(tester);
    expect(h.config.stageThinking, isNull);
    app.controller!.setThinking('auto');
    await settle(tester);
    expect(h.config.stageThinking?['planner'], 'low');
  });

  testWidgets('a role\'s thinking: its card and stages, under the chat\'s own level, kept', (
    tester,
  ) async {
    final h = await harness(tester, googleKey: false);
    var app = await pumpApp(tester, h, size: const Size(1280, 1800));
    await tap(tester, find.byKey(const ValueKey('provider-anthropic')));
    await connectKey(tester, 'test-anthropic', start: false);
    expect(app.screens, ['tiers']);
    // On the Smart and the Balanced cards only.
    expect(find.byKey(const ValueKey('thinking-smart')), findsOneWidget);
    expect(find.byKey(const ValueKey('thinking-medium')), findsOneWidget);
    expect(find.byKey(const ValueKey('thinking-cheap')), findsNothing);
    expect(find.text('A level picked in the chat wins.'), findsNWidgets(2));
    final card = tester.getRect(find.byKey(const ValueKey('tier-medium')));
    await choose(tester, 'thinking-smart', 'High');
    await choose(tester, 'thinking-medium', 'Extra high');
    // Nothing moves as a level changes.
    expect(tester.getRect(find.byKey(const ValueKey('tier-medium'))), card);
    await tap(tester, find.byKey(const ValueKey('roles-continue')));
    const roles = {
      'planner': 'high',
      'synthesizer': 'high',
      'replanner': 'high',
      'executor': 'xhigh',
    };
    expect(h.config.stageThinking, roles);
    // The chat's own level wins over both: the agent asks for none of its own.
    app.controller!.setThinking('low');
    await settle(tester);
    expect(h.config.stageThinking, isNull);
    app.controller!.setThinking('off');
    await settle(tester);
    expect(h.config.stageThinking, isNull);
    app.controller!.setThinking('auto');
    await settle(tester);
    expect(h.config.stageThinking, roles);
    // Balanced on a model without Extra high: the level is kept, the run takes High.
    await openConnect(tester, 'google');
    await connectKey(tester, fakeKey, start: false);
    final google = (await tester.runAsync(() => picksOf(h, 'google', fakeKey)))!;
    // Google's Smart model: no Extra high there.
    await choose(tester, 'tier-select-medium', google.smart.model.label);
    expect(find.text('Extra high → High'), findsOneWidget);
    expect(h.config.stageThinking!['executor'], 'high');
    expect(app.settings.roleTuning, {'smart': 'high', 'medium': 'xhigh'});
    // Kept across a restart; "Reset settings" takes it back to Auto.
    app = await pumpApp(tester, h, size: const Size(1280, 1800));
    expect(h.config.stageThinking!['planner'], 'high');
    await openSettings(tester, 'app');
    await tap(tester, find.byKey(const ValueKey('reset')));
    expect(app.settings.roleTuning, isEmpty);
    expect(h.config.stageThinking, isNull);
  });

  for (final (lang, label) in const [('Русский', 'Размышления'), ('Deutsch', 'Denken')]) {
    testWidgets('a role\'s thinking at 320 px, $lang: it fits, 44 px high, named', (tester) async {
      final semantics = tester.ensureSemantics();
      final h = await harness(tester);
      await pumpApp(tester, h, size: const Size(320, 640));
      await openSettings(tester, 'app');
      await choose(tester, 'select-lang', lang);
      await openSettings(tester, 'models');
      await tap(tester, find.byKey(const ValueKey('roles-open')));
      for (final tier in ['smart', 'medium']) {
        final control = find.byKey(ValueKey('thinking-$tier'));
        await tester.ensureVisible(control);
        await settle(tester);
        final box = tester.getRect(control);
        expect(box.height, greaterThanOrEqualTo(44));
        expect(box.left, greaterThanOrEqualTo(0));
        expect(box.right, lessThanOrEqualTo(320));
      }
      expect(find.bySemanticsLabel(RegExp(label)), findsWidgets);
      expect(tester.takeException(), isNull);
      semantics.dispose();
    });
  }

  testWidgets('two providers: Auto across, each call with its own key, a provider\'s models', (
    tester,
  ) async {
    final h = await harness(tester, googleKey: false);
    final app = await pumpApp(tester, h);
    await tap(tester, find.byKey(const ValueKey('provider-google')));
    await connectKey(tester, fakeKey);
    await openConnect(tester, 'anthropic');
    await connectKey(tester, 'test-anthropic', start: false);
    expect(app.screens, ['settings', 'tiers']);
    // With a second provider "Auto across providers" is on by default.
    expect(find.byKey(const ValueKey('across')), findsOneWidget);
    final across = tester.widget<AppSwitch>(
      find.descendant(of: find.byKey(const ValueKey('across')), matching: find.byType(AppSwitch)),
    );
    expect(across.value, isTrue);
    await tap(tester, find.byKey(const ValueKey('roles-continue')));
    final c = h.config;
    final specs = [c.model, c.planner, c.synthesizer, ...?c.executorTiers?.values];
    for (final s in specs.cast<ProviderModelSpec>()) {
      // Every model with ITS provider's key: never a key on another provider's model.
      expect(s.credentialRef, s.providerType == 'anthropic' ? 'anthropic' : 'google');
    }
    // A provider's own models: its card's Models; a role on the other says which.
    await openSettings(tester, 'models');
    expect(find.byKey(const ValueKey('provider-models-google')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('models-anthropic')));
    expect(find.text('Anthropic models'), findsOneWidget);
    expect(find.text('Roles across all providers'), findsOneWidget);
    // Removing a key takes its listing with it; the roles are the other provider's again.
    await openSettings(tester, 'providers');
    await tap(tester, find.byKey(const ValueKey('remove-key-anthropic')));
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    expect(await tester.runAsync(h.dump), isNot(contains('claude-')));
  });

  for (final size in const [Size(320, 640), Size(390, 844), Size(1280, 800)]) {
    testWidgets('no overflow, no sideways scroll at ${size.width.round()} px', (tester) async {
      final h = await harness(tester, googleKey: false);
      // Every layout error, in words (an overflow names its widget).
      final problems = <String>[];
      final report = FlutterError.onError;
      FlutterError.onError = (details) => problems.add('$details');
      addTearDown(() => FlutterError.onError = report);
      final app = await pumpApp(
        tester,
        h,
        size: size,
        pickSkillFile: _pick('tone.md', _toneMd),
        saveBackup: (_, _) async => true,
        pickBackup: () async => null,
      );
      void inside(String where) {
        for (final finder in [find.byType(AppCard), find.byType(ProviderCard)]) {
          for (final e in finder.evaluate()) {
            final box = e.renderObject! as RenderBox;
            if (!box.attached || !box.hasSize) continue;
            final left = box.localToGlobal(Offset.zero).dx;
            expect(left, greaterThanOrEqualTo(-0.5), reason: where);
            expect(left + box.size.width, lessThanOrEqualTo(size.width + 0.5), reason: where);
          }
        }
      }

      inside('start');
      await tap(tester, find.byKey(const ValueKey('provider-qwen')));
      inside('connect');
      await tap(tester, find.byKey(const ValueKey('screen-back')));
      await tap(tester, find.byKey(const ValueKey('provider-google')));
      await connectKey(tester, fakeKey);
      expect(app.screens, isEmpty);
      for (final tab in ['providers', 'models', 'memory', 'skills', 'mcp', 'app']) {
        await openSettings(tester, tab);
        if (tab == 'models') await tap(tester, find.text('Advanced'));
        if (tab == 'skills') await tap(tester, find.byKey(const ValueKey('skill-add')));
        inside(tab);
      }
      // The backup's two dialogs.
      await tap(tester, find.byKey(const ValueKey('backup-open')));
      await tester.enterText(_secret('backup-passphrase'), 'a' * 40);
      await settle(tester);
      expect(find.byKey(const ValueKey('backup-dialog')), findsOneWidget);
      await tap(tester, find.byKey(const ValueKey('dialog-close')));
      await tap(tester, find.byKey(const ValueKey('restore-open')));
      expect(find.byKey(const ValueKey('restore-dialog')), findsOneWidget);
      await tap(tester, find.byKey(const ValueKey('dialog-close')));
      FlutterError.onError = report;
      expect(problems, isEmpty);
    });
  }

  // The chat's header at a phone's width with the longest it carries: a model on this device
  // loaded (its long name in the chip), the saved chats, the files, the gear - and after an answer
  // its total. The package's header gives way part by part (`AgentChat`'s header row).
  // (844 px tall at both widths: the header is the subject, and the first message's consent
  // dialog then shows its Continue without a scroll.)
  for (final size in const [Size(320, 844), Size(390, 844)]) {
    testWidgets(
      'a model on this device and an answer: the header fits at ${size.width.round()} px',
      (tester) async {
        final h = await harness(tester);
        final smol = curatedDeviceModels[0];
        final host = FakeHost()
          ..disk[smol.id] = DeviceModelOnDisk(DeviceModelPresence.ready, smol.bytes);
        final models = DeviceModelPicker(host: host);
        addTearDown(models.dispose);
        final problems = <String>[];
        final report = FlutterError.onError;
        FlutterError.onError = (details) => problems.add('$details');
        addTearDown(() => FlutterError.onError = report);
        final app = await pumpApp(tester, h, size: size, models: models);
        await openConnect(tester, 'device');
        await tap(tester, find.text('Load'));
        await settle(tester);
        for (var i = 0; i < 5 && app.screens.isNotEmpty; i++) {
          await tap(tester, find.byKey(const ValueKey('screen-back')));
        }
        // Where a part of the header is out of its pill, in words (checked after the handler is
        // given back: an `expect` before that hides the overflow's own report).
        final edges = <String>[];
        void fits(String where) {
          final header = tester.getRect(find.byKey(const ValueKey('chat-header')));
          if (header.left < -0.5 || header.right > size.width + 0.5) {
            edges.add('$where: the header $header');
          }
          for (final key in ['history-toggle', 'open-settings']) {
            final r = tester.getRect(find.byKey(ValueKey(key)));
            if (r.right > header.right + 0.5) edges.add('$where: $key $r');
          }
        }

        fits('loaded');
        final c = chatOf(tester).controller;
        final answer = await runTo(tester, c, 'Hello');
        await settle(tester);
        fits('after an answer');
        FlutterError.onError = report;
        expect(h.config.model, same(models.device.model));
        expect(answer.error, isFalse);
        expect(c.value.totalUsage.isEmpty, isFalse, reason: 'the total the header shows');
        expect(edges, isEmpty);
        expect(problems, isEmpty);
        await tester.pump(const Duration(minutes: 3));
      },
    );
  }
}

Finder _secret(String key) =>
    find.descendant(of: find.byKey(ValueKey(key)), matching: find.byType(EditableText));

const _toneMd = '---\nname: tone\ndescription: Be brief.\n---\nShort answers.';

PickSkillFile _pick(String name, String text) {
  final bytes = Uint8List.fromList(utf8.encode(text));
  return () async => PickedSkillFile(name: name, length: bytes.length, read: () async => bytes);
}

/// A PDF engine that reads a long document (over the 40,000 characters a message takes).
class _PdfPages implements PdfTextEngine {
  @override
  Future<PdfPages> read(Uint8List bytes, {required int maxPages}) async =>
      (pageCount: 1, pages: ['w' * 45000]);
}
