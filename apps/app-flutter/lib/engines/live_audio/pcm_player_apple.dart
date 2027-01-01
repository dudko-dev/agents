// iOS and macOS: Audio Queue Services (AudioToolbox). The microphone's plugin sets the audio session
// (play and record) and turns voice processing on; that cancels what this plays.

import 'dart:async';
import 'dart:ffi';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart' show geminiLiveOutputRate;
import 'package:ffi/ffi.dart';

import 'device_audio.dart' show monotonicMs;
import 'pcm_player.dart';

/// AudioStreamBasicDescription.
final class _Format extends Struct {
  @Double()
  external double rate;
  @Uint32()
  external int id;
  @Uint32()
  external int flags;
  @Uint32()
  external int bytesPerPacket;
  @Uint32()
  external int framesPerPacket;
  @Uint32()
  external int bytesPerFrame;
  @Uint32()
  external int channels;
  @Uint32()
  external int bits;
  @Uint32()
  external int reserved;
}

/// AudioQueueBuffer, as far as it is used.
final class _Buffer extends Struct {
  @Uint32()
  external int capacity;
  external Pointer<Uint8> data;
  @Uint32()
  external int size;
}

typedef _Played = Void Function(Pointer<Void>, Pointer<Void>, Pointer<_Buffer>);

/// 'lpcm'; signed, packed.
const _lpcm = 0x6c70636d;
const _signedPacked = 0xc;

/// `kAudioQueueParam_Volume` and `kAudioQueueParam_VolumeRampTime`.
const _volume = 1;
const _volumeRampTime = 4;

/// Pieces no longer than this: what was heard is told by those that are over.
const _piece = geminiLiveOutputRate ~/ 10;

class AudioQueuePlayer implements PcmPlayer, FadingPcmPlayer {
  static final _lib = DynamicLibrary.open(
    '/System/Library/Frameworks/AudioToolbox.framework/AudioToolbox',
  );
  static final _new = _lib
      .lookupFunction<
        Int32 Function(
          Pointer<_Format>,
          Pointer<NativeFunction<_Played>>,
          Pointer<Void>,
          Pointer<Void>,
          Pointer<Void>,
          Uint32,
          Pointer<Pointer<Void>>,
        ),
        int Function(
          Pointer<_Format>,
          Pointer<NativeFunction<_Played>>,
          Pointer<Void>,
          Pointer<Void>,
          Pointer<Void>,
          int,
          Pointer<Pointer<Void>>,
        )
      >('AudioQueueNewOutput');
  static final _allocate = _lib
      .lookupFunction<
        Int32 Function(Pointer<Void>, Uint32, Pointer<Pointer<_Buffer>>),
        int Function(Pointer<Void>, int, Pointer<Pointer<_Buffer>>)
      >('AudioQueueAllocateBuffer');
  static final _free = _lib
      .lookupFunction<
        Int32 Function(Pointer<Void>, Pointer<_Buffer>),
        int Function(Pointer<Void>, Pointer<_Buffer>)
      >('AudioQueueFreeBuffer');
  static final _enqueue = _lib
      .lookupFunction<
        Int32 Function(Pointer<Void>, Pointer<_Buffer>, Uint32, Pointer<Void>),
        int Function(Pointer<Void>, Pointer<_Buffer>, int, Pointer<Void>)
      >('AudioQueueEnqueueBuffer');
  static final _start = _lib
      .lookupFunction<
        Int32 Function(Pointer<Void>, Pointer<Void>),
        int Function(Pointer<Void>, Pointer<Void>)
      >('AudioQueueStart');
  static final _stop = _lib
      .lookupFunction<Int32 Function(Pointer<Void>, Uint8), int Function(Pointer<Void>, int)>(
        'AudioQueueStop',
      );
  static final _dispose = _lib
      .lookupFunction<Int32 Function(Pointer<Void>, Uint8), int Function(Pointer<Void>, int)>(
        'AudioQueueDispose',
      );
  static final _parameter = _lib
      .lookupFunction<
        Int32 Function(Pointer<Void>, Uint32, Float),
        int Function(Pointer<Void>, int, double)
      >('AudioQueueSetParameter');

  Pointer<Void>? _queue;
  NativeCallable<_Played>? _callback;

