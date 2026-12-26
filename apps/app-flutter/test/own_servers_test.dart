// The person's own OpenAI-compatible servers, over real sockets: a loopback server that lets in
// only a request with its extra header, lists ids of several parts and refuses models in the
// shapes a gateway uses - read and asked through what the app uses (the listing, the server's
// calls, the watch for a model it cannot use, a run of the core). Beside it, what is kept of the
// servers: the move of the earlier version's one server, and a backup's servers beside the ones
// here. Every value is made up here: no real credential or address.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/unavailable.dart';
import 'package:dudko_agent_app/app/words.dart';
import 'package:dudko_agent_app/servers/migrate.dart';
import 'package:dudko_agent_app/servers/own_server.dart';
import 'package:dudko_agent_app/servers/server_calls.dart';
import 'package:dudko_agent_app/servers/server_edit.dart';
import 'package:dudko_agent_app/servers/server_secrets.dart';
import 'package:dudko_agent_app/settings/agent_config.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/settings/models.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

/// Shaped like a secret, made here.
final _secret = 'sec-${'k9Qz' * 6}';
const _header = 'X-Access-Secret';
const _listed = 'alibaba/alibaba/x';

/// A gateway-like OpenAI-compatible server on loopback: under `/compat`, only with [_header].
class _Gateway {
  _Gateway._(this._server);
  final HttpServer _server;

  /// Each request: its path, the model asked and its headers.
  final requests = <({String path, String? model, Map<String, String> headers})>[];

  /// Where every request is sent instead (a redirect), when set.
  String? moved;

  String get url => 'http://127.0.0.1:${_server.port}/compat';

  static Future<_Gateway> start() async {
    final gateway = _Gateway._(await HttpServer.bind(InternetAddress.loopbackIPv4, 0));
    gateway._server.listen(gateway._answer);
    return gateway;
  }

  Future<void> close() => _server.close(force: true);

  Future<void> _answer(HttpRequest request) async {
    final body = await utf8.decodeStream(request);
    final sent = body.isEmpty ? null : jsonDecode(body) as Map<String, Object?>;
    final headers = <String, String>{};
    request.headers.forEach((name, values) => headers[name] = values.join(', '));
    final model = sent?['model'] as String?;
    requests.add((path: request.uri.path, model: model, headers: headers));
    final response = request.response;
    Future<void> json(int status, Object? value) async {
      response.statusCode = status;
      response.headers.contentType = ContentType.json;
      response.write(jsonEncode(value));
      await response.close();
    }

    if (moved case final to?) {
      response.statusCode = 307;
      response.headers.set('location', '$to${request.uri.path}');
      await response.close();
      return;
    }
    if (headers[_header.toLowerCase()] != _secret) {
      // A server that echoes what it was sent.
      return json(403, {
        'error': {
          'message':
              'Forbidden: $_header is missing or wrong '
              '(got "${headers[_header.toLowerCase()] ?? ''}", '
              'key "${headers['authorization'] ?? ''}")',
        },
      });
    }
    if (request.uri.path == '/compat/models') {
      return json(200, {
        'data': [
          for (final id in [_listed, 'no/provider', 'old/model']) {'id': id},
        ],
      });
    }
    if (request.uri.path != '/compat/chat/completions') return json(404, {'error': 'not here'});
    if (model == 'no/provider') {
      // The gateway's own refusal: `error` is a list.
      return json(400, {
        'success': false,
        'error': [
          {'code': 2008, 'message': 'Invalid provider'},
        ],
        'name': 'AiGatewayError',
        'httpCode': 400,
        'internalCode': 2008,
        'message': 'Invalid provider',
      });
    }
    if (model == 'old/model') {
      return json(410, {
        'name': 'AiError',
        'internalCode': 5028,
        'httpCode': 410,
        'message': 'Model has been deprecated (asked with ${headers[_header.toLowerCase()]})',
      });
    }
    if (sent?['stream'] != true) {
      return json(200, {
        'choices': [
          {
            'message': {'role': 'assistant', 'content': 'Paris.'},
            'finish_reason': 'stop',
          },
        ],
      });
    }
    response.headers.contentType = ContentType('text', 'event-stream');
    for (final chunk in [
      {
        'choices': [
          {
            'index': 0,
            'delta': {'role': 'assistant', 'content': 'Paris.'},
          },
        ],
      },
      {
        'choices': [
          {'index': 0, 'delta': <String, Object?>{}, 'finish_reason': 'stop'},
        ],
      },
    ]) {
      response.write('data: ${jsonEncode(chunk)}\n\n');
    }
    response.write('data: [DONE]\n\n');
    await response.close();
  }
}

