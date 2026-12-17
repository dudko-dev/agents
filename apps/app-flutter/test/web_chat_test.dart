// WebLLM's catalogue in the web build (`lib/device_chat/web_chat.dart`, `web_chat_panel.dart`),
// driven over a fake worker and a fake page module: the download policy (a `guard:` test per line,
// each mutation-checked), the runtime's translation to and from the worker, and the connect
// screen. Pictures of the screen at 1280 and 390 px when WEB_CHAT_RENDERS_DIR is set.

import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/device_chat/built_in.dart';
import 'package:dudko_agent_app/device_chat/catalogue.dart';
import 'package:dudko_agent_app/device_chat/web_chat.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart' show harness, pumpApp, openConnect, tap, settle;

const _gpu = WebGpuInfo(f16: true, maxBufferSize: 4096 * 1024 * 1024, memoryMB: 8192);
const _qwen = 'Qwen3-4B-q4f16_1-MLC';
const _phi = 'Phi-4-mini-instruct-q4f16_1-MLC';

/// The worker as the web app's protocol has it, scripted.
class FakeWorker implements WebChatPort {
  FakeWorker(this.script);
  final FakeScript script;
  final sent = <Map<String, Object?>>[];
  final _out = StreamController<Map<String, Object?>>.broadcast(sync: true);
  bool terminated = false;

  @override
  Stream<Map<String, Object?>> get messages => _out.stream;

  void answer(Map<String, Object?> m) {
    if (!terminated) _out.add(m);
  }

  @override
  void post(Map<String, Object?> message) {
    sent.add(message);
    final id = message['id'];
    switch (message['t']) {
      case 'load':
        scheduleMicrotask(() async {
          answer({'t': 'progress', 'id': id, 'progress': 0.4, 'text': 'Fetching'});
          final wait = script.loadGate;
          if (wait != null) await wait.future;
          final failure = script.loadFailure;
          answer(
            failure == null
                ? {'t': 'loaded', 'id': id}
                : {'t': 'error', 'id': id, 'message': 'no', 'failure': failure},
          );
        });
      case 'call':
        scheduleMicrotask(() {
          for (final part in script.parts) {
            answer({'t': 'part', 'id': id, 'part': part});
          }
          if (script.endCalls) answer({'t': 'end', 'id': id});
        });
    }
  }

  @override
  void terminate() {
    terminated = true;
    unawaited(_out.close());
  }
}

class FakeScript {
  Completer<void>? loadGate;
  String? loadFailure;
  List<Map<String, Object?>> parts = const [];
  bool endCalls = true;
  final workers = <FakeWorker>[];

  FakeWorker open() {
    final w = FakeWorker(this);
    workers.add(w);
    return w;
  }

  /// Every message sent to any worker, in order.
  List<Map<String, Object?>> get sent => [for (final w in workers) ...w.sent];
}

class FakePage implements WebChatHost {
  FakePage({this.probeResult = const WebGpuProbe(WebGpuProbeKind.ok, _gpu)});
  WebGpuProbe probeResult;
  final onDevice = <String, String>{};
  final marked = <(String, int?)>[];
  final removed = <String>[];
  String kept = 'kept';

  @override
  Future<WebGpuProbe> probe() async => probeResult;
  @override
  Future<Map<String, String>> states() async => {...onDevice};
  @override
  Future<void> mark(String id, int? window) async {
    marked.add((id, window));
    onDevice[id] = 'downloaded';
  }

  @override
  Future<void> remove(String id) async {
    removed.add(id);
    onDevice.remove(id);
  }

  @override
  Future<String> persist() async => kept;
}

({WebDeviceChat chat, FakeScript script, FakePage page, WebLlmClient client}) _make({
  FakePage? page,
}) {
  final script = FakeScript();
  final p = page ?? FakePage();
  final client = WebLlmClient(script.open);
  return (
    chat: WebDeviceChat(openHost: () async => p, client: client),
    script: script,
    page: p,
    client: client,
  );
}

