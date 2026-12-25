// An MCP App in the Flutter chat (`McpAppFrame`, `McpAppHost`, `AppRequestPrompt`, `ArmedButton`)
// over a fake drawing surface: what the real one (a WebView, an <iframe>) does is draw the shell
// and pass messages; everything that decides - the sandbox target, the shell, the handshake with
// the proxy (its window AND origin, once), the bridge, the consent gate, the requests, the arming
// of every "yes", full screen - runs here as in the app.
import 'dart:async';
import 'dart:convert';
import 'dart:io' show Process;

import 'package:dudko_agent/dudko_agent.dart'
    show
        AbortSignal,
        AppSamplingMessage,
        AppSamplingView,
        AppToolCallRequest,
        McpAppCsp,
        McpAppDownloadResource,
        McpAppResource,
        McpAppTool,
        McpAppsConnection,
        ToolDeniedError;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/mcp/mcp_app_surface.dart' show McpAppRelay;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'mcp_widgets_test.dart' show guidelines, pump;

const sandboxOrigin = 'https://weather.apps.example.com';
const pageOrigin = 'https://host.example.com';

class FakeSurface implements McpAppSurface {
  final messagesCtl = StreamController<McpAppSurfaceMessage>.broadcast(sync: true);
  final loadedCtl = StreamController<void>.broadcast(sync: true);
  final pressedCtl = StreamController<void>.broadcast(sync: true);
  final posts = <({Object? message, String origin})>[];
  String? shell;
  String? proxyUrl;
  String? page;
  bool disposed = false;

  @override
  Stream<McpAppSurfaceMessage> get messages => messagesCtl.stream;
  @override
  Stream<void> get loaded => loadedCtl.stream;
  @override
  Stream<void> get pressed => pressedCtl.stream;

  @override
  Future<void> load({required String shell, required String proxyUrl, String? pageOrigin}) async {
    this.shell = shell;
    this.proxyUrl = proxyUrl;
    page = pageOrigin;
  }

  @override
  void post(Object? message, String targetOrigin) =>
      posts.add((message: jsonDecode(jsonEncode(message)), origin: targetOrigin));

  void emit(Object? data, {bool fromProxy = true, String origin = sandboxOrigin}) =>
      messagesCtl.add(McpAppSurfaceMessage(fromProxy: fromProxy, origin: origin, data: data));

  void ready() => emit({'jsonrpc': '2.0', 'method': mcpAppSandboxProxyReady});

  /// What the WebView page's relay hands Dart ([raw]: its JSON string), read as the surface does.
  void relay(String raw) => messagesCtl.add(readRelayMessage(raw)!.message!);

  List<Map<String, Object?>> get sent => [
    for (final p in posts)
      if (p.message is Map) (p.message! as Map).cast<String, Object?>(),
  ];

  Map<String, Object?>? answerTo(Object id) {
    for (final m in sent) {
      if (m['id'] == id && (m.containsKey('result') || m.containsKey('error'))) return m;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) => Listener(
    onPointerDown: (_) => pressedCtl.add(null),
    child: const ColoredBox(color: Color(0xff336699), key: ValueKey('fake-surface')),
  );

  @override
  void dispose() => disposed = true;
}

class World {
  World({
    this.connected = true,
    this.sandboxUrl = 'https://{server}.apps.example.com/sandbox/v1',
    this.denied = false,
    this.connectDomains = const ['https://api.weather.example'],
  });
  bool connected;
  final servers = ValueNotifier(0);
  final String? sandboxUrl;
  final bool denied;
  final List<String> connectDomains;
  final surfaces = <FakeSurface>[];
  final gated = <({AppToolCallRequest call, String? frame})>[];
  final calls = <(String, Map<String, Object?>)>[];
  final opened = <Uri>[];
  final saved = <(String, String?, Uint8List)>[];
  late final McpAppHost host = McpAppHost(
    connections: servers,
    connectionOf: (server) => connected && server == 'weather' ? connection : null,
    approve: (call, {frame, signal}) async {
      gated.add((call: call, frame: frame));
      if (denied) throw ToolDeniedError('no');
    },
    openUrl: (url) async => opened.add(url),
    saveFile: (name, type, bytes) async => saved.add((name, type, bytes)),
    sandboxUrl: sandboxUrl,
    pageOrigin: pageOrigin,
    sandboxTimeoutMs: 5000,
  );
  late final connection = McpAppsConnection(
    readUiResource: (server, uri, {AbortSignal? signal}) async => McpAppResource(
      server: server,
      uri: uri,
      html: '<!doctype html><p>Weather</p>',
      csp: McpAppCsp(connectDomains: connectDomains),
      refusedDomains: const [],
      permissions: const {},
    ),
    appTool: (server, name) => name == 'refresh' || name == 'forecast'
        ? McpAppTool(
            name: name,
            key: 'weather__$name',
            description: 'Refresh the forecast',
            inputSchema: const {'type': 'object'},
            readOnly: name == 'forecast',
            visibility: const ['model', 'app'],
            serverId: 'mcp-server-1',
          )
        : null,
    readResource: (server, uri, {AbortSignal? signal, int? maxBytes}) async =>
        McpAppDownloadResource(uri: uri, mimeType: 'text/csv', bytes: utf8.encode('a,b\n1,2')),
    callAppTool: (server, name, args, {AbortSignal? signal}) async {
      calls.add((name, args));
      return {
        'content': [
          {'type': 'text', 'text': 'ok'},
        ],
      };
    },
  );

