// The demo of dudko_agent_flutter: one page laid out as the web demo's - the settings folded on
// top of the chat (the "Model" card: a provider's model with its key in the vault, a model on
// this device, or an agent-protocol server; the "Agent settings" card: consent, what the agent
// can do, tiers, the loop, the chat's parts, skills), the saved chats, the seven presets, light
// and dark, and the chat's 33 languages. The page itself is `demo_app.dart`; this file gives it
// the platform's parts.
//
// Start-up options, for a link or a screenshot (the web's query string, or --dart-define
// elsewhere): `backend` (connect to that server at once), `ask` (send this first message),
// `preset`, `theme` (`auto` | `light` | `dark`), `lang`, `mcp` (`open`: the MCP servers screen at
// once; an https or loopback address: add it as the server `demo`), `mcpTry` (with `mcp`: call that
// tool of the server `demo` from the screen's "Try a tool" once it is connected), and on the web
// `context` / `contextFrom` (the page context of a chat embedded in a host page, off by default:
// `page_context_option.dart`; from --dart-define only, never the address).

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show OnDeviceRuntime;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart'
    show TargetPlatform, ValueNotifier, defaultTargetPlatform, kIsWeb;
import 'package:material_ui/material_ui.dart';

import 'decisions/classifier.dart';
import 'app/i18n.dart' show deviceLanguage, loadAppLanguage, setAppLanguage;
import 'demo_app.dart';
import 'ondevice/parts_platform.dart';
import 'pictures/pictures.dart';
import 'pictures/pictures_platform.dart';
import 'search/device/licences.dart';
import 'search/device/model.dart';
import 'search/device/platform.dart';
import 'speech/stt_model.dart';
import 'speech/stt_platform.dart';
import 'storage/full_watch.dart';
import 'storage/start.dart';
import 'storage/taken.dart';
import 'storage/error_screen.dart';
import 'storage/update_screen.dart';
import 'tts/tts_assets.dart';
import 'tts/tts_model.dart';
import 'tts/tts_platform.dart';
import 'device_models.dart';
import 'distribution.dart';
import 'mcp_apps.dart';
import 'engines/llama.dart';
import 'engines/prompt_api.dart';
import 'device_chat/web_chat.dart';
import 'device_chat/web_chat_platform.dart';
import 'engines/js.dart';
import 'engines/pdf_engine.dart';
import 'engines/pdf_licences.dart';
import 'engines/sql.dart';
import 'engines/speech_out.dart';
import 'engines/recorder.dart';
import 'engines/speech_plugin.dart';
import 'app/voice_ui.dart';
import 'oauth_client.dart';
import 'sign_in_sheet.dart';
import 'backup/pick.dart';
import 'skills/pick.dart';

String? _option(String name) {
  // The page context (`context`, `contextFrom`) is the build's, never a link's: what the chat
  // shares and who may post into it is the deployer's choice.
  final fromUrl = name.startsWith('context') ? null : Uri.base.queryParameters[name];
  if (fromUrl != null && fromUrl.isNotEmpty) return fromUrl;
  final defined = switch (name) {
    'backend' => const String.fromEnvironment('backend'),
    'ask' => const String.fromEnvironment('ask'),
    'preset' => const String.fromEnvironment('preset'),
    'theme' => const String.fromEnvironment('theme'),
    'lang' => const String.fromEnvironment('lang'),
    'mcp' => const String.fromEnvironment('mcp'),
    'mcpTry' => const String.fromEnvironment('mcpTry'),
    'context' => const String.fromEnvironment('context'),
    'contextFrom' => const String.fromEnvironment('contextFrom'),
    _ => '',
  };
  return defined.isEmpty ? null : defined;
}

const _optionNames = [
  'backend',
  'ask',
  'preset',
  'theme',
  'lang',
  'mcp',
  'mcpTry',
  'context',
  'contextFrom',
];

Future<void> main() => runAgentApp();

