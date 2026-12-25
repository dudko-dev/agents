// A thin `dart:ffi` binding over ONNX Runtime's C API (MIT, Microsoft) - only what the models on the
// device need: an environment, a session from a model file on the CPU or on an execution provider
// Microsoft's library of the platform carries (CoreML, XNNPACK; its external weights read
// by ORT from beside it), int64 tensors in and float tensors out (the embedding model), float /
// int64 tensors out and float, int64, int32 and bool tensors in of any shape, held by ORT between
// runs (the speech models' encoder output and their decoders' caches). ORT's native library is Microsoft's own build, from Microsoft's channels only
// (Linux / Windows: Microsoft's GitHub release archives, pinned by version and SHA-256 in
// `linux/` / `windows/`'s CMake; Android: Maven's `com.microsoft.onnxruntime:onnxruntime-android`,
// pinned in `android/app/build.gradle.kts`; iOS / macOS: the NuGet package
// `Microsoft.ML.OnnxRuntime`, pinned in `tool/ort_apple.sh`). Used only inside the engine's isolate
// (`engine_native.dart`), never on the UI isolate.
//
// A session and an environment are objects on the library's own heap: the end of an isolate frees
// neither. They are released by the isolate that made them ([OrtLibrary.releaseAll],
// `lib/ondevice/engine_isolate.dart`), and each session carries a finalizer as well, which the VM
// runs when the isolate ends without having released it (a kill, an error).
//
// The C API is a table of function pointers (`OrtApi`) reached through `OrtGetApiBase()->GetApi`;
// a function's index is its place in `onnxruntime_c_api.h` (a table only ever grows, so an older
// API version's indices hold in every newer library).

import 'dart:ffi';
import 'dart:io' show Platform;
import 'dart:typed_data';

import 'package:ffi/ffi.dart';

/// The API version asked for: the oldest that has everything used here (ORT 1.16), so any newer
/// library answers it.
const ortApiVersion = 16;

// The indices of the functions used, in `struct OrtApi`.
const _createEnv = 3;
const _getErrorMessage = 2;
const _disableTelemetryEvents = 6;
const _createSession = 7;
const _run = 9;
const _createSessionOptions = 10;
const _setSessionLogSeverityLevel = 22;
const _setSessionGraphOptimizationLevel = 23;
const _setIntraOpNumThreads = 24;
const _setInterOpNumThreads = 25;
const _addFreeDimensionOverrideByName = 124;
const _sessionOptionsAppendExecutionProvider = 216;
const _sessionGetInputCount = 30;
const _sessionGetOutputCount = 31;
const _sessionGetInputName = 36;
const _sessionGetOutputName = 37;
const _createTensorAsOrtValue = 48;
const _createTensorWithDataAsOrtValue = 49;
const _getTensorMutableData = 51;
const _getTensorElementType = 60;
const _getDimensionsCount = 61;
const _getDimensions = 62;
const _getTensorTypeAndShape = 65;
const _createCpuMemoryInfo = 69;
const _allocatorFree = 76;
const _getAllocatorWithDefaultOptions = 78;
const _releaseEnv = 92;
const _releaseStatus = 93;
const _releaseMemoryInfo = 94;
const _releaseSession = 95;
const _releaseValue = 96;
const _releaseTensorTypeAndShapeInfo = 99;
const _releaseSessionOptions = 100;

// ONNX tensor element types and ORT enums.
const _float = 1;
const _int32 = 6;
const _int64 = 7;
const _bool = 9;
const _loggingError = 3;
const _optimizeAll = 99;
const _deviceAllocator = 0;
const _memTypeDefault = 0;

final class _OrtApiBase extends Struct {
  external Pointer<NativeFunction<Pointer<Pointer<Void>> Function(Uint32)>> getApi;
  external Pointer<NativeFunction<Pointer<Utf8> Function()>> getVersionString;
}

typedef _Status = Pointer<Void>;

class OrtError implements Exception {
  OrtError(this.message);
  final String message;
  @override
  String toString() => 'OrtError($message)';
}

/// The library's place when it is linked into the app itself (iOS: a static library).
const ortInProcess = '<process>';

