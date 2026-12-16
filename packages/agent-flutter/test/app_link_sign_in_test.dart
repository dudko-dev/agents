// A phone's MCP sign-in that comes back to an https APP LINK (an Android App Link, an iOS
// Universal Link): flutter_web_auth_2 is told the link's exact host and path, a system too old to
// catch an https callback is refused before anything opens, and only an answer on exactly that
// host, port and path is read - against the test authorization server, the "browser" a stand-in
// that plays the person. A security boundary: each `guard:` is mutation-checked.

import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/mcp_servers.dart';

const _link = 'https://app.example/app/oauth-native';

void main() {
  // The binding mocks the plugin's channel below; real HTTP stays on for the test servers.
  TestWidgetsFlutterBinding.ensureInitialized();
  HttpOverrides.global = null;
  group('the system sheet\'s options', () {
    test('guard: an https redirect is caught on its exact host and path', () {
      final o = mcpWebAuthOptionsFor(_link);
      expect(o.httpsHost, 'app.example');
      expect(o.httpsPath, '/app/oauth-native');
    });

    test('a custom scheme needs none', () {
      final o = mcpWebAuthOptionsFor('dudkoagent://oauth');
      expect(o.httpsHost, isNull);
      expect(o.httpsPath, isNull);
    });

    test('guard: an https redirect with more than a host and a path is refused', () {
      for (final r in [
        '$_link?x=1',
        '$_link#x',
        'https://u@app.example/app/oauth-native',
        'https://app.example',
      ]) {
        expect(() => mcpWebAuthOptionsFor(r), throwsArgumentError, reason: r);
      }
    });
  });

  group('guard: an https callback only where the system catches it', () {
    test('iOS from 17.4, macOS from 14.4', () {
      const ios = TargetPlatform.iOS;
      const mac = TargetPlatform.macOS;
      expect(mcpHttpsCallbackProblem(ios, 'Version 17.4 (Build 21E213)'), isNull);
      expect(mcpHttpsCallbackProblem(ios, 'Version 17.4.1 (Build 21E236)'), isNull);
      expect(mcpHttpsCallbackProblem(ios, 'Version 18.0 (Build 22A3354)'), isNull);
      expect(mcpHttpsCallbackProblem(ios, 'Version 26.1 (Build 23B85)'), isNull);
      expect(mcpHttpsCallbackProblem(ios, 'Version 17.3.1 (Build 21D61)'), contains('iOS 17.4'));
      expect(mcpHttpsCallbackProblem(ios, 'Version 16.4 (Build 20E247)'), contains('iOS 17.4'));
      expect(mcpHttpsCallbackProblem(ios, 'Version 16.7 (Build 20H19)'), contains('iOS 17.4'));
      expect(mcpHttpsCallbackProblem(mac, 'Version 14.4 (Build 23E214)'), isNull);
      expect(mcpHttpsCallbackProblem(mac, 'Version 15.0 (Build 24A335)'), isNull);
      expect(mcpHttpsCallbackProblem(mac, 'Version 14.3.1 (Build 23D60)'), contains('macOS 14.4'));
      expect(mcpHttpsCallbackProblem(mac, 'Version 13.6 (Build 22G120)'), contains('macOS 14.4'));
    });

    test(
      'Android (App Links) and the rest are not judged; an unreadable version is not refused',
      () {
        for (final p in [TargetPlatform.android, TargetPlatform.linux, TargetPlatform.windows]) {
          expect(mcpHttpsCallbackProblem(p, 'Version 1.0'), isNull);
        }
        expect(mcpHttpsCallbackProblem(TargetPlatform.iOS, ''), isNull);
      },
    );

    test('the default browser refuses before anything opens', () async {
      final browser = flutterWebAuthBrowserFor(
        _link,
        platform: TargetPlatform.iOS,
        osVersion: () => 'Version 17.2 (Build 21C62)',
      );
      await expectLater(
        browser(Uri.parse('https://as.example/authorize'), 'https'),
        throwsA(isA<UnsupportedError>()),
      );
    });

    test('McpServers takes the default browser for its own redirect', () {
      final m = McpServers(vault: MemoryVaultForTests(), redirectUrl: _link);
      addTearDown(m.dispose);
      expect(m.callbackUrlScheme, 'https');
      expect(m.loopbackSignIn, isFalse);
    });
  });

  group('guard: the answer is read only on the app link itself', () {
    late LocalMcp mcp;
    setUpAll(() async => mcp = await LocalMcp.start({'requireAuth': true}));
    tearDownAll(() => mcp.close());

    test('exactly the link: connected, the link registered', () async {
      final m = McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: _link,
        browser: (url, scheme) async {
          expect(scheme, 'https');
          expect(url.queryParameters['redirect_uri'], _link);
          return '$_link?code=c-1&state=${url.queryParameters['state']}';
        },
      );
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'crm', url: mcp.url, auth: McpAuthKind.oauth));
      await m.signIn('crm');
      expect(m.server('crm')!.status, McpServerStatus.connected, reason: m.server('crm')!.error);
    });

    test('the default browser: flutter_web_auth_2 told the link\'s host and path', () async {
      const channel = MethodChannel('flutter_web_auth_2');
      final calls = <Map<Object?, Object?>>[];
      final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (call) async {
        final args = call.arguments as Map<Object?, Object?>;
        calls.add(args);
        final url = Uri.parse(args['url']! as String);
        return '$_link?code=c-3&state=${url.queryParameters['state']}';
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final m = McpServers(vault: MemoryVaultForTests(), redirectUrl: _link);
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'crm', url: mcp.url, auth: McpAuthKind.oauth));
      await m.signIn('crm');
      expect(m.server('crm')!.status, McpServerStatus.connected, reason: m.server('crm')!.error);
      expect(calls.single['callbackUrlScheme'], 'https');
      final options = calls.single['options']! as Map<Object?, Object?>;
      expect(options['httpsHost'], 'app.example');
      expect(options['httpsPath'], '/app/oauth-native');
    });

    test('another host, path, port or scheme is never exchanged', () async {
      final before = ((await mcp.state())['grants'] as List).length;
      for (final back in [
        'https://evil.example/app/oauth-native',
        'https://app.example.evil.example/app/oauth-native',
        'https://app.example/app/oauth-native/x',
        'https://app.example/app/oauth-nativex',
        'https://app.example/app/',
        'https://app.example:8443/app/oauth-native',
        'http://app.example/app/oauth-native',
        'http://app.example:443/app/oauth-native',
        'dudkoagent://app.example/app/oauth-native',
      ]) {
        final m = McpServers(
          vault: MemoryVaultForTests(),
          redirectUrl: _link,
          browser: (url, _) async => '$back?code=c&state=${url.queryParameters['state']}',
        );
        addTearDown(m.dispose);
        await m.add(McpServerSpec(name: 'a', url: mcp.url, auth: McpAuthKind.oauth));
        await expectLater(m.signIn('a'), throwsStateError, reason: back);
      }
      expect(((await mcp.state())['grants'] as List).length, before);
    });
  });
}
