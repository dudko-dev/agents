// The keys of a backup (`keys.enc.json`), under the person's passphrase - and only then: without
// a passphrase no key is written into the file at all. The app's `backup/keys.ts`, the same
// envelope and the same cryptography (pointycastle, MIT, in place of WebCrypto):
//
// - PBKDF2 with HMAC-SHA-256, [KeyKdf.iterations] rounds, a random 16-byte salt per backup, makes
//   a 256-bit AES-GCM key - off the UI thread (`derive.dart`: it is seconds of work);
// - AES-GCM with a random 12-byte IV and its 128-bit tag: a wrong passphrase, or a changed byte of
//   the salt, the IV or the ciphertext, opens nothing (one refusal for all of them);
// - the additional data binds the keys to the backup they were made with (its manifest's random
//   id): one backup's keys do not open inside another.
//
// On reading, the rounds are taken only between [KeyKdf.iterations] and [KeyKdf.maxIterations] -
// a file that asks for a billion would hang the app.
//
// The passphrase is Unicode-normalised to NFC before the key is made, as the app does
// (`passphrase.normalize('NFC')`, through `unorm_dart`, MIT): one typed with accents composed
// differently - on another device, or in the web app - opens the same keys. Backups made before
// this normalised nothing, so a passphrase that is not NFC is also tried as it was typed.

import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:unorm_dart/unorm_dart.dart' as unorm;

import 'package:pointycastle/export.dart';

import 'derive.dart';

export 'derive.dart' show deriveBackupKey;

class KeyKdf {
  const KeyKdf._();
  static const name = 'PBKDF2';
  static const hash = 'SHA-256';
  static const iterations = 600000;
  static const maxIterations = 6000000;
  static const saltBytes = 16;
}

class KeyCipher {
  const KeyCipher._();
  static const name = 'AES-GCM';
  static const length = 256;
  static const ivBytes = 12;
}

/// The shortest passphrase taken (the app's `PASSPHRASE_MIN`).
const passphraseMin = 12;

/// What is under the passphrase: each provider key (by its ref: provider, origin, key), each
/// MCP server's headers (by the server's name in the backup) and the header values of the sites
/// with keys (by host; the field is there only when there are any).
class KeysPlain {
  const KeysPlain({
    this.providers = const {},
    this.mcpHeaders = const {},
    this.siteHeaders = const {},
  });
  final Map<String, Map<String, String>> providers;
  final Map<String, Map<String, String>> mcpHeaders;
  final Map<String, Map<String, String>> siteHeaders;

  Map<String, Object?> toJson() => {
    'providers': providers,
    'mcpHeaders': mcpHeaders,
    if (siteHeaders.isNotEmpty) 'siteHeaders': siteHeaders,
  };
}

class KeysError implements Exception {
  const KeysError(this.code, this.message);

  /// `passphrase`: it does not open these keys (or the file was changed); `damaged`: not keys.
  final String code;
  final String message;
  @override
  String toString() => 'KeysError($code): $message';
}

final _b64 = RegExp(r'^[A-Za-z0-9+/]*={0,2}$');
final _random = Random.secure();

Uint8List _randomBytes(int n, [Random? random]) =>
    Uint8List.fromList([for (var i = 0; i < n; i++) (random ?? _random).nextInt(256)]);

/// How the key is made from the passphrase: [deriveBackupKey] in the app, a seam for the tests (a
/// cheaper derivation).
typedef DeriveKey = FutureOr<Uint8List> Function(String passphrase, Uint8List salt, int iterations);

/// PBKDF2-HMAC-SHA-256 in Dart, on the calling isolate (seconds at the backup's rounds: the app
/// calls [deriveBackupKey]).

Uint8List pbkdf2Sha256(String passphrase, Uint8List salt, int iterations) {
  final kdf = PBKDF2KeyDerivator(HMac(SHA256Digest(), 64))
    ..init(Pbkdf2Parameters(salt, iterations, KeyCipher.length ~/ 8));
  return kdf.process(Uint8List.fromList(utf8.encode(passphrase)));
}

