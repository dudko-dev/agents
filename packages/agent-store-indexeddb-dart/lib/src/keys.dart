// The keys of IndexedDB: a key is an array of parts, and a string part is remapped (see order.dart)
// so that IndexedDB's order is the contract's.
import 'dart:js_interop';

import 'order.dart';

export 'order.dart';

/// Above every string and number: the upper end of "every key that starts with these parts". An
/// array sorts after numbers and strings in IndexedDB, and [keyPart] makes this one an empty array
/// (no key of this package has an array for a part).
final class Top {
  const Top();
}

const Top top = Top();

/// The key part for a value of a key: a string is remapped, a number is as it is.
JSAny keyPart(Object part) {
  if (part is String) return ck(part).toJS;
  if (part is num) return part.toJS;
  if (part is Top) return <JSAny?>[].toJS;
  throw ArgumentError('not a key part: $part');
}

/// The key made of [parts] (each remapped as [keyPart] says).
JSArray<JSAny?> keyOfParts(List<Object> parts) => <JSAny?>[for (final p in parts) keyPart(p)].toJS;
