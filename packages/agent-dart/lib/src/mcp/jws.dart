// JWS signatures for a `private_key_jwt` client assertion (the browser core signs with WebCrypto,
// the Node core with node:crypto; here pointycastle, MIT): ES256 / ES384 / ES512 (ECDSA on P-256 /
// P-384 / P-521, the signature as the fixed-size `r || s` JWS wants), RS256 / RS384 / RS512
// (RSASSA-PKCS1-v1_5) and PS256 / PS384 / PS512 (RSASSA-PSS, the salt as long as the hash). The
// key is a private JWK; one that does not fit the algorithm - another curve, a public key, an RSA
// key for ECDSA - is refused, never used under another name.

import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:pointycastle/export.dart';

BigInt _int(Object? b64) {
  if (b64 is! String || b64.isEmpty) throw ArgumentError('not a key');
  final bytes = base64Url.decode(base64Url.normalize(b64));
  var n = BigInt.zero;
  for (final b in bytes) {
    n = (n << 8) | BigInt.from(b);
  }
  return n;
}

Uint8List _fixed(BigInt n, int length) {
  final out = Uint8List(length);
  var v = n;
  for (var i = length - 1; i >= 0; i--) {
    out[i] = (v & BigInt.from(0xff)).toInt();
    v = v >> 8;
  }
  if (v != BigInt.zero) throw StateError('value too large');
  return out;
}

Digest _digest(String bits) => switch (bits) {
  '256' => SHA256Digest(),
  '384' => SHA384Digest(),
  '512' => SHA512Digest(),
  _ => throw ArgumentError('unknown hash'),
};

SecureRandom _random() {
  final r = math.Random.secure();
  return FortunaRandom()
    ..seed(KeyParameter(Uint8List.fromList(List.generate(32, (_) => r.nextInt(256)))));
}

/// The JWS signature of [input] under [algorithm] with the private JWK [jwk]. Throws on a key that
/// does not fit.
Uint8List jwsSign(String algorithm, Map<String, Object?> jwk, List<int> input) {
  if (algorithm.length != 5) throw ArgumentError('unknown algorithm');
  final family = algorithm.substring(0, 2);
  final bits = algorithm.substring(2);
  final data = Uint8List.fromList(input);
  if (family == 'ES') {
    final (curve, size) = switch (bits) {
      '256' => ('P-256', 32),
      '384' => ('P-384', 48),
      '512' => ('P-521', 66),
      _ => throw ArgumentError('unknown algorithm'),
    };
    if (jwk['kty'] != 'EC' || jwk['crv'] != curve) throw ArgumentError('key does not fit');
    final domain = switch (curve) {
      'P-256' => ECCurve_secp256r1(),
      'P-384' => ECCurve_secp384r1(),
      _ => ECCurve_secp521r1(),
    };
    final key = ECPrivateKey(_int(jwk['d']), domain);
    // Deterministic nonces (RFC 6979): no randomness to get wrong.
    final signer = ECDSASigner(_digest(bits), HMac(_digest(bits), bits == '256' ? 64 : 128))
      ..init(true, PrivateKeyParameter<ECPrivateKey>(key));
    final sig = signer.generateSignature(data) as ECSignature;
    final s = sig.normalize(domain);
    return Uint8List.fromList([..._fixed(s.r, size), ..._fixed(s.s, size)]);
  }
  if (family == 'RS' || family == 'PS') {
    if (jwk['kty'] != 'RSA') throw ArgumentError('key does not fit');
    final key = RSAPrivateKey(
      _int(jwk['n']),
      _int(jwk['d']),
      jwk['p'] is String ? _int(jwk['p']) : null,
      jwk['q'] is String ? _int(jwk['q']) : null,
    );
    if (family == 'RS') {
      final oid = switch (bits) {
        '256' => '0609608648016503040201',
        '384' => '0609608648016503040202',
        '512' => '0609608648016503040203',
        _ => throw ArgumentError('unknown algorithm'),
      };
      final signer = RSASigner(_digest(bits), oid)
        ..init(true, PrivateKeyParameter<RSAPrivateKey>(key));
      return signer.generateSignature(data).bytes;
    }
    final saltLength = int.parse(bits) ~/ 8;
    final signer = PSSSigner(RSAEngine(), _digest(bits), _digest(bits))
      ..init(
        true,
        ParametersWithSaltConfiguration(
          PrivateKeyParameter<RSAPrivateKey>(key),
          _random(),
          saltLength,
        ),
      );
    return signer.generateSignature(data).bytes;
  }
  throw ArgumentError('unknown algorithm');
}

String _b64Int(BigInt n, int length) => base64Url.encode(_fixed(n, length)).replaceAll('=', '');

/// A new P-256 key pair for ES256 as a private JWK (`kty`, `crv`, `x`, `y`, `d`), from a secure
/// random source: what a host keeps in its secure storage and hands to [jwsSign] at signing time.
Map<String, Object?> generateEs256PrivateJwk() {
  final generator = ECKeyGenerator()
    ..init(ParametersWithRandom(ECKeyGeneratorParameters(ECCurve_secp256r1()), _random()));
  final pair = generator.generateKeyPair();
  final private = pair.privateKey;
  final public = pair.publicKey;
  return {
    'kty': 'EC',
    'crv': 'P-256',
    'x': _b64Int(public.Q!.x!.toBigInteger()!, 32),
    'y': _b64Int(public.Q!.y!.toBigInteger()!, 32),
    'd': _b64Int(private.d!, 32),
  };
}

/// The public half of a JWK: its private members (`d`, `p`, `q`, `dp`, `dq`, `qi`, `k`, `oth`)
/// left out.
Map<String, Object?> publicJwkOf(Map<String, Object?> jwk) => {
  for (final e in jwk.entries)
    if (!const {'d', 'p', 'q', 'dp', 'dq', 'qi', 'k', 'oth'}.contains(e.key)) e.key: e.value,
};