/// The variable that turns ONNX Runtime's telemetry off for the whole process.
const ortTelemetryVariable = 'ORT_DISABLE_TELEMETRY';

/// Turn ONNX Runtime's telemetry off before anything of it runs. Microsoft's Linux, macOS and iOS
/// libraries of 1.31.1 carry the 1DS telemetry client (to mobile.events.data.microsoft.com):
/// creating an environment starts its uploader and queues a "ProcessInfo" event, before
/// DisableTelemetryEvents can be called on that environment. ORT_DISABLE_TELEMETRY=1 in the
/// process's environment is the one full opt-out (no uploader, no event, no device id:
/// onnxruntime/core/platform/telemetry_1ds.cc, telemetry_environment.h). Set through the C
/// library, since Dart's own view of the environment is read-only; refuses to go on when it did
/// not take. Windows' library has no 1DS client (only ETW, which stays on the machine), and
/// Android's needs a Java client the app never initializes; it is set there too all the same.
void disableOrtTelemetry() {
  if (Platform.isWindows) return;
  final libc = DynamicLibrary.process();
  final setenv = libc
      .lookupFunction<
        Int32 Function(Pointer<Utf8>, Pointer<Utf8>, Int32),
        int Function(Pointer<Utf8>, Pointer<Utf8>, int)
      >('setenv');
  final getenv = libc
      .lookupFunction<Pointer<Utf8> Function(Pointer<Utf8>), Pointer<Utf8> Function(Pointer<Utf8>)>(
        'getenv',
      );
  using((arena) {
    final name = ortTelemetryVariable.toNativeUtf8(allocator: arena);
    final rc = setenv(name, '1'.toNativeUtf8(allocator: arena), 1);
    final now = getenv(name);
    if (rc != 0 || now == nullptr || now.toDartString() != '1') {
      throw OrtError('ONNX Runtime\'s telemetry could not be turned off');
    }
  });
}

/// An execution provider asked for before the CPU (`lib/ondevice/accelerator.dart` picks it):
/// [name] as ONNX Runtime's generic `SessionOptionsAppendExecutionProvider` takes it (`CoreML`,
/// `XNNPACK`), its [options], and the graph's free dimensions fixed to [dimensions] so the provider
/// sees static shapes. Microsoft's own library of this app's platform carries it, or the session
/// refuses it - and the caller opens the CPU's instead.
class OrtProvider {
  const OrtProvider(this.name, {this.options = const {}, this.dimensions = const {}});
  final String name;
  final Map<String, String> options;
  final Map<String, int> dimensions;

  @override
  String toString() => 'OrtProvider($name)';
}

/// A session this isolate made and has not released, with the finalizer attached to it: kept for
/// as long as the isolate lives, so that only its end can run the finalizer.
class _Session implements Finalizable {
  _Session(this.library, this.pointer);
  final OrtLibrary library;
  final Pointer<Void> pointer;
}

/// A loaded ONNX Runtime library and its API table.
class OrtLibrary {
  OrtLibrary._(this._api);

  /// Open the library at [path] (absolute where the app bundles it), its telemetry off first
  /// ([disableOrtTelemetry]).
  factory OrtLibrary.open(String path) {
    disableOrtTelemetry();
    final lib = path == ortInProcess ? DynamicLibrary.process() : DynamicLibrary.open(path);
    final base = lib
        .lookupFunction<Pointer<_OrtApiBase> Function(), Pointer<_OrtApiBase> Function()>(
          'OrtGetApiBase',
        )();
    final getApi = base.ref.getApi.asFunction<Pointer<Pointer<Void>> Function(int)>();
    final api = getApi(ortApiVersion);
    if (api == nullptr) throw OrtError('ONNX Runtime does not offer API $ortApiVersion');
    return OrtLibrary._(api);
  }

  final Pointer<Pointer<Void>> _api;

  Pointer<NativeFunction<T>> _fn<T extends Function>(int index) => _api[index].cast();

  // What this isolate holds (top-level and static values are each isolate's own). The environments
  // are each a reference on the library's one; they get no finalizer - finalizers run in no order,
  // and an environment must outlive its sessions - so an isolate ended without releasing leaves a
  // reference, which holds no model.
  static final _sessions = <int, _Session>{};
  static final _envs = <(OrtLibrary, Pointer<Void>)>[];

