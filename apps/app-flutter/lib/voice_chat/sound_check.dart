// "Sound check" (Settings → Voice, on a phone): a test sound is played the ways a reading can be,
// while the microphone records, and what came back is measured by the echo check a conversation
// uses (`speaker_check.dart`). The sound is made here, nothing is sent, and only numbers are kept.

import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show pcmToWav;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../app/i18n.dart';
import '../engines/live_audio/headphones.dart';
import '../engines/live_audio/pcm_player.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'speaker_check.dart';

/// What the sound did at the microphone.
enum SoundCheckOutcome { stays, comes, unclear }

/// One way the sound was played: by the conversation's player or the ordinary one, with the
/// system's voice processing asked for or not. [playedDb]: the sound's own level while it was loud.
typedef SoundCheckPass = ({
  bool conversation,
  bool processing,
  SpeakerMeasure? found,
  double? playedDb,
});

SoundCheckOutcome soundCheckOutcome(SpeakerMeasure found) => switch (found) {
  (playingDb: null, speech: _, alike: _, quietDb: _, lagMs: _) => SoundCheckOutcome.unclear,
  (speech: < 0.1, playingDb: _, alike: _, quietDb: _, lagMs: _) => SoundCheckOutcome.stays,
  (alike: >= 0.5, playingDb: _, speech: _, quietDb: _, lagMs: _) => SoundCheckOutcome.comes,
  _ => SoundCheckOutcome.unclear,
};

const _soundMs = 6000;

/// A test sound like speech: a voice's harmonics through moving formants, four syllables a second
/// with short gaps and longer ones between "words". The same every time, 24 kHz.
Int16List soundCheckSamples({int ms = _soundMs}) {
  const rate = geminiLiveOutputRate;
  const vowels = [
    [730.0, 1090.0, 2440.0],
    [270.0, 2290.0, 3010.0],
    [570.0, 840.0, 2410.0],
    [440.0, 1720.0, 2550.0],
  ];
  // Syllables of uneven length, so that it is like itself at one delay only.
  const lengths = [230, 310, 180, 270, 150, 340, 210, 290, 190, 250, 160];
  const gaps = [40, 90, 60, 210, 50, 120, 70, 260, 40, 80, 150, 60, 190];
  final wave = Float64List(rate * ms ~/ 1000);
  var at = 0, syllable = 0, phase = 0.0;
  while (at < wave.length) {
    final on = rate * lengths[syllable % lengths.length] ~/ 1000;
    final vowel = vowels[syllable % vowels.length];
    for (var i = 0; i < on && at < wave.length; i++, at++) {
      final pitch = 130 + 30 * math.sin(2 * math.pi * 0.7 * at / rate);
      phase += 2 * math.pi * pitch / rate;
      var value = 0.0;
      for (var h = 1; h * pitch < 3600; h++) {
        var gain = 0.02;
        for (final formant in vowel) {
          final off = (h * pitch - formant) / 110;
          gain += 1 / (1 + off * off);
        }
        value += gain * math.sin(h * phase) / math.sqrt(h);
      }
      wave[at] = math.sin(math.pi * i / on) * value;
    }
    at += rate * gaps[syllable % gaps.length] ~/ 1000;
    syllable++;
  }
  var peak = 1e-9;
  for (final v in wave) {
    peak = math.max(peak, v.abs());
  }
  return Int16List.fromList([for (final v in wave) (v / peak * 0.6 * 32767).round()]);
}

/// The loud part of [sound], dBFS.
double _playedDb(Int16List sound) {
  const frame = geminiLiveOutputRate ~/ 50;
  var sum = 0.0;
  var frames = 0;
  for (var at = 0; at + frame <= sound.length; at += frame) {
    var power = 0.0;
    for (var i = at; i < at + frame; i++) {
      power += (sound[i] / 0x8000) * (sound[i] / 0x8000);
    }
    power /= frame;
    if (power < 0.0178 * 0.0178) continue;
    sum += power;
    frames++;
  }
  return frames == 0 ? double.negativeInfinity : 10 * math.log(sum / frames) / math.ln10;
}

/// What a check needs of the app: a microphone with or without voice processing, the two players.
class SoundCheckDevices {
  const SoundCheckDevices({
    required this.microphone,
    required this.output,
    required this.ordinary,
    this.headphones = headphonesConnected,
  });
  final GeminiLiveAudio Function({required bool processing}) microphone;

