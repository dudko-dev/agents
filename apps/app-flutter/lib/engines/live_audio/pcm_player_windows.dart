// Windows: waveOut (winmm.dll), on whatever the default device is.

import 'dart:ffi';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart' show geminiLiveOutputRate;
import 'package:ffi/ffi.dart';

import 'pcm_player.dart';

@Packed(1)
final class _Format extends Struct {
  @Uint16()
  external int tag;
  @Uint16()
  external int channels;
  @Uint32()
  external int rate;
  @Uint32()
  external int bytesPerSecond;
  @Uint16()
  external int blockAlign;
  @Uint16()
  external int bits;
  @Uint16()
  external int extra;
}

final class _Header extends Struct {
  external Pointer<Uint8> data;
  @Uint32()
  external int length;
  @Uint32()
  external int recorded;
  @IntPtr()
  external int user;
  @Uint32()
  external int flags;
  @Uint32()
  external int loops;
  external Pointer<Void> next;
  @IntPtr()
  external int reserved;
}

/// MMTIME: a type, then a union of which `sample` is the first word.
final class _Time extends Struct {
  @Uint32()
  external int type;
  @Uint32()
  external int sample;
  @Uint32()
  external int more;
}

const _mapper = 0xffffffff;
const _done = 1;
const _samples = 2;

class WaveOutPlayer implements PcmPlayer {
  static final _dll = DynamicLibrary.open('winmm.dll');
  static final _open = _dll
      .lookupFunction<
        Uint32 Function(Pointer<IntPtr>, Uint32, Pointer<_Format>, IntPtr, IntPtr, Uint32),
        int Function(Pointer<IntPtr>, int, Pointer<_Format>, int, int, int)
      >('waveOutOpen');
  static final _prepare = _header('waveOutPrepareHeader');
  static final _write = _header('waveOutWrite');
  static final _unprepare = _header('waveOutUnprepareHeader');
  static final _reset = _dll.lookupFunction<Uint32 Function(IntPtr), int Function(int)>(
    'waveOutReset',
  );
  static final _close = _dll.lookupFunction<Uint32 Function(IntPtr), int Function(int)>(
    'waveOutClose',
  );
  static final _position = _dll
      .lookupFunction<
        Uint32 Function(IntPtr, Pointer<_Time>, Uint32),
        int Function(int, Pointer<_Time>, int)
      >('waveOutGetPosition');

  static int Function(int, Pointer<_Header>, int) _header(String name) =>
      _dll.lookupFunction<
        Uint32 Function(IntPtr, Pointer<_Header>, Uint32),
        int Function(int, Pointer<_Header>, int)
      >(name);

  int? _handle;

  /// Samples given since the last silence, and how many were heard when it was last asked.
  int _given = 0;
  int _heard = 0;
  final _headers = <Pointer<_Header>>[];

  @override
  Future<void> open() async => _openDevice();

  int _openDevice() {
    final handle = calloc<IntPtr>();
    final format = calloc<_Format>();
    try {
      format.ref
        ..tag = 1
        ..channels = 1
        ..rate = geminiLiveOutputRate
        ..bytesPerSecond = geminiLiveOutputRate * 2
        ..blockAlign = 2
        ..bits = 16;
      _check(_open(handle, _mapper, format, 0, 0, 0), 'open');
      return _handle = handle.value;
    } finally {
      calloc
        ..free(handle)
        ..free(format);
    }
  }

  static void _check(int result, String what) {
    if (result != 0) {
      throw StateError('The loudspeaker failed (waveOut $what: $result)');
    }
  }

  @override
  void play(Int16List pcm) {
    final handle = _handle;
    if (handle == null) return;
    _free(handle, all: false);
    final data = calloc<Uint8>(pcm.length * 2);
    data.asTypedList(pcm.length * 2).setAll(0, Uint8List.sublistView(pcm));
    final header = calloc<_Header>();
    header.ref
      ..data = data
      ..length = pcm.length * 2;
    final size = sizeOf<_Header>();
    var result = _prepare(handle, header, size);
    if (result == 0) {
      result = _write(handle, header, size);
      if (result != 0) _unprepare(handle, header, size);
    }
    if (result != 0) {
      calloc
        ..free(data)
        ..free(header);
      _check(result, 'write');
    }
    _headers.add(header);
    _given += pcm.length;
  }

  /// Free what has been played; after a reset, all of it.
  void _free(int handle, {required bool all}) {
    while (_headers.isNotEmpty && (all || _headers.first.ref.flags & _done != 0)) {
      final header = _headers.removeAt(0);
      // Still the device's: leaked rather than taken from under it.
      if (_unprepare(handle, header, sizeOf<_Header>()) != 0) continue;
      calloc
        ..free(header.ref.data)
        ..free(header);
    }
  }

  @override
  double playedMs() {
    final handle = _handle;
    if (handle == null) return 0;
    // All of it is over, whatever the device counted.
    if (_headers.every((h) => h.ref.flags & _done != 0)) return msOf(_heard = _given);
    final time = calloc<_Time>()..ref.type = _samples;
    try {
      final failed = _position(handle, time, sizeOf<_Time>()) != 0;
      // A device that is gone tells nothing: it stays where it was.
      if (!failed && time.ref.type == _samples) _heard = math.max(_heard, time.ref.sample);
      return msOf(math.min(_heard, _given));
    } finally {
      calloc.free(time);
    }
  }

  @override
  void revive() {}

  @override
  void silence() {
    final handle = _handle;
    if (handle == null) return;
    // The position begins anew with a reset.
    _given = _heard = 0;
    _reset(handle);
    _free(handle, all: true);
  }

  @override
  void close() {
    final handle = _handle;
    if (handle == null) return;
    silence();
    _handle = null;
    _close(handle);
  }
}
