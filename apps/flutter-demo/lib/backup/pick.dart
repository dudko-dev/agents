// The platform's file dialogs for a backup: save (a download on the web) and pick a `.zip`.

import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

import 'read.dart';

/// Saves [bytes] as [name]: false when the person cancelled.
Future<bool> saveBackupFile(String name, Uint8List bytes) async {
  final where = await FilePicker.saveFile(
    fileName: name,
    bytes: bytes,
    mimeType: 'application/zip',
  );
  // On the web the browser downloads it: nothing to cancel there.
  return where != null || kIsWeb;
}

/// A backup picked: its bytes (its size checked before they are read), or null.
Future<Uint8List?> pickBackupFile() async {
  final picked = await FilePicker.pickFiles(
    type: FileType.custom,
    allowedExtensions: const ['zip'],
  );
  if (picked.isEmpty) return null;
  final file = picked.first;
  final length = file.lengthSync();
  if (length != null) checkBackupSize(length);
  final bytes = await file.readAsBytes();
  checkBackupSize(bytes.length);
  return bytes;
}
