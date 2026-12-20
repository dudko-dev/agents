import 'package:sembast/sembast.dart';

Future<Database> openReadOnly(String path) =>
    throw UnsupportedError('There is no SQLite backend in a browser: nothing to migrate to.');

Future<({int size, int modified})?> statOf(String path) async => null;
