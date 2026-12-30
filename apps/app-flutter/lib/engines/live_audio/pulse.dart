// Linux: `parecord` and `pacat`, the programs of PulseAudio (PipeWire has them too; the voice
// message needs the same package). Both streams ask for the filter "echo-cancel": PulseAudio's
// module-filter-heuristics and module-filter-apply, on by default, then put its WebRTC canceller
// between them. PipeWire does not know the property, so there nothing cancels the echo.
//
// The microphone is not `record`'s here: that plugin cannot pass the property on.

import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show MicError;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart' show visibleForTesting;

import 'device_audio.dart';
import 'pcm_player.dart';

/// Starts a program (a test's fake).
typedef StartProgram = Future<Process> Function(String executable, List<String> arguments);

/// Runs one to its end and gives what it wrote; null when it is not there or failed.
typedef RunProgram = Future<String?> Function(String executable, List<String> arguments);

Future<Process> _start(String executable, List<String> arguments) =>
    Process.start(executable, arguments);

/// Killed when it takes longer than two seconds.
@visibleForTesting
Future<String?> runProgram(String executable, List<String> arguments) async {
  try {
    final process = await Process.start(executable, arguments);
    unawaited(process.stderr.drain<void>().catchError((Object _) {}));
    final late = Timer(const Duration(seconds: 2), () => process.kill(ProcessSignal.sigkill));
    try {
      final out = await process.stdout.transform(systemEncoding.decoder).join();
      return await process.exitCode == 0 ? out : null;
    } finally {
      late.cancel();
    }
  } catch (_) {
    return null;
  }
}

List<String> pulseArguments({required int rate, required int latencyMs}) => [
  '--raw',
  '--format=s16le',
  '--rate=$rate',
  '--channels=1',
  '--latency-msec=$latencyMs',
  '--client-name=AI Agent',
  '--property=media.role=phone',
  '--property=filter.want=echo-cancel',
];

class PulseMicrophone implements LiveMicrophone {
  PulseMicrophone({this.launch = _start, this.run = runProgram});
  final StartProgram launch;
  final RunProgram run;

  Process? _process;
  bool _closed = false;

  @override
  bool cancelsEcho = false;

  @override
  Future<void> prepare() async {}

  @override
  Future<Stream<Uint8List>> start() async {
    final modules = await run('pactl', ['list', 'short', 'modules']);
    cancelsEcho = [
      'module-filter-heuristics',
      'module-filter-apply',
    ].every((name) => modules?.contains(name) ?? false);
    if (_closed) throw StateError('The microphone was closed');
    final Process process;
    try {
      process = await launch('parecord', pulseArguments(rate: geminiLiveInputRate, latencyMs: 40));
    } on ProcessException catch (err) {
      throw MicError('unsupported', 'parecord (PulseAudio) is not there: ${err.message}');
    }
    if (_closed) {
      process.kill(ProcessSignal.sigkill);
      throw StateError('The microphone was closed');
    }
    _process = process;
    unawaited(process.stderr.drain<void>().catchError((Object _) {}));
    return process.stdout.map((b) => b is Uint8List ? b : Uint8List.fromList(b));
  }

  @override
  void close() {
    _closed = true;
    _process?.kill(ProcessSignal.sigkill);
    _process = null;
  }
}

/// `pacat`, killed to be silent: that stops it at once with all it holds, and the next one is
/// started. PulseAudio keeps the canceller for some seconds without a stream.
class PulsePlayer implements PcmPlayer {
  PulsePlayer({this.start = _start, double Function() now = monotonicMs})
    : _clock = SoundClock(now, leadMs: _latencyMs + 20.0);
  static const _latencyMs = 60;

  final StartProgram start;
  final SoundClock _clock;
  Process? _process;
  final _waiting = <Int16List>[];
  Object? _failed;

  /// How much was heard when the program ended by itself: it stays that, and the session ends.
  double? _stoppedAt;
  int _turn = 0;
  bool _given = false;
  bool _closed = false;

  @override
  Future<void> open() async {
    await _next();
    if (_failed case final err?) throw err;
  }

  Future<void> _next() async {
    final turn = ++_turn;
    try {
      final process = await start('pacat', [
        '--playback',
        ...pulseArguments(rate: geminiLiveOutputRate, latencyMs: _latencyMs),
      ]);
      // A write to a program that was killed fails here, and says nothing new.
      unawaited(process.stdin.done.catchError((Object _) {}));
      unawaited(process.stdout.drain<void>().catchError((Object _) {}));
      unawaited(process.stderr.drain<void>().catchError((Object _) {}));
      if (_closed || turn != _turn) {
        process.kill(ProcessSignal.sigkill);
        return;
      }
      _process = process;
      unawaited(
        process.exitCode.then((code) {
          if (_process != process) return;
          _process = null;
          _stoppedAt = _clock.playedMs();
          _failed = StateError('The loudspeaker was lost (pacat ended with $code)');
        }),
      );
      _waiting
        ..forEach(_write)
        ..clear();
    } on ProcessException catch (err) {
      _failed = StateError('pacat (PulseAudio) is not there: ${err.message}');
    }
  }

  void _write(Int16List pcm) => _process!.stdin.add(Uint8List.sublistView(pcm));

  @override
  void play(Int16List pcm) {
    if (_closed) return;
    if (_failed case final err?) throw err;
    // The caller may use its list again.
    final mine = Int16List.fromList(pcm);
    _given = true;
    _clock.add(msOf(mine.length));
    _process == null ? _waiting.add(mine) : _write(mine);
  }

  @override
  void revive() {}

  @override
  double playedMs() => _stoppedAt ?? _clock.playedMs();

  @override
  void silence() {
    if (_closed || !_given) return;
    _stop();
    unawaited(_next());
  }

  void _stop() {
    _given = false;
    _stoppedAt = null;
    _clock.reset();
    _waiting.clear();
    final process = _process;
    _process = null;
    process?.kill(ProcessSignal.sigkill);
  }

  @override
  void close() {
    _closed = true;
    _stop();
  }
}