  /// What is enqueued since the last silence, in order: address and samples.
  final _queued = <({int address, int samples})>[];
  int _over = 0;
  bool _ran = false;
  bool _faded = false;
  final _clock = SoundClock(monotonicMs, leadMs: 50);

  static void _check(int status, String what) {
    if (status != 0) {
      throw StateError('The loudspeaker failed (AudioQueue $what: $status)');
    }
  }

  @override
  Future<void> open() async {
    // Called on the queue's own thread, run here.
    final callback = _callback = NativeCallable<_Played>.listener(_played);
    final format = calloc<_Format>();
    final out = calloc<Pointer<Void>>();
    try {
      format.ref
        ..rate = geminiLiveOutputRate.toDouble()
        ..id = _lpcm
        ..flags = _signedPacked
        ..bytesPerPacket = 2
        ..framesPerPacket = 1
        ..bytesPerFrame = 2
        ..channels = 1
        ..bits = 16;
      _check(_new(format, callback.nativeFunction, nullptr, nullptr, nullptr, 0, out), 'NewOutput');
      _queue = out.value;
    } finally {
      calloc
        ..free(format)
        ..free(out);
      if (_queue == null) close();
    }
  }

  void _played(Pointer<Void> _, Pointer<Void> _, Pointer<_Buffer> buffer) {
    final queue = _queue;
    // Disposed with its queue.
    if (queue == null) return;
    if (_queued.isNotEmpty && _queued.first.address == buffer.address) {
      _over += _queued.removeAt(0).samples;
    }
    _free(queue, buffer);
  }

  @override
  void play(Int16List pcm) {
    final queue = _queue;
    if (queue == null) return;
    for (var at = 0; at < pcm.length; at += _piece) {
      _give(queue, Int16List.sublistView(pcm, at, math.min(pcm.length, at + _piece)));
    }
    // A queue that runs goes on.
    final status = _start(queue, nullptr);
    // During a phone call it is refused: [revive] tries again.
    if (!_ran) _check(status, 'Start');
    _ran = true;
  }

  void _give(Pointer<Void> queue, Int16List pcm) {
    final out = calloc<Pointer<_Buffer>>();
    try {
      final bytes = pcm.length * 2;
      _check(_allocate(queue, bytes, out), 'AllocateBuffer');
      final buffer = out.value;
      buffer.ref.data.asTypedList(bytes).setAll(0, Uint8List.sublistView(pcm));
      buffer.ref.size = bytes;
      final status = _enqueue(queue, buffer, 0, nullptr);
      if (status != 0) _free(queue, buffer);
      _check(status, 'EnqueueBuffer');
      _queued.add((address: buffer.address, samples: pcm.length));
      _clock.add(msOf(pcm.length));
    } finally {
      calloc.free(out);
    }
  }

  /// By the clock, but no further than the piece that is not over: the system may have stopped it.
  @override
  double playedMs() =>
      math.min(_clock.playedMs(), msOf(_over + (_queued.isEmpty ? 0 : _queued.first.samples)));

  /// After a phone call it does not start by itself.
  @override
  void revive() {
    if (_queue case final queue?) _start(queue, nullptr);
  }

  /// The queue turns its own volume down.
  @override
  bool fadeOut(double ms) {
    final queue = _queue;
    if (queue == null || _queued.isEmpty) return false;
    if (_parameter(queue, _volumeRampTime, ms / 1000) != 0) return false;
    if (_parameter(queue, _volume, 0) != 0) return false;
    return _faded = true;
  }

  @override
  void silence() {
    final queue = _queue;
    if (queue == null || (!_faded && _queued.isEmpty && _over == 0)) return;
    // At once, and every buffer comes back through [_played].
    _stop(queue, 1);
    if (_faded) {
      _faded = false;
      _parameter(queue, _volumeRampTime, 0);
      _parameter(queue, _volume, 1);
    }
    _forget();
  }

  void _forget() {
    _queued.clear();
    _over = 0;
    _clock.reset();
  }

  @override
  void close() {
    final queue = _queue;
    _queue = null;
    // At once, with its buffers.
    if (queue != null) _dispose(queue, 1);
    // A call of the queue's own thread that is on its way would end the app if this were gone.
    final callback = _callback;
    _callback = null;
    if (callback != null) Timer(const Duration(seconds: 1), callback.close);
    _forget();
  }
}