String keysFormatOf(String backupFormat) => '$backupFormat/keys';

Uint8List _aad(String keysFormat, String backupId) =>
    Uint8List.fromList(utf8.encode('$keysFormat/1/$backupId'));

Uint8List _gcm(bool encrypt, Uint8List key, Uint8List iv, Uint8List aad, Uint8List data) {
  final cipher = GCMBlockCipher(AESEngine())
    ..init(encrypt, AEADParameters(KeyParameter(key), 128, iv, aad));
  return cipher.process(data);
}

/// The keys, encrypted under [passphrase] for the backup [backupId].
Future<Map<String, Object?>> encryptKeys(
  KeysPlain plain,
  String passphrase,
  String backupId, {
  required String backupFormat,
  DeriveKey derive = deriveBackupKey,
  // Seeded only for the fixtures of the web app's tests; the secure generator otherwise.
  Random? random,
}) async {
  if (passphrase.runes.length < passphraseMin) throw const KeysError('passphrase', 'too short');
  final format = keysFormatOf(backupFormat);
  final salt = _randomBytes(KeyKdf.saltBytes, random);
  final iv = _randomBytes(KeyCipher.ivBytes, random);
  final key = await derive(unorm.nfc(passphrase), salt, KeyKdf.iterations);
  final data = _gcm(
    true,
    key,
    iv,
    _aad(format, backupId),
    Uint8List.fromList(utf8.encode(jsonEncode(plain.toJson()))),
  );
  return {
    'format': format,
    'version': 1,
    'kdf': {
      'name': KeyKdf.name,
      'hash': KeyKdf.hash,
      'iterations': KeyKdf.iterations,
      'salt': base64Encode(salt),
    },
    'cipher': {'name': KeyCipher.name, 'length': KeyCipher.length, 'iv': base64Encode(iv)},
    'data': base64Encode(data),
  };
}

/// A checked envelope: what a reader needs besides the passphrase.
class KeysEnvelope {
  const KeysEnvelope(this.iterations, this.salt, this.iv, this.data);
  final int iterations;
  final Uint8List salt;
  final Uint8List iv;
  final Uint8List data;
}

bool _exactly(Map<Object?, Object?> m, Set<String> keys) =>
    m.length == keys.length && m.keys.every(keys.contains);

/// The envelope as read from a file: checked, or `damaged`.
KeysEnvelope parseKeysEnvelope(Object? value, {required String backupFormat}) {
  const damaged = KeysError('damaged', 'not the keys of a backup');
  if (value is! Map || !_exactly(value, const {'format', 'version', 'kdf', 'cipher', 'data'})) {
    throw damaged;
  }
  final kdf = value['kdf'];
  final cipher = value['cipher'];
  final data = value['data'];
  if (value['format'] != keysFormatOf(backupFormat) || value['version'] != 1) throw damaged;
  if (kdf is! Map || !_exactly(kdf, const {'name', 'hash', 'iterations', 'salt'})) throw damaged;
  if (cipher is! Map || !_exactly(cipher, const {'name', 'length', 'iv'})) throw damaged;
  final iterations = kdf['iterations'];
  if (kdf['name'] != KeyKdf.name ||
      kdf['hash'] != KeyKdf.hash ||
      iterations is! int ||
      iterations < KeyKdf.iterations ||
      iterations > KeyKdf.maxIterations ||
      cipher['name'] != KeyCipher.name ||
      cipher['length'] != KeyCipher.length) {
    throw damaged;
  }
  Uint8List bytes(Object? s) {
    if (s is! String || s.length > 16 * 1024 * 1024 || !_b64.hasMatch(s)) throw damaged;
    try {
      return base64Decode(s);
    } on FormatException {
      throw const KeysError('damaged', 'not base64');
    }
  }

  final salt = bytes(kdf['salt']);
  final iv = bytes(cipher['iv']);
  final sealed = bytes(data);
  if (salt.length != KeyKdf.saltBytes || iv.length != KeyCipher.ivBytes || sealed.length < 16) {
    throw const KeysError('damaged', 'a salt, an IV or a ciphertext of the wrong size');
  }
  return KeysEnvelope(iterations, salt, iv, sealed);
}