  /// The loudspeaker for samples a conversation reads through.
  final PcmPlayer Function() output;

  /// The player of before (null: none to compare with).
  final SpeechAudioPlayer Function()? ordinary;
  final Future<bool> Function() headphones;

  /// The ways it plays, in order.
  List<({bool conversation, bool processing})> get passes => [
    (conversation: true, processing: true),
    if (ordinary != null) (conversation: false, processing: true),
    (conversation: true, processing: false),
  ];

  /// One pass. [stopped] turns true when nobody waits for it any more.
  Future<SoundCheckPass> run(
    ({bool conversation, bool processing}) pass, {
    bool Function()? stopped,
  }) async {
    final check = SpeakerCheck()..capable = true;
    final sound = soundCheckSamples();
    final mic = microphone(processing: pass.processing);
    PcmPlayer? pcm;
    SpeechAudioPlayer? player;
    var ran = false;
    try {
      await mic.open(onAudio: check.heard, onLost: (_) {});
      await Future<void>.delayed(const Duration(milliseconds: 1500));
      if (stopped?.call() ?? false) return _failed(pass);
      final over = Completer<void>();
      void end([Object? _]) {
        if (!over.isCompleted) over.complete();
      }

      final double Function() position;
      if (pass.conversation) {
        final out = pcm = output();
        await out.open();
        final base = out.playedMs();
        out.play(sound);
        position = () => math.max(0, out.playedMs() - base);
      } else {
        final out = player = ordinary!();
        final since = Stopwatch()..start();
        await out.play(
          SpeechAudio(
            pcmToWav(Uint8List.view(sound.buffer), sampleRate: geminiLiveOutputRate),
            'audio/wav',
          ),
          onEnded: end,
          onError: end,
        );
        position = () => switch (out) {
          final TimedSound timed when timed.position != null =>
            timed.position!.inMicroseconds / 1000,
          _ => since.elapsedMilliseconds.toDouble(),
        };
      }
      check.playing(sound, position);
      for (var ms = 0; ms < _soundMs + 2000; ms += 100) {
        if (over.isCompleted || (pass.conversation && position() >= _soundMs - 20)) break;
        if (stopped?.call() ?? false) break;
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
      check.stopped();
      await Future<void>.delayed(const Duration(milliseconds: 600));
      ran = true;
    } catch (_) {
      // Reported as a way that could not be checked.
    } finally {
      pcm
        ?..silence()
        ..close();
      try {
        await player?.stop();
      } catch (_) {}
      mic.close();
    }
    if (!ran) return _failed(pass);
    return (
      conversation: pass.conversation,
      processing: pass.processing,
      found: check.measure(),
      playedDb: _playedDb(sound),
    );
  }

  static SoundCheckPass _failed(({bool conversation, bool processing}) pass) =>
      (conversation: pass.conversation, processing: pass.processing, found: null, playedDb: null);
}

/// The lines of one pass's report.
List<String> soundCheckLines(SoundCheckPass pass) {
  final found = pass.found;
  final title =
      '${tr(pass.conversation ? 'fl.check.conversation' : 'fl.check.ordinary')}. '
      '${tr(pass.processing ? 'fl.check.processingOn' : 'fl.check.processingOff')}';
  if (found == null) return [title, tr('fl.check.failed')];
  String db(double? value) => value == null || !value.isFinite ? '-' : value.toStringAsFixed(0);
  final outcome = soundCheckOutcome(found);
  return [
    title,
    tr('fl.check.levels', {
      'quiet': db(found.quietDb),
      'sound': db(found.playingDb),
      // Against the level of what was played.
      'relative': db(switch ((found.playingDb, pass.playedDb)) {
        (final at?, final played?) => at - played,
        _ => null,
      }),
    }),
    if (outcome == SoundCheckOutcome.comes) tr('fl.check.delay', {'delay': found.lagMs}),
    switch (outcome) {
      SoundCheckOutcome.stays => tr('fl.check.stays'),
      SoundCheckOutcome.comes => tr('fl.check.comes'),
      SoundCheckOutcome.unclear => tr('fl.check.unclear'),
    },
  ];
}

/// What the numbers say of "Always": with a voice that gives samples, and with the device's own.
List<String> soundCheckModes({required bool headphones, required List<SoundCheckPass> passes}) {
  final mode = tr('talk.bargeInAlways');
  if (headphones) {
    return [
      tr('fl.check.headphonesWorks', {'mode': mode}),
    ];
  }
  final own = passes.where((p) => p.conversation && p.processing).firstOrNull?.found;
  final stays = own != null && soundCheckOutcome(own) == SoundCheckOutcome.stays;
  return [
    tr(stays ? 'fl.check.providerWorks' : 'fl.check.providerOff', {'mode': mode}),
    tr('fl.check.deviceOff', {'mode': mode}),
  ];
}

/// The dialog: what it does, the button, the numbers as they come.
Future<void> showSoundCheck(BuildContext context, SoundCheckDevices devices) {
  final look = DemoLook.read(context);
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: tr('common.close'),
    barrierColor: const Color(0xb8020409),
    pageBuilder: (_, _, _) => DemoLookScope(
      look: look,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: _SoundCheckDialog(devices),
          ),
        ),
      ),
    ),
  );
}