/// A server saved as the form saves it, and what the app's calls go through.
class _Connected {
  _Connected(this.server, this.keys);
  final OwnServer server;
  final ProviderCredentialStore keys;
  final unavailable = <({String provider, String id})>[];

  late final http.Client client = UnavailableWatch(
    ServerCalls(
      http.Client(),
      serverOf: (id) => id == server.id ? server : null,
      secretsOf: (s) async =>
          (key: await serverKey(keys, s) ?? '', headers: await serverHeaders(keys, s)),
    ),
    providerOf: (_) => null,
    onUnavailable: (provider, id) => unavailable.add((provider: provider, id: id)),
  );

  /// One turn with [model], as the app's config asks it: no plan, the model's own words.
  Future<({RunResult result, List<String> errors})> ask(String model) async {
    final choice = ModelChoice(servers: [server]);
    final spec = modelSpecOf(serverOptionOf(server), choice)!;
    final errors = <String>[];
    final agent = await createAgent(
      AgentConfig(
        model: ProviderModelSpec(
          providerType: spec.providerType,
          model: model,
          baseURL: spec.baseURL,
          headers: spec.headers,
        ),
        httpClient: client,
        planning: false,
        replan: false,
        synthesize: false,
        toolMode: 'prompted',
      ),
    );
    final result = await agent.run(
      'The capital of France?',
      RunOptions(
        onEvent: (e) {
          if (e case ErrorEvent(:final error)) errors.add(error);
        },
      ),
    );
    return (result: result, errors: errors);
  }
}

Future<_Connected> _connect(
  _Gateway gateway, {
  Map<String, String>? headers,
  String key = '',
}) async {
  final keys = ProviderCredentialStore(MemoryVaultForTests());
  final edit = serverOfDraft(
    ServerDraft(
      name: 'Gateway',
      url: gateway.url,
      apiKey: key,
      headers: [
        for (final h in (headers ?? {_header: _secret}).entries) (h.key, h.value),
      ],
    ),
    id: 'gw1',
    servers: const [],
  );
  await saveServerSecrets(keys, edit.server, key: edit.key, headers: edit.headers);
  return _Connected(edit.server, keys);
}

String? _named(String id) => id == 'gw1' ? 'Gateway' : null;

/// A vault that takes nothing while [refuse] is on.
class _Vault extends MemoryVaultForTests {
  bool refuse = false;
  @override
  Future<void> setSecret(String id, String value) async {
    if (refuse) throw const CredentialRefused('refused');
    await super.setSecret(id, value);
  }
}

/// What the chat shows of a turn that failed: the step's line, or the run's error.
String _said(({RunResult result, List<String> errors}) turn) =>
    blockedStepWords([...turn.errors, turn.result.finalText].join('\n'), _named);

