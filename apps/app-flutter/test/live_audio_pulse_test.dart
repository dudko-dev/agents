// The microphone and the loudspeaker of a voice conversation on Linux against a REAL PulseAudio, a
// server of the test's own without a sound card: what `pacat` plays into a null sink is what
// `parecord` hears from its monitor. Skipped, saying so, where PulseAudio is not installed.

import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_app/engines/live_audio/device_audio.dart';
import 'package:dudko_agent_app/engines/live_audio/pulse.dart';
import 'package:flutter_test/flutter_test.dart';

bool _there(String program) =>
    Platform.isLinux && Process.runSync('which', [program]).exitCode == 0;

final _missing = [
  for (final program in ['pulseaudio', 'pacat', 'parecord', 'pactl'])
    if (!_there(program)) program,
];

int _loudness(Iterable<int> samples) =>
    samples.isEmpty ? 0 : math.sqrt(samples.fold(0, (s, v) => s + v * v) / samples.length).round();

/// Ends when [test] is true, at the latest after five seconds.
Future<void> _until(bool Function() test) async {
  for (var i = 0; i < 250 && !test(); i++) {
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
  expect(test(), isTrue);
}

void main() {
  late Directory home;
  late Process server;
  late Map<String, String> environment;

  Future<Process> start(String executable, List<String> arguments) =>
      Process.start(executable, arguments, environment: environment);
  Future<String?> run(String executable, List<String> arguments) async {
    final result = await Process.run(executable, arguments, environment: environment);
    return result.exitCode == 0 ? '${result.stdout}' : null;
  }

  setUp(() async {
    home = await Directory.systemTemp.createTemp('live-audio');
    environment = {
      'HOME': home.path,
      'XDG_RUNTIME_DIR': home.path,
      'PULSE_SERVER': 'unix:${home.path}/pulse.sock',
    };
    server = await Process.start('pulseaudio', [
      '--daemonize=no',
      '--exit-idle-time=-1',
      '-n',
      '--load=module-native-protocol-unix socket=${home.path}/pulse.sock auth-anonymous=1',
      '--load=module-null-sink sink_name=out rate=48000',
    ], environment: environment);
    unawaited(server.stdout.drain<void>());
    unawaited(server.stderr.drain<void>());
    for (var i = 0; i < 100 && await run('pactl', ['info']) == null; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
    await run('pactl', ['set-default-source', 'out.monitor']);
  });

  tearDown(() async {
    server.kill(ProcessSignal.sigkill);
    await server.exitCode;
    await home.delete(recursive: true);
  });

  test('what it plays is heard, silence cuts it at once, and closing leaves no stream', () async {
    final heard = <int>[];
    final lost = <Object>[];
    final microphone = PulseMicrophone(launch: start, run: run);
    final audio = DeviceLiveAudio(
      microphone: microphone,
      player: PulsePlayer(start: start),
    );
    await audio.open(onAudio: heard.addAll, onLost: lost.add);
    expect(microphone.cancelsEcho, isFalse, reason: 'this server has no module-filter-apply');
    // To hear the tone itself.
    microphone.cancelsEcho = true;
    await _until(() => heard.length > 1600);
    expect(_loudness(heard), 0);

    final tone = Int16List.fromList([
      for (var i = 0; i < 24000 * 4; i++) (9000 * math.sin(i * 2 * math.pi * 500 / 24000)).round(),
    ]);
    Iterable<int> last(int ms) => heard.skip(math.max(0, heard.length - 16 * ms));
    audio.play(tone);
    await _until(() => _loudness(last(200)) > 5000);
    final played = audio.playedMs();
    expect(played, inExclusiveRange(1, 3000));

    final clock = Stopwatch()..start();
    audio.silence();
    expect(audio.playedMs(), 0);
    await _until(() => _loudness(last(40)) == 0);
    printOnFailure('silent after ${clock.elapsedMilliseconds} ms');
    expect(clock.elapsedMilliseconds, lessThan(800));

    // The next answer.
    audio.play(tone);
    await _until(() => _loudness(last(200)) > 5000);

    audio.close();
    expect(lost, isEmpty);
    for (final list in ['source-outputs', 'sink-inputs']) {
      for (var i = 0; i < 50 && (await run('pactl', ['list', 'short', list]))!.isNotEmpty; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 40));
      }
      expect(await run('pactl', ['list', 'short', list]), isEmpty, reason: list);
    }
  }, skip: _missing.isEmpty ? false : 'not installed: ${_missing.join(', ')}');

  test('guard: the server gone: the microphone is lost', () async {
    final lost = <Object>[];
    final audio = DeviceLiveAudio(
      microphone: PulseMicrophone(launch: start, run: run),
      player: PulsePlayer(start: start),
    );
    await audio.open(onAudio: (_) {}, onLost: lost.add);
    await Future<void>.delayed(const Duration(milliseconds: 300));
    server.kill(ProcessSignal.sigkill);
    await _until(() => lost.isNotEmpty);
    expect(lost, hasLength(1));
    audio.close();
  }, skip: _missing.isEmpty ? false : 'not installed: ${_missing.join(', ')}');
}