  late final _sessionFinalizer = NativeFinalizer(_api[_releaseSession].cast());

  /// Release everything this isolate made: the sessions first, then the environments.
  static void releaseAll() {
    for (final s in _sessions.values.toList()) {
      s.library.releaseSession(s.pointer);
    }
    for (final (library, env) in _envs.toList()) {
      library.releaseEnv(env);
    }
  }

  /// A released (or unknown) session must not reach the library: it would read freed memory.
  Pointer<Void> _live(Pointer<Void> session) =>
      _sessions.containsKey(session.address) ? session : throw OrtError('the session is released');

  late final _errorMessage = _fn<Pointer<Utf8> Function(_Status)>(
    _getErrorMessage,
  ).asFunction<Pointer<Utf8> Function(_Status)>();
  late final _releaseStatusFn = _fn<Void Function(_Status)>(
    _releaseStatus,
  ).asFunction<void Function(_Status)>();

  /// Throw on a status that is not OK (null), releasing it.
  void check(Pointer<Void> status) {
    if (status == nullptr) return;
    final message = _errorMessage(status).toDartString();
    _releaseStatusFn(status);
    throw OrtError(message);
  }

  void _release(int index, Pointer<Void> p) {
    if (p == nullptr) return;
    _fn<Void Function(Pointer<Void>)>(index).asFunction<void Function(Pointer<Void>)>()(p);
  }

  /// An environment that logs errors only and sends no telemetry.
  Pointer<Void> createEnv() => using((arena) {
    final out = arena<Pointer<Void>>();
    check(
      _fn<_Status Function(Int32, Pointer<Utf8>, Pointer<Pointer<Void>>)>(
        _createEnv,
      ).asFunction<_Status Function(int, Pointer<Utf8>, Pointer<Pointer<Void>>)>()(
        _loggingError,
        'e5'.toNativeUtf8(allocator: arena),
        out,
      ),
    );
    final env = out.value;
    check(
      _fn<_Status Function(Pointer<Void>)>(
        _disableTelemetryEvents,
      ).asFunction<_Status Function(Pointer<Void>)>()(env),
    );
    _envs.add((this, env));
    return env;
  });

