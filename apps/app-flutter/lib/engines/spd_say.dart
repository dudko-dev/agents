// ENGINE ADAPTER (the demo's, not the package's): read aloud with the device's voices on LINUX,
// where `dudko_agent_flutter_tts` has nothing - through speech-dispatcher's `spd-say`, a separate program the
// person installs (or their distribution ships), run with `Process` and never linked: nothing of
// it is in the app. Not there (`spd-say` not on PATH): no device voices, and Settings → Voice says
// so and offers a provider's voice.
//
// The text is an ARGUMENT after `--` (no shell, so nothing in it is a command; after `--`
// nothing in it is an option), the language one of BCP-47's shape, the voice one the program
// listed. A piece at a time (`--wait`); Stop is `spd-say --cancel` (speech-dispatcher keeps
// reading a message whose client went away) - which cancels what speech-dispatcher is reading
// for any program, not only this one. No pause in place: a pause cuts the piece, Resume reads it
// again.
//
// NOT VERIFIED ON A DEVICE: tested with a fake process runner (`test/voice_engines_test.dart`);
// no machine with speech-dispatcher has read with it yet.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show DeviceSpeechEngine, SpeechOutputError, SpeechVoice;

/// Starts a program (a test's fake).
typedef StartProcess = Future<Process> Function(String executable, List<String> arguments);

/// Where `spd-say` is on PATH; null when it is not.
String? findSpdSay([Map<String, String>? environment]) {
  final path = (environment ?? Platform.environment)['PATH'] ?? '';
  for (final dir in path.split(':')) {
    if (dir.isEmpty) continue;
    final file = File('$dir/spd-say');
    if (file.existsSync()) return file.path;
  }
  return null;
}

final _languageShape = RegExp(r'^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$');
final _voiceShape = RegExp(r'^[\w .+()-]{1,64}$');

/// `spd-say --list-synthesis-voices`: a header (NAME LANGUAGE VARIANT), then a voice a line.
List<SpeechVoice> voicesOfSpdSay(String output) {
  final out = <SpeechVoice>[];
  final seen = <String>{};
  for (final line in const LineSplitter().convert(output).skip(1)) {
    final parts = line.trim().split(RegExp(r'\s+'));
    if (parts.length < 2) continue;
    final name = parts[0];
    final lang = parts[1];
    if (!_voiceShape.hasMatch(name) || !_languageShape.hasMatch(lang)) continue;
    if (!seen.add(name)) continue;
    out.add(SpeechVoice(id: name, name: name, lang: lang, localService: true));
  }
  return out;
}

/// The arguments of one piece: wait for it, its language and voice when they are of their shape,
/// then `--` and the text.
List<String> spdSayArguments(String text, {String? lang, SpeechVoice? voice}) => [
  '--wait',
  if (lang != null && _languageShape.hasMatch(lang)) ...['--language', lang],
  if (voice != null && _voiceShape.hasMatch(voice.id)) ...['--synthesis-voice', voice.id],
  '--',
  text,
];

class SpdSayEngine implements DeviceSpeechEngine {
  SpdSayEngine(this.executable, {StartProcess? start}) : _start = start ?? Process.start;
  final String executable;
  final StartProcess _start;
  Process? _running;
  List<SpeechVoice>? _voices;

  @override
  Future<List<SpeechVoice>> voices() async {
    final known = _voices;
    if (known != null) return known;
    try {
      final p = await _start(executable, const ['--list-synthesis-voices']);
      final text = p.stdout.transform(utf8.decoder).join();
      unawaited(p.stderr.drain<void>());
      final code = await p.exitCode.timeout(
        const Duration(seconds: 5),
        onTimeout: () {
          p.kill();
          return -1;
        },
      );
      return _voices = code == 0 ? voicesOfSpdSay(await text) : const [];
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<void> say(
    String text, {
    String? lang,
    SpeechVoice? voice,
    double rate = 1,
    void Function()? onStart,
  }) async {
    final Process p;
    try {
      p = await _start(executable, spdSayArguments(text, lang: lang, voice: voice));
    } catch (_) {
      throw const SpeechOutputError('synthesis-unavailable');
    }
    _running = p;
    unawaited(p.stdout.drain<void>());
    unawaited(p.stderr.drain<void>());
    onStart?.call();
    final code = await p.exitCode;
    final cancelled = !identical(_running, p);
    if (identical(_running, p)) _running = null;
    if (code != 0 && !cancelled) throw const SpeechOutputError('synthesis-failed');
  }

  @override
  void cancel() {
    final p = _running;
    _running = null;
    if (p == null) return;
    p.kill();
    unawaited(_start(executable, const ['--cancel']).then((c) => c.exitCode).catchError((_) => -1));
  }

  @override
  bool pause() => false;

  @override
  void resume() {}
}
