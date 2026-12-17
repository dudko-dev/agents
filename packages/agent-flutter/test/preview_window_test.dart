// A page's preview in a window of its own (Linux, Windows: `SandboxedWindowSurface`,
// `preview_window.dart`) over a fake native window - what the plugin's window does is decide
// navigations, load an address and close. Every guard of that file has a test here, each
// mutation-checked: the page in the window is the device page, the one `data:` address and its
// cap, the one navigation and then only the page's own frames, nothing heard from or posted to the
// window, the window closed with the frame / a new page / the surface, one at a time.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/web_targets.dart';

class FakeWindow implements McpAppNativeWindow {
  FakeWindow(this.title);
  final String title;
  final steps = <String>[];
  bool Function(String url)? decide;
  final _closed = Completer<void>();
  bool closedByHost = false;

  @override
  Future<void> addStartScript(String javaScript) async => steps.add('script');

  @override
  Future<void> setNavigationDecider(bool Function(String url) decide) async {
    steps.add('decider');
    this.decide = decide;
  }

  @override
  void onMessage(void Function(String name, Object? data, String origin) handler) =>
      steps.add('listen');

  @override
  Future<void> post(String name, Object? data, {required String targetOrigin}) async =>
      steps.add('post');

  @override
  Future<void> launch(String url) async {
    steps.add('launch');
    launched = url;
    // The plugin asks the decider about the launch itself.
    if (decide?.call(url) != true) steps.add('refused');
  }

  String? launched;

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
}

const page = '<!doctype html><title>Site</title><p>Hello <b>world</b> “ünïcode”</p>';

/// The page a `data:` address of [previewWindowUrl] carries.
String pageOf(String url) {
  expect(url.startsWith(previewWindowUrlPrefix), isTrue);
  return utf8.decode(base64Decode(url.substring(previewWindowUrlPrefix.length)));
}