  /// A session of the model at [path] on the CPU, with [threads] threads - or, given a
  /// [provider], on it first (the nodes it does not take on the CPU). A provider this library
  /// does not carry, or that cannot take the graph, throws: the caller falls back
  /// (`openWithFallback`).
  Pointer<Void> createSession(
    Pointer<Void> env,
    String path, {
    int threads = 1,
    OrtProvider? provider,
  }) => using((arena) {
    final opts = arena<Pointer<Void>>();
    check(
      _fn<_Status Function(Pointer<Pointer<Void>>)>(
        _createSessionOptions,
      ).asFunction<_Status Function(Pointer<Pointer<Void>>)>()(opts),
    );
    final options = opts.value;
    try {
      final setInt = _fn<_Status Function(Pointer<Void>, Int32)>;
      check(
        setInt(_setIntraOpNumThreads).asFunction<_Status Function(Pointer<Void>, int)>()(
          options,
          threads,
        ),
      );
      check(
        setInt(_setInterOpNumThreads).asFunction<_Status Function(Pointer<Void>, int)>()(
          options,
          1,
        ),
      );
      check(
        setInt(
          _setSessionGraphOptimizationLevel,
        ).asFunction<_Status Function(Pointer<Void>, int)>()(options, _optimizeAll),
      );
      check(
        setInt(_setSessionLogSeverityLevel).asFunction<_Status Function(Pointer<Void>, int)>()(
          options,
          _loggingError,
        ),
      );
      if (provider != null) {
        for (final MapEntry(:key, :value) in provider.dimensions.entries) {
          check(
            _fn<_Status Function(Pointer<Void>, Pointer<Utf8>, Int64)>(
              _addFreeDimensionOverrideByName,
            ).asFunction<_Status Function(Pointer<Void>, Pointer<Utf8>, int)>()(
              options,
              key.toNativeUtf8(allocator: arena),
              value,
            ),
          );
        }
        final n = provider.options.length;
        final keys = arena<Pointer<Utf8>>(n == 0 ? 1 : n);
        final values = arena<Pointer<Utf8>>(n == 0 ? 1 : n);
        var i = 0;
        for (final MapEntry(:key, :value) in provider.options.entries) {
          keys[i] = key.toNativeUtf8(allocator: arena);
          values[i] = value.toNativeUtf8(allocator: arena);
          i++;
        }
        check(
          _fn<
                _Status Function(
                  Pointer<Void>,
                  Pointer<Utf8>,
                  Pointer<Pointer<Utf8>>,
                  Pointer<Pointer<Utf8>>,
                  Size,
                )
              >(_sessionOptionsAppendExecutionProvider)
              .asFunction<
                _Status Function(
                  Pointer<Void>,
                  Pointer<Utf8>,
                  Pointer<Pointer<Utf8>>,
                  Pointer<Pointer<Utf8>>,
                  int,
                )
              >()(options, provider.name.toNativeUtf8(allocator: arena), keys, values, n),
        );
      }
      // ORTCHAR_T: wchar_t (UTF-16) on Windows, char (UTF-8) elsewhere.
      final Pointer<Void> name = Platform.isWindows
          ? path.toNativeUtf16(allocator: arena).cast()
          : path.toNativeUtf8(allocator: arena).cast();
      final out = arena<Pointer<Void>>();
      check(
        _fn<_Status Function(Pointer<Void>, Pointer<Void>, Pointer<Void>, Pointer<Pointer<Void>>)>(
              _createSession,
            )
            .asFunction<
              _Status Function(Pointer<Void>, Pointer<Void>, Pointer<Void>, Pointer<Pointer<Void>>)
            >()(env, name, options, out),
      );
      final session = _Session(this, out.value);
      _sessionFinalizer.attach(session, session.pointer, detach: session);
      _sessions[session.pointer.address] = session;
      return session.pointer;
    } finally {
      _release(_releaseSessionOptions, options);
    }
  });

  List<String> _names(Pointer<Void> session, int countFn, int nameFn) => using((arena) {
    final count = arena<Size>();
    check(
      _fn<_Status Function(Pointer<Void>, Pointer<Size>)>(
        countFn,
      ).asFunction<_Status Function(Pointer<Void>, Pointer<Size>)>()(_live(session), count),
    );
    final alloc = arena<Pointer<Void>>();
    check(
      _fn<_Status Function(Pointer<Pointer<Void>>)>(
        _getAllocatorWithDefaultOptions,
      ).asFunction<_Status Function(Pointer<Pointer<Void>>)>()(alloc),
    );
    final free = _fn<_Status Function(Pointer<Void>, Pointer<Void>)>(
      _allocatorFree,
    ).asFunction<_Status Function(Pointer<Void>, Pointer<Void>)>();
    final names = <String>[];
    for (var i = 0; i < count.value; i++) {
      final out = arena<Pointer<Utf8>>();
      check(
        _fn<_Status Function(Pointer<Void>, Size, Pointer<Void>, Pointer<Pointer<Utf8>>)>(
          nameFn,
        ).asFunction<_Status Function(Pointer<Void>, int, Pointer<Void>, Pointer<Pointer<Utf8>>)>()(
          session,
          i,
          alloc.value,
          out,
        ),
      );
      names.add(out.value.toDartString());
      check(free(alloc.value, out.value.cast()));
    }
    return names;
  });

  List<String> inputNames(Pointer<Void> session) =>
      _names(session, _sessionGetInputCount, _sessionGetInputName);
  List<String> outputNames(Pointer<Void> session) =>
      _names(session, _sessionGetOutputCount, _sessionGetOutputName);

