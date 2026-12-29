// The direction a piece of text reads in, from its first strong character (the web's
// `dir="auto"`): an Arabic or Hebrew message is laid out right to left in a left-to-right chat,
// and an English one left to right in a right-to-left chat.

import 'package:flutter/painting.dart' show TextDirection;

final _strong = RegExp(r'[\p{L}\u200E\u200F]', unicode: true);
final _rightToLeft = RegExp(
  r'[\u200F\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]',
  unicode: true,
);
// A fenced block of code says nothing about the language of the words around it.
final _fenced = RegExp(r'```[\s\S]*?(```|$)');

/// Null where [text] has no letter: the direction around it stands.
TextDirection? directionOf(String text) {
  final first = _strong.firstMatch(text.contains('```') ? text.replaceAll(_fenced, '') : text);
  if (first == null) return null;
  return _rightToLeft.hasMatch(first[0]!) ? TextDirection.rtl : TextDirection.ltr;
}
