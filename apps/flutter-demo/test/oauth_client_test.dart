// The demo's OAuth client identity: the site's client ID metadata document only for the page it
// lists, exactly; a dynamic registration everywhere else.

import 'package:dudko_agent_demo/oauth_client.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('the site page signs in with the site\'s client document', () {
    expect(
      demoClientMetadataUrlFor('https://agent.dudko.dev/demo-flutter/auth.html'),
      'https://agent.dudko.dev/oauth/client.json',
    );
  });

  test('guard: any other redirect registers itself (no client document)', () {
    for (final redirect in [
      'dudkoagent://oauth',
      'http://localhost:8080/auth.html',
      'http://127.0.0.1:4195/demo-flutter/auth.html',
      'https://agent.dudko.dev/auth.html',
      'https://agent.dudko.dev/demo/auth.html',
      'https://agent.dudko.dev/demo-flutter/',
      'https://agent.dudko.dev/demo-flutter/auth.html?x=1',
      'https://agent.dudko.dev:8443/demo-flutter/auth.html',
      'http://agent.dudko.dev/demo-flutter/auth.html',
      'https://agent.dudko.dev.example.com/demo-flutter/auth.html',
      'https://preview.agent.dudko.dev/demo-flutter/auth.html',
    ]) {
      expect(demoClientMetadataUrlFor(redirect), isNull, reason: redirect);
    }
  });
}
