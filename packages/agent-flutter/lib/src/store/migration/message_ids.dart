// The ids of the messages of an OLD chat, by the storage contract's rules
// (`packages/agent-protocol/storage/reference/backup.ts`, `fixMessageIds`; README "Reading a backup
// whole"): the same chat gives the same ids, here and in every other implementation.
//
// - a message with no id gets `legacy-` and the lower-case base32 (RFC 4648, no padding) of the
//   SHA-256 of `"<chatId>\n<index>"` - the chat's key as the old store has it, the message's place
//   in the chat counted from 0;
// - an id that is empty, has a control character (or is longer than an id may be) is `legacyId` of
//   itself, and the original is kept as the row's `legacyKey`;
// - a repeated id: the first message keeps it, each later one is `<id>~<k>` for the smallest k >= 2
//   that no message of the chat has as its id (the ids as given count, and those made so far).

import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_store/ports.dart';

const _alphabet = 'abcdefghijklmnopqrstuvwxyz234567';

/// RFC 4648 base32, lower case, no padding.
String base32(Uint8List bytes) {
  final out = StringBuffer();
  var bits = 0;
  var value = 0;
  for (final byte in bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out.write(_alphabet[(value >> (bits - 5)) & 31]);
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out.write(_alphabet[(value << (5 - bits)) & 31]);
  return '$out';
}

/// The id of the message at [index] of the chat [chatId] when it has none.
String generatedMessageId(String chatId, int index) =>
    'legacy-${base32(Uint8List.fromList(sha256.convert(utf8.encode('$chatId\n$index')).bytes))}';

/// An id the ports cannot hold as it is: empty, with a control character, or too long.
bool breaksIdRules(String id) =>
    id.isEmpty || id.runes.length > idMaxChars || id.runes.any((c) => c < 0x20 || c == 0x7f);

String _withSuffix(String id, int k) {
  final suffix = '~$k';
  return '${String.fromCharCodes(id.runes.take(idMaxChars - suffix.length))}$suffix';
}

/// [ids] made different, nothing dropped (see above): the same list gives the same ids.
List<String> uniqueMessageIds(List<String> ids) {
  final given = ids.toSet();
  final taken = <String>{};
  return [
    for (final id in ids)
      () {
        var own = id;
        for (var k = 2; taken.contains(own); k++) {
          own = _withSuffix(id, k);
          if (given.contains(own)) own = id;
        }
        taken.add(own);
        return own;
      }(),
  ];
}
