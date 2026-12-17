// The self-check's answers of the models on this device (`device_models.dart`:
// `DeviceModelCheck`), kept as one small JSON file beside the models:
// `<the app's support directory>/models/self-check.json` - `{"<model id>": true | false}`. Nothing
// in it but the ids of offered models and whether each drove a tool here.

import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as p;

import '../device_models.dart';

/// The file's name under the models' folder.
const deviceModelChecksFile = 'self-check.json';

class FileDeviceModelCheckStore implements DeviceModelCheckStore {
  FileDeviceModelCheckStore(this.root);

  /// The models' folder (`<the app's support directory>/models`).
  final Future<String> Function() root;

  Future<File> _file() async => File(p.join(await root(), deviceModelChecksFile));

  @override
  Future<Map<String, bool>> read() async {
    final file = await _file();
    if (!await file.exists()) return {};
    final data = jsonDecode(await file.readAsString());
    return {
      if (data is Map)
        for (final MapEntry(:key, :value) in data.entries)
          if (key is String && value is bool) key: value,
    };
  }

  @override
  Future<void> write(String id, bool passed) async {
    final file = await _file();
    final all = await read()
      ..[id] = passed;
    await file.parent.create(recursive: true);
    // Written whole and renamed into place: a cut-off write never leaves half a file.
    final part = File('${file.path}.tmp');
    await part.writeAsString(jsonEncode(all));
    await part.rename(file.path);
  }
}
