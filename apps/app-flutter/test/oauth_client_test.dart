// The app's OAuth client identity: its own client ID metadata documents - the site's page, and the
// native builds' app link and loopback listener -, each only for the redirects it lists, exactly;
// a dynamic registration everywhere else - under its own name, never the web demo's. And where
// each build's sign-in comes back: never a custom scheme.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_app/oauth_client.dart';
import 'package:dudko_agent_app/sign_in_sheet.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show mcpLoopbackRedirectUrl;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

const _site = 'https://agent.dudko.dev';
const _redirect = '$_site/app-flutter/auth.html';
const _appLink = '$_site/app-flutter/oauth-native';
const _loopback = 'http://127.0.0.1/callback';

/// `Platform.operatingSystemVersion` on an iPhone of [v].
String Function() _ios(String v) =>
    () => 'Version $v (Build 21E236)';

Map<String, Object?> _document(String name) =>
    jsonDecode(File('../site/public/oauth/$name').readAsStringSync()) as Map<String, Object?>;

void main() {
  test('the site page signs in with the app\'s own client document', () {
    expect(appClientMetadataUrlFor(_redirect), '$_site/oauth/app-flutter.json');
  });

  test('the native builds sign in with their own client document', () {
    expect(appClientMetadataUrlFor(_appLink), '$_site/oauth/app-flutter-native.json');
    expect(appClientMetadataUrlFor(_loopback), '$_site/oauth/app-flutter-native.json');
  });

  test('the loopback redirect is the one the package\'s listener registers', () {
    expect(appLoopbackRedirect, mcpLoopbackRedirectUrl);
  });

  test('guard: every redirect the native document lists maps to it, and only those', () {
    final doc = _document('app-flutter-native.json');
    final listed = (doc['redirect_uris'] as List).cast<String>();
    expect(listed, appNativeRedirects);
    for (final redirect in listed) {
      expect(appClientMetadataUrlFor(redirect), doc['client_id'], reason: redirect);
    }
  });

  test('guard: any other redirect registers itself (no client document)', () {
    for (final redirect in [
      // The old custom scheme: no app may claim a sign-in by a scheme (RFC 8252, 8.6).
      'dudkoagent://oauth',
      'dudkoagent://oauth/callback',
      // Near the app link: another path, a slash, a query, a fragment, a port, http, another
      // host, another case, a sibling page.
      '$_appLink/',
      '$_appLink?x=1',
      '$_appLink#x',
      '$_appLink.html',
      '$_site/app-flutter/oauth-native2',
      '$_site/app-flutter/OAUTH-NATIVE',
      '$_site/oauth-native',
      'https://agent.dudko.dev:443/app-flutter/oauth-native',
      'https://agent.dudko.dev:8443/app-flutter/oauth-native',
      'http://agent.dudko.dev/app-flutter/oauth-native',
      'https://evil.example/app-flutter/oauth-native',
      'https://agent.dudko.dev.evil.example/app-flutter/oauth-native',
      'https://x@agent.dudko.dev/app-flutter/oauth-native',
      // Near the loopback: a port (the sign-in adds one; what is registered has none), another
      // path, a slash, a query, `localhost`, IPv6, https, another interface.
      'http://127.0.0.1:53682/callback',
      'http://127.0.0.1/callback/',
      'http://127.0.0.1/callback?x=1',
      'http://127.0.0.1/',
      'http://127.0.0.1/cb',
      'http://localhost/callback',
      'http://[::1]/callback',
      'https://127.0.0.1/callback',
      'http://127.0.0.2/callback',
      'http://0.0.0.0/callback',
      'dev.dudko.agent://oauth',
      '',
      'http://localhost:8080/auth.html',
      'http://127.0.0.1:4195/app-flutter/auth.html',
      'https://agent.dudko.dev/auth.html',
      'https://agent.dudko.dev/demo/auth.html',
      // The page's old address, which no longer exists (no redirect from it).
      'https://agent.dudko.dev/demo-flutter/auth.html',
      'https://agent.dudko.dev/app-flutter/',
      'https://agent.dudko.dev/app-flutter/auth.html?x=1',
      'https://agent.dudko.dev:8443/app-flutter/auth.html',
      'http://agent.dudko.dev/app-flutter/auth.html',
      'https://agent.dudko.dev.example.com/app-flutter/auth.html',
      'https://preview.agent.dudko.dev/app-flutter/auth.html',
    ]) {
      expect(appClientMetadataUrlFor(redirect), isNull, reason: redirect);
    }
  });

  test('guard: the app\'s document names itself, its own name and only its own page', () {
    final doc = _document('app-flutter.json');
    expect(doc['client_id'], appClientMetadataUrlFor(_redirect));
    expect(doc['client_name'], 'AI Agent by dudko.dev');
    expect(doc['client_name'], appClientName);
    expect(doc['redirect_uris'], [_redirect]);
    expect(doc['token_endpoint_auth_method'], 'none');
    expect(doc['application_type'], 'web');
    expect(doc['grant_types'], ['authorization_code', 'refresh_token']);
    expect(doc['response_types'], ['code']);
    // A registration (DCR) says the same as the document.
    expect(doc['client_uri'], appClientMetadata['client_uri']);
    expect(doc['logo_uri'], appClientMetadata['logo_uri']);
    expect(appClientMetadata.keys, unorderedEquals(['client_uri', 'logo_uri']));
  });

  test('guard: the native document names itself, its own name, the app link and the loopback', () {
    final doc = _document('app-flutter-native.json');
    expect(doc['client_id'], appClientMetadataUrlFor(_appLink));
    expect(doc['client_id'], appNativeClientMetadataUrl);
    expect(doc['client_name'], appClientName);
    expect(doc['redirect_uris'], [_appLink, _loopback]);
    expect(doc['token_endpoint_auth_method'], 'none');
    expect(doc['application_type'], 'native');
    expect(doc['grant_types'], ['authorization_code', 'refresh_token']);
    expect(doc['response_types'], ['code']);
    expect(doc['client_uri'], appClientMetadata['client_uri']);
    expect(doc['logo_uri'], appClientMetadata['logo_uri']);
    // Never a custom scheme: only https, or http on the loopback address.
    for (final r in (doc['redirect_uris'] as List).cast<String>()) {
      final u = Uri.parse(r);
      expect(u.scheme == 'https' || (u.scheme == 'http' && u.host == '127.0.0.1'), isTrue);
    }
    // The two documents never share a redirect, and the web one stays the web's.
    final web = _document('app-flutter.json');
    final shared = (web['redirect_uris'] as List).toSet().intersection(
      (doc['redirect_uris'] as List).toSet(),
    );
    expect(shared, isEmpty);
    expect(appClientMetadataUrlFor(_redirect), isNot(appNativeClientMetadataUrl));
  });

  group('where each build signs in', () {
    test('guard: a phone comes back to the app link, through the system sheet', () {
      for (final p in [TargetPlatform.android, TargetPlatform.iOS]) {
        for (final v in ['17.4', '17.4.1', '18.0', '26.1']) {
          final s = appMcpSignInFor(web: false, platform: p, osVersion: _ios(v));
          expect(s.redirect, _appLink, reason: '$p $v');
          expect(s.loopback, isFalse, reason: '$p $v');
          expect(s.sheet, isFalse, reason: '$p $v');
        }
      }
    });

    test(
      'guard: iOS before 17.4 comes back to the loopback listener, in a sheet of the app\'s',
      () {
        for (final v in ['16.4', '16.7.10', '17.0', '17.3', '17.3.1']) {
          final s = appMcpSignInFor(web: false, platform: TargetPlatform.iOS, osVersion: _ios(v));
          expect(s.redirect, _loopback, reason: v);
          expect(s.loopback, isTrue, reason: v);
          expect(s.sheet, isTrue, reason: v);
          expect(appClientMetadataUrlFor(s.redirect), appNativeClientMetadataUrl, reason: v);
        }
        // Android has no such limit: its App Link whatever the number says.
        final android = appMcpSignInFor(
          web: false,
          platform: TargetPlatform.android,
          osVersion: _ios('16.4'),
        );
        expect((android.redirect, android.loopback, android.sheet), (_appLink, false, false));
        // A version that cannot be read takes the app link, as before.
        final unknown = appMcpSignInFor(
          web: false,
          platform: TargetPlatform.iOS,
          osVersion: () => 'unknown',
        );
        expect((unknown.redirect, unknown.loopback, unknown.sheet), (_appLink, false, false));
        // The web never asks the system's version, an iPhone's browser included.
        final web = appMcpSignInFor(
          web: true,
          platform: TargetPlatform.iOS,
          base: Uri.parse('$_site/app-flutter/'),
          osVersion: () => throw StateError('not on the web'),
        );
        expect((web.redirect, web.loopback, web.sheet), (_redirect, false, false));
      },
    );

    test('guard: a desktop comes back to the loopback listener (macOS too)', () {
      for (final p in [TargetPlatform.linux, TargetPlatform.windows, TargetPlatform.macOS]) {
        final s = appMcpSignInFor(web: false, platform: p, osVersion: _ios('16.4'));
        expect(s.redirect, _loopback, reason: '$p');
        expect(s.loopback, isTrue, reason: '$p');
        expect(s.sheet, isFalse, reason: '$p');
      }
    });

    test('guard: the web comes back to its page\'s auth.html, query and fragment dropped', () {
      for (final p in TargetPlatform.values) {
        final s = appMcpSignInFor(
          web: true,
          platform: p,
          base: Uri.parse('$_site/app-flutter/?lang=de#x'),
        );
        expect(s.redirect, _redirect, reason: '$p');
        expect(s.loopback, isFalse);
      }
      final local = appMcpSignInFor(
        web: true,
        platform: TargetPlatform.linux,
        base: Uri.parse('http://localhost:8080/'),
      );
      expect(local.redirect, 'http://localhost:8080/auth.html');
      expect(appClientMetadataUrlFor(local.redirect), isNull);
    });

    test('guard: every native build names the native document; none a custom scheme', () {
      for (final p in TargetPlatform.values) {
        for (final v in ['16.4', '17.4']) {
          final s = appMcpSignInFor(web: false, platform: p, osVersion: _ios(v));
          expect(appClientMetadataUrlFor(s.redirect), appNativeClientMetadataUrl, reason: '$p');
          expect(['https', 'http'], contains(Uri.parse(s.redirect).scheme), reason: '$p');
          // A sheet only with the loopback listener (it is where the answer comes).
          if (s.sheet) expect(s.loopback, isTrue, reason: '$p');
        }
      }
    });

    test('guard: lib/main.dart signs in as appMcpSignInFor says, the loopback switched on', () {
      final main = File('lib/main.dart').readAsStringSync();
      expect(main, contains('appMcpSignInFor(web: kIsWeb, platform: defaultTargetPlatform)'));
      expect(main, contains('redirectUrl: signIn.redirect,'));
      expect(main, contains('loopbackSignIn: signIn.loopback,'));
      expect(main, contains('signInSheet: signIn.sheet ? AppSignInSheet() : null,'));
      expect(main, contains('clientMetadataUrl: appClientMetadataUrlFor(signIn.redirect),'));
      expect(main, isNot(contains('dudkoagent')));
    });
  });

  test('guard: the web demo\'s document is the demo\'s and Studio\'s only - not the app\'s', () {
    final demo = _document('client.json');
    expect(demo['redirect_uris'], isNot(contains(_redirect)));
    expect((demo['redirect_uris'] as List).where((r) => '$r'.contains('/app-flutter/')), isEmpty);
    expect(demo['client_name'], isNot(appClientName));
  });

  group('the sign-in sheet (iOS before 17.4)', () {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel(appSignInSheetChannel);
    final calls = <MethodCall>[];
    setUp(() {
      calls.clear();
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
        channel,
        (call) async {
          calls.add(call);
          if (call.method == 'open' && '${(call.arguments as Map)['url']}'.contains('cancel')) {
            throw PlatformException(code: 'CANCELED');
          }
          return null;
        },
      );
    });
    tearDown(
      () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null),
    );

    test(
      'open hands the page to the sheet; close closes it; the channel is AppDelegate\'s',
      () async {
        final sheet = AppSignInSheet();
        await sheet.open(Uri.parse('https://auth.example/authorize?state=s'));
        await sheet.close();
        expect([for (final c in calls) c.method], ['open', 'close']);
        expect(calls.first.arguments, {'url': 'https://auth.example/authorize?state=s'});
        final swift = File('ios/Runner/AppDelegate.swift').readAsStringSync();
        expect(swift, contains('"$appSignInSheetChannel"'));
        // The session watches for no callback: the answer comes to the loopback listener only.
        expect(swift, contains('ASWebAuthenticationSession(url: url, callbackURLScheme: nil)'));
      },
    );

    test('guard: the person\'s Cancel reaches the sign-in as an error', () async {
      await expectLater(
        AppSignInSheet().open(Uri.parse('https://auth.example/authorize?cancel=1')),
        throwsA(isA<PlatformException>().having((e) => e.code, 'code', 'CANCELED')),
      );
    });

    test('guard: only an https page is opened in the sheet', () async {
      for (final url in ['http://auth.example/authorize', 'javascript:alert(1)', 'file:///x']) {
        await expectLater(AppSignInSheet().open(Uri.parse(url)), throwsArgumentError);
      }
      expect(calls, isEmpty);
    });
  });
}
