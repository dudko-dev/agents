// The app's OAuth client identity: its own client ID metadata document on the site, only for the
// page it lists, exactly; a dynamic registration everywhere else - under its own name, never the
// web demo's.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_app/oauth_client.dart';
import 'package:flutter_test/flutter_test.dart';

const _site = 'https://agent.dudko.dev';
const _redirect = '$_site/app-flutter/auth.html';

Map<String, Object?> _document(String name) =>
    jsonDecode(File('../site/public/oauth/$name').readAsStringSync()) as Map<String, Object?>;

void main() {
  test('the site page signs in with the app\'s own client document', () {
    expect(appClientMetadataUrlFor(_redirect), '$_site/oauth/app-flutter.json');
  });

  test('guard: any other redirect registers itself (no client document)', () {
    for (final redirect in [
      'dudkoagent://oauth',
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

  test('guard: the web demo\'s document is the demo\'s and Studio\'s only - not the app\'s', () {
    final demo = _document('client.json');
    expect(demo['redirect_uris'], isNot(contains(_redirect)));
    expect((demo['redirect_uris'] as List).where((r) => '$r'.contains('/app-flutter/')), isEmpty);
    expect(demo['client_name'], isNot(appClientName));
  });
}