Map<String, Map<String, String>> _stringMaps(
  Object? v,
  int maxValue, {
  // The longest of the outer and of the inner names.
  int maxKey = 64,
  int maxName = 64,
}) {
  const damaged = KeysError('damaged', 'not the keys of a backup');
  if (v is! Map) throw damaged;
  final out = <String, Map<String, String>>{};
  for (final e in v.entries) {
    final inner = e.value;
    if (e.key is! String || (e.key as String).length > maxKey || inner is! Map) throw damaged;
    final m = <String, String>{};
    for (final f in inner.entries) {
      if (f.key is! String || (f.key as String).length > maxName) throw damaged;
      if (f.value is! String || (f.value as String).length > maxValue) throw damaged;
      m[f.key as String] = f.value as String;
    }
    out[e.key as String] = m;
  }
  return out;
}

/// The keys back, with the passphrase. A wrong passphrase and a changed file are one refusal
/// (`passphrase`): AES-GCM's tag cannot tell them apart, and nothing is opened either way.
Future<KeysPlain> decryptKeys(
  Object? envelope,
  String passphrase,
  String backupId, {
  required String backupFormat,
  DeriveKey derive = deriveBackupKey,
}) async {
  final checked = parseKeysEnvelope(envelope, backupFormat: backupFormat);
  final aad = _aad(keysFormatOf(backupFormat), backupId);
  final normalised = unorm.nfc(passphrase);
  Uint8List? plain;
  // NFC first (the web app and this app since the change); then, only when it differs, the
  // passphrase as typed (a backup this app made before it normalised).
  for (final p in {normalised, passphrase}) {
    // A derivation that fails is not a wrong passphrase: it is the caller's error.
    final key = await derive(p, checked.salt, checked.iterations);
    try {
      plain = _gcm(false, key, checked.iv, aad, checked.data);
      break;
    } on Object {
      continue;
    }
  }
  if (plain == null) {
    throw const KeysError('passphrase', 'the passphrase does not open these keys');
  }
  final Object? value;
  try {
    value = jsonDecode(utf8.decode(plain));
  } on FormatException {
    throw const KeysError('damaged', 'not JSON');
  }
  final siteHeaders = value is Map && value.containsKey('siteHeaders');
  if (value is! Map ||
      !_exactly(value, {'providers', 'mcpHeaders', if (siteHeaders) 'siteHeaders'})) {
    throw const KeysError('damaged', 'not the keys of a backup');
  }
  return KeysPlain(
    // A web server's `headers` field is its whole set as one JSON text (8 values of 4096
    // characters, escaped), as the web app's reader takes it: each value's own cap is
    // `checkKeys`'.
    providers: _stringMaps(value['providers'], 131072),
    mcpHeaders: _stringMaps(value['mcpHeaders'], 8192),
    // By host (at most 253 characters) and header name (at most 100).
    siteHeaders: siteHeaders
        ? _stringMaps(value['siteHeaders'], 8192, maxKey: 253, maxName: 100)
        : const {},
  );
}

/// How hard a passphrase is to guess, as the dialog says it (the app's `passphraseStrength`).
String passphraseStrength(String p) {
  final chars = p.runes.toList();
  if (chars.length < passphraseMin) return 'weak';
  final pool =
      (RegExp('[a-z]').hasMatch(p) ? 26 : 0) +
      (RegExp('[A-Z]').hasMatch(p) ? 26 : 0) +
      (RegExp('[0-9]').hasMatch(p) ? 10 : 0) +
      (RegExp('[^A-Za-z0-9]').hasMatch(p) ? 33 : 0);
  var plain = 0;
  for (var i = 1; i < chars.length; i++) {
    if ((chars[i] - chars[i - 1]).abs() <= 1) plain++;
  }
  final distinct = chars.toSet().length;
  final bits = (chars.length - plain * 0.75) * (log(max(pool, 2)) / ln2);
  if (distinct < 6 || bits < 50) return 'weak';
  return bits >= 80 ? 'strong' : 'fair';
}
