// The SQL engine's notices in the app's licences (`LicenseRegistry`). SQLite is in the public
// domain: no notice is required, it is named all the same. On the web the engine is
// @sqlite.org/sqlite-wasm (its wrapper Apache-2.0, with Emscripten's notices): its LICENSE.md is
// served next to the worker (web/sqlite/, tool/sql_worker.mjs) and read from there.
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

const sqliteNotice =
    'SQLite is in the public domain (https://sqlite.org/copyright.html).\n\n'
    'The author disclaims copyright to this source code. In place of a legal notice, here is a '
    'blessing:\n\n'
    'May you do good and not evil.\n'
    'May you find forgiveness for yourself and forgive others.\n'
    'May you share freely, never taking more than you give.';

var _registered = false;

/// Adds SQLite's notice (and, on the web, sqlite-wasm's licence) to the app's licences, once.
void registerSqlLicences({String? wasmLicenceUrl}) {
  if (_registered) return;
  _registered = true;
  LicenseRegistry.addLicense(() async* {
    yield const LicenseEntryWithLineBreaks(['SQLite'], sqliteNotice);
    final url = wasmLicenceUrl;
    if (url == null) return;
    var text = 'Apache License 2.0: $url';
    try {
      final r = await http.get(Uri.base.resolve(url));
      if (r.statusCode == 200 && r.body.length < 100000) text = r.body;
    } catch (_) {}
    yield LicenseEntryWithLineBreaks(['@sqlite.org/sqlite-wasm'], text);
  });
}
