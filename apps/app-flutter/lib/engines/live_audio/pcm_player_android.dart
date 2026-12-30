// Android: AAudio (libaaudio.so, Android 8.0 and newer), as the voice of a call: the system then
// cancels it from the microphone, which `record` opens the same way. Written to without waiting, by
// a timer: the sound comes faster than it is heard.

import 'dart:async';
import 'dart:ffi';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart' show geminiLiveOutputRate;
import 'package:ffi/ffi.dart';

import 'pcm_player.dart';

typedef _Handle = Pointer<Void>;

const _pcm16 = 1;
const _speech = 1;
const _voiceCommunication = 2;
const _disconnected = -899;

/// Two seconds: more than the timer is ever late, and little to throw away.
const _capacity = geminiLiveOutputRate * 2;

class AAudioPlayer implements PcmPlayer {
  static DynamicLibrary? _library;
  static DynamicLibrary get _lib => _library ??= DynamicLibrary.open('libaaudio.so');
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
  static final _writeStream = _lib
      .lookupFunction<
        Int32 Function(_Handle, Pointer<Int16>, Int32, Int64),
        int Function(_Handle, Pointer<Int16>, int, int)
      >('AAudioStream_write');
  static final _framesRead = _count('AAudioStream_getFramesRead');
  static final _framesWritten = _count('AAudioStream_getFramesWritten');

  static int Function(_Handle) _call(String name) =>
      _lib.lookupFunction<Int32 Function(_Handle), int Function(_Handle)>(name);
  static int Function(_Handle) _count(String name) =>
      _lib.lookupFunction<Int64 Function(_Handle), int Function(_Handle)>(name);

  _Handle? _stream;
  final _waiting = <Int16List>[];
  int _given = 0;
  int _left = 0;
  Timer? _pump;
  bool _closed = false;

  @override
  Future<void> open() async {
    try {
      _lib;
    } catch (_) {
      throw UnsupportedError('A voice conversation needs Android 8.0 or newer');
    }
    _openDevice();
  }

  static void _check(int result, String what) {
    if (result < 0) {
      throw StateError('The loudspeaker failed (AAudio $what: $result)');
    }
  }

  _Handle _openDevice() {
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
      set('setBufferCapacityInFrames', _capacity);
      // Android 9.
      if (_lib.providesSymbol('AAudioStreamBuilder_setUsage')) {
        set('setUsage', _voiceCommunication);
        set('setContentType', _speech);
      }
      _check(_openStream(made, out), 'open');
      final stream = out.value;
      final started = _requestStart(stream);
      if (started < 0) _closeStream(stream);
      _check(started, 'start');
      return _stream = stream;
    } finally {
      if (builder != null) _deleteBuilder(builder);
      calloc.free(out);
    }
  }

  @override
  void play(Int16List pcm) {
    if (_closed) return;
    // The caller may use its list again.
    _waiting.add(Int16List.fromList(pcm));
    _given += pcm.length;
    _left += pcm.length;
    _write();
    if (_left > 0) {
      _pump ??= Timer.periodic(const Duration(milliseconds: 20), (_) {
        try {
          _write();
        } catch (_) {
          // The next piece tells it.
          _stopPump();
        }
        if (_left == 0) _stopPump();
      });
    }
  }

  void _stopPump() {
    _pump?.cancel();
    _pump = null;
  }

  void _write() {
    var stream = _stream ?? _openDevice();
    var reopened = false;
    while (_waiting.isNotEmpty) {
      final pcm = _waiting.first;
      final buffer = calloc<Int16>(pcm.length);
      int written;
      try {
        buffer.asTypedList(pcm.length).setAll(0, pcm);
        written = _writeStream(stream, buffer, pcm.length, 0);
      } finally {
        calloc.free(buffer);
      }
      if (written == _disconnected && !reopened) {
        // Headphones were plugged in or out: the same sound on the device of now.
        reopened = true;
        _drop();
        stream = _openDevice();
        continue;
      }
      _check(written, 'write');
      if (written == 0) return;
      _left -= written;
      if (written < pcm.length) {
        _waiting[0] = Int16List.sublistView(pcm, written);
        return;
      }
      _waiting.removeAt(0);
    }
  }

  void _drop() {
    final stream = _stream;
    _stream = null;
    if (stream != null) _closeStream(stream);
  }

  /// What was given but for what waits here and in the stream.
  @override
  double playedMs() {
    final stream = _stream;
    final inside = stream == null ? 0 : math.max(0, _framesWritten(stream) - _framesRead(stream));
    return msOf(math.max(0, _given - _left - inside));
  }

  @override
  void silence() {
    _stopPump();
    _waiting.clear();
    _left = 0;
    if (_given == 0) return;
    _given = 0;
    // Closed: silent at once. Its own flush needs a pause that takes its time. The next piece opens
    // one again.
    _drop();
  }

  @override
  void close() {
    _closed = true;
    silence();
    _drop();
  }
}
