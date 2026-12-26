// The web build keeps the browser's rule for the person's servers: plain http only on this
// computer, said as the web app says it (the apps on a device: `test/own_servers_test.dart`).
//
//   flutter test --platform chrome test/web/own_servers_web_test.dart

@TestOn('browser')
library;

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/words.dart';
import 'package:dudko_agent_app/servers/migrate.dart';
import 'package:dudko_agent_app/servers/plain_http.dart';
import 'package:dudko_agent_app/servers/server_calls.dart';
import 'package:dudko_agent_app/servers/server_edit.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _lan = 'http://192.168.1.5:11434/v1';

void main() {
  test('guard: plain http to another computer is refused, with the reason', () async {
    expect(plainHttpServers, isFalse);
    final refused = isA<ProviderError>().having((e) => e.code, 'code', 'local-url-insecure');
    expect(
      () => serverOfDraft(
        const ServerDraft(url: _lan),
        id: 'gw1',
        servers: const [],
      ),
      throwsA(refused),
    );
    expect(
      providerErrorText(ProviderError('local-url-insecure')),
      contains('Plain http works only at localhost or 127.0.0.1'),
    );
    final keys = ProviderCredentialStore(MemoryVaultForTests(), plainHttpServers: plainHttpServers);
    await expectLater(
      keys.saveKey(
        ref: 'server-gw1',
        providerType: 'openai-compatible',
        baseURL: _lan,
        apiKey: 'key-made-up-here',
      ),
      throwsA(isA<CredentialRefused>()),
    );
    // This computer is called, as before.
    final here = serverOfDraft(
      const ServerDraft(url: 'http://localhost:11434/v1'),
      id: 'gw1',
      servers: const [],
    );
    expect(here.server.url, 'http://localhost:11434/v1');
  });

  test(
    'guard: a saved one (of before, or from a backup) keeps its address and is not called',
    () async {
      ModelChoice? saved;
      await migrateOwnServer(
        const ModelChoice(
          id: legacyServerOption,
          ownServerUrl: _lan,
          customModelIds: {legacyServerOption: 'qwen3:8b'},
        ),
        keys: ProviderCredentialStore(MemoryVaultForTests()),
        save: (c) async => saved = c,
      );
      final server = saved!.servers.single;
      expect((server.url, server.model), (_lan, 'qwen3:8b'));
      var sent = 0;
      final client = ServerCalls(
        MockClient((_) async {
          sent++;
          return http.Response('{}', 200);
        }),
        serverOf: (_) => server,
        secretsOf: (_) async => (key: '', headers: const <String, String>{}),
      );
      final answer = await client.post(
        Uri.parse('$_lan/chat/completions'),
        headers: serverMarkOf(server),
        body: '{}',
      );
      expect(sent, 0);
      final refusal = (jsonDecode(answer.body) as Map)['error'] as Map;
      expect(
        serverSaidWords(refusal['message'] as String, (_) => server.name),
        providerErrorText(ProviderError('local-url-insecure')),
      );
    },
  );
}
