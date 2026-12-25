// The key derivation on the web: the browser's own PBKDF2 (WebCrypto's `deriveBits`), as the web
// app's `backup/keys.ts` derives it (`derive.dart`).

import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

/// A 256-bit key from [passphrase] (its UTF-8 bytes) and [salt], [iterations] rounds of
/// PBKDF2-SHA-256: the bytes `keys.dart`'s `pbkdf2Sha256` makes, computed off the page's thread.
Future<Uint8List> deriveBackupKey(String passphrase, Uint8List salt, int iterations) async {
  final subtle = web.window.crypto.subtle;
  final material = await subtle
      .importKey(
        'raw',
        Uint8List.fromList(utf8.encode(passphrase)).toJS,
        'PBKDF2'.toJS,
        false,
        ['deriveBits'.toJS].toJS,
      )
      .toDart;
  final algorithm = JSObject()
    ..setProperty('name'.toJS, 'PBKDF2'.toJS)
    ..setProperty('hash'.toJS, 'SHA-256'.toJS)
    ..setProperty('salt'.toJS, salt.toJS)
    ..setProperty('iterations'.toJS, iterations.toJS);
  final bits = await subtle.deriveBits(algorithm, material, 256).toDart;
  return Uint8List.fromList(bits.toDart.asUint8List());
}
