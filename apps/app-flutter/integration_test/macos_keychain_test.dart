// The vault of the macOS build from the site, on a real keychain (flutter-platforms.yml, macOS):
// it is the legacy keychain, which the plugin cannot list (`vault_io.dart`, `keepsIds`).
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('a key saved in the legacy keychain is found at the next start', (_) async {
    SecretVault open() =>
        defaultVault(namespace: 'dudko-agent-ci', macOsDataProtectionKeychain: false);
    const plugin = FlutterSecureStorage(mOptions: MacOsOptions(usesDataProtectionKeychain: false));
    final keys = ProviderCredentialStore(open());
    await keys.saveKey(ref: 'ci', providerType: 'google', apiKey: 'not-a-key');
    // Why the vault keeps its own list (in the log: the plugin may learn to do this one day).
    try {
      debugPrint('readAll: ${(await plugin.readAll()).length} entries');
    } on PlatformException catch (e) {
      debugPrint('readAll: refused, ${e.code} ${e.message}');
    }
    final again = ProviderCredentialStore(open());
    expect([for (final b in await again.bindings()) b.ref], ['ci']);
    expect(await again.keyFor('ci', providerType: 'google'), 'not-a-key');
    await again.deleteKey('ci');
    expect(await ProviderCredentialStore(open()).bindings(), isEmpty);
  });
}
