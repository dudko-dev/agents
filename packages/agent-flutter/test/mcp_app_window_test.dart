// An MCP App in a window of its own (Linux, Windows: `McpAppWindowSurface`, `mcp_app_window.dart`)
// over a fake native window - what the plugin's window does is load an address, run the start
// script, carry the bridge's messages and close. Every guard of that file has a test here, each
// mutation-checked: the address, the one navigation, the bridge's channel and origin, the posts'
// exact origins, the start script acting only in the top frame at that address (run by Node), the
// relay never posting to `*` (run by Node), the window closed with the frame and the app stopped
// when the person closes it.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'mcp_app_frame_test.dart'
    show World, now, pageOrigin, pumpFrame, sandboxOrigin, settleArming;

const _url = '$pageOrigin$mcpAppWindowPath';

class FakeWindow implements McpAppNativeWindow {
  FakeWindow(this.title);
  final String title;
  final steps = <String>[];
  final scripts = <String>[];
  final posts = <({String name, Object? data, String target})>[];
  bool Function(String url)? decide;
  void Function(String name, Object? data, String origin)? handler;
  final _closed = Completer<void>();
  bool closedByHost = false;

  @override
  Future<void> addStartScript(String javaScript) async {
    steps.add('script');
    scripts.add(javaScript);
  }

  @override
  Future<void> setNavigationDecider(bool Function(String url) decide) async {
    steps.add('decider');
    this.decide = decide;
  }

  @override
  void onMessage(void Function(String name, Object? data, String origin) handler) {
    steps.add('listen');
    this.handler = handler;
  }

  @override
  Future<void> post(String name, Object? data, {required String targetOrigin}) async =>
      posts.add((name: name, data: jsonDecode(jsonEncode(data)), target: targetOrigin));

  @override
  Future<void> launch(String url) async {
    steps.add('launch $url');
    // The plugin asks the decider about the launch itself.
    if (decide?.call(url) != true) steps.add('refused $url');
  }

  @override
  Future<void> get closed => _closed.future;

  @override
  Future<void> close() async {
    closedByHost = true;
    if (!_closed.isCompleted) _closed.complete();
  }

  /// The person closes the window.
  void personCloses() {
    if (!_closed.isCompleted) _closed.complete();
  }

  /// The relay says [value] (as the page's `desktopWebview.postMessage('mcpApp', json)`).
  void say(Object? value, {String name = mcpAppWindowChannel, String origin = pageOrigin}) =>
      handler!(name, jsonEncode(value), origin);

  /// A message reached the page: from the proxy's window or not, its origin, its data.
  void relay(Object? data, {bool fromProxy = true, String origin = sandboxOrigin}) =>
      say({'p': fromProxy, 'o': origin, 'd': jsonEncode(data)});

  /// What reached the proxy (through the page's relay), with the origin it was posted to.
  List<({Map<String, Object?> message, String origin})> get toProxy => [
    for (final p in posts)
      if (p.name == mcpAppWindowChannel && p.target == pageOrigin && p.data is Map)
        (
          message: ((p.data! as Map)['m'] as Map).cast<String, Object?>(),
          origin: (p.data! as Map)['o'] as String,
        ),
  ];

  Map<String, Object?>? answerTo(Object id) {
    for (final p in toProxy) {
      final m = p.message;
      if (m['id'] == id && (m.containsKey('result') || m.containsKey('error'))) return m;
    }
    return null;
  }
}

/// Runs [script] in Node with [globals] (JSON-able stubs are built inside [setup]) and returns
/// what [result] evaluates to.
Map<String, Object?> _node(String setup, String script, String result) {
  final code =
      '$setup\n'
      'new Function("window","document","location","addEventListener","setTimeout",'
      '${jsonEncode(script)})(window,document,location,addEventListener,setTimeout);\n'
      'setTimeout(function(){process.stdout.write(JSON.stringify($result))},5);';
  final r = Process.runSync('node', ['-e', code]);
  expect(r.exitCode, 0, reason: '${r.stderr}');
  return (jsonDecode(r.stdout as String) as Map).cast<String, Object?>();
}

