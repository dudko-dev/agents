// ignore_for_file: non_constant_identifier_names

// The bindings of src/dudko_sqlite.c, the library the build hook compiles (its asset id is this
// file's URI). Every function returns to Dart without ever calling into it: SQLite's two
// callbacks (the authorizer, the progress handler) are C.

import 'dart:ffi';

import 'package:ffi/ffi.dart';

final class DsqHandle extends Opaque {}

final class DsqStmt extends Opaque {}

// The guards a database is opened with (`DSQ_*` in the C file). The engine always passes all of
// them; a test turns one off to see the next layer hold on its own.
const dsqAuthorizer = 1;
const dsqLimits = 2;
const dsqDeadline = 4;
const dsqAll = 7;

// SQLite's result codes the engine reads.
const sqliteOk = 0;
const sqliteRow = 100;
const sqliteDone = 101;

// SQLite's fundamental types.
const sqliteInteger = 1;
const sqliteFloat = 2;
const sqliteText = 3;
const sqliteBlob = 4;
const sqliteNull = 5;

@Native<Pointer<DsqHandle> Function(Int64, Int32, Int64, Int32)>()
external Pointer<DsqHandle> dsq_open(
  int maxDatabaseBytes,
  int maxValueBytes,
  int heapLimit,
  int guards,
);

@Native<Void Function(Pointer<DsqHandle>)>()
external void dsq_close(Pointer<DsqHandle> h);

@Native<Void Function(Pointer<Void>)>()
external void dsq_finalize(Pointer<Void> h);

@Native<Int64 Function()>()
external int dsq_live();

@Native<Void Function(Pointer<DsqHandle>, Int64)>()
external void dsq_arm(Pointer<DsqHandle> h, int budgetUs);

@Native<Void Function(Pointer<DsqHandle>)>()
external void dsq_disarm(Pointer<DsqHandle> h);

@Native<Int32 Function(Pointer<DsqHandle>)>()
external int dsq_interrupted(Pointer<DsqHandle> h);

@Native<Int32 Function(Pointer<DsqHandle>, Pointer<Utf8>)>()
external int dsq_exec(Pointer<DsqHandle> h, Pointer<Utf8> sql);

@Native<Pointer<Utf8> Function(Pointer<DsqHandle>)>()
external Pointer<Utf8> dsq_errmsg(Pointer<DsqHandle> h);

@Native<Int32 Function(Pointer<Utf8>)>()
external int dsq_complete(Pointer<Utf8> sql);

@Native<Int64 Function(Pointer<DsqHandle>)>()
external int dsq_changes(Pointer<DsqHandle> h);

@Native<Int32 Function(Pointer<DsqHandle>, Pointer<Utf8>, Int32, Pointer<Pointer<DsqStmt>>)>()
external int dsq_prepare(
  Pointer<DsqHandle> h,
  Pointer<Utf8> sql,
  int len,
  Pointer<Pointer<DsqStmt>> out,
);

@Native<Int32 Function(Pointer<DsqStmt>)>()
external int dsq_step(Pointer<DsqStmt> s);

@Native<Int32 Function(Pointer<DsqStmt>)>()
external int dsq_reset(Pointer<DsqStmt> s);

@Native<Int32 Function(Pointer<DsqStmt>)>()
external int dsq_clear_bindings(Pointer<DsqStmt> s);

@Native<Int32 Function(Pointer<DsqStmt>)>()
external int dsq_finalize_stmt(Pointer<DsqStmt> s);

@Native<Int32 Function(Pointer<DsqStmt>)>()
external int dsq_column_count(Pointer<DsqStmt> s);

@Native<Pointer<Utf8> Function(Pointer<DsqStmt>, Int32)>()
external Pointer<Utf8> dsq_column_name(Pointer<DsqStmt> s, int i);

@Native<Int32 Function(Pointer<DsqStmt>, Int32)>()
external int dsq_column_type(Pointer<DsqStmt> s, int i);

@Native<Int64 Function(Pointer<DsqStmt>, Int32)>()
external int dsq_column_int64(Pointer<DsqStmt> s, int i);

@Native<Double Function(Pointer<DsqStmt>, Int32)>()
external double dsq_column_double(Pointer<DsqStmt> s, int i);

@Native<Pointer<Uint8> Function(Pointer<DsqStmt>, Int32)>()
external Pointer<Uint8> dsq_column_text(Pointer<DsqStmt> s, int i);

@Native<Int32 Function(Pointer<DsqStmt>, Int32)>()
external int dsq_column_bytes(Pointer<DsqStmt> s, int i);

@Native<Int32 Function(Pointer<DsqStmt>)>()
external int dsq_bind_parameter_count(Pointer<DsqStmt> s);

@Native<Int32 Function(Pointer<DsqStmt>, Pointer<Utf8>)>()
external int dsq_bind_parameter_index(Pointer<DsqStmt> s, Pointer<Utf8> name);

@Native<Int32 Function(Pointer<DsqStmt>, Int32)>()
external int dsq_bind_null(Pointer<DsqStmt> s, int i);

@Native<Int32 Function(Pointer<DsqStmt>, Int32, Int64)>()
external int dsq_bind_int64(Pointer<DsqStmt> s, int i, int v);

@Native<Int32 Function(Pointer<DsqStmt>, Int32, Double)>()
external int dsq_bind_double(Pointer<DsqStmt> s, int i, double v);

@Native<Int32 Function(Pointer<DsqStmt>, Int32, Pointer<Utf8>, Int32)>()
external int dsq_bind_text(Pointer<DsqStmt> s, int i, Pointer<Utf8> v, int len);

/// The address of `dsq_finalize`, for a [NativeFinalizer].
final Pointer<NativeFinalizerFunction> dsqFinalizer = Native.addressOf<NativeFinalizerFunction>(
  dsq_finalize,
);