/// Starts the app with the platform's parts. The store screenshots
/// (`integration_test/store_screenshots_test.dart`) run it as it is, handing only [vault] and
/// [mcpVault] (their fake keys in memory, never the keychain), [databaseName] (a database of
/// their own) and [options] (start-up options on top of the build's own).
Future<void> runAgentApp({
  SecretVault? vault,
  SecretVault? mcpVault,
  String databaseName = 'dudko-agent-demo.db',
  Map<String, String> options = const {},
}) async {
  WidgetsFlutterBinding.ensureInitialized();
  // A save the storage refused for want of room is told to the person, once (`storage/full.dart`):
  // the two handlers every error passes learn to see it, and hand every error on as they did.
  watchStorageFull();
  // The native model engine's notices, in the app's licence page (nothing on the web).
  registerEngineLicences();
  registerSqlEngineLicences();
  registerJsEngineLicences();
  // PDFium's notices (its libraries' too): the PDF engine, on every platform.
  registerPdfLicences();
  // ONNX Runtime's notices and the on-device embedding model's licence.
  registerDeviceModelLicences();
  // The words of the language the app starts in (a link's, else the device's), read while the
  // database opens; one kept in the settings is read before the first screen (`DemoApp`).
  final startLanguage = options['lang'] ?? _option('lang') ?? deviceLanguage();
  final words = loadAppLanguage(startLanguage);
  // What this device offers pictures (the browser's graphics chip, or a computer), asked while
  // the database opens - never a download.
  final pictures = deviceRuntimeOffered() ? picturePlatform() : null;
  // Where the app keeps its data (`storage/start.dart`): the storage ports over SQLite on a device
  // and over IndexedDB on the web, the old database moved to them once - behind a screen of its
  // own, before any store of the app exists.
  final moving = ValueNotifier<double?>(null);
  final waiting = ValueNotifier<bool>(false);
  Future<StorageStart> begin() => startStorage(
    databaseName: databaseName,
    options: StorageStartOptions(
      onUpdating: () async {
        await words;
        setAppLanguage(startLanguage);
        runApp(StorageUpdateScreen(progress: moving, waiting: waiting));
        await WidgetsBinding.instance.endOfFrame;
      },
      onProgress: (fraction) => moving.value = fraction,
      onWaiting: (waits) => waiting.value = waits,
      // The new store is there and does not open: the old database is not used instead; the
      // person is told, and chooses (try again, a copy of the files, quit).
      onBlocked: (problem) async {
        await words;
        setAppLanguage(startLanguage);
        final again = Completer<void>();
        runApp(StorageErrorScreen(problem: problem, onRetry: again.complete));
        await again.future;
      },
      save: saveBackupFile,
    ),
  );
  final start = await begin();
  await words;
  final picturesHere = await pictures;
  // Where the MCP sign-in comes back (oauth_client.dart): the page's auth.html on the web, the
  // app link on a phone (the loopback listener under a sheet of the app's below iOS 17.4), the
  // loopback listener on a desktop - never a custom scheme.
  final signIn = appMcpSignInFor(web: kIsWeb, platform: defaultTargetPlatform);
  final host = nativeDeviceHost();
  // The web build's chat models on the device: the browser's own (the Prompt API) and WebLLM's
  // catalogue on WebGPU (its page module and worker loaded only when first used), one loader.
  final webChat = webChatPlatform();
  final webLlm = webChat == null ? null : WebLlmClient(webChat.openPort);
  final builtInRuntime = deviceRuntime();
  final OnDeviceRuntime? runtime = webLlm == null
      ? builtInRuntime
      : BrowserDeviceRuntime(builtIn: builtInRuntime, webLlm: WebLlmRuntime(webLlm));
  final deps = DemoDeps(
    storage: start.storage,
    storageFailed: start.failed,
    storageStopped: start.stopped,
    vault: vault ?? defaultVault(namespace: 'dudko-agent-demo'),
    // An attached PDF's text: pdfrx on PDFium, off the UI isolate (`engines/pdf_engine.dart`).
    pdf: PdfrxTextEngine(),
    mcp: McpServers(
      vault: mcpVault ?? defaultVault(namespace: 'dudko-agent-demo-mcp'),
      redirectUrl: signIn.redirect,
      loopbackSignIn: signIn.loopback,
      // iOS before 17.4: the loopback answer, the page in a sheet inside the app.
      signInSheet: signIn.sheet ? AppSignInSheet() : null,
      // Its own name to MCP servers (oauth_client.dart): its own client document on the
      // site and in the native builds; elsewhere it registers under that name.
      clientName: appClientName,
      clientMetadata: appClientMetadata,
      clientMetadataUrl: appClientMetadataUrlFor(signIn.redirect),
      appsSupported: appMcpAppsSupported(Distribution.current),
    ),
    // A model ON this device. Off the web: llama.cpp with the picker of small models (a
    // consent, then a download kept under the app's support directory) or the person's own
    // file. On the web: the browser's built-in model, loaded after a tap.
    models: host == null
        ? null
        : DeviceModelPicker(host: host, memory: nativeDeviceMemory(), check: nativeModelCheck()),
    device: runtime == null
        ? null
        : LocalModelController(deviceModelId, createOnDeviceEngine(runtime)),
    // Which model the browser has, and whether it is on this device (asking downloads nothing).
    builtIn: builtInProbe(),
    // WebLLM's catalogue: what WebGPU can run here, the consent, the download, Stop, Delete.
    webChat: webChat == null || webLlm == null
        ? null
        : WebDeviceChat(openHost: webChat.openHost, client: webLlm),
    // Dictation: the platform's own speech recognition where the plugin has one; null leaves
    // the composer its default.
    recognizer: pluginRecognizerFactory(),
    // The microphone for a voice message and dictation through a provider: `record` on
    // every platform (Linux through PulseAudio's parecord).
    capture: pluginAudioCapture,
    // Read aloud: the device's voices (the browser's speechSynthesis, flutter_tts, or
    // speech-dispatcher's spd-say on Linux when it is installed) and a provider's voice
    // played through audioplayers.
    speechEngine: platformSpeechEngine(),
    audioPlayer: platformAudioPlayer,
    voiceWords: kIsWeb
        ? browserVoiceWords
        : defaultTargetPlatform == TargetPlatform.linux
        ? linuxVoiceWords
        : deviceVoiceWords,
    options: {for (final name in _optionNames) name: ?_option(name), ...options},
    pickSkillFile: pickSkillFile,
    saveBackup: saveBackupFile,
    pickBackup: pickBackupFile,
    // Search by meaning on this device: multilingual-e5-small (its float16 weights on iOS /
    // macOS, for CoreML; its 8-bit ones elsewhere), downloaded only on the person's yes (its
    // size, its source, its licence), run by ONNX Runtime off the UI isolate (a worker on the
    // web). None where this build has no runtime for it.
    embeddingModel: deviceRuntimeOffered()
        ? DeviceModelController(
            model: deviceEmbeddingModelHere(),
            store: openDeviceModelStore,
            fetch: deviceModelFetch(),
            engineOf: deviceEngine,
          )
        : null,
    // Speech to text on this device: Whisper base / small and Moonshine base, downloaded only
    // on the person's yes, run by the same ONNX Runtime off the UI isolate (a worker on the
    // web). None where this build has no runtime for it.
    speechModels: deviceRuntimeOffered()
        ? DeviceSpeech.of(
            store: openDeviceModelStore,
            fetch: deviceModelFetch(),
            engineOf: deviceSttEngine,
          )
        : null,
    // Reading aloud on this device: Kokoro-82M, Kitten TTS 2 Mini and Phonon 31M (English),
    // downloaded only on the person's yes, run by the same ONNX Runtime off the UI isolate (a
    // worker on the web), played by the same player as a provider's voice. None where this
    // build has no runtime for it.
    voiceModels: deviceRuntimeOffered()
        ? DeviceTts.of(
            store: openDeviceModelStore,
            fetch: deviceModelFetch(),
            engineOf: deviceTtsEngine,
            assets: loadG2pAssets,
          )
        : null,
    // The Decisions role on this device: a classifier downloaded only on the person's yes,
    // run by the same ONNX Runtime off the UI isolate (a worker on the web).
    decisionModel: deviceRuntimeOffered()
        ? DeviceDecisionController(
            store: openDeviceModelStore,
            fetch: deviceModelFetch(),
            runtimeOf: devicePartsRuntime,
          )
        : null,
    // Pictures on this device: the app's four models, each where it runs (`picture_catalog.dart`
    // says where), downloaded only on the person's yes (its licence's restrictions said first),
    // run by the same ONNX Runtime off the UI isolate - and in the web build the graphics
    // chip's models by the web app's own code in the picture worker.
    pictureModel: picturesHere == null
        ? null
        : DevicePictures.of(
            platform: picturesHere,
            store: openDeviceModelStore,
            fetch: deviceModelFetch(),
            runtimeOf: devicePartsRuntime,
            gpu: deviceGpuPictures(),
            rowsOf: deviceSanaRows(),
            tokenize: deviceSanaTokenize(),
          ),
  );
  // What may wait for the page (a look at the old database, told in a log): after the first frame.
  void lookLater(StorageStart s) {
    final later = s.afterFirstFrame;
    if (later != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => unawaited(later()));
    }
  }

  // The database was taken from under this launch (the web: another window deleted or upgraded
  // it, or the browser closed it): the screen with Try again, at once, instead of a failure on the
  // next save. Try again closes the storage the app is on now (not the launch's first one: after
  // "Delete everything" on a launch that ran on the old database it is another) and starts it
  // again (`storage/taken.dart`).
  late final StorageTaken taken;

  // The storage could not be opened again after "Delete everything" (its files are removed and
  // the new ones would not open): the start goes through its screens again - a blocked one asks
  // what to do - and the page is built again on what it opens.
  Future<void> restartStorage() async {
    final again = await begin();
    deps
      ..storage = again.storage
      ..storageFailed = again.failed
      ..storageStopped = again.stopped;
    runApp(DemoRoot(key: UniqueKey(), deps: deps, restartStorage: restartStorage));
    lookLater(again);
    taken.watch(again);
  }

  taken = StorageTaken(
    current: () => deps.storage,
    show: (problem, retry) async {
      await words;
      setAppLanguage(startLanguage);
      runApp(StorageErrorScreen(problem: problem, onRetry: retry));
    },
    restart: restartStorage,
  );

  runApp(DemoRoot(deps: deps, restartStorage: restartStorage));
  lookLater(start);
  taken.watch(start);
}