class _NoBuiltIn implements BuiltInProbe {
  @override
  BrowserModel? get browserModel => chromeModel;
  @override
  Future<BuiltInAvailability> availability() async => BuiltInAvailability.none;
}

void main() {
  group('the download policy', () {
    test('guard: the worker\'s caches are this app\'s - init with its prefix, first', () async {
      final m = _make();
      await m.chat.open();
      expect(m.chat.allow(_qwen), isTrue);
      await m.chat.download(_qwen);
      expect(m.script.sent.first, {'t': 'init', 'prefix': webChatCachePrefix});
      expect(webChatCachePrefix, isNot('agent-app-device-chat-'));
      expect(m.script.sent.where((s) => s['t'] == 'init'), hasLength(1));
    });

    test('guard: opening the screen starts no worker and downloads nothing', () async {
      final m = _make();
      await m.chat.open();
      expect(m.chat.probe?.kind, WebGpuProbeKind.ok);
      expect(m.script.workers, isEmpty);
      expect(m.client.started, isFalse);
    });

    test('guard: only a model of the catalogue is named to the worker', () async {
      final m = _make();
      await expectLater(m.client.load('evil-model', download: true), throwsA(isA<WebChatError>()));
      await expectLater(
        WebLlmRuntime(m.client).load('evil-model', const OnDeviceLoadOptions()),
        throwsA(isA<UnsupportedError>()),
      );
      expect(m.client.stream('evil-model', const {}).drain<void>(), throwsA(isA<WebChatError>()));
      await pumpEventQueue();
      expect(m.script.sent.where((s) => s['modelId'] == 'evil-model'), isEmpty);
    });

    test('guard: no download without the consent\'s yes', () async {
      final m = _make();
      await m.chat.open();
      await expectLater(m.chat.download(_qwen), throwsStateError);
      expect(m.script.sent.where((s) => s['download'] == true), isEmpty);
    });

    test('guard: the yes is for that model only', () async {
      final m = _make();
      await m.chat.open();
      expect(m.chat.allow(_qwen), isTrue);
      await expectLater(m.chat.download(_phi), throwsStateError);
      expect(m.script.sent.where((s) => s['download'] == true), isEmpty);
    });

    test('guard: one download per yes', () async {
      final m = _make();
      await m.chat.open();
      expect(m.chat.allow(_qwen), isTrue);
      await m.chat.download(_qwen);
      await expectLater(m.chat.download(_qwen), throwsStateError);
      expect(m.script.sent.where((s) => s['download'] == true), hasLength(1));
    });

    test('guard: no yes for a model that does not run here, or before WebGPU answered', () async {
      final m = _make();
      // Before the probe: nothing to judge by.
      expect(m.chat.allow(_qwen), isFalse);
      await m.chat.open();
      // The 16-bit build on a chip without 16-bit numbers.
      final f32 = _make(
        page: FakePage(
          probeResult: const WebGpuProbe(
            WebGpuProbeKind.ok,
            WebGpuInfo(f16: false, maxBufferSize: 4096 * 1024 * 1024, memoryMB: 8192),
          ),
        ),
      );
      await f32.chat.open();
      expect(f32.chat.allow(_qwen), isFalse);
      // Too large for the memory the browser says.
      final small = _make(
        page: FakePage(
          probeResult: const WebGpuProbe(
            WebGpuProbeKind.ok,
            WebGpuInfo(f16: true, maxBufferSize: 4096 * 1024 * 1024, memoryMB: 2048),
          ),
        ),
      );
      await small.chat.open();
      expect(small.chat.allow('Qwen3-8B-q4f16_1-MLC'), isFalse);
      // A model whose window is too small for the agent.
      final tiny = webChatModels.firstWhere((r) => fitOf(r, _gpu) == WebChatFit.smallWindow);
      expect(m.chat.allow(tiny.id), isFalse);
      // No WebGPU.
      final none = _make(page: FakePage(probeResult: const WebGpuProbe(WebGpuProbeKind.noWebgpu)));
      await none.chat.open();
      expect(none.chat.allow(_qwen), isFalse);
      expect(m.chat.allow('not-in-the-catalogue'), isFalse);
    });

    test('guard: the window is the catalogue\'s allowed one, whatever is asked', () async {
      final m = _make();
      final r = webChatRecordOf(_qwen)!;
      for (final asked in [65536, 12345, 32768, null]) {
        await m.client.load(_qwen, download: false, window: asked);
      }
      final windows = [
        for (final s in m.script.sent)
          if (s['t'] == 'load') s['window'],
      ];
      expect(windows, [r.window, r.window, allowedWindow(r, 32768), r.window]);
      await m.client.stream(_qwen, const {}, window: 99999).drain<void>();
      expect(m.script.sent.last['window'], r.window);
    });

    test('guard: a chat\'s load never downloads', () async {
      final m = _make();
      final session = await WebLlmRuntime(
        m.client,
      ).load(_qwen, const OnDeviceLoadOptions(contextWindowTokens: 16384));
      final load = m.script.sent.firstWhere((s) => s['t'] == 'load');
      expect(load['download'], isFalse);
      expect(load['window'], 16384);
      expect(session.contextWindowTokens, 16384);
    });

    test('guard: the download asks with download: true, the window this device gets', () async {
      final m = _make();
      await m.chat.open();
      m.chat.allow(_qwen);
      await m.chat.download(_qwen);
      final load = m.script.sent.firstWhere((s) => s['t'] == 'load');
      final want = windowFor(webChatRecordOf(_qwen)!, _gpu).window;
      expect(load, containsPair('download', true));
      expect(load['window'], want);
      expect(m.page.marked, [(_qwen, want)]);
    });
  });

  group('the download', () {
    test('progress, then recorded, kept, ready', () async {
      final m = _make();
      await m.chat.open();
      final seen = <double>[];
      m.chat.addListener(() {
        if (m.chat.busy?.phase == WebChatPhase.downloading) seen.add(m.chat.busy!.progress);
      });
      m.chat.allow(_qwen);
      await m.chat.download(_qwen);
      expect(seen, contains(0.4));
      expect(m.chat.busy?.phase, WebChatPhase.ready);
      expect(m.chat.busy?.persistence, 'kept');
      expect(m.chat.states[_qwen], 'downloaded');
    });

    test('Stop terminates the worker: stopped, the next use starts a new one', () async {
      final m = _make();
      await m.chat.open();
      m.script.loadGate = Completer<void>();
      m.chat.allow(_qwen);
      final going = m.chat.download(_qwen);
      await pumpEventQueue();
      expect(m.chat.busy?.phase, WebChatPhase.downloading);
      m.chat.stop();
      await going;
      expect(m.script.workers.single.terminated, isTrue);
      expect(m.chat.busy?.phase, WebChatPhase.stopped);
      expect(m.page.marked, isEmpty);
      m.script.loadGate = null;
      await m.client.load(_qwen, download: false);
      expect(m.script.workers, hasLength(2));
      expect(m.script.workers.last.sent.first['t'], 'init');
    });

    test('a broken download says why', () async {
      final m = _make();
      await m.chat.open();
      m.script.loadFailure = 'network';
      m.chat.allow(_qwen);
      await m.chat.download(_qwen);
      expect(m.chat.busy?.phase, WebChatPhase.failed);
      expect(m.chat.busy?.failure, 'network');
      expect(m.page.marked, isEmpty);
    });

    test('Delete stops the worker first, then removes the files', () async {
      final m = _make();
      await m.chat.open();
      m.chat.allow(_qwen);
      await m.chat.download(_qwen);
      await m.chat.delete(_qwen);
      expect(m.script.workers.single.terminated, isTrue);
      expect(m.page.removed, [_qwen]);
      expect(m.chat.states, isEmpty);
      expect(m.chat.busy, isNull);
    });
  });

  group('the runtime', () {
    Future<List<OnDeviceChunk>> run(FakeScript script, WebLlmClient client) async {
      final session = await WebLlmRuntime(client).load(_qwen, const OnDeviceLoadOptions());
      return session
          .generate(
            const OnDeviceRequest(
              messages: [OnDeviceMessage('system', 'Be brief.'), OnDeviceMessage('user', 'Hi')],
              maxOutputTokens: 100,
              temperature: 0.2,
              jsonSchema: {'type': 'object'},
            ),
          )
          .toList();
    }

    test('the call: the AI SDK\'s options; the parts as chunks', () async {
      final m = _make();
      m.script.parts = [
        {'type': 'text-start', 'id': '0'},
        {'type': 'text-delta', 'id': '0', 'delta': '<think>\n\n</think>\n\nHel'},
        {'type': 'text-delta', 'id': '0', 'delta': 'lo'},
        {
          'type': 'finish',
          'finishReason': {'unified': 'length', 'raw': 'length'},
          'usage': {
            'inputTokens': {'total': 12},
            'outputTokens': {'total': 3},
          },
        },
      ];
      final chunks = await run(m.script, m.client);
      final call = m.script.sent.firstWhere((s) => s['t'] == 'call');
      expect(call['kind'], 'stream');
      expect(call['options'], {
        'prompt': [
          {'role': 'system', 'content': 'Be brief.'},
          {
            'role': 'user',
            'content': [
              {'type': 'text', 'text': 'Hi'},
            ],
          },
        ],
        'maxOutputTokens': 100,
        'temperature': 0.2,
        'responseFormat': {
          'type': 'json',
          'schema': {'type': 'object'},
        },
      });
      expect(chunks.map((c) => c.text).join(), 'Hello');
      expect(chunks.map((c) => c.reasoning).join(), isEmpty);
      expect(chunks.last.finishReason, 'length');
      expect(chunks.last.inputTokens, 12);
      expect(chunks.last.outputTokens, 3);
    });

    test('a thinking block is the reasoning', () async {
      final chunks = await webLlmChunks(
        Stream.fromIterable([
          {'type': 'text-delta', 'delta': '<thi'},
          {'type': 'text-delta', 'delta': 'nk>Let me see</think>Four.'},
          {
            'type': 'finish',
            'finishReason': {'unified': 'stop'},
          },
        ]),
      ).toList();
      expect(chunks.map((c) => c.reasoning).join(), 'Let me see');
      expect(chunks.map((c) => c.text).join(), 'Four.');
      expect(chunks.last.finishReason, 'stop');
    });

    test('an error part fails the call', () async {
      final m = _make();
      m.script.parts = [
        {'type': 'error', 'error': 'GPU lost'},
      ];
      await expectLater(run(m.script, m.client), throwsA(isA<WebChatError>()));
    });

    test('a cancelled call is aborted in the worker', () async {
      final m = _make();
      m.script.parts = [
        {'type': 'text-delta', 'delta': 'Hi'},
      ];
      m.script.endCalls = false;
      final session = await WebLlmRuntime(m.client).load(_qwen, const OnDeviceLoadOptions());
      final sub = session
          .generate(const OnDeviceRequest(messages: [OnDeviceMessage('user', 'Hi')]))
          .listen((_) {});
      await pumpEventQueue();
      await sub.cancel();
      final call = m.script.sent.firstWhere((s) => s['t'] == 'call');
      expect(m.script.sent.last, {'t': 'abort', 'id': call['id']});
    });

    test('a finished call is not aborted; unload frees the GPU', () async {
      final m = _make();
      final session = await WebLlmRuntime(m.client).load(_qwen, const OnDeviceLoadOptions());
      await session
          .generate(const OnDeviceRequest(messages: [OnDeviceMessage('user', 'Hi')]))
          .drain<void>();
      expect(m.script.sent.where((s) => s['t'] == 'abort'), isEmpty);
      await session.unload();
      expect(m.script.sent.last, {'t': 'unload'});
    });

    test('the browser\'s runtime: its own model by id, the catalogue\'s by theirs', () async {
      final m = _make();
      final builtIn = _Recorder();
      final runtime = BrowserDeviceRuntime(builtIn: builtIn, webLlm: WebLlmRuntime(m.client));
      await runtime.load(browserBuiltInModelId, const OnDeviceLoadOptions());
      expect(builtIn.loads, [browserBuiltInModelId]);
      await runtime.load(_qwen, const OnDeviceLoadOptions());
      expect(builtIn.loads, [browserBuiltInModelId]);
      expect(m.script.sent.where((s) => s['t'] == 'load'), hasLength(1));
      expect(runtime.supported, isTrue);
    });
  });

  group('the connect screen', () {
    Future<WebDeviceChat> open(
      WidgetTester tester, {
      FakePage? page,
      Size size = const Size(1280, 900),
    }) async {
      final h = await harness(tester);
      final m = _make(page: page);
      final runtime = BrowserDeviceRuntime(webLlm: WebLlmRuntime(m.client));
      final device = LocalModelController(browserBuiltInModelId, createOnDeviceEngine(runtime));
      addTearDown(device.dispose);
      await pumpApp(tester, h, device: device, builtIn: _NoBuiltIn(), webChat: m.chat, size: size);
      await openConnect(tester, 'device');
      await settle(tester);
      return m.chat;
    }

    testWidgets('the short list under the browser\'s own model', (tester) async {
      await open(tester);
      expect(find.text('The browser’s own model'), findsOneWidget);
      expect(find.text('Or an open model, downloaded to this device'), findsOneWidget);
      for (final p in webChatShortlist) {
        expect(find.byKey(ValueKey('web-chat-row-${p.f16}')), findsOneWidget);
      }
      expect(find.text('Qwen3 4B'), findsOneWidget);
      expect(find.textContaining('Apache-2.0'), findsWidgets);
      expect(find.text('Show all models'), findsOneWidget);
    });

    testWidgets('no WebGPU: said, nothing offered', (tester) async {
      await open(tester, page: FakePage(probeResult: const WebGpuProbe(WebGpuProbeKind.noWebgpu)));
      expect(find.textContaining('this browser has no WebGPU'), findsOneWidget);
      expect(find.byKey(ValueKey('web-chat-row-$_qwen')), findsNothing);
    });

    testWidgets('Download asks first: the size, the hosts, the licence; Cancel fetches nothing', (
      tester,
    ) async {
      final chat = await open(tester);
      await tap(tester, find.byKey(ValueKey('web-chat-download-$_qwen')));
      expect(find.text('Download Qwen3 4B?'), findsOneWidget);
      expect(find.textContaining('huggingface.co, raw.githubusercontent.com'), findsOneWidget);
      expect(find.text('By downloading it you accept the model’s licence:'), findsOneWidget);
      await tap(tester, find.text('Cancel'));
      expect(chat.busy, isNull);
      expect(chat.client.started, isFalse);
    });

    testWidgets('the yes downloads it; Use it loads it for the chat', (tester) async {
      final chat = await open(tester);
      await tap(tester, find.byKey(ValueKey('web-chat-download-$_qwen')));
      await tap(tester, find.byKey(const ValueKey('confirm-yes')));
      await settle(tester);
      expect(chat.busy?.phase, WebChatPhase.ready);
      expect(find.text('Qwen3 4B is ready: it answers on this device.'), findsOneWidget);
      expect(find.text('This browser keeps the model until you delete it.'), findsOneWidget);
      await tap(tester, find.byKey(ValueKey('web-chat-use-$_qwen')));
      await settle(tester);
      expect(find.byKey(ValueKey('web-chat-use-$_qwen')), findsNothing);
    });

    for (final size in const [Size(320, 700), Size(390, 844)]) {
      testWidgets('no sideways scroll at ${size.width.round()} px', (tester) async {
        final problems = <String>[];
        final report = FlutterError.onError;
        FlutterError.onError = (d) => problems.add('$d');
        addTearDown(() => FlutterError.onError = report);
        final chat = await open(tester, size: size);
        chat.toggleAll();
        await settle(tester);
        for (final e in find.byKey(const ValueKey('web-chat')).evaluate()) {
          final box = e.renderObject! as RenderBox;
          final left = box.localToGlobal(Offset.zero).dx;
          expect(left, greaterThanOrEqualTo(0));
          expect(left + box.size.width, lessThanOrEqualTo(size.width + 0.5));
        }
        expect(problems, isEmpty);
      });
    }
  });

  final out = Platform.environment['WEB_CHAT_RENDERS_DIR'];
  // Roboto and the theme's fallbacks from the SDK and the machine, not the test font's boxes.
  setUpAll(() async {
    if (out == null || out.isEmpty) return;
    final root = Platform.environment['FLUTTER_ROOT'] ?? '/opt/flutter';
    final dir = '$root/bin/cache/artifacts/material_fonts';
    final t = AgentChatTheme.resolve();
    Future<void> family(String? name, List<String> files) async {
      final loader = FontLoader(name ?? 'Roboto');
      for (final f in files.where((f) => File(f).existsSync())) {
        loader.addFont(Future.value(ByteData.sublistView(File(f).readAsBytesSync())));
      }
      await loader.load();
    }

    final roboto = [
      for (final face in ['Regular', 'Medium', 'Bold']) '$dir/Roboto-$face.ttf',
    ];
    await family('Roboto', roboto);
    await family(t.font.family, roboto);
    await family(t.font.fallback.lastOrNull ?? 'Arial', const [
      '/usr/share/fonts/opentype/inter/Inter-Regular.otf',
    ]);
    await family(t.mono.family, const ['/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf']);
  });
  for (final size in const [Size(1280, 2000), Size(390, 2400)]) {
    testWidgets(
      'render: the connect screen at ${size.width.round()} px',
      skip: out == null || out.isEmpty,
      (tester) async {
        final h = await harness(tester);
        final m = _make();
        m.page.onDevice[_phi] = 'downloaded';
        m.page.onDevice['Qwen3.5-4B-q4f16_1-MLC'] = 'partial';
        final device = LocalModelController(
          browserBuiltInModelId,
          createOnDeviceEngine(BrowserDeviceRuntime(webLlm: WebLlmRuntime(m.client))),
        );
        addTearDown(device.dispose);
        await pumpApp(tester, h, device: device, builtIn: _Probe2(), webChat: m.chat, size: size);
        await openConnect(tester, 'device');
        await settle(tester);
        await tester.runAsync(() async {
          final layer = tester.binding.renderViews.first.debugLayer! as OffsetLayer;
          final image = await layer.toImage(Offset.zero & size);
          final data = await image.toByteData(format: ui.ImageByteFormat.png);
          final file = File('$out/web-device-chat-${size.width.round()}.png');
          await file.parent.create(recursive: true);
          await file.writeAsBytes(data!.buffer.asUint8List());
        });
      },
    );
  }
}

class _Probe2 implements BuiltInProbe {
  @override
  BrowserModel? get browserModel => chromeModel;
  @override
  Future<BuiltInAvailability> availability() async => BuiltInAvailability.downloadable;
}

class _Recorder extends OnDeviceRuntime {
  final loads = <String>[];
  @override
  String get name => 'recorder';
  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) async {
    loads.add(modelId);
    return _Session();
  }
}

class _Session extends OnDeviceSession {
  @override
  Stream<OnDeviceChunk> generate(OnDeviceRequest request) => const Stream.empty();
  @override
  Future<void> unload() async {}
}
