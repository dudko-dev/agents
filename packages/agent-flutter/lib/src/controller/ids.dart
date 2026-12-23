// Ids made on this side: of a message sent to a gateway, of a run named before it begins.
import 'dart:math';

final _random = Random.secure();

/// A random UUID v4.
String newUuid() {
  const hex = '0123456789abcdef';
  String part(int n) => List.generate(n, (_) => hex[_random.nextInt(16)]).join();
  return '${part(8)}-${part(4)}-4${part(3)}-${'89ab'[_random.nextInt(4)]}${part(3)}-${part(12)}';
}