class _SoundCheckDialog extends StatefulWidget {
  const _SoundCheckDialog(this.devices);
  final SoundCheckDevices devices;

  @override
  State<_SoundCheckDialog> createState() => _SoundCheckDialogState();
}

class _SoundCheckDialogState extends State<_SoundCheckDialog> {
  var _running = false;
  bool? _headphones;
  final _passes = <SoundCheckPass>[];

  Future<void> _run() async {
    setState(() {
      _running = true;
      _headphones = null;
      _passes.clear();
    });
    final worn = await widget.devices.headphones().catchError((Object _) => false);
    if (!mounted) return;
    setState(() => _headphones = worn);
    for (final pass in widget.devices.passes) {
      final result = await widget.devices.run(pass, stopped: () => !mounted);
      if (!mounted) return;
      setState(() => _passes.add(result));
    }
    setState(() => _running = false);
  }

  /// Everything shown, a block per pass: what "Copy the numbers" hands out.
  List<List<String>> get _blocks => [
    if (_headphones case final worn?) [tr(worn ? 'fl.check.headphones' : 'fl.check.speaker')],
    for (final pass in _passes) soundCheckLines(pass),
    if (!_running && _passes.isNotEmpty)
      soundCheckModes(headphones: _headphones ?? false, passes: _passes),
  ];

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final title = tr('fl.check.title');
    final muted = bodyText(look, size: 14, color: look.muted);
    return Semantics(
      scopesRoute: true,
      namesRoute: true,
      explicitChildNodes: true,
      label: title,
      child: Container(
        key: const ValueKey('sound-check'),
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
          color: look.panel,
          border: Border.all(color: look.borderStrong),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Flexible(
              child: SingleChildScrollView(
                child: Gapped(
                  gap: 12,
                  children: [
                    Semantics(
                      header: true,
                      child: Text(title, style: bodyText(look, size: 18, weight: FontWeight.w600)),
                    ),
                    Text(tr('fl.check.hint'), style: muted),
                    for (final block in _blocks) Text(block.join('\n'), style: muted),
                    if (_running)
                      Semantics(
                        liveRegion: true,
                        child: Text(tr('fl.check.running'), style: muted),
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 16),
            Wrap(
              alignment: WrapAlignment.end,
              spacing: 8,
              runSpacing: 8,
              children: [
                if (!_running && _passes.isNotEmpty)
                  AppButton(
                    key: const ValueKey('sound-check-copy'),
                    label: tr('fl.check.copy'),
                    ghost: true,
                    onPressed: () => unawaited(
                      Clipboard.setData(
                        ClipboardData(text: _blocks.map((b) => b.join('\n')).join('\n\n')),
                      ),
                    ),
                  ),
                AppButton(
                  key: const ValueKey('sound-check-close'),
                  label: tr('common.close'),
                  ghost: true,
                  onPressed: () => Navigator.of(context).pop(),
                ),
                AppButton(
                  key: const ValueKey('sound-check-run'),
                  label: tr('fl.check.run'),
                  onPressed: _running ? null : () => unawaited(_run()),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