  /// Run [session] on int64 inputs (each `rows × columns`, by name) and read the float output
  /// [output]: its values and its shape.
  ({Float32List values, List<int> shape}) run(
    Pointer<Void> session, {
    required Map<String, Int64List> inputs,
    required int rows,
    required int columns,
    required String output,
  }) => using((arena) {
    final info = arena<Pointer<Void>>();
    check(
      _fn<_Status Function(Int32, Int32, Pointer<Pointer<Void>>)>(
        _createCpuMemoryInfo,
      ).asFunction<_Status Function(int, int, Pointer<Pointer<Void>>)>()(
        _deviceAllocator,
        _memTypeDefault,
        info,
      ),
    );
    final values = <Pointer<Void>>[];
    Pointer<Void> result = nullptr;
    try {
      final shape = arena<Int64>(2)
        ..[0] = rows
        ..[1] = columns;
      final createTensor =
          _fn<
                _Status Function(
                  Pointer<Void>,
                  Pointer<Void>,
                  Size,
                  Pointer<Int64>,
                  Size,
                  Int32,
                  Pointer<Pointer<Void>>,
                )
              >(_createTensorWithDataAsOrtValue)
              .asFunction<
                _Status Function(
                  Pointer<Void>,
                  Pointer<Void>,
                  int,
                  Pointer<Int64>,
                  int,
                  int,
                  Pointer<Pointer<Void>>,
                )
              >();
      final names = arena<Pointer<Utf8>>(inputs.length);
      final ptrs = arena<Pointer<Void>>(inputs.length);
      var i = 0;
      for (final MapEntry(:key, :value) in inputs.entries) {
        if (value.length != rows * columns) throw OrtError('an input of another shape');
        final data = arena<Int64>(value.length);
        data.asTypedList(value.length).setAll(0, value);
        final out = arena<Pointer<Void>>();
        check(createTensor(info.value, data.cast(), value.length * 8, shape, 2, _int64, out));
        values.add(out.value);
        names[i] = key.toNativeUtf8(allocator: arena);
        ptrs[i] = out.value;
        i++;
      }
      final outName = arena<Pointer<Utf8>>()..value = output.toNativeUtf8(allocator: arena);
      final outValue = arena<Pointer<Void>>();
      check(
        _fn<
              _Status Function(
                Pointer<Void>,
                Pointer<Void>,
                Pointer<Pointer<Utf8>>,
                Pointer<Pointer<Void>>,
                Size,
                Pointer<Pointer<Utf8>>,
                Size,
                Pointer<Pointer<Void>>,
              )
            >(_run)
            .asFunction<
              _Status Function(
                Pointer<Void>,
                Pointer<Void>,
                Pointer<Pointer<Utf8>>,
                Pointer<Pointer<Void>>,
                int,
                Pointer<Pointer<Utf8>>,
                int,
                Pointer<Pointer<Void>>,
              )
            >()(_live(session), nullptr, names, ptrs, inputs.length, outName, 1, outValue),
      );
      result = outValue.value;
      final typeShape = arena<Pointer<Void>>();
      check(
        _fn<_Status Function(Pointer<Void>, Pointer<Pointer<Void>>)>(
          _getTensorTypeAndShape,
        ).asFunction<_Status Function(Pointer<Void>, Pointer<Pointer<Void>>)>()(result, typeShape),
      );
      final dims = <int>[];
      try {
        final type = arena<Int32>();
        check(
          _fn<_Status Function(Pointer<Void>, Pointer<Int32>)>(
            _getTensorElementType,
          ).asFunction<_Status Function(Pointer<Void>, Pointer<Int32>)>()(typeShape.value, type),
        );
        if (type.value != _float) throw OrtError('the output is not float');
        final count = arena<Size>();
        check(
          _fn<_Status Function(Pointer<Void>, Pointer<Size>)>(
            _getDimensionsCount,
          ).asFunction<_Status Function(Pointer<Void>, Pointer<Size>)>()(typeShape.value, count),
        );
        final d = arena<Int64>(count.value);
        check(
          _fn<_Status Function(Pointer<Void>, Pointer<Int64>, Size)>(
            _getDimensions,
          ).asFunction<_Status Function(Pointer<Void>, Pointer<Int64>, int)>()(
            typeShape.value,
            d,
            count.value,
          ),
        );
        for (var k = 0; k < count.value; k++) {
          dims.add(d[k]);
        }
      } finally {
        _release(_releaseTensorTypeAndShapeInfo, typeShape.value);
      }
      final n = dims.fold(1, (a, b) => a * b);
      final data = arena<Pointer<Float>>();
      check(
        _fn<_Status Function(Pointer<Void>, Pointer<Pointer<Float>>)>(
          _getTensorMutableData,
        ).asFunction<_Status Function(Pointer<Void>, Pointer<Pointer<Float>>)>()(result, data),
      );
      return (values: Float32List.fromList(data.value.asTypedList(n)), shape: dims);
    } finally {
      for (final v in values) {
        _release(_releaseValue, v);
      }
      _release(_releaseValue, result);
      _release(_releaseMemoryInfo, info.value);
    }
  });

