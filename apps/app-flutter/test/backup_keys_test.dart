// The backup's keys (`lib/backup/keys.dart`): derived off the UI thread (`derive.dart` - the same
// bytes as the Dart PBKDF2 the backups were made with, on an isolate of its own; the browser's side
// is `test/web/derive_web_test.dart`), and read with the sizes the web app writes.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_app/backup/keys.dart';
import 'package:flutter_test/flutter_test.dart';

Uint8List _bytes(String s) => Uint8List.fromList(utf8.encode(s));

/// How often the event loop turned while [work] ran.
Future<int> _turns(Future<Object?> Function() work) async {
  var turns = 0;
  final timer = Timer.periodic(const Duration(milliseconds: 5), (_) => turns++);
  try {
    await work();
  } finally {
    timer.cancel();
  }
  return turns;
}

void main() {
  test('guard: PBKDF2-SHA256 as RFC 7914 gives it, on an isolate of its own', () async {
    expect(await deriveBackupKey('passwd', _bytes('salt'), 1), [
      0x55, 0xac, 0x04, 0x6e, 0x56, 0xe3, 0x08, 0x9f, 0xec, 0x16, 0x91, 0xc2, 0x25, 0x44, //
      0xb6, 0x05, 0xf9, 0x41, 0x85, 0x21, 0x6d, 0xde, 0x04, 0x65, 0xe6, 0x8b, 0x9d, 0x57, //
      0xc2, 0x0d, 0xac, 0xbc, //
    ]);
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

  test('a web server\'s whole header set fits, as the web app takes it', () async {
    Uint8List derive(String passphrase, Uint8List salt, int iterations) => Uint8List(32);
    const id = '11111111-2222-4333-8444-555555555555';
    Future<KeysPlain> round(KeysPlain plain) async => decryptKeys(
      await encryptKeys(
        plain,
        'a passphrase of twelve',
        id,
        backupFormat: 'dudko-agent-web-backup',
        derive: derive,
      ),
      'a passphrase of twelve',
      id,
      backupFormat: 'dudko-agent-web-backup',
      derive: derive,
    );
    KeysPlain providers(int n) => KeysPlain(
      providers: {
        'mine': {'headers': 'x' * n},
      },
    );
    KeysPlain headers(int n) => KeysPlain(
      mcpHeaders: {
        'docs': {'X-Key': 'x' * n},
      },
    );
    final damaged = throwsA(isA<KeysError>().having((e) => e.code, 'code', 'damaged'));
    expect((await round(providers(131072))).providers['mine']!['headers'], hasLength(131072));
    await expectLater(round(providers(131073)), damaged);
    expect((await round(headers(8192))).mcpHeaders['docs']!['X-Key'], hasLength(8192));
    await expectLater(round(headers(8193)), damaged);
  });

  test('guard: making and opening the keys leaves the calling isolate free', () async {
    const plain = KeysPlain(
      providers: {
        'google': {'key': 'FAKE-not-real-0001'},
      },
    );
    const id = '11111111-2222-4333-8444-555555555555';
    const passphrase = 'a passphrase of twelve';
    Map<String, Object?>? envelope;
    // The real 600,000 rounds, by the defaults: on this isolate not one timer would fire.
    final making = await _turns(
      () async =>
          envelope = await encryptKeys(plain, passphrase, id, backupFormat: 'dudko-agent-backup'),
    );
    expect(making, greaterThan(10));
    final opening = await _turns(
      () => decryptKeys(envelope, passphrase, id, backupFormat: 'dudko-agent-backup'),
    );
    expect(opening, greaterThan(10));
  }, timeout: const Timeout(Duration(minutes: 3)));
}
