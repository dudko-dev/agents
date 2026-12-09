import 'package:path_provider/path_provider.dart';
import 'package:sembast/sembast_io.dart';

/// The database as a file in the app's support directory (not the documents the person sees).
Future<Database> openPlatformDatabase(String name) async {
  final dir = await getApplicationSupportDirectory();
  await dir.create(recursive: true);
  return databaseFactoryIo.openDatabase('${dir.path}/$name');
}