  late final _allocator = using((arena) {
    final alloc = arena<Pointer<Void>>();
    check(
      _fn<_Status Function(Pointer<Pointer<Void>>)>(
        _getAllocatorWithDefaultOptions,
      ).asFunction<_Status Function(Pointer<Pointer<Void>>)>()(alloc),
    );
    return alloc.value;
  });

  /// A tensor ORT owns (its memory from ORT's allocator), [data] copied into it: `float32`
  /// (Float32List), `int64` (Int64List), `int32` (Int32List) or `bool` (Uint8List of 0 / 1).
  /// Released with [releaseValue].
  Pointer<Void> tensor(String type, List<int> shape, TypedData data) => using((arena) {
    final (code, size) = switch (type) {
      'float32' => (_float, 4),
      'int64' => (_int64, 8),
      'int32' => (_int32, 4),
      'bool' => (_bool, 1),
      _ => throw OrtError('a tensor of $type'),
    };
    final n = shape.fold(1, (a, b) => a * b);
    if (data.lengthInBytes != n * size) throw OrtError('an input of another shape');
    final dims = arena<Int64>(shape.isEmpty ? 1 : shape.length);
    for (var i = 0; i < shape.length; i++) {
      dims[i] = shape[i];
    }
    final out = arena<Pointer<Void>>();
    check(
      _fn<_Status Function(Pointer<Void>, Pointer<Int64>, Size, Int32, Pointer<Pointer<Void>>)>(
            _createTensorAsOrtValue,
          )
          .asFunction<
            _Status Function(Pointer<Void>, Pointer<Int64>, int, int, Pointer<Pointer<Void>>)
          >()(_allocator, dims, shape.length, code, out),
    );
    if (n > 0) {
      final at = arena<Pointer<Uint8>>();
      try {
        check(
          _fn<_Status Function(Pointer<Void>, Pointer<Pointer<Uint8>>)>(
            _getTensorMutableData,
          ).asFunction<_Status Function(Pointer<Void>, Pointer<Pointer<Uint8>>)>()(out.value, at),
        );
        at.value
            .asTypedList(n * size)
            .setAll(0, data.buffer.asUint8List(data.offsetInBytes, n * size));
      } catch (_) {
        releaseValue(out.value);
        rethrow;
      }
    }
    return out.value;
  });

  /// Run [session] on [inputs] (by name; the caller keeps and releases them) and return the
  /// [outputs] asked for, in that order - ORT's values, each released by the caller.
  List<Pointer<Void>> runValues(
    Pointer<Void> session,
    Map<String, Pointer<Void>> inputs,
    List<String> outputs,
  ) => using((arena) {
    final names = arena<Pointer<Utf8>>(inputs.isEmpty ? 1 : inputs.length);
    final values = arena<Pointer<Void>>(inputs.isEmpty ? 1 : inputs.length);
    var i = 0;
    for (final MapEntry(:key, :value) in inputs.entries) {
      names[i] = key.toNativeUtf8(allocator: arena);
      values[i] = value;
      i++;
    }
    final outNames = arena<Pointer<Utf8>>(outputs.length);
    final outValues = arena<Pointer<Void>>(outputs.length);
    for (var k = 0; k < outputs.length; k++) {
      outNames[k] = outputs[k].toNativeUtf8(allocator: arena);
      outValues[k] = nullptr;
    }
    check(
      _fn<
            _Status Function(
              Pointer<Void>,
              Pointer<Void>,
              Pointer<Pointer<Utf8>>,
              Pointer<Pointer<Void>>,
              Size,
              Pointer<Pointer<Utf8>>,
              Size,
              Pointer<Pointer<Void>>,
            )
          >(_run)
          .asFunction<
            _Status Function(
              Pointer<Void>,
              Pointer<Void>,
              Pointer<Pointer<Utf8>>,
              Pointer<Pointer<Void>>,
              int,
              Pointer<Pointer<Utf8>>,
              int,
              Pointer<Pointer<Void>>,
            )
          >()(
        _live(session),
        nullptr,
        names,
        values,
        inputs.length,
        outNames,
        outputs.length,
        outValues,
      ),
    );
    return [for (var k = 0; k < outputs.length; k++) outValues[k]];
  });