void main() {
  late List<FakeWindow> windows;
  Future<McpAppNativeWindow> open({required String title}) async {
    final w = FakeWindow(title);
    windows.add(w);
    return w;
  }

  setUp(() {
    windows = [];
    now = 0;
    appPromptClock = () => now;
    resetSilentMcpAppSandboxes();
  });

  group('guard: the address', () {
    test('https or loopback http, an origin exactly', () {
      expect(
        mcpAppWindowUrl('https://agent.example.com'),
        'https://agent.example.com/mcp-app-window',
      );
      expect(mcpAppWindowUrl('https://agent.example.com:8443'), isNotNull);
      expect(mcpAppWindowUrl('http://127.0.0.1:4173'), 'http://127.0.0.1:4173/mcp-app-window');
      expect(mcpAppWindowUrl('http://localhost'), isNotNull);
      for (final bad in [
        null,
        '',
        'null',
        'http://agent.example.com',
        'http://10.0.0.1:80',
        'https://agent.example.com/',
        'https://agent.example.com/app',
        'https://user@agent.example.com',
        'https://Agent.example.com',
        'file://',
        'javascript:alert(1)',
        'https://agent.example.com?x',
      ]) {
        expect(mcpAppWindowUrl(bad), isNull, reason: '$bad');
      }
    });
  });

  group('guard: the gate', () {
    const proxy = '$sandboxOrigin/sandbox/v1/abc';

    test('the window goes to its address once, never anywhere else', () {
      final g = McpAppWindowGate(url: _url, origin: pageOrigin, proxyUrl: proxy);
      expect(g.allow('$pageOrigin/elsewhere'), isFalse);
      expect(g.allow('https://evil.example/mcp-app-window'), isFalse);
      // Before the page, not even its frames' loads.
      expect(g.allow('about:srcdoc'), isFalse);
      expect(g.allow(proxy), isFalse);
      expect(g.allow(_url), isTrue);
      // A reload, or the same address again: refused once loaded.
      expect(g.allow(_url), isFalse);
      expect(g.allow('$pageOrigin/elsewhere'), isFalse);
    });

    test('after it, only what the page\'s frames load: the shell and the sandbox page', () {
      final g = McpAppWindowGate(url: _url, origin: pageOrigin, proxyUrl: proxy);
      expect(g.allow(_url), isTrue);
      expect(g.allow('about:srcdoc'), isTrue);
      expect(g.allow('about:blank'), isTrue);
      expect(g.allow(proxy), isTrue);
      expect(g.allow('$proxy?scheme=dark'), isTrue);
      for (final bad in [
        '$sandboxOrigin/sandbox/v1/abcd',
        '$sandboxOrigin/sandbox/v1/ab',
        '$sandboxOrigin/sandbox/v1/abc/x',
        '$sandboxOrigin/sandbox/v1/abc#x',
        '$sandboxOrigin/',
        'https://evil.example/sandbox/v1/abc?scheme=dark',
        'about:srcdoc?x',
        'about:blank#x',
        'javascript:alert(1)',
        'data:text/html,x',
        '$pageOrigin/elsewhere',
        _url,
      ]) {
        expect(g.allow(bad), isFalse, reason: bad);
      }
    });

    test('the relay is heard on its channel and from the page origin only', () {
      final g = McpAppWindowGate(url: _url, origin: pageOrigin, proxyUrl: proxy);
      expect(g.accepts(mcpAppWindowChannel, pageOrigin), isTrue);
      expect(g.accepts('other', pageOrigin), isFalse);
      expect(g.accepts(mcpAppWindowChannel, sandboxOrigin), isFalse);
      expect(g.accepts(mcpAppWindowChannel, 'null'), isFalse);
    });
  });

  group('guard: the page and its scripts', () {
    final shell = buildMcpAppSandboxShell('$sandboxOrigin/sandbox/v1/abc', 'dark');
    final page = buildMcpAppWindowPage(shell, '$sandboxOrigin/sandbox/v1/abc', 'App <x>');

    test('the WebView\'s page: its policy first, the shell in one sandboxed frame', () {
      expect(
        page,
        startsWith(
          '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="'
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
          'frame-src $sandboxOrigin/sandbox/v1/abc;',
        ),
      );
      expect(
        mcpAppHostPageCsp('$sandboxOrigin/sandbox/v1/abc'),
        contains("child-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'"),
      );
      expect(page, contains('sandbox="allow-scripts allow-same-origin"'));
      expect(page, contains('srcdoc="${escapeAttribute(shell)}"'));
      expect(page, contains('<title>App &lt;x&gt;</title>'));
      expect(page, contains(mcpAppWindowRelay));
      // The same page as the WebView's, but the relay.
      expect(
        page.replaceFirst('<title>App &lt;x&gt;</title>', '').replaceFirst(mcpAppWindowRelay, ''),
        buildMcpAppHostPage(
          shell,
          '$sandboxOrigin/sandbox/v1/abc',
        ).replaceFirst(mcpAppHostRelay, ''),
      );
    });

    const setup = '''
var written = null, opened = 0;
var document = {open: function(){opened++}, write: function(s){written = s}, close: function(){}};
function addEventListener(){}
''';

    test('the start script: the top frame at the address only, and nothing of it parsed', () {
      final script = mcpAppWindowStartScript(_url, page);
      final top = _node(
        '$setup var window = {}; window.top = window; var location = {href: ${jsonEncode(_url)}};',
        script,
        '{written: written, opened: opened}',
      );
      expect(top['written'], page);
      expect(top['opened'], 1);
      // `document.open()` runs the script again in the same window (WebKitGTK): once only.
      final reentered = _node(
        'var written = null, opened = 0, writes = 0, again = null;'
            ' var document = {open: function(){opened++; if (opened < 4 && again) again()},'
            ' write: function(s){written = s; writes++}, close: function(){}};'
            ' function addEventListener(){}'
            ' var window = {}; window.top = window; var location = {href: ${jsonEncode(_url)}};'
            ' again = function(){ $script };',
        script,
        '{written: written, opened: opened, writes: writes}',
      );
      expect(reentered, {'written': page, 'opened': 1, 'writes': 1});
      final frame = _node(
        '$setup var window = {top: {}}; var location = {href: ${jsonEncode(_url)}};',
        script,
        '{written: written, opened: opened}',
      );
      expect(frame['written'], isNull, reason: 'a frame is never replaced');
      expect(frame['opened'], 0);
      for (final href in [
        '$pageOrigin/',
        '$_url?x',
        '$_url#a',
        'https://evil.example/mcp-app-window',
      ]) {
        final other = _node(
          '$setup var window = {}; window.top = window; var location = {href: ${jsonEncode(href)}};',
          script,
          '{written: written}',
        );
        expect(other['written'], isNull, reason: href);
      }
      // A cross-origin top that throws on reading: nothing.
      final throwing = _node(
        '$setup var window = {}; Object.defineProperty(window, "top", {get: function(){throw 1}});'
            ' var location = {href: ${jsonEncode(_url)}};',
        script,
        '{written: written}',
      );
      expect(throwing['written'], isNull);
    });

    test('the relay: to the proxy at an exact origin only, everything else to Dart as data', () {
      const relaySetup = '''
var sent = [], toProxy = [], listeners = {}, bridge = {};
var proxy = {postMessage: function(m, o){toProxy.push([m, o])}};
var frame = {contentWindow: {frames: [proxy]}, addEventListener: function(n, f){listeners['frame-' + n] = f}};
var document = {getElementById: function(){return frame}, activeElement: null};
var window = {desktopWebview: {postMessage: function(n, d){sent.push([n, d])},
  addEventListener: function(n, f){bridge[n] = f}}};
var location = {};
function addEventListener(n, f){listeners[n] = f}
''';
      final r = _node(
        relaySetup,
        mcpAppWindowRelay,
        '(function(){'
        'bridge.mcpApp({m: {a: 1}, o: "*"});'
        'bridge.mcpApp({m: {a: 2}, o: 5});'
        'bridge.mcpApp({m: {a: 3}, o: "$sandboxOrigin"});'
        'listeners.message({source: proxy, origin: "$sandboxOrigin", data: {b: 1}});'
        'listeners.message({source: {}, origin: "https://evil.example", data: {b: 2}});'
        'listeners["frame-load"]();'
        'return {toProxy: toProxy, sent: sent};'
        '})()',
      );
      expect(r['toProxy'], [
        [
          {'a': 3},
          sandboxOrigin,
        ],
      ]);
      final sent = [
        for (final s in r['sent']! as List)
          if ((s as List)[0] == mcpAppWindowChannel) readWindowRelayMessage(s[1]),
      ];
      expect(sent, hasLength(3));
      expect(sent[0]!.message!.fromProxy, isTrue);
      expect(sent[0]!.message!.data, {'b': 1});
      expect(sent[1]!.message!.fromProxy, isFalse);
      expect(sent[1]!.message!.origin, 'https://evil.example');
      expect(sent[2]!.loaded, isTrue);
      expect(readWindowRelayMessage('{"pressed":true}')!.pressed, isTrue);
      expect(readWindowRelayMessage(5), isNull);
      expect(readWindowRelayMessage('nope'), isNull);
    });
  });

  group('the surface', () {
    Future<(McpAppWindowSurface, FakeWindow)> loaded({String? origin = pageOrigin}) async {
      final s = McpAppWindowSurface(open)..title = 'App from the server “weather”';
      await s.load(shell: '<shell>', proxyUrl: '$sandboxOrigin/sandbox/v1/abc', pageOrigin: origin);
      return (s, windows.last);
    }

    test('guard: the decider and the start script are in place before the one launch', () async {
      final (s, w) = await loaded();
      addTearDown(s.dispose);
      expect(w.title, 'App from the server “weather”');
      expect(w.steps, ['listen', 'decider', 'script', 'launch $_url']);
      expect(w.scripts.single, contains(jsonEncode(_url)));
      // Loaded: nothing else, not even the same address again.
      expect(w.decide!(_url), isFalse);
      expect(w.decide!('https://evil.example/'), isFalse);
    });

    test('guard: a page origin that is not one opens no window', () async {
      for (final origin in [null, 'http://agent.example.com', 'https://agent.example.com/x']) {
        final s = McpAppWindowSurface(open);
        await s.load(
          shell: '<shell>',
          proxyUrl: '$sandboxOrigin/sandbox/v1/abc',
          pageOrigin: origin,
        );
        expect(await s.ended, McpAppWindowEnd.failed);
        s.dispose();
      }
      expect(windows, isEmpty);
    });

    test('guard: the relay heard on its channel from the page origin only', () async {
      final (s, w) = await loaded();
      addTearDown(s.dispose);
      final got = <McpAppSurfaceMessage>[];
      var loads = 0, presses = 0;
      s.messages.listen(got.add);
      s.loaded.listen((_) => loads++);
      s.pressed.listen((_) => presses++);
      w.relay({'x': 1});
      w.relay({'x': 2}, fromProxy: false, origin: 'https://evil.example');
      w.say({'loaded': true});
      w.say({'pressed': true});
      // Another channel, another origin (the window sent elsewhere), not the relay's shape.
      w.say({'p': true, 'o': sandboxOrigin, 'd': '{"x":3}'}, name: 'other');
      w.say({'p': true, 'o': sandboxOrigin, 'd': '{"x":4}'}, origin: 'https://evil.example');
      w.say({'loaded': true}, origin: sandboxOrigin);
      w.handler!(mcpAppWindowChannel, {'p': true}, pageOrigin);
      await pumpEventQueue();
      expect(
        [for (final m in got) m.data],
        [
          {'x': 1},
          {'x': 2},
        ],
      );
      expect(got[0].fromProxy, isTrue);
      expect(got[1].fromProxy, isFalse);
      expect(loads, 1);
      expect(presses, 1);
    });

    test('guard: posts reach the proxy at an exact origin, the page only on its origin', () async {
      final (s, w) = await loaded();
      addTearDown(s.dispose);
      s.post({'jsonrpc': '2.0', 'method': 'x'}, '*');
      s.post({'jsonrpc': '2.0', 'method': 'y'}, sandboxOrigin);
      await pumpEventQueue();
      expect(w.posts, hasLength(1));
      expect(w.posts.single.target, pageOrigin);
      expect(w.posts.single.data, {
        'm': {'jsonrpc': '2.0', 'method': 'y'},
        'o': sandboxOrigin,
      });
    });

    test('guard: closed with the surface; the person closing it ends the app', () async {
      final (s, w) = await loaded();
      w.personCloses();
      expect(await s.ended, McpAppWindowEnd.closed);
      s.dispose();
      final (s2, w2) = await loaded();
      s2.dispose();
      expect(w2.closedByHost, isTrue);
    });

    test('guard: disposed while the window opens: the window is closed', () async {
      final gate = Completer<void>();
      late FakeWindow w;
      final s = McpAppWindowSurface(({required String title}) async {
        await gate.future;
        return w = FakeWindow(title);
      });
      final loading = s.load(
        shell: '<shell>',
        proxyUrl: '$sandboxOrigin/sandbox/v1/abc',
        pageOrigin: pageOrigin,
      );
      s.dispose();
      gate.complete();
      await loading;
      expect(w.closedByHost, isTrue);
      expect(w.steps.where((x) => x.startsWith('launch')), isEmpty);
    });

    test('a window that cannot be opened (no web engine): failed', () async {
      final s = McpAppWindowSurface(({required String title}) async => throw StateError('none'));
      await s.load(
        shell: '<shell>',
        proxyUrl: '$sandboxOrigin/sandbox/v1/abc',
        pageOrigin: pageOrigin,
      );
      expect(await s.ended, McpAppWindowEnd.failed);
      s.dispose();
    });
  });

  group('the frame', () {
    McpAppSurface? factory() => McpAppWindowSurface(open);

    Future<FakeWindow> started(WidgetTester tester, World w) async {
      await pumpFrame(tester, w, factory: factory);
      await tester.pump();
      return windows.last;
    }

    Future<void> ready(WidgetTester tester, FakeWindow win) async {
      win.relay({'jsonrpc': '2.0', 'method': mcpAppSandboxProxyReady});
      await tester.pump();
      await tester.pump();
    }

    testWidgets('says the app is in its own window; the handshake through the relay', (
      tester,
    ) async {
      final w = World();
      final win = await started(tester, w);
      expect(win.title, 'App from the server “weather”');
      expect(find.text('It runs in a window of its own.'), findsOneWidget);
      expect(find.byKey(const ValueKey('fake-surface')), findsNothing);
      // Not the proxy's window, or another origin: nothing handed over.
      win.relay({'jsonrpc': '2.0', 'method': mcpAppSandboxProxyReady}, fromProxy: false);
      win.relay({
        'jsonrpc': '2.0',
        'method': mcpAppSandboxProxyReady,
      }, origin: 'https://evil.example');
      await tester.pump();
      expect(win.toProxy, isEmpty);
      await ready(tester, win);
      expect(win.toProxy.single.message['method'], mcpAppSandboxResourceReady);
      expect(win.toProxy.single.origin, sandboxOrigin);
      expect(find.textContaining('sandboxed on its own origin'), findsOneWidget);
    });

    testWidgets('guard: no full screen for a window', (tester) async {
      final w = World();
      final win = await started(tester, w);
      await ready(tester, win);
      win.relay({
        'jsonrpc': '2.0',
        'id': 1,
        'method': 'ui/initialize',
        'params': {
          'appCapabilities': {
            'availableDisplayModes': ['inline', 'fullscreen'],
          },
        },
      });
      win.relay({'jsonrpc': '2.0', 'method': 'ui/notifications/initialized'});
      await tester.pump();
      await tester.pump();
      final ctx = (win.answerTo(1)!['result']! as Map)['hostContext']! as Map;
      expect(ctx['availableDisplayModes'], ['inline']);
      // A press inside the app, then a request: still inline.
      win.say({'pressed': true});
      await tester.pump();
      win.relay({
        'jsonrpc': '2.0',
        'id': 2,
        'method': 'ui/request-display-mode',
        'params': {'mode': 'fullscreen'},
      });
      await tester.pump();
      await tester.pump();
      expect((win.answerTo(2)!['result']! as Map)['mode'], 'inline');
      expect(find.text('Exit full screen'), findsNothing);
    });

    testWidgets('guard: the person closes the window: the app stops, Reload opens it again', (
      tester,
    ) async {
      final w = World();
      final win = await started(tester, w);
      await ready(tester, win);
      win.personCloses();
      await tester.pump();
      await tester.pump();
      expect(find.text('Its window was closed. Reload to open it again.'), findsOneWidget);
      // The stopped app is not answered any more.
      final before = win.posts.length;
      win.handler!(
        mcpAppWindowChannel,
        jsonEncode({
          'p': true,
          'o': sandboxOrigin,
          'd': jsonEncode({'jsonrpc': '2.0', 'id': 7, 'method': 'ping'}),
        }),
        pageOrigin,
      );
      await tester.pump();
      expect(win.posts.length, before);
      await tester.tap(find.byTooltip('Reload the app'));
      await tester.pump();
      await tester.pump();
      await tester.pump();
      expect(windows, hasLength(2));
      expect(find.text('It runs in a window of its own.'), findsOneWidget);
    });

    testWidgets('guard: the frame gone, its window is closed', (tester) async {
      final w = World();
      final win = await started(tester, w);
      await tester.pumpWidget(const SizedBox());
      await tester.pump();
      expect(win.closedByHost, isTrue);
    });

    testWidgets('a window that cannot be opened: said, the app does not run', (tester) async {
      final w = World();
      await pumpFrame(
        tester,
        w,
        factory: () =>
            McpAppWindowSurface(({required String title}) async => throw StateError('x')),
      );
      await tester.pump();
      await tester.pump();
      expect(find.textContaining('no web view to run it in'), findsOneWidget);
    });

    testWidgets('a "yes" in the chat is still armed', (tester) async {
      final w = World();
      final win = await started(tester, w);
      await ready(tester, win);
      win.relay({
        'jsonrpc': '2.0',
        'id': 1,
        'method': 'ui/initialize',
        'params': <String, Object?>{},
      });
      win.relay({'jsonrpc': '2.0', 'method': 'ui/notifications/initialized'});
      await tester.pump();
      win.relay({
        'jsonrpc': '2.0',
        'id': 3,
        'method': 'ui/open-link',
        'params': {'url': 'https://example.com/a'},
      });
      await tester.pump();
      await tester.pump();
      expect(find.text('Open'), findsOneWidget);
      // At once: the press does nothing.
      await tester.tap(find.text('Open'));
      await tester.pump();
      expect(w.opened, isEmpty);
      await settleArming(tester);
      await tester.tap(find.text('Open'));
      await tester.pump();
      expect(w.opened, [Uri.parse('https://example.com/a')]);
    });
  });
}
