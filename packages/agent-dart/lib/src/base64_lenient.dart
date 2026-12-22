// Base64 as the browser reads it (`atob`: the HTML standard's "forgiving-base64 decode"), for the
// files of the workspace: what the browser core opens, this opens too. No padding is needed, ASCII
// whitespace is ignored and the bits left over in the last character are dropped - and the url
// alphabet, which `base64Decode` takes and `atob` does not, stays taken.

import 'dart:convert';
import 'dart:typed_data';

const _alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
final _space = RegExp(r'[\t\n\f\r ]+');
final _padding = RegExp(r'={1,2}$');
final _characters = RegExp(r'^[A-Za-z0-9+/]*$');

/// The bytes [input] says. Whatever `base64Decode` takes gives what it gives; what is not base64
/// for `atob` either (in either alphabet) throws `base64Decode`'s [FormatException].
Uint8List base64DecodeLenient(String input) {
  try {
    return base64Decode(input);
  } on FormatException {
    var text = input.replaceAll(_space, '').replaceAll('-', '+').replaceAll('_', '/');
    if (text.length % 4 == 0) text = text.replaceFirst(_padding, '');
    final rest = text.length % 4;
    if (rest == 1 || !_characters.hasMatch(text)) rethrow;
    if (rest > 0) {
      // The last character of a group cut short has bits no byte takes (4 of them after two
      // characters, 2 after three), which `base64Decode` wants to be zero.
      final value = _alphabet.indexOf(text[text.length - 1]);
      final kept = _alphabet[value & (rest == 2 ? 0x30 : 0x3c)];
      text = '${text.substring(0, text.length - 1)}$kept${'=' * (4 - rest)}';
    }
    return base64Decode(text);
  }
}
