import 'package:sembast_web/sembast_web.dart';

/// The database in the browser's IndexedDB (this origin's).
Future<Database> openPlatformDatabase(String name) => databaseFactoryWeb.openDatabase(name);
