// The platform's file picker for a skill: a `.md`, `.markdown`, `.zip` or `.skill` (the app's
// `accept`). Its size, where the platform says it, is checked before a byte is read.

import 'package:file_picker/file_picker.dart';

import 'skills_section.dart';

Future<PickedSkillFile?> pickSkillFile() async {
  final picked = await FilePicker.pickFiles(
    type: FileType.custom,
    allowedExtensions: const ['md', 'markdown', 'zip', 'skill'],
  );
  if (picked.isEmpty) return null;
  final file = picked.first;
  return PickedSkillFile(name: file.name, length: file.lengthSync(), read: file.readAsBytes);
}
