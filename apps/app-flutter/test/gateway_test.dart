// What keeps the person's Cloudflare AI Gateway's secrets at its own address: the vault's binding,
// the calls' client, what is kept of the connection, and a backup's gateway beside the one here.
// Every value is made up: no real address, token or key.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/backup/format.dart';
import 'package:dudko_agent_app/backup/keys.dart';
import 'package:dudko_agent_app/backup/read.dart';
import 'package:dudko_agent_app/backup/restore.dart';
import 'package:dudko_agent_app/backup/write.dart';
import 'package:dudko_agent_app/servers/gateway.dart';
import 'package:dudko_agent_app/servers/in_use.dart';
import 'package:dudko_agent_app/servers/server_calls.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'backup_test.dart' show World, fastDerive, passphrase, world;
import 'helpers/scripted_gateway.dart';

const _other = 'https://other.example.test';
const _secrets = (token: gwToken, accessId: gwAccessId, accessSecret: gwAccessSecret);
const _connection = GatewayConnection(
  url: gatewayRoot,
  imageModel: '@cf/leonardo/lucid-origin',
  models: ModelUse.selected(groups: ['openai'], models: [], except: ['openai/o1']),
);

/// The calls' client of a gateway at [gatewayRoot], over [inner].
ServerCalls _calls(http.Client inner, {GatewayConnection? Function()? gateway}) => ServerCalls(
  inner,
  serverOf: (_) => null,
  secretsOf: (_) async => (key: '', headers: const <String, String>{}),
  gateway: gateway ?? () => _connection,
  gatewaySecretsOf: (_) async => _secrets,
);

Future<http.Response> _post(http.Client client, String url) =>
    client.post(Uri.parse(url), headers: {...gatewayMark}, body: '{}');

/// A world with the gateway connected, and one chat.
Future<World> _connected({GatewayConnection gateway = _connection}) async {
  final w = await world();
  await w.io.writeModel(ModelChoice(id: gatewayProvider, gateway: gateway).toStored());
  await saveGatewaySecrets(w.keys, gateway.url, _secrets);
  return w;
}

/// The keys a passphrase opened, checked.
typedef _Keys = ({List<BackupKey> keys, Map<String, Map<String, String>> headers});

Future<({OpenedBackup opened, _Keys keys})> _backupOf(World w) async {
  final made = await makeBackup(
    w.io,
    includeFiles: false,
    passphrase: passphrase,
    derive: fastDerive,
  );
  expect(made.leftOut, isEmpty);
  final opened = openBackup(made.bytes, builtinSkills: const []);
  final plain = await decryptKeys(
    opened.keys!.value,
    passphrase,
    opened.manifest.id,
    backupFormat: backupFormat,
    derive: fastDerive,
  );
  return (opened: opened, keys: checkKeys(plain.providers, plain.mcpHeaders, const []));
}