  /// A float32 or int64 tensor's shape and values, copied out of ORT: the int64 as an Int32List
  /// (lengths and counts; one past 32 bits is refused, never cut).
  ({List<int> shape, TypedData values}) readTensor(Pointer<Void> value) => using((arena) {
    final typeShape = arena<Pointer<Void>>();
    check(
      _fn<_Status Function(Pointer<Void>, Pointer<Pointer<Void>>)>(
        _getTensorTypeAndShape,
      ).asFunction<_Status Function(Pointer<Void>, Pointer<Pointer<Void>>)>()(value, typeShape),
    );
    final dims = <int>[];
    final int element;
    try {
      final type = arena<Int32>();
      check(
        _fn<_Status Function(Pointer<Void>, Pointer<Int32>)>(
          _getTensorElementType,
        ).asFunction<_Status Function(Pointer<Void>, Pointer<Int32>)>()(typeShape.value, type),
      );
      element = type.value;
      if (element != _float && element != _int64) throw OrtError('an output of type $element');
      final count = arena<Size>();
      check(
        _fn<_Status Function(Pointer<Void>, Pointer<Size>)>(
          _getDimensionsCount,
        ).asFunction<_Status Function(Pointer<Void>, Pointer<Size>)>()(typeShape.value, count),
      );
      final d = arena<Int64>(count.value == 0 ? 1 : count.value);
      check(
        _fn<_Status Function(Pointer<Void>, Pointer<Int64>, Size)>(
          _getDimensions,
        ).asFunction<_Status Function(Pointer<Void>, Pointer<Int64>, int)>()(
          typeShape.value,
          d,
          count.value,
        ),
      );
      for (var k = 0; k < count.value; k++) {
        dims.add(d[k]);
      }
    } finally {
      _release(_releaseTensorTypeAndShapeInfo, typeShape.value);
    }
    final n = dims.fold(1, (a, b) => a * b);
    if (n == 0) return (shape: dims, values: element == _float ? Float32List(0) : Int32List(0));
    final data = arena<Pointer<Uint8>>();
    check(
      _fn<_Status Function(Pointer<Void>, Pointer<Pointer<Uint8>>)>(
        _getTensorMutableData,
      ).asFunction<_Status Function(Pointer<Void>, Pointer<Pointer<Uint8>>)>()(value, data),
    );
    if (element == _float) {
      return (shape: dims, values: Float32List.fromList(data.value.cast<Float>().asTypedList(n)));
    }
    final wide = data.value.cast<Int64>().asTypedList(n);
    final out = Int32List(n);
    for (var i = 0; i < n; i++) {
      final v = wide[i];
      if (v < -0x80000000 || v > 0x7fffffff) throw OrtError('an int64 output past 32 bits');
      out[i] = v;
    }
    return (shape: dims, values: out);
  });

  void releaseValue(Pointer<Void> value) => _release(_releaseValue, value);

  /// Release a session this isolate made; once (a second time does nothing).
  void releaseSession(Pointer<Void> session) {
    final held = _sessions.remove(session.address);
    if (held == null) return;
    held.library._sessionFinalizer.detach(held);
    _release(_releaseSession, session);
  }

  /// Release an environment this isolate made; once (a second time does nothing).
  void releaseEnv(Pointer<Void> env) {
    final i = _envs.indexWhere((e) => e.$2 == env);
    if (i < 0) return;
    _envs.removeAt(i);
    _release(_releaseEnv, env);
  }
}
