// `flutter test integration_test -d <device>`: the same check in the app on a device or a
// simulator (iOS).
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:native_check/native_check.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('both SQLite libraries load and the store runs', (tester) async {
    final r = await nativeCheck();
    expect(r.storeLibrary, expectedSqlite);
    expect(r.sandboxLibrary, expectedSqlite);
    expect(r.stored, {'chat': 'Hi', 'blob': 'hello'});
  });
}
