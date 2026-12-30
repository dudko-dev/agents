// Android: AAudio (libaaudio.so, Android 8.0 and newer), as the voice of a call: the system then
// cancels it from the microphone, which `record` opens the same way. How it is fed: `fed_player.dart`.

import 'dart:ffi';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart' show geminiLiveOutputRate;
import 'package:ffi/ffi.dart';

import 'fed_player.dart';
import 'pcm_player.dart';

typedef _Handle = Pointer<Void>;

final class _TimeSpec extends Struct {
  @Long()
  external int seconds;
  @Long()
  external int nanoseconds;
}

const _pcm16 = 1;
const _speech = 1;
const _voiceCommunication = 2;
const _disconnected = -899;
const _monotonic = 1;

/// 100 ms wait in the system. The buffer is filled before anything is heard, so it is small.
const _buffer = geminiLiveOutputRate ~/ 10;

PcmPlayer aaudioPlayer() => FedPlayer(_AAudioStream.new);

class _AAudioStream implements SampleStream {
  _AAudioStream() : _stream = _open();
  final _Handle _stream;
  bool _closed = false;

  static final _lib = _load();
  static DynamicLibrary _load() {
    try {
      return DynamicLibrary.open('libaaudio.so');
    } catch (_) {
      throw UnsupportedError('A voice conversation needs Android 8.0 or newer');
    }
  }

  static final _createBuilder = _lib
      .lookupFunction<Int32 Function(Pointer<_Handle>), int Function(Pointer<_Handle>)>(
        'AAudio_createStreamBuilder',
      );
  static final _openStream = _lib
      .lookupFunction<
        Int32 Function(_Handle, Pointer<_Handle>),
        int Function(_Handle, Pointer<_Handle>)
      >('AAudioStreamBuilder_openStream');
  static final _deleteBuilder = _call('AAudioStreamBuilder_delete');
  static final _requestStart = _call('AAudioStream_requestStart');
  static final _closeStream = _call('AAudioStream_close');
  static final _setBufferSize = _lib
      .lookupFunction<Int32 Function(_Handle, Int32), int Function(_Handle, int)>(
        'AAudioStream_setBufferSizeInFrames',
      );
  static final _write = _lib
      .lookupFunction<
        Int32 Function(_Handle, Pointer<Int16>, Int32, Int64),
        int Function(_Handle, Pointer<Int16>, int, int)
      >('AAudioStream_write');
  static final _framesRead = _lib.lookupFunction<Int64 Function(_Handle), int Function(_Handle)>(
    'AAudioStream_getFramesRead',
  );
  static final _timestamp = _lib
      .lookupFunction<
        Int32 Function(_Handle, Int32, Pointer<Int64>, Pointer<Int64>),
        int Function(_Handle, int, Pointer<Int64>, Pointer<Int64>)
      >('AAudioStream_getTimestamp');
  static final _clock = DynamicLibrary.process()
      .lookupFunction<
        Int32 Function(Int32, Pointer<_TimeSpec>),
        int Function(int, Pointer<_TimeSpec>)
      >('clock_gettime');

  static int Function(_Handle) _call(String name) =>
      _lib.lookupFunction<Int32 Function(_Handle), int Function(_Handle)>(name);

  static void _check(int result, String what) {
    if (result < 0) {
      throw StateError('The loudspeaker failed (AAudio $what: $result)');
    }
  }

  static _Handle _open() {
    final out = calloc<_Handle>();
    _Handle? builder;
    try {
      _check(_createBuilder(out), 'builder');
      final made = builder = out.value;
      void set(String name, int value) =>
          _lib.lookupFunction<Void Function(_Handle, Int32), void Function(_Handle, int)>(
            'AAudioStreamBuilder_$name',
          )(made, value);
      set('setSampleRate', geminiLiveOutputRate);
      set('setChannelCount', 1);
      set('setFormat', _pcm16);
      // Android 9.
      if (_lib.providesSymbol('AAudioStreamBuilder_setUsage')) {
        set('setUsage', _voiceCommunication);
        set('setContentType', _speech);
      }
      _check(_openStream(made, out), 'open');
      final stream = out.value;
      _setBufferSize(stream, _buffer);
      final started = _requestStart(stream);
      if (started < 0) _closeStream(stream);
      _check(started, 'start');
      return stream;
    } finally {
      if (builder != null) _deleteBuilder(builder);
      calloc.free(out);
    }
  }

  @override
  int write(Int16List pcm) {
    // Never more than two seconds at a time into the system's memory.
    final n = math.min(pcm.length, geminiLiveOutputRate * 2);
    final buffer = calloc<Int16>(n);
    try {
      buffer.asTypedList(n).setRange(0, n, pcm);
      final written = _write(_stream, buffer, n, 0);
      if (written == _disconnected) throw const StreamLost();
      _check(written, 'write');
      return written;
    } finally {
      calloc.free(buffer);
    }
  }

  @override
  int get taken => _closed ? 0 : math.max(0, _framesRead(_stream));

  /// The sample that leaves the loudspeaker now: the one of the last known moment, and the time
  /// since. The system's way to it (Bluetooth: a quarter of a second) is behind [taken].
  @override
  int get heard {
    final all = taken;
    final out = calloc<Int64>(2);
    final time = calloc<_TimeSpec>();
    try {
      if (_closed || _timestamp(_stream, _monotonic, out, out + 1) < 0) return all;
      if (_clock(_monotonic, time) != 0) return all;
      final now = time.ref.seconds * 1000000000 + time.ref.nanoseconds;
      final since = (now - out[1]) * geminiLiveOutputRate ~/ 1000000000;
      return math.min(all, math.max(0, out[0] + since));
    } finally {
      calloc
        ..free(out)
        ..free(time);
    }
  }

  @override
  void close() {
    if (_closed) return;
    _closed = true;
    _closeStream(_stream);
  }
}
