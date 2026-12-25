// The backup's key derivation on the web (`lib/backup/derive_web.dart`): WebCrypto gives the bytes
// the Dart PBKDF2 gives, without holding the page's thread.
//
//   flutter test --platform chrome test/web/derive_web_test.dart

@TestOn('browser')
library;

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_app/backup/keys.dart';
import 'package:flutter_test/flutter_test.dart';

Uint8List _bytes(String s) => Uint8List.fromList(utf8.encode(s));

void main() {
  test('guard: WebCrypto derives what the Dart PBKDF2 does', () async {
    expect(await deriveBackupKey('Password', _bytes('NaCl'), 80000), [
      0x4d, 0xdc, 0xd8, 0xf6, 0x0b, 0x98, 0xbe, 0x21, 0x83, 0x0c, 0xee, 0x5e, 0xf2, 0x27, //
      0x01, 0xf9, 0x64, 0x1a, 0x44, 0x18, 0xd0, 0x4c, 0x04, 0x14, 0xae, 0xff, 0x08, 0x87, //
      0x6b, 0x34, 0xab, 0x56, //
    ]);
    const unicode = 'Caf\u00e9 \u043f\u0430\u0440\u043e\u043b\u044c \ud83d\udd11';
    expect(
      await deriveBackupKey(unicode, _bytes('salt'), 1000),
      pbkdf2Sha256(unicode, _bytes('salt'), 1000),
    );
  });

  test('guard: the real rounds leave the page\'s thread free', () async {
    var turns = 0;
    final timer = Timer.periodic(const Duration(milliseconds: 5), (_) => turns++);
    final took = Stopwatch()..start();
    await deriveBackupKey('a passphrase of twelve', _bytes('0123456789abcdef'), KeyKdf.iterations);
    took.stop();
    timer.cancel();
    // ignore: avoid_print
    print('WebCrypto, ${KeyKdf.iterations} rounds: ${took.elapsedMilliseconds} ms, $turns turns');
    expect(turns, greaterThan(2));
  });
}
