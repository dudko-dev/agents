// ignore_for_file: non_constant_identifier_names

// The bindings of src/dudko_quickjs.c, the library the build hook compiles (its asset id is this
// file's URI). Every function returns to Dart without ever calling into it.

import 'dart:ffi';

import 'package:ffi/ffi.dart';

final class QjsHandle extends Opaque {}

@Native<Pointer<QjsHandle> Function(Int64, Int64, Int64, Int32, Int32)>()
external Pointer<QjsHandle> qjsf_new(
  int memoryLimit,
  int stackBytes,
  int maxOut,
  int maxTimers,
  int maxHostCalls,
);

@Native<Void Function(Pointer<QjsHandle>)>()
external void qjsf_free(Pointer<QjsHandle> h);

@Native<Void Function(Pointer<Void>)>()
external void qjsf_finalize(Pointer<Void> h);

@Native<Int64 Function()>()
external int qjsf_live();

@Native<Void Function(Pointer<QjsHandle>, Int64)>()
external void qjsf_arm(Pointer<QjsHandle> h, int budgetUs);

@Native<Void Function(Pointer<QjsHandle>)>()
external void qjsf_stop(Pointer<QjsHandle> h);

@Native<Int32 Function(Pointer<QjsHandle>)>()
external int qjsf_interrupted(Pointer<QjsHandle> h);

@Native<Int32 Function(Pointer<QjsHandle>)>()
external int qjsf_oom(Pointer<QjsHandle> h);

@Native<Int32 Function(Pointer<QjsHandle>, Pointer<Utf8>)>()
external int qjsf_add_op(Pointer<QjsHandle> h, Pointer<Utf8> op);

@Native<Void Function(Pointer<QjsHandle>)>()
external void qjsf_enable_modules(Pointer<QjsHandle> h);

@Native<
  Int32 Function(Pointer<QjsHandle>, Pointer<Utf8>, Pointer<Utf8>, Int64, Pointer<Utf8>, Int64)
>()
external int qjsf_add_module(
  Pointer<QjsHandle> h,
  Pointer<Utf8> path,
  Pointer<Utf8> source,
  int sourceLen,
  Pointer<Utf8> es,
  int esLen,
);

@Native<Int32 Function(Pointer<QjsHandle>)>()
external int qjsf_host_object(Pointer<QjsHandle> h);

@Native<
  Int32 Function(
    Pointer<QjsHandle>,
    Pointer<Utf8>,
    Int64,
    Pointer<Utf8>,
    Int32,
    Pointer<Int32>,
    Pointer<Int32>,
  )
>()
external int qjsf_eval(
  Pointer<QjsHandle> h,
  Pointer<Utf8> code,
  int len,
  Pointer<Utf8> filename,
  int flags,
  Pointer<Int32> out,
  Pointer<Int32> ns,
);

@Native<Int32 Function(Pointer<QjsHandle>, Int32, Int32, Pointer<Int32>, Pointer<Int32>)>()
external int qjsf_call(
  Pointer<QjsHandle> h,
  int fn,
  int argc,
  Pointer<Int32> argv,
  Pointer<Int32> out,
);

@Native<Int32 Function(Pointer<QjsHandle>, Int32, Pointer<Utf8>, Pointer<Int32>)>()
external int qjsf_get(Pointer<QjsHandle> h, int obj, Pointer<Utf8> name, Pointer<Int32> out);

@Native<Int32 Function(Pointer<QjsHandle>, Pointer<Utf8>, Int64)>()
external int qjsf_string(Pointer<QjsHandle> h, Pointer<Utf8> s, int len);

@Native<Int32 Function(Pointer<QjsHandle>, Double)>()
external int qjsf_number(Pointer<QjsHandle> h, double n);

@Native<Void Function(Pointer<QjsHandle>, Int32)>()
external void qjsf_release(Pointer<QjsHandle> h, int id);

@Native<Pointer<Utf8> Function(Pointer<QjsHandle>, Int32, Pointer<Int64>)>()
external Pointer<Utf8> qjsf_to_string(Pointer<QjsHandle> h, int id, Pointer<Int64> len);

@Native<Int32 Function(Pointer<QjsHandle>, Int32)>()
external int qjsf_promise_state(Pointer<QjsHandle> h, int id);

@Native<Int32 Function(Pointer<QjsHandle>, Int32)>()
external int qjsf_promise_result(Pointer<QjsHandle> h, int id);

@Native<Int32 Function(Pointer<QjsHandle>, Pointer<Int32>)>()
external int qjsf_run_jobs(Pointer<QjsHandle> h, Pointer<Int32> err);

@Native<Pointer<Utf8> Function(Pointer<QjsHandle>, Pointer<Int64>)>()
external Pointer<Utf8> qjsf_stdout(Pointer<QjsHandle> h, Pointer<Int64> len);

@Native<Int64 Function(Pointer<QjsHandle>)>()
external int qjsf_stdout_chars(Pointer<QjsHandle> h);

@Native<Int32 Function(Pointer<QjsHandle>)>()
external int qjsf_truncated(Pointer<QjsHandle> h);

@Native<Int32 Function(Pointer<QjsHandle>, Pointer<Double>, Pointer<Double>)>()
external int qjsf_next_timer(Pointer<QjsHandle> h, Pointer<Double> id, Pointer<Double> ms);

@Native<Void Function(Pointer<QjsHandle>, Double)>()
external void qjsf_timer_fired(Pointer<QjsHandle> h, double id);

@Native<Int32 Function(Pointer<QjsHandle>)>()
external int qjsf_armed_timers(Pointer<QjsHandle> h);

@Native<
  Int32 Function(Pointer<QjsHandle>, Pointer<Pointer<Utf8>>, Pointer<Pointer<Utf8>>, Pointer<Int64>)
>()
external int qjsf_next_call(
  Pointer<QjsHandle> h,
  Pointer<Pointer<Utf8>> op,
  Pointer<Pointer<Utf8>> args,
  Pointer<Int64> argsLen,
);

@Native<Int32 Function(Pointer<QjsHandle>, Int32, Int32, Pointer<Utf8>, Int64)>()
external int qjsf_settle_call(Pointer<QjsHandle> h, int id, int ok, Pointer<Utf8> text, int len);

/// The address of `qjsf_finalize`, for a [NativeFinalizer].
final Pointer<NativeFinalizerFunction> qjsfFinalizer = Native.addressOf<NativeFinalizerFunction>(
  qjsf_finalize,
);