  FakeSurface? makeSurface() {
    final s = FakeSurface();
    surfaces.add(s);
    return s;
  }

  FakeSurface get surface => surfaces.last;
}

const app = McpAppRef(
  id: 'app-1',
  server: 'weather',
  toolName: 'forecast',
  resourceUri: 'ui://weather/forecast.html',
  input: {'city': 'Oslo'},
  result: {
    'content': [
      {'type': 'text', 'text': 'Sunny'},
    ],
  },
);

var now = 0;

Future<void> pumpFrame(
  WidgetTester tester,
  World w, {
  McpAppSurfaceFactory? factory,
  double width = 390,
}) async {
  tester.view.physicalSize = Size(width, 900) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: ListenableBuilder(
          listenable: w.host,
          builder: (context, _) => SingleChildScrollView(
            child: Column(
              children: [
                McpAppFrame(app: app, host: w.host, surfaceFactory: factory ?? w.makeSurface),
                AppRequestPrompt(requests: w.host.requests, onAnswer: w.host.answer),
              ],
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pump();
  await tester.pump();
}

Future<void> handshake(WidgetTester tester, World w) async {
  w.surface.ready();
  await tester.pump();
}

Future<void> initialize(WidgetTester tester, World w, {List<String>? modes}) async {
  w.surface.emit({
    'jsonrpc': '2.0',
    'id': 1,
    'method': 'ui/initialize',
    'params': {
      'appCapabilities': {'availableDisplayModes': ?modes},
    },
  });
  w.surface.emit({'jsonrpc': '2.0', 'method': 'ui/notifications/initialized'});
  await tester.pump();
}

/// Let the arming see the button shown and still for longer than it needs.
Future<void> settleArming(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 16));
  now += promptArmMs + 100;
  await tester.pump(const Duration(milliseconds: 16));
  await tester.pump(const Duration(milliseconds: 16));
}

void main() {
  setUp(() {
    now = 0;
    appPromptClock = () => now;
    resetSilentMcpAppSandboxes();
  });

  testWidgets('the shell is the sandbox page of this app, pinned, its policy in the URL', (
    tester,
  ) async {
    final w = World();
    await pumpFrame(tester, w);
    final s = w.surface;
    final token = mcpAppPolicyToken(connect: ['https://api.weather.example'], resources: []);
    expect(s.proxyUrl, '$sandboxOrigin/sandbox/v1/$token');
    expect(s.page, pageOrigin);
    expect(s.shell, buildMcpAppSandboxShell(s.proxyUrl!, 'light'));
    expect(s.shell, contains("script-src 'none'"));
    expect(s.shell, contains('frame-src ${s.proxyUrl}'));
    // Nothing reaches the proxy before it said it is ready.
    expect(s.posts, isEmpty);
    expect(find.byKey(const ValueKey('fake-surface')), findsOneWidget);
  });

  testWidgets('the handshake: the proxy\'s window AND origin, once; a second one stops the app', (
    tester,
  ) async {
    final w = World();
    await pumpFrame(tester, w);
    final s = w.surface;
    // Another origin, or not the proxy's window: dropped.
    s.emit({'jsonrpc': '2.0', 'method': mcpAppSandboxProxyReady}, origin: 'https://evil.example');
    s.emit({'jsonrpc': '2.0', 'method': mcpAppSandboxProxyReady}, fromProxy: false);
    // An app message before the app was handed over: dropped.
    s.emit({'jsonrpc': '2.0', 'id': 9, 'method': 'ping'});
    await tester.pump();
    expect(s.posts, isEmpty);
    await handshake(tester, w);
    expect(s.posts, hasLength(1));
    expect(s.posts.single.origin, sandboxOrigin);
    final handed = s.sent.single;
    expect(handed['method'], mcpAppSandboxResourceReady);
    expect((handed['params']! as Map)['html'], '<!doctype html><p>Weather</p>');
    expect((handed['params']! as Map)['csp'], {
      'connectDomains': ['https://api.weather.example'],
      'resourceDomains': <String>[],
    });
    expect(find.textContaining('sandboxed on its own origin'), findsOneWidget);
    // The app now: answered through the proxy, to the sandbox origin only.
    s.emit({'jsonrpc': '2.0', 'id': 2, 'method': 'ping'});
    expect(s.answerTo(2), {'jsonrpc': '2.0', 'id': 2, 'result': <String, Object?>{}});
    expect(s.posts.every((p) => p.origin == sandboxOrigin), isTrue);
    // From the proxy's window but another origin: not the app.
    s.emit({'jsonrpc': '2.0', 'id': 3, 'method': 'ping'}, origin: 'https://evil.example');
    expect(s.answerTo(3), isNull);
    // The proxy page loaded again (the app navigated it): stopped, said.
    await handshake(tester, w);
    expect(find.textContaining('reloaded its frame'), findsOneWidget);
    s.emit({'jsonrpc': '2.0', 'id': 4, 'method': 'ping'});
    expect(s.answerTo(4), isNull);
  });

  testWidgets('the tool\'s input and result once the app is initialized', (tester) async {
    final w = World();
    await pumpFrame(tester, w);
    await handshake(tester, w);
    await initialize(tester, w);
    final s = w.surface;
    final init = s.answerTo(1)!;
    final result = init['result']! as Map;
    expect(result['protocolVersion'], mcpAppProtocolVersion);
    final ctx = result['hostContext']! as Map;
    expect(ctx['theme'], 'light');
    expect((ctx['toolInfo']! as Map)['tool'], {
      'name': 'forecast',
      'description': 'Refresh the forecast',
      'inputSchema': {'type': 'object'},
    });
    expect(
      (result['hostCapabilities']! as Map)['downloadFile'],
      isNotNull,
      reason: 'a host that saves files offers it',
    );
    expect((result['hostCapabilities']! as Map).containsKey('sampling'), isFalse);
    final notes = [for (final m in s.sent) m['method']];
    expect(
      notes,
      containsAllInOrder(['ui/notifications/tool-input', 'ui/notifications/tool-result']),
    );
    expect(s.sent.firstWhere((m) => m['method'] == 'ui/notifications/tool-input')['params'], {
      'arguments': {'city': 'Oslo'},
    });
  });

  testWidgets('an app\'s tool call goes through the agent\'s gate, with its frame', (tester) async {
    final w = World();
    await pumpFrame(tester, w);
    await handshake(tester, w);
    await initialize(tester, w);
    w.surface.emit({
      'jsonrpc': '2.0',
      'id': 5,
      'method': 'tools/call',
      'params': {
        'name': 'refresh',
        'arguments': {'city': 'Bergen'},
      },
    });
    await tester.pump();
    await tester.pump();
    expect(w.gated.single.frame, 'app-1');
    expect(w.gated.single.call.tool, 'weather__refresh');
    expect(w.gated.single.call.serverId, 'mcp-server-1');
    expect(w.gated.single.call.readOnly, isFalse);
    expect(w.calls.single.$1, 'refresh');
    expect(w.calls.single.$2, {'city': 'Bergen'});
    expect((w.surface.answerTo(5)!['result']! as Map)['content'], isNotEmpty);
    expect(find.textContaining('The app ran refresh'), findsOneWidget);
    // A tool of another server, or not for apps: refused before any gate.
    w.surface.emit({
      'jsonrpc': '2.0',
      'id': 6,
      'method': 'tools/call',
      'params': {'name': 'delete_everything'},
    });
    await tester.pump();
    expect((w.surface.answerTo(6)!['error']! as Map)['code'], -32602);
    expect(w.gated, hasLength(1));
  });

  testWidgets('a call the person denies is refused to the app', (tester) async {
    final w = World(denied: true);
    await pumpFrame(tester, w);
    await handshake(tester, w);
    await initialize(tester, w);
    w.surface.emit({
      'jsonrpc': '2.0',
      'id': 7,
      'method': 'tools/call',
      'params': {'name': 'refresh'},
    });
    await tester.pump();
    await tester.pump();
    expect(w.surface.answerTo(7)!['error'], {
      'code': mcpAppRefused,
      'message': 'Tool call denied by the user',
    });
    expect(w.calls, isEmpty);
  });

  testWidgets('a link: its host shown, opened only on an ARMED "Open", one question at a time', (
    tester,
  ) async {
    final w = World();
    await pumpFrame(tester, w);
    await handshake(tester, w);
    await initialize(tester, w);
    w.surface.emit({
      'jsonrpc': '2.0',
      'id': 8,
      'method': 'ui/open-link',
      'params': {'url': 'https://münchen.example/path?q=1'},
    });
    await tester.pump();
    expect(find.text('The app “weather” wants to open a link. Open it?'), findsOneWidget);
    final rich = tester.widget<RichText>(
      find.descendant(of: find.byType(AppRequestPrompt), matching: find.byType(RichText)).at(1),
    );
    expect(rich.text.toPlainText(), 'https://xn--mnchen-3ya.example/path?q=1');
    // A second request of the same app while one waits: refused.
    w.surface.emit({
      'jsonrpc': '2.0',
      'id': 9,
      'method': 'ui/message',
      'params': {
        'role': 'user',
        'content': {'type': 'text', 'text': 'hi'},
      },
    });
    await tester.pump();
    expect(
      (w.surface.answerTo(9)!['error']! as Map)['message'],
      'Another request of this app is waiting for the user',
    );
    // A press before the button was shown and still: nothing.
    await tester.tap(find.text('Open'));
    await tester.pump();
    expect(w.opened, isEmpty);
    expect(w.surface.answerTo(8), isNull);
    await settleArming(tester);
    await tester.tap(find.text('Open'));
    await tester.pump();
    await tester.pump();
    expect(w.opened.single.toString(), 'https://xn--mnchen-3ya.example/path?q=1');
    expect(w.surface.answerTo(8)!['result'], <String, Object?>{});
    expect(find.text('Open'), findsNothing);
  });

  testWidgets('a link the person cancels is refused; a message accepted is a draft', (
    tester,
  ) async {
    final w = World();
    await pumpFrame(tester, w);
    await handshake(tester, w);
    await initialize(tester, w);
    w.surface.emit({
      'jsonrpc': '2.0',
      'id': 10,
      'method': 'ui/open-link',
      'params': {'url': 'https://example.com/'},
    });
    await tester.pump();
    await tester.tap(find.text('Cancel'));
    await tester.pump();
    expect(w.surface.answerTo(10)!['error'], {
      'code': mcpAppRefused,
      'message': 'Link opening denied by user',
    });
    expect(w.opened, isEmpty);
    w.surface.emit({
      'jsonrpc': '2.0',
      'id': 11,
      'method': 'ui/message',
      'params': {
        'role': 'user',
        'content': {'type': 'text', 'text': 'Book the 9:15 train'},
      },
    });
    await tester.pump();
    expect(find.text('Book the 9:15 train'), findsOneWidget);
    await settleArming(tester);
    await tester.tap(find.text('Put in the message box'));
    await tester.pump();
    expect(w.host.draft?.text, 'Book the 9:15 train');
    expect(w.surface.answerTo(11)!['result'], <String, Object?>{});
  });

  testWidgets('a file: put to the person, saved only on an armed "Save file"', (tester) async {
    final w = World();
    await pumpFrame(tester, w);
    await handshake(tester, w);
    await initialize(tester, w);
    w.surface.emit({
      'jsonrpc': '2.0',
      'id': 12,
      'method': 'ui/download-file',
      'params': {
        'contents': [
          {'type': 'resource_link', 'uri': 'ui://weather/files/week.csv', 'mimeType': 'text/csv'},
        ],
      },
    });
    await tester.pump();
    await tester.pump();
    expect(find.text('week.csv'), findsOneWidget);
    expect(find.textContaining('text/csv · 7 B'), findsOneWidget);
    expect(find.textContaining('Read from the server “weather”'), findsOneWidget);
    await settleArming(tester);
    await tester.tap(find.text('Save file'));
    await tester.pump();
    await tester.pump();
    expect(w.saved.single.$1, 'week.csv');
    expect(utf8.decode(w.saved.single.$3), 'a,b\n1,2');
    expect(w.surface.answerTo(12)!['result'], <String, Object?>{});
    // A program is never offered at all.
    w.surface.emit({
      'jsonrpc': '2.0',
      'id': 13,
      'method': 'ui/download-file',
      'params': {
        'contents': [
          {
            'type': 'resource',
            'resource': {'uri': 'setup.exe', 'blob': 'AAAA'},
          },
        ],
      },
    });
    await tester.pump();
    expect((w.surface.answerTo(13)!['error']! as Map)['message'], startsWith('Policy violation'));
    expect(find.text('setup.exe'), findsNothing);
  });

  testWidgets('full screen only for an app that declared it, right after a press in it', (
    tester,
  ) async {
    final w = World();
    await pumpFrame(tester, w);
    await handshake(tester, w);
    await initialize(tester, w, modes: ['inline', 'fullscreen']);
    Future<Object?> ask(int id, String mode) async {
      w.surface.emit({
        'jsonrpc': '2.0',
        'id': id,
        'method': 'ui/request-display-mode',
        'params': {'mode': mode},
      });
      await tester.pump();
      await tester.pump();
      return (w.surface.answerTo(id)!['result']! as Map)['mode'];
    }

    // No press inside it: stays inline.
    expect(await ask(20, 'fullscreen'), 'inline');
    expect(find.text('Exit full screen'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('fake-surface')));
    await tester.pump();
    expect(await ask(21, 'fullscreen'), 'fullscreen');
    expect(find.text('Exit full screen'), findsOneWidget);
    expect(find.byKey(const ValueKey('fake-surface')), findsOneWidget);
    // Escape leaves it; the app is told.
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    expect(find.text('Exit full screen'), findsNothing);
    expect(
      w.surface.sent.lastWhere(
        (m) => m['method'] == 'ui/notifications/host-context-changed',
      )['params'],
      containsPair('displayMode', 'inline'),
    );
    // A press long ago is not a press now.
    now += 10000;
    expect(await ask(22, 'fullscreen'), 'inline');
  });

  testWidgets('guard: full screen on the page\'s activation, no press heard (macOS)', (
    tester,
  ) async {
    final w = World();
    await pumpFrame(tester, w);
    await handshake(tester, w);
    await initialize(tester, w, modes: ['inline', 'fullscreen']);
    // No tap on the view in this test: on macOS the WebView is a native view that gets the mouse,
    // and the Listener around it never fires. Only the relay's own flag can say the person pressed.
    String relayed(int id, {Object? u, Map<String, Object?> extra = const {}}) => jsonEncode({
      'p': true,
      'o': sandboxOrigin,
      'd': jsonEncode({
        'jsonrpc': '2.0',
        'id': id,
        'method': 'ui/request-display-mode',
        'params': {'mode': 'fullscreen', ...extra},
        ...extra,
      }),
      'u': ?u,
    });
    Future<Object?> ask(int id, {Object? u, Map<String, Object?> extra = const {}}) async {
      w.surface.relay(relayed(id, u: u, extra: extra));
      await tester.pump();
      await tester.pump();
      return (w.surface.answerTo(id)!['result']! as Map)['mode'];
    }

    // Without the flag (an older WebKit, or no activation): refused.
    expect(await ask(30), 'inline');
    expect(await ask(31, u: false), 'inline');
    // The app's own field of the same name - in its message, in its params - is its data, ignored.
    expect(await ask(32, extra: {'u': true, 'activated': true}), 'inline');
    // Not `true` exactly: not an activation.
    expect(await ask(33, u: 'true'), 'inline');
    // A message that is not the app's (another window, another origin) carries no activation.
    w.surface.relay(
      jsonEncode({
        'p': false,
        'o': 'https://evil.example',
        'd': jsonEncode({'jsonrpc': '2.0', 'method': 'ui/notifications/size-changed'}),
        'u': true,
      }),
    );
    expect(await ask(34), 'inline');
    expect(find.text('Exit full screen'), findsNothing);
    // The page had the person's activation as the app's request arrived: granted.
    expect(await ask(35, u: true), 'fullscreen');
    expect(find.text('Exit full screen'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    // That activation is a press like a tap: it too is forgotten after a while.
    now += 10000;
    expect(await ask(36), 'inline');
  });

  testWidgets('an app that declared no full screen never gets it', (tester) async {
    final w = World();
    await pumpFrame(tester, w);
    await handshake(tester, w);
    await initialize(tester, w);
    await tester.tap(find.byKey(const ValueKey('fake-surface')));
    w.surface.emit({
      'jsonrpc': '2.0',
      'id': 23,
      'method': 'ui/request-display-mode',
      'params': {'mode': 'fullscreen'},
    });
    await tester.pump();
    await tester.pump();
    expect((w.surface.answerTo(23)!['result']! as Map)['mode'], 'inline');
  });

  testWidgets('its height: what it asks, within the bounds', (tester) async {
    final w = World();
    await pumpFrame(tester, w);
    await handshake(tester, w);
    await initialize(tester, w);
    double height() => tester.getSize(find.byKey(const ValueKey('fake-surface'))).height;
    expect(height(), appDefaultHeight);
    w.surface.emit({
      'jsonrpc': '2.0',
      'method': 'ui/notifications/size-changed',
      'params': {'height': 40},
    });
    await tester.pump();
    expect(height(), appMinHeight);
    w.surface.emit({
      'jsonrpc': '2.0',
      'method': 'ui/notifications/size-changed',
      'params': {'height': 99999},
    });
    await tester.pump();
    expect(height(), appHeightCap(900));
    expect(find.textContaining('Taller than the chat'), findsOneWidget);
  });

  testWidgets('no sandbox page, a bad one, too many origins, no web view: the app does not run', (
    tester,
  ) async {
    for (final (world, factory, reason) in [
      (World(sandboxUrl: null), null, 'the sandbox address cannot be used'),
      (World(sandboxUrl: '$pageOrigin/sandbox'), null, 'the sandbox address cannot be used'),
      (World(sandboxUrl: 'http://apps.example.com/x'), null, 'the sandbox address cannot be used'),
      (
        World(
          connectDomains: [
            for (var i = 0; i < 32; i++) 'https://${'a' * 60}.${'b' * 60}$i.example.com',
          ],
        ),
        null,
        'it declares too many origins',
      ),
      (World(), (() => null) as McpAppSurfaceFactory, 'no web view'),
    ]) {
      await pumpFrame(tester, world, factory: factory);
      expect(find.textContaining(reason), findsOneWidget, reason: reason);
      expect(find.byKey(const ValueKey('fake-surface')), findsNothing);
    }
  });

  testWidgets('a sandbox page that does not answer: given up on, not waited for again', (
    tester,
  ) async {
    final w = World();
    await pumpFrame(tester, w);
    await tester.pump(const Duration(milliseconds: 5100));
    expect(find.textContaining('the sandbox page did not answer'), findsOneWidget);
    expect(w.surface.disposed, isTrue);
    await pumpFrame(tester, World());
    expect(find.textContaining('the sandbox page did not answer'), findsOneWidget);
  });

  testWidgets('a server that is not connected: said, nothing read', (tester) async {
    final w = World(connected: false);
    await pumpFrame(tester, w);
    expect(find.textContaining('is not connected'), findsOneWidget);
    expect(w.surfaces, isEmpty);
    // Another server's news changes nothing; its own connection shows the app, no press needed.
    w.servers.value++;
    await tester.pump();
    expect(w.surfaces, isEmpty);
    w.connected = true;
    w.servers.value++;
    await tester.pump();
    await tester.pump();
    expect(find.textContaining('is not connected'), findsNothing);
    expect(w.surfaces, hasLength(1));
  });

  testWidgets('a covered "yes" never arms; uncovered, it does', (tester) async {
    var hits = 0;
    final cover = ValueNotifier(true);
    tester.view.physicalSize = const Size(390, 600) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ValueListenableBuilder(
            valueListenable: cover,
            builder: (context, covered, _) => Stack(
              children: [
                Center(
                  child: ArmedButton(label: 'Allow', onActivate: () => hits += 1),
                ),
                if (covered) const Positioned.fill(child: ColoredBox(color: Color(0x01000000))),
              ],
            ),
          ),
        ),
      ),
    );
    await settleArming(tester);
    await settleArming(tester);
    // Under the cover the press lands on the cover; the button itself never armed either.
    cover.value = false;
    await tester.pump();
    await tester.tap(find.text('Allow'));
    await tester.pump();
    expect(hits, 0);
    await settleArming(tester);
    await tester.tap(find.text('Allow'));
    await tester.pump();
    expect(hits, 1);
  });

  testWidgets(
    'the app in the background: never armed; only inactive (a frame has the focus): armed',
    (tester) async {
      var hits = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Center(
              child: ArmedButton(label: 'Allow', onActivate: () => hits += 1),
            ),
          ),
        ),
      );
      // Armed, then the app goes to the background and comes back: armed again only after it was
      // shown and still once more.
      await settleArming(tester);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump(const Duration(milliseconds: 16));
      await tester.tap(find.text('Allow'));
      await tester.pump();
      expect(hits, 0);
      await settleArming(tester);
      await tester.tap(find.text('Allow'));
      await tester.pump();
      expect(hits, 1);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    },
  );

  testWidgets('a key held down never says yes', (tester) async {
    var hits = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: ArmedButton(label: 'Allow', onActivate: () => hits += 1),
          ),
        ),
      ),
    );
    await settleArming(tester);
    final focus = Focus.of(
      tester.element(find.descendant(of: find.byType(ChatButton), matching: find.text('Allow'))),
    );
    focus.requestFocus();
    await tester.pump();
    await tester.sendKeyRepeatEvent(LogicalKeyboardKey.enter);
    await tester.pump();
    expect(hits, 0);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pump();
    expect(hits, 1);
  });

  testWidgets('the cards at 320 px: every kind, the guidelines, the server\'s text as text', (
    tester,
  ) async {
    final answers = <(String, bool, bool)>[];
    await pump(
      tester,
      AppRequestPrompt(
        requests: [
          AppRequestView(
            id: 'r1',
            appId: 'a',
            server: 'weather',
            kind: 'link',
            link: appLinkOf('https://example.com/a?b=c'),
          ),
          const AppRequestView(
            id: 'r2',
            appId: 'b',
            server: 'weather',
            kind: 'message',
            text: '**Book** [it](https://evil.example)',
          ),
          const AppRequestView(
            id: 'r3',
            appId: 'c',
            server: 'weather',
            kind: 'download',
            download: AppDownloadView(name: 'week.csv', size: 2048, source: 'embedded'),
          ),
          const AppRequestView(
            id: 'r4',
            appId: 'd',
            server: 'weather',
            kind: 'sampling',
            sampling: AppSamplingView(
              server: 'weather',
              resourceUri: 'ui://weather/x',
              messages: [AppSamplingMessage(role: 'user', text: 'Summarize', images: [])],
              systemPrompt: 'Be brief',
              maxTokens: 500,
              requestedMaxTokens: 4000,
            ),
          ),
        ],
        onAnswer: (id, accept, {always = false}) => answers.add((id, accept, always)),
      ),
    );
    expect(find.text('**Book** [it](https://evil.example)'), findsOneWidget);
    expect(find.textContaining('type not given · 2.0 KB'), findsOneWidget);
    expect(find.text('Be brief'), findsOneWidget);
    expect(find.textContaining('Up to 500 tokens (the app asked for 4'), findsOneWidget);
    await guidelines(tester);
    await settleArming(tester);
    await tester.ensureVisible(find.text('Always for this app'));
    await settleArming(tester);
    await tester.tap(find.text('Always for this app'));
    await tester.tap(find.text('Discard'));
    expect(answers, [('r4', true, true), ('r2', false, false)]);
  });

  test('the WebView page: its policy first, the shell in one sandboxed frame, the relay', () {
    final shell = buildMcpAppSandboxShell('$sandboxOrigin/sandbox/v1/abc', 'dark');
    final page = buildMcpAppHostPage(shell, '$sandboxOrigin/sandbox/v1/abc');
    expect(
      page,
      startsWith(
        '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="'
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
        'frame-src $sandboxOrigin/sandbox/v1/abc;',
      ),
    );
    expect(page, contains('sandbox="allow-scripts allow-same-origin"'));
    expect(page, contains('srcdoc="${escapeAttribute(shell)}"'));
    expect(page, contains(mcpAppHostRelay));
    // The relay posts to an exact origin only.
    expect(mcpAppHostRelay, contains("o!=='*'"));
    expect(readRelayMessage('{"loaded":true}')!.loaded, isTrue);
    final m = readRelayMessage(
      jsonEncode({
        'p': true,
        'o': sandboxOrigin,
        'd': jsonEncode({'x': 1}),
      }),
    )!.message!;
    expect(m.fromProxy, isTrue);
    expect(m.origin, sandboxOrigin);
    expect(m.data, {'x': 1});
    expect(m.activated, isFalse);
    expect(readRelayMessage('not json'), isNull);
    expect(readRelayMessage('{"p":true,"o":5,"d":"1"}'), isNull);
  });

  test('guard: what reaches the channel without the page\'s key is not the relay\'s', () {
    final relay = McpAppRelay();
    expect(relay.key, matches(RegExp(r'^[0-9a-f]{32}$')));
    expect(McpAppRelay().key, isNot(relay.key), reason: 'each surface its own');
    expect(
      relay.page('<p></p>', '$sandboxOrigin/sandbox/v1/abc'),
      contains('<script data-key="${relay.key}">$mcpAppHostRelay</script>'),
    );
    // What a frame of the page can write to the channel itself: every field but the key.
    final forged = {
      'p': true,
      'o': sandboxOrigin,
      'd': jsonEncode({'method': 'ui/request-display-mode'}),
      'u': true,
    };
    for (final k in [null, '', 'x', McpAppRelay().key]) {
      expect(relay.read(jsonEncode({...forged, 'k': ?k})), isNull, reason: '$k');
      expect(relay.read(jsonEncode({'loaded': true, 'k': ?k})), isNull, reason: '$k');
    }
    expect(relay.read(jsonEncode({...forged, 'k': relay.key}))!.message!.activated, isTrue);
    expect(relay.read(jsonEncode({'loaded': true, 'k': relay.key}))!.loaded, isTrue);
  });

  group('the WebView page\'s relay, run in Node', () {
    /// Runs [mcpAppHostRelay] with [navigator] (a JavaScript expression), delivers [events] (a
    /// JavaScript array of `message` events) and returns what it handed Dart, read.
    List<McpAppSurfaceMessage> run(String navigator, String events, {String? key}) {
      final element = key == null
          ? 'undefined'
          : '{getAttribute:function(n){return n==="data-key"?${jsonEncode(key)}:null}}';
      final code =
          'var sent=[],listeners={};'
          'var proxy={postMessage:function(){}};'
          'var frame={contentWindow:{frames:[proxy]},addEventListener:function(){}};'
          'var doc={getElementById:function(){return frame},currentScript:$element};'
          'var channel={postMessage:function(s){sent.push(s)}};'
          'new Function("navigator","DudkoMcpApp","document","addEventListener","window",'
          '${jsonEncode(mcpAppHostRelay)})($navigator,channel,doc,'
          'function(n,f){listeners[n]=f},{});'
          '$events.forEach(function(e){if(e.source==="proxy")e.source=proxy;listeners.message(e)});'
          'process.stdout.write(JSON.stringify(sent));';
      final r = Process.runSync('node', ['-e', code]);
      expect(r.exitCode, 0, reason: '${r.stderr}');
      return [
        for (final s in jsonDecode(r.stdout as String) as List)
          readRelayMessage(s as String, key: key)!.message!,
      ];
    }

    const request =
        '{source:"proxy",origin:"$sandboxOrigin",'
        'data:{jsonrpc:"2.0",id:1,method:"ui/request-display-mode",params:{mode:"fullscreen"}}}';

    test('the relay signs what it sends with the key of its script element', () {
      final relay = McpAppRelay();
      final got = run('{userActivation:{isActive:true}}', '[$request]', key: relay.key);
      expect(got.single.activated, isTrue);
    });

    test('guard: the page\'s own activation goes beside the message', () {
      final got = run('{userActivation:{isActive:true}}', '[$request]');
      expect(got.single.activated, isTrue);
      expect(got.single.fromProxy, isTrue);
      expect((got.single.data! as Map)['method'], 'ui/request-display-mode');
    });

    test('guard: no activation, or no navigator.userActivation (older WebKit): none claimed', () {
      for (final nav in [
        '{userActivation:{isActive:false}}',
        '{userActivation:{isActive:"yes"}}',
        '{}',
        'undefined',
        '{get userActivation(){throw new Error("no")}}',
      ]) {
        expect(run(nav, '[$request]').single.activated, isFalse, reason: nav);
      }
    });

    test('guard: an app\'s field of the same name is its data, never the flag', () {
      final got = run(
        '{userActivation:{isActive:false}}',
        '[{source:"proxy",origin:"$sandboxOrigin",data:{u:true,activated:true,'
            'jsonrpc:"2.0",id:2,method:"ui/request-display-mode",'
            'params:{mode:"fullscreen",u:true}}},'
            '{source:"proxy",origin:"$sandboxOrigin",data:\'{"p":true,"u":true}\'}]',
      );
      expect(got.map((m) => m.activated), [false, false]);
      expect((got[0].data! as Map)['u'], isTrue);
      expect(got[1].data, '{"p":true,"u":true}');
    });
  });
}