void main() {
  late List<FakeWindow> windows;
  Future<McpAppNativeWindow> open({required String title}) async {
    final w = FakeWindow(title);
    windows.add(w);
    return w;
  }

  setUp(() => windows = []);

  group('guards of the preview window', () {
    test('guard: the window shows exactly the device page - its policy first', () {
      for (final scripts in [false, true]) {
        final url = previewWindowUrl(page, scripts: scripts)!;
        final shown = pageOf(url);
        expect(shown, buildSandboxedHostPage(page, scripts: scripts));
        expect(
          shown.startsWith(
            '<!doctype html><html><head>${cspMetaTag(sandboxedHostPolicy(scripts))}',
          ),
          isTrue,
        );
        // The untrusted document is only ever inside the shell's frames, escaped.
        expect(shown.contains('<p>Hello'), isFalse);
        expect(
          shown.contains(sandboxTokens(scripts).isEmpty ? 'sandbox=""' : 'allow-scripts'),
          isTrue,
        );
        expect(shown.contains('allow-same-origin'), isFalse);
      }
    });

    test('guard: the address is one data:text/html address, and none above the cap', () {
      final url = previewWindowUrl(page)!;
      expect(url, startsWith('data:text/html;charset=utf-8;base64,'));
      expect(
        RegExp(r'^[A-Za-z0-9+/=]+$').hasMatch(url.substring(previewWindowUrlPrefix.length)),
        isTrue,
      );
      // The cap is on the address's real length, at the edge.
      final room = previewWindowMaxUrlChars - previewWindowUrl('')!.length;
      final fits = 'a' * (room ~/ 4 * 3);
      final fitting = previewWindowUrl(fits);
      expect(fitting, isNotNull);
      expect(fitting!.length, lessThanOrEqualTo(previewWindowMaxUrlChars));
      expect(previewWindowUrl('${fits}aaaa'), isNull);
      // Escaping counts: a page of markup grows in the shell's two `srcdoc`s.
      expect(previewWindowUrl('<' * (previewWindowMaxUrlChars ~/ 10)), isNull);
    });

    test('guard: the window goes to its address once, then only to its own frames', () {
      final url = previewWindowUrl(page)!;
      final gate = PreviewWindowGate(url);
      expect(gate.allow('about:srcdoc'), isFalse, reason: 'nothing before the page itself');
      expect(gate.allow('https://example.com/'), isFalse);
      expect(gate.allow(url), isTrue);
      expect(gate.allow(url), isFalse, reason: 'a reload');
      expect(gate.allow('about:srcdoc'), isTrue);
      expect(gate.allow('about:blank'), isTrue);
      for (final to in [
        'https://example.com/',
        'http://127.0.0.1/',
        'file:///etc/passwd',
        previewWindowUrl('<p>other</p>')!,
        'javascript:alert(1)',
        'about:srcdoc#x',
        'about:blank?x',
      ]) {
        expect(gate.allow(to), isFalse, reason: to);
      }
    });

    test('guard: nothing opens before a press; the decider is set before the one launch', () async {
      final s = SandboxedWindowSurface(open)..title = 'index.html';
      await s.load(page);
      expect(windows, isEmpty);
      expect(s.state, PreviewWindowState.ready);
      await s.open();
      final w = windows.single;
      expect(w.title, 'index.html');
      expect(w.steps, ['decider', 'launch']);
      expect(w.launched, previewWindowUrl(page));
      expect(s.state, PreviewWindowState.open);
      s.dispose();
    });

    test('guard: nothing heard from the window and nothing posted to it', () async {
      final s = SandboxedWindowSurface(open);
      await s.load(page, scripts: true);
      await s.open();
      final w = windows.single;
      expect(w.steps.where((x) => x == 'listen' || x == 'script' || x == 'post'), isEmpty);
      s.dispose();
    });

    test('guard: a page too large for an address opens no window', () async {
      final s = SandboxedWindowSurface(open);
      await s.load('<' * previewWindowMaxUrlChars);
      expect(s.state, PreviewWindowState.tooLarge);
      await s.open();
      expect(windows, isEmpty);
      s.dispose();
    });

    test('guard: closed with the surface; disposed while opening: closed', () async {
      final s = SandboxedWindowSurface(open);
      await s.load(page);
      await s.open();
      s.dispose();
      expect(windows.single.closedByHost, isTrue);

      final slow = Completer<McpAppNativeWindow>();
      final slowSurface = SandboxedWindowSurface(({required title}) => slow.future);
      await slowSurface.load(page);
      final opening = slowSurface.open();
      expect(slowSurface.state, PreviewWindowState.opening);
      slowSurface.dispose();
      final w = FakeWindow('');
      slow.complete(w);
      await opening;
      expect(w.closedByHost, isTrue);
      expect(w.steps, isEmpty, reason: 'nothing launched');
    });

    test('guard: a new page closes the window of the old one; one window at a time', () async {
      final s = SandboxedWindowSurface(open);
      await s.load(page);
      await s.open();
      await s.load('<p>changed</p>');
      expect(windows.single.closedByHost, isTrue);
      expect(s.state, PreviewWindowState.ready);
      await s.open();
      await s.open();
      expect(windows, hasLength(3));
      expect(windows[1].closedByHost, isTrue);
      expect(windows[2].closedByHost, isFalse);
      expect(pageOf(windows[2].launched!), buildSandboxedHostPage('<p>changed</p>'));
      s.dispose();
    });

    test('guard: the person closes the window - it may be opened again', () async {
      final s = SandboxedWindowSurface(open);
      await s.load(page);
      await s.open();
      windows.single.personCloses();
      await Future<void>.delayed(Duration.zero);
      expect(s.state, PreviewWindowState.ready);
      s.dispose();
    });

    test('guard: no web view runtime: no window, the source said so', () async {
      final s = SandboxedWindowSurface(({required title}) async => throw StateError('none'));
      await s.load(page);
      await s.open();
      expect(s.state, PreviewWindowState.failed);
      s.dispose();
    });

    test('guard: a launch that fails closes its window', () async {
      final w = _ThrowingWindow();
      final s = SandboxedWindowSurface(({required title}) async => w);
      await s.load(page);
      await s.open();
      expect(w.closedByHost, isTrue);
      expect(s.state, PreviewWindowState.failed);
      s.dispose();
    });

    test('guard: WebView2 keeps a preview\'s data in a folder of its own', () {
      expect(previewWindowDataFolder, isNot('mcp-apps-webview2'));
      final io = File('lib/src/files/sandboxed_surface_io.dart').readAsStringSync();
      expect(io, contains('openPluginWindow(title: title, dataFolder: previewWindowDataFolder)'));
    });

    test('guard: Linux and Windows get the window, other platforms do not', () {
      final s = createSandboxedFrameSurface();
      if (Platform.isLinux || Platform.isWindows) {
        expect(s, isA<SandboxedWindowSurface>());
      } else {
        expect(s, isNot(isA<SandboxedWindowSurface>()));
      }
      s?.dispose();
    });
  });

  group('the frame on Linux and Windows', () {
    Future<void> pump(WidgetTester tester, Widget child) async {
      tester.view.physicalSize = const Size(390, 844) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: SingleChildScrollView(child: child)),
        ),
      );
      await tester.pump();
    }

    SandboxedFrame frame(String html) => SandboxedFrame(
      html: html,
      title: 'index.html',
      surfaceFactory: () => SandboxedWindowSurface(open),
    );

    testWidgets('a button opens the page in its window; the source stays in the chat', (
      tester,
    ) async {
      await pump(tester, frame(page));
      expect(find.text('Open index.html'), findsOneWidget);
      expect(find.textContaining('<p>Hello', findRichText: true), findsOneWidget);
      expect(windows, isEmpty);
      await tester.tap(find.text('Open index.html'));
      await tester.pump();
      expect(windows.single.launched, previewWindowUrl(page));
      expect(find.text('It runs in a window of its own.'), findsOneWidget);
      await expectLater(tester, meetsGuideline(textContrastGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      await expectLater(tester, meetsGuideline(webTapTargetGuideline));
    });

    testWidgets('guard: the page changes - its window is closed', (tester) async {
      await pump(tester, frame(page));
      await tester.tap(find.text('Open index.html'));
      await tester.pump();
      await pump(tester, frame('<p>changed</p>'));
      expect(windows.single.closedByHost, isTrue);
      expect(find.text('It runs in a window of its own.'), findsNothing);
    });

    testWidgets('guard: the frame gone, its window is closed', (tester) async {
      await pump(tester, frame(page));
      await tester.tap(find.text('Open index.html'));
      await tester.pump();
      await tester.pumpWidget(const SizedBox());
      expect(windows.single.closedByHost, isTrue);
    });

    testWidgets('too large for a window: its source, said so, no button', (tester) async {
      await pump(tester, frame('<' * previewWindowMaxUrlChars));
      expect(find.text('Open index.html'), findsNothing);
      expect(find.textContaining('too large to preview'), findsOneWidget);
    });
  });
}

class _ThrowingWindow extends FakeWindow {
  _ThrowingWindow() : super('');
  @override
  Future<void> launch(String url) async => throw StateError('gone');
}
