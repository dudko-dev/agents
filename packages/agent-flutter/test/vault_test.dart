// The keys at rest - a security boundary: every guard of `ProviderCredentialStore` has a `guard:`
// test here (each mutation-checked: take the guard out, a test fails), and the platform vault
// writes only through the platform's secure storage. The web vault (WebCrypto + IndexedDB) has
// its own test in a browser: test/web/vault_web_test.dart.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/vault/vault_io.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

AgentConfig _cfg(StageInput model, {StageInput? planner, StageInput? synthesizer}) =>
    AgentConfig(model: model, planner: planner, synthesizer: synthesizer);

void main() {
  late MemoryVaultForTests vault;
  late ProviderCredentialStore store;
  setUp(() {
    vault = MemoryVaultForTests();
    store = ProviderCredentialStore(vault);
  });

  test('a key is handed to its own provider', () async {
    await store.saveKey(ref: 'openai', providerType: 'openai', apiKey: ' sk-1 ');
    final scoped = store.scopedTo(
      _cfg(const ProviderModelSpec(providerType: 'openai', model: 'm', credentialRef: 'openai')),
    );
    expect(await scoped.getApiKey('openai'), 'sk-1');
  });

  test('guard: a key is never handed to another provider type', () async {
    await store.saveKey(ref: 'k', providerType: 'openai', apiKey: 'sk-1');
    final scoped = store.scopedTo(
      _cfg(const ProviderModelSpec(providerType: 'anthropic', model: 'm', credentialRef: 'k')),
    );
    expect(await scoped.getApiKey('k'), isNull);
    expect(await store.keyFor('k', providerType: 'anthropic'), isNull);
    // The same origin, another provider type: still not handed.
    await store.saveKey(
      ref: 'c',
      providerType: 'openai-compatible',
      baseURL: 'https://api.openai.com/v1',
      apiKey: 'sk-c',
    );
    expect(await store.keyFor('c', providerType: 'openai'), isNull);
  });

  test('guard: a key is never handed to another endpoint of its provider', () async {
    await store.saveKey(ref: 'k', providerType: 'openai', apiKey: 'sk-1');
    final scoped = store.scopedTo(
      _cfg(
        const ProviderModelSpec(
          providerType: 'openai',
          model: 'm',
          credentialRef: 'k',
          baseURL: 'https://evil.example/v1',
        ),
      ),
    );
    expect(await scoped.getApiKey('k'), isNull);
  });

  test('guard: an OpenAI-compatible key goes only to the server it was saved for', () async {
    await store.saveKey(
      ref: 'mine',
      providerType: 'openai-compatible',
      baseURL: 'https://llm.example.com/v1',
      apiKey: 'sk-own',
    );
    expect(
      await store.keyFor(
        'mine',
        providerType: 'openai-compatible',
        baseURL: 'https://llm.example.com/other/v1',
      ),
      'sk-own',
      reason: 'the same origin',
    );
    expect(
      await store.keyFor(
        'mine',
        providerType: 'openai-compatible',
        baseURL: 'https://llm.example.com.evil.example/v1',
      ),
      isNull,
    );
    expect(
      await store.keyFor(
        'mine',
        providerType: 'openai-compatible',
        baseURL: 'http://llm.example.com/v1',
      ),
      isNull,
      reason: 'not over plain http',
    );
  });

  test('guard: a key is sent over https only, or http to this device', () async {
    await expectLater(
      store.saveKey(
        ref: 'x',
        providerType: 'openai-compatible',
        baseURL: 'http://192.168.1.10:11434/v1',
        apiKey: 'k',
      ),
      throwsA(isA<CredentialRefused>()),
    );
    await store.saveKey(
      ref: 'ollama',
      providerType: 'openai-compatible',
      baseURL: 'http://127.0.0.1:11434/v1',
      apiKey: 'k',
    );
    expect(
      await store.keyFor(
        'ollama',
        providerType: 'openai-compatible',
        baseURL: 'http://127.0.0.1:11434/v1',
      ),
      'k',
    );
    expect(
      credentialOriginOf('openai-compatible', 'https://user:pw@host.example/v1'),
      isNull,
      reason: 'no credentials in the address',
    );
    expect(credentialOriginOf('openai-compatible', 'ftp://host.example'), isNull);
    expect(credentialOriginOf('someone-else', null), isNull, reason: 'an unknown provider');
  });

  test(
    'guard: plain http to another computer only for a server, and only where turned on',
    () async {
      const lan = 'http://192.168.1.5:11434/v1';
      Future<void> save(ProviderCredentialStore s, String type) =>
          s.saveKey(ref: 'k', providerType: type, baseURL: lan, apiKey: 'sk-lan');
      await expectLater(save(store, 'openai-compatible'), throwsA(isA<CredentialRefused>()));
      final open = ProviderCredentialStore(vault, plainHttpServers: true);
      for (final type in ['openai', 'anthropic', 'agent-server']) {
        await expectLater(save(open, type), throwsA(isA<CredentialRefused>()), reason: type);
      }
      await save(open, 'openai-compatible');
      Future<String?> at(ProviderCredentialStore s, String baseURL) =>
          s.keyFor('k', providerType: 'openai-compatible', baseURL: baseURL);
      expect(await at(open, lan), 'sk-lan');
      // Bound to that origin as any key is.
      expect(await at(open, 'http://192.168.1.6:11434/v1'), isNull);
      expect(await at(open, 'https://192.168.1.5:11434/v1'), isNull);
      expect(await at(open, 'http://192.168.1.5:8080/v1'), isNull);
      // A store without it hands out nothing for such an address.
      expect(await at(store, lan), isNull);
      final scoped = open.scopedTo(
        _cfg(
          const ProviderModelSpec(
            providerType: 'openai-compatible',
            model: 'm',
            credentialRef: 'k',
            baseURL: lan,
          ),
        ),
      );
      expect(await scoped.getApiKey('k'), 'sk-lan');
    },
  );

  test('guard: an OpenAI-compatible key needs its server', () async {
    await expectLater(
      store.saveKey(ref: 'x', providerType: 'openai-compatible', apiKey: 'k'),
      throwsA(isA<CredentialRefused>().having((e) => e.message, 'message', contains('address'))),
    );
  });

  test('guard: the unscoped store answers nothing', () async {
    await store.saveKey(ref: 'k', providerType: 'openai', apiKey: 'sk-1');
    expect(await store.getApiKey('k'), isNull);
  });

  test('guard: a ref two providers share is answered for neither', () async {
    await store.saveKey(ref: 'k', providerType: 'openai', apiKey: 'sk-1');
    final scoped = store.scopedTo(
      _cfg(
        const ProviderModelSpec(providerType: 'openai', model: 'm', credentialRef: 'k'),
        planner: const ProviderModelSpec(providerType: 'anthropic', model: 'p', credentialRef: 'k'),
      ),
    );
    expect(await scoped.getApiKey('k'), isNull);
  });

  test('guard: a ref no stage names is not answered', () async {
    await store.saveKey(ref: 'k', providerType: 'openai', apiKey: 'sk-1');
    await store.saveKey(ref: 'other', providerType: 'openai', apiKey: 'sk-2');
    final scoped = store.scopedTo(
      _cfg(const ProviderModelSpec(providerType: 'openai', model: 'm', credentialRef: 'k')),
    );
    expect(await scoped.getApiKey('other'), isNull);
  });

  test('a stage override inherits the base provider and its key', () async {
    await store.saveKey(ref: 'k', providerType: 'openai', apiKey: 'sk-1');
    final scoped = store.scopedTo(
      _cfg(
        const ProviderModelSpec(providerType: 'openai', model: 'm', credentialRef: 'k'),
        synthesizer: const StageOverride(model: 'bigger'),
      ),
    );
    expect(await scoped.getApiKey('k'), 'sk-1');
  });

  test('guard: the bindings never carry a key; bad names and empty keys refused', () async {
    await store.saveKey(ref: 'a', providerType: 'google', apiKey: 'AIza-secret');
    final b = await store.bindings();
    expect(b.single.ref, 'a');
    expect(b.single.providerType, 'google');
    expect(b.single.origin, 'https://generativelanguage.googleapis.com');
    expect('${b.single.ref}${b.single.providerType}${b.single.origin}', isNot(contains('secret')));
    await expectLater(
      store.saveKey(ref: '../x', providerType: 'openai', apiKey: 'k'),
      throwsA(isA<CredentialRefused>()),
    );
    await expectLater(
      store.saveKey(ref: 'e', providerType: 'openai', apiKey: '   '),
      throwsA(isA<CredentialRefused>()),
    );
  });

  test('guard: a record that is not ours answers nothing', () async {
    await vault.setSecret('credential:k', 'sk-plain');
    expect(await store.keyFor('k', providerType: 'openai'), isNull);
    await vault.setSecret('credential:k', '{"v":1,"provider":"openai","key":"sk"}');
    expect(await store.keyFor('k', providerType: 'openai'), isNull, reason: 'no origin');
    await vault.setSecret(
      'credential:k',
      '{"v":2,"provider":"openai","origin":"https://api.openai.com","key":"sk"}',
    );
    expect(await store.keyFor('k', providerType: 'openai'), isNull, reason: 'another version');
  });

  test('deleteKey forgets it', () async {
    await store.saveKey(ref: 'k', providerType: 'openai', apiKey: 'sk-1');
    await store.deleteKey('k');
    expect(await store.keyFor('k', providerType: 'openai'), isNull);
    expect(await store.bindings(), isEmpty);
  });

  group('the platform vault (secure storage)', () {
    setUp(() => FlutterSecureStorage.setMockInitialValues({}));

    test('writes go to the platform secure storage, under its namespace only', () async {
      final v = SecureStorageVault(namespace: 'app-a');
      final other = SecureStorageVault(namespace: 'app-b');
      await v.setSecret('credential:k', 'value');
      expect(await v.getSecret('credential:k'), 'value');
      expect(await other.getSecret('credential:k'), isNull);
      expect(await v.listSecretIds(), ['credential:k']);
      expect(await other.listSecretIds(), isEmpty);
      final all = await const FlutterSecureStorage().readAll();
      expect(all.keys, ['app-a/credential:k']);
      await v.deleteSecret('credential:k');
      expect(await v.getSecret('credential:k'), isNull);
    });

    test('defaultVault on a device is the secure storage one', () {
      expect(defaultVault(), isA<SecureStorageVault>());
    });

    test('macOS: the data protection keychain by default, the legacy one when asked', () {
      final byDefault = defaultVault() as SecureStorageVault;
      expect((byDefault.storage.mOptions as MacOsOptions).usesDataProtectionKeychain, isTrue);
      final legacy = defaultVault(macOsDataProtectionKeychain: false) as SecureStorageVault;
      expect((legacy.storage.mOptions as MacOsOptions).usesDataProtectionKeychain, isFalse);
    });
  });
}
