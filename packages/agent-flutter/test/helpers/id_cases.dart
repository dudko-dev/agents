// The contract's fixture of keys (`fixtures/legacy/ids.json`: made by code written apart from every
// store): each key and the id the contract gives it. The live stores and the migration are both held
// to it.

import 'dart:convert';
import 'dart:io';

class IdCase {
  IdCase(this.note, this.key, this.id);
  final String note;
  final String key;
  final String id;

  /// The key itself, when the id is not it.
  String? get legacyKey => id == key ? null : key;
}

String _parts(Object? parts) {
  final out = StringBuffer();
  for (final piece in parts! as List<Object?>) {
    final p = piece! as List<Object?>;
    out.write((p[0]! as String) * (p[1]! as int));
  }
  return out.toString();
}

List<IdCase> idCases() {
  final file = File('../agent-protocol/storage/fixtures/legacy/ids.json');
  final doc = jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
  return [
    for (final c in (doc['cases']! as List<Object?>).cast<Map<String, Object?>>())
      IdCase(
        c['note']! as String,
        c['keyParts'] != null ? _parts(c['keyParts']) : c['key']! as String,
        c['idParts'] != null ? _parts(c['idParts']) : c['id']! as String,
      ),
  ];
}
