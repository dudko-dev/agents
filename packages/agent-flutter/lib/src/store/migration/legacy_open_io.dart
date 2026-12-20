import 'package:sembast/sembast_io.dart';

Future<Database> openReadOnly(String path) =>
    databaseFactoryIo.openDatabase(path, mode: DatabaseMode.readOnly);