void main() {
  group('the secrets', () {
    test('guard: kept for the gateway\'s own address only, and gone when removed', () async {
      final keys = ProviderCredentialStore(MemoryVaultForTests());
      await saveGatewaySecrets(keys, gatewayRoot, _secrets);
      expect(await gatewaySecretsOf(keys, gatewayRoot), _secrets);
      expect(await gatewaySecretsOf(keys, _other), noGatewaySecrets);
      await deleteGatewaySecrets(keys);
      expect(await gatewaySecretsOf(keys, gatewayRoot), noGatewaySecrets);
    });

    test('an empty one is removed; half a service token is not kept', () async {
      final keys = ProviderCredentialStore(MemoryVaultForTests());
      await saveGatewaySecrets(keys, gatewayRoot, _secrets);
      await saveGatewaySecrets(keys, gatewayRoot, (token: '', accessId: 'id', accessSecret: ''));
      expect(await keys.bindings(), isEmpty);
    });

    test('guard: what is kept of the connection: a bad address is nothing at all', () {
      expect(
        GatewayConnection.fromStored(_connection.toStored())!.toStored(),
        _connection.toStored(),
      );
      for (final bad in [
        'http://ai.example.test',
        'https://user:pw@ai.example.test',
        'https://ai.example.test?key=1',
        'not an address',
        '',
      ]) {
        expect(GatewayConnection.fromStored({'baseUrl': bad}), isNull, reason: bad);
      }
      // A picture model that is no Workers AI id is dropped, the connection stays.
      final kept = GatewayConnection.fromStored({'baseUrl': gatewayRoot, 'imageModel': 'dall-e-3'});
      expect(kept!.imageModel, isEmpty);
    });
  });

  group('the calls', () {
    test('guard: a model\'s request elsewhere is not sent at all', () async {
      final sent = <http.Request>[];
      final calls = _calls(
        MockClient((r) async {
          sent.add(r);
          return http.Response('{}', 200);
        }),
      );
      final refused = await _post(calls, '$_other/compat/chat/completions');
      expect(refused.statusCode, 400);
      expect(refused.body, contains('local-url-outside'));
      expect(sent, isEmpty);
      // Removed: nothing goes either.
      final gone = _calls(MockClient((r) async => http.Response('{}', 200)), gateway: () => null);
      await expectLater(_post(gone, '$gatewayRoot/compat'), throwsA(isA<ProviderError>()));
    });

    test('guard: an error that echoes the secrets reaches nobody with them', () async {
      final calls = _calls(
        MockClient(
          (r) async => http.Response(
            jsonEncode({
              'success': false,
              'error': [
                {'code': 2009, 'message': 'Bad token ${r.headers['cf-aig-authorization']}'},
              ],
              'message': 'Bad secret ${r.headers['cf-access-client-secret']}',
              'name': 'AiGatewayError ${r.headers['cf-access-client-id']}',
            }),
            401,
          ),
        ),
      );
      final said = await _post(calls, '$gatewayRoot/compat/chat/completions');
      expect(said.statusCode, 401);
      for (final secret in [gwToken, gwAccessId, gwAccessSecret]) {
        expect(said.body, isNot(contains(secret)));
      }
      // What failed is still readable: the gateway's code and words.
      expect(gatewayErrors(said.body).map((e) => e.code), contains(2009));
      expect(serverAnswerIn(said.body)?.id, gatewayProvider);
    });

    test('guard: a redirect is not followed with the headers', () async {
      bool? follows;
      final calls = _calls(
        MockClient.streaming((r, _) async {
          follows = r.followRedirects;
          return http.StreamedResponse(const Stream.empty(), 307, headers: {'location': _other});
        }),
      );
      await _post(calls, '$gatewayRoot/compat/chat/completions');
      expect(follows, isFalse);
    });
  });

  group('a backup', () {
    test('the gateway, its choice of models and its secrets come back', () async {
      final (:opened, :keys) = await _backupOf(await _connected());
      final to = await world();
      final restored = await restoreBackup(opened, RestoreChoice(keys: keys), to.io);
      expect(restored['keys']!['added'], 2);
      final choice = ModelChoice.fromStored(await to.io.currentModel());
      expect(choice.id, gatewayProvider);
      expect(choice.gateway!.toStored(), _connection.toStored());
      expect(await gatewaySecretsOf(to.keys, gatewayRoot), _secrets);
    });

    test('without the passphrase: the address comes back, no secret', () async {
      final (:opened, keys: _) = await _backupOf(await _connected());
      final to = await world();
      await restoreBackup(opened, const RestoreChoice(), to.io);
      final choice = ModelChoice.fromStored(await to.io.currentModel());
      expect(choice.gateway!.url, gatewayRoot);
      expect(await to.keys.bindings(), isEmpty);
    });

    test('guard: the gateway here stays; secrets of another address are not kept', () async {
      final (:opened, :keys) = await _backupOf(await _connected());
      final to = await world();
      await to.io.writeModel(const ModelChoice(gateway: GatewayConnection(url: _other)).toStored());
      await restoreBackup(opened, RestoreChoice(keys: keys), to.io);
      expect(ModelChoice.fromStored(await to.io.currentModel()).gateway!.url, _other);
      expect(await to.keys.bindings(), isEmpty);
    });

    test('guard: a gateway secret only under its own names, and only as a request takes it', () {
      Map<String, Map<String, String>> one(String ref, String provider, String key) => {
        ref: {'provider': provider, 'origin': gatewayRoot, 'key': key},
      };
      void damaged(Map<String, Map<String, String>> providers) => expect(
        () => checkKeys(providers, const {}, const []),
        throwsA(isA<BackupError>().having((e) => e.code, 'code', 'damaged')),
        reason: '$providers',
      );
      final access = accessTokenJson(gwAccessId, gwAccessSecret);
      checkKeys(one(gatewayTokenRef, gatewayProvider, gwToken), const {}, const []);
      checkKeys(one(gatewayAccessRef, gatewayProvider, access), const {}, const []);
      // Another name for the gateway's type, or another type under the gateway's names.
      damaged(one('google', gatewayProvider, gwToken));
      damaged(one(gatewayTokenRef, 'openai-compatible', gwToken));
      damaged(one(gatewayAccessRef, gatewayProvider, 'not json'));
      damaged(one(gatewayAccessRef, gatewayProvider, '{"id":"only"}'));
      damaged(one(gatewayTokenRef, gatewayProvider, 'two\nlines'));
    });
  });
}
