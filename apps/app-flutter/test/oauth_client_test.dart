// The app's OAuth client identity: its own client ID metadata documents - the site's page, and the
// native builds' app scheme -, each only for the redirects it lists, exactly; a dynamic
// registration everywhere else - under its own name, never the web demo's.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_app/oauth_client.dart';
import 'package:flutter_test/flutter_test.dart';

const _site = 'https://agent.dudko.dev';
const _redirect = '$_site/app-flutter/auth.html';
const _native = 'dudkoagent://oauth';

Map<String, Object?> _document(String name) =>
    jsonDecode(File('../site/public/oauth/$name').readAsStringSync()) as Map<String, Object?>;

void main() {
  test('the site page signs in with the app\'s own client document', () {
    expect(appClientMetadataUrlFor(_redirect), '$_site/oauth/app-flutter.json');
  });

  test('the native builds sign in with their own client document', () {
    expect(appClientMetadataUrlFor(_native), '$_site/oauth/app-flutter-native.json');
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
      // Near the app's scheme: another path, a trailing slash, a query, another case, another
      // scheme, the package's test redirect, the loopback listener's (not used by the app).
      'dudkoagent://oauth/',
      'dudkoagent://oauth/callback',
      'dudkoagent://oauth?x=1',
      'dudkoagent:/oauth',
      'DUDKOAGENT://oauth',
      'dudkoagent://OAUTH',
      'dudkoagentx://oauth',
      'dudkoagent://other',
      'http://127.0.0.1/callback',
      'http://127.0.0.1:53682/callback',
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

  test('guard: the native document names itself, its own name and only the app scheme', () {
    final doc = _document('app-flutter-native.json');
    expect(doc['client_id'], appClientMetadataUrlFor(_native));
    expect(doc['client_id'], appNativeClientMetadataUrl);
    expect(doc['client_name'], appClientName);
    expect(doc['redirect_uris'], [_native]);
    expect(doc['token_endpoint_auth_method'], 'none');
    expect(doc['application_type'], 'native');
    expect(doc['grant_types'], ['authorization_code', 'refresh_token']);
    expect(doc['response_types'], ['code']);
    expect(doc['client_uri'], appClientMetadata['client_uri']);
    expect(doc['logo_uri'], appClientMetadata['logo_uri']);
    // The two documents never share a redirect, and the web one stays the web's.
    final web = _document('app-flutter.json');
    final shared = (web['redirect_uris'] as List).toSet().intersection(
      (doc['redirect_uris'] as List).toSet(),
    );
    expect(shared, isEmpty);
    expect(appClientMetadataUrlFor(_redirect), isNot(appNativeClientMetadataUrl));
  });

  test('guard: the redirect lib/main.dart sends off the web is the native document\'s', () {
    final main = File('lib/main.dart').readAsStringSync();
    expect(main, contains("if (!kIsWeb) return '$_native';"));
  });

  test('guard: the web demo\'s document is the demo\'s and Studio\'s only - not the app\'s', () {
    final demo = _document('client.json');
    expect(demo['redirect_uris'], isNot(contains(_redirect)));
    expect((demo['redirect_uris'] as List).where((r) => '$r'.contains('/app-flutter/')), isEmpty);
    expect(demo['client_name'], isNot(appClientName));
  });
}