void main() {
  late _Gateway gateway;
  setUp(() async => gateway = await _Gateway.start());
  tearDown(() => gateway.close());

  test('the listing is read with the extra header, its ids as listed', () async {
    final edit = serverOfDraft(
      ServerDraft(url: gateway.url, headers: [(_header, _secret)]),
      id: 'gw1',
      servers: const [],
    );
    final listing = await listServer(edit, client: http.Client());
    expect(listing.models.map((m) => m.id), contains(_listed));
    expect(listing.models.every((m) => !m.tools), isTrue, reason: 'prompted by default');
    // No name typed: its address; no key: no Authorization header at all.
    expect(edit.server.name, '127.0.0.1:${Uri.parse(gateway.url).port}');
    expect(gateway.requests.single.headers.containsKey('authorization'), isFalse);
  });

  test('a chat works with the header, and the id goes as listed', () async {
    final server = await _connect(gateway, key: 'key-${'A1b2' * 5}');
    final turn = await server.ask(_listed);
    expect(turn.result.finalText, 'Paris.');
    expect(turn.errors, isEmpty);
    final call = gateway.requests.single;
    expect(call.path, '/compat/chat/completions');
    expect(call.model, _listed);
    expect(call.headers[_header.toLowerCase()], _secret);
    expect(call.headers['authorization'], 'Bearer key-${'A1b2' * 5}');
    // The mark that names the server inside the app never leaves it.
    expect(call.headers.keys.where((k) => k.startsWith('x-dudko')), isEmpty);
    // The server as the settings keep it holds neither value.
    expect(jsonEncode(server.server.toStored()), isNot(contains(_secret)));
    expect(jsonEncode(server.server.toStored()), isNot(contains('A1b2')));
  });

  test("without the header the refusal is said, in the server's words, with no secret", () async {
    final wrong = 'wrong-${'x7' * 8}';
    final server = await _connect(gateway, headers: {_header: wrong}, key: 'key-${'A1b2' * 5}');
    final turn = await server.ask(_listed);
    final said = _said(turn);
    expect(
      said,
      contains(
        'Gateway answered with an error (403): “Forbidden: X-Access-Secret is missing or wrong',
      ),
    );
    for (final text in [said, turn.result.finalText, ...turn.errors]) {
      expect(text, isNot(contains(wrong)));
      expect(text, isNot(contains('A1b2')));
    }
    // A refused header is no fault of the model's.
    expect(server.unavailable, isEmpty);

    // The listing is refused the same way, and says nothing it was sent.
    final edit = serverOfDraft(
      ServerDraft(url: gateway.url, headers: [(_header, wrong)]),
      id: 'gw1',
      servers: const [],
    );
    await expectLater(
      listServer(edit, client: http.Client()),
      throwsA(
        isA<ProviderError>()
            .having((e) => e.code, 'code', 'forbidden')
            .having((e) => '$e ${e.detail}', 'text', isNot(contains(wrong))),
      ),
    );
  });

  test("a gateway's refusal of a listed model: unavailable, in the gateway's words", () async {
    for (final (model, status, words) in [
      ('no/provider', 400, 'Invalid provider'),
      ('old/model', 410, 'Model has been deprecated (asked with ***)'),
    ]) {
      final server = await _connect(gateway);
      final turn = await server.ask(model);
      expect(server.unavailable, [(provider: 'local:gw1', id: model)]);
      final said = _said(turn);
      expect(said, contains('Gateway answered with an error ($status): “$words”'));
      expect(said, isNot(contains(_secret)));
      expect([...turn.errors, turn.result.finalText].join(), isNot(contains(_secret)));
    }
  });

  test('a redirect is not followed: the header goes to its own address only', () async {
    final other = await _Gateway.start();
    addTearDown(other.close);
    final server = await _connect(gateway);
    gateway.moved = 'http://127.0.0.1:${Uri.parse(other.url).port}';
    final turn = await server.ask(_listed);
    expect(turn.result.finalText, isNot('Paris.'));
    expect(other.requests, isEmpty);
  });

  test('a secret typed for one address never goes to another', () async {
    final keys = ProviderCredentialStore(MemoryVaultForTests());
    final server = await _connect(gateway);
    final moved = serverOfDraft(
      const ServerDraft(url: 'http://127.0.0.1:9/other', headers: [(_header, '')]),
      id: 'gw1',
      servers: [server.server],
      stored: server.server,
      storedKey: 'key-${'A1b2' * 5}',
      storedHeaders: {_header: _secret},
    );
    expect(moved.key, isEmpty);
    expect(moved.headers, isEmpty);
    // And the vault answers none for an address they were not saved for.
    expect(await serverHeaders(keys, moved.server), isEmpty);
  });

  group('what is kept of the servers', () {
    const old = 'http://localhost:11434/v1';
    const before = ModelChoice(
      id: legacyServerOption,
      ownServerUrl: old,
      customModelIds: {legacyServerOption: 'qwen3:8b'},
    );
    final key = 'key-${'Q8r7' * 5}';

    Future<String?> oldKey(ProviderCredentialStore keys) =>
        keys.keyFor(legacyServerKeyRef, providerType: serverSecretType, baseURL: old);

    Future<ProviderCredentialStore> withKey() async {
      final keys = ProviderCredentialStore(MemoryVaultForTests());
      await keys.saveKey(
        ref: legacyServerKeyRef,
        providerType: serverSecretType,
        baseURL: old,
        apiKey: key,
      );
      return keys;
    }

    test('the one server of before becomes the first, with its key and its model', () async {
      final keys = await withKey();
      ModelChoice? saved;
      final moved = (await migrateOwnServer(before, keys: keys, save: (c) async => saved = c))!;
      final server = saved!.servers.single;
      expect(
        (server.id, server.name, server.url, server.model, server.nativeTools),
        (migratedServerId, 'localhost:11434', old, 'qwen3:8b', false),
      );
      expect(saved!.ownServerUrl, isEmpty);
      expect(saved!.id, 'local:main');
      expect(saved!.customModelIds, isEmpty);
      expect(moved.chosen, (provider: 'local:main', id: 'qwen3:8b'));
      expect(await serverKey(keys, server), key);
      expect(await oldKey(keys), isNull);
      // Run again, there is nothing to move.
      expect(await migrateOwnServer(saved!, keys: keys, save: (_) async => fail('saved')), isNull);
    });

    test('a chat on something else stays there, and no model is made up', () async {
      final keys = ProviderCredentialStore(MemoryVaultForTests());
      ModelChoice? saved;
      final moved = await migrateOwnServer(
        const ModelChoice(id: 'google', ownServerUrl: old),
        keys: keys,
        save: (c) async => saved = c,
      );
      expect(moved!.chosen, isNull);
      expect((saved!.id, saved!.servers.single.model), ('google', ''));
    });

    test('nothing is lost when the choice cannot be saved', () async {
      final keys = await withKey();
      expect(
        await migrateOwnServer(before, keys: keys, save: (_) async => throw StateError('full')),
        isNull,
      );
      expect(await oldKey(keys), key);
      // The next start moves it.
      ModelChoice? saved;
      await migrateOwnServer(before, keys: keys, save: (c) async => saved = c);
      expect(await serverKey(keys, saved!.servers.single), key);
      expect(saved!.servers, hasLength(1));
    });

    test('nothing is lost when the vault refuses', () async {
      final vault = _Vault();
      final keys = ProviderCredentialStore(vault);
      await keys.saveKey(
        ref: legacyServerKeyRef,
        providerType: serverSecretType,
        baseURL: old,
        apiKey: key,
      );
      vault.refuse = true;
      var saves = 0;
      expect(await migrateOwnServer(before, keys: keys, save: (_) async => saves++), isNull);
      expect(saves, 0);
      vault.refuse = false;
      expect(await oldKey(keys), key);
    });

    test("a backup's servers beside the ones here: the same one, another id, the most", () {
      OwnServer at(String id, String url, [String name = 'Home']) =>
          OwnServer(id: id, name: name, url: url);
      final here = [at('main', 'http://localhost:1/v1'), at('a', 'http://localhost:2/v1', 'Work')];
      final incoming = [
        at('main', 'http://localhost:1/v1'),
        at('a', 'http://localhost:3/v1'),
        at('b', 'http://localhost:4/v1', 'work'),
      ];
      final merged = mergeServers(here, incoming);
      expect(merged.ids, {'main': 'main', 'a': 'ar2', 'b': 'b'});
      expect(
        [for (final s in merged.servers) (s.id, s.name)],
        [('main', 'Home'), ('a', 'Work'), ('ar2', 'Home (2)'), ('b', 'work (2)')],
      );
      // Restored again, nothing is added.
      final again = mergeServers(merged.servers, incoming);
      expect(again.servers, hasLength(4));
      expect(again.ids, merged.ids);
      // No more than the most there may be.
      final full = mergeServers(
        [for (var i = 0; i < maxServers; i++) at('s$i', 'http://localhost:${100 + i}/v1', 'N$i')],
        [at('x', 'http://localhost:5/v1')],
      );
      expect(full.servers, hasLength(maxServers));
      expect(full.ids, isEmpty);
    });
  });
}
