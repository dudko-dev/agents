import 'package:sembast/sembast.dart';

Future<Database> openReadOnly(String path, {void Function()? onBlocked}) =>
    throw UnsupportedError('There is no old database on this platform: nothing to migrate.');

Future<({int size, int modified})?> statOf(String path) async => null;

Future<bool> exists(String path) async => false;

const bool lookNeedsLock = false;

Future<Database> openWritable(String path, {void Function()? onBlocked}) =>
    throw UnsupportedError('There is no old database on this platform.');

Future<void> delete(String path) async {}
