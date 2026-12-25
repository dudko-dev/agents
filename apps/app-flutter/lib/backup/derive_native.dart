// The key derivation off the web: `keys.dart`'s PBKDF2 on an isolate of its own (`derive.dart`).

import 'dart:isolate';
import 'dart:typed_data';

import 'keys.dart' show pbkdf2Sha256;

/// [pbkdf2Sha256] of the three, never on the UI's isolate.
Future<Uint8List> deriveBackupKey(String passphrase, Uint8List salt, int iterations) =>
    Isolate.run(() => pbkdf2Sha256(passphrase, salt, iterations));
