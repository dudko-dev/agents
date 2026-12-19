// `flutter test`: the check on the host VM (macOS, Windows, Linux).
import 'package:flutter_test/flutter_test.dart';
import 'package:native_check/native_check.dart';

void main() {
  test('both SQLite libraries load and the store runs', () async {
    final r = await nativeCheck();
    expect(r.storeLibrary, expectedSqlite);
    expect(r.sandboxLibrary, expectedSqlite);
    expect(r.stored, {'chat': 'Hi', 'blob': 'hello'});
  });
}
