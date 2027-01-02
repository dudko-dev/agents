// Whether the readings of one conversation stay out of its microphone on a phone's loudspeaker. A
// reading goes through the loudspeaker the system's echo cancellation listens to
// (`speaker_player.dart`), and what the microphone hears meanwhile is held against it. Until it is
// known to stay out, the microphone gives silence over a reading; once it is seen to come through,
// nothing said over a reading is taken in this conversation. Only loudness numbers are kept.

import 'dart:collection';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';

enum SpeakerVerdict { checking, clear, leaks }

/// What was measured. Levels are dBFS: the microphone with nothing playing ([quietDb]) and while
/// the reading was loud ([playingDb]). [alike]: how alike it is to the reading at best, -1 to 1,
/// [lagMs] late. [speech]: the part of that time the speech detector heard speech, 0 to 1. A level
/// is null where nothing was measured.
typedef SpeakerMeasure = ({
  double? quietDb,
  double? playingDb,
  double alike,
  int lagMs,
  double speech,
});

const _frameMs = 20;
const _frame = geminiLiveInputRate * _frameMs ~/ 1000;

/// A reading this loud (dBFS) is one whose echo there is to find.
const _loudDb = -35.0;

/// The system's canceller learns the sound over its first half second: not judged.
const _settling = 500 ~/ _frameMs;

/// How much loud reading there is to be before it is judged, and how often again.
const _enough = 1500 ~/ _frameMs;
const _again = 500 ~/ _frameMs;

/// What it is judged on: the last this much of it and of what was around it.
const _window = 5000 ~/ _frameMs;

/// The echo is looked for this late, at the most; and for so long after a sound ended.
const _latest = 500 ~/ _frameMs;

/// Speech heard this large a part of the time is speech that would stop a reading.
const _speaks = 0.1;

/// How alike two loudness curves have to be for what is heard to be the reading, by how much loud
/// reading there was. Somebody else's talking over it can look so over a short stretch, by chance.
double _follows(int loud) => loud < 3000 ~/ _frameMs
    ? 0.85
    : loud < 6000 ~/ _frameMs
    ? 0.75
    : 0.5;

double _amplitude(double db) => math.pow(10, db / 20).toDouble();
double _db(double power) => 10 * math.log(power + 1e-20) / math.ln10;

class SpeakerCheck extends ChangeNotifier {
  final _detector = EnergyVoiceDetector(sampleRate: geminiLiveInputRate);
  double _power = 0;
  var _samples = 0;

  /// The last frames of loud reading and what was around it: the reading's loudness, the
  /// microphone's, and whether the detector took that for speech.
  final _heard = ListQueue<({double played, double mic, bool speech})>();

  /// The microphone with nothing playing, as power.
  final _quiet = ListQueue<double>();
  var _loud = 0;
  var _judged = 0;
  var _tail = 0;

  Int16List? _reading;
  double Function()? _at;

  var _apart = false;
  var _capable = false;
  var _unplayable = false;
  var _elsewhere = false;
  var _verdict = SpeakerVerdict.checking;

  /// The microphone is open: a reading through the samples' loudspeaker goes where it is to.
  bool listening = false;

  /// The way the sound takes keeps it out of the microphone (headphones, a browser).
  bool get apart => _apart;
  set apart(bool value) => _set(() => _apart = value);

  /// The voice that reads gives samples: it can be played where the system cancels it.
  bool get capable => _capable;
  set capable(bool value) => _set(() => _capable = value);

  SpeakerVerdict get verdict => _verdict;

  /// Nothing said over a reading can be taken here.
  bool get blocked => !_apart && (!_capable || _unplayable || _verdict == SpeakerVerdict.leaks);

  /// What the microphone hears over a reading may be handed on.
  bool get passes => _verdict == SpeakerVerdict.clear && !_elsewhere && !_unplayable;

  void _set(void Function() change) {
    final was = (_apart, blocked, _verdict);
    change();
    if (was != (_apart, blocked, _verdict)) notifyListeners();
  }

  /// [sound] (24 kHz, mono) is being played; [at] tells how far into it, in ms.
  void playing(Int16List sound, double Function() at) {
    _elsewhere = false;
    _reading = sound;
    _at = at;
  }

  /// It ended, or was stopped.
  void stopped() {
    if (_reading == null) return;
    _reading = null;
    _at = null;
    _tail = _latest;
  }

  /// A reading sounds by another way than [playing]: the device's voice, another player.
  void elsewhere() {
    stopped();
    _tail = 0;
    _elsewhere = true;
  }

  /// The voice gave what cannot be played as samples.
  void unplayable() {
    elsewhere();
    _set(() => _unplayable = true);
  }

  /// What the microphone heard (16 kHz), as it came.
  void heard(Int16List pcm) {
    final frames = _detector.push(pcm);
    var frame = 0;
    for (var i = 0; i < pcm.length; i++) {
      final v = pcm[i] / 0x8000;
      _power += v * v;
      if (++_samples < _frame) continue;
      final mic = math.sqrt(_power / _frame);
      _power = 0;
      _samples = 0;
      if (frame >= frames.length) break;
      // The detector cuts its frames where these are cut.
      _take(mic, frames[frame++]);
    }
  }

  void _take(double mic, VoiceFrame frame) {
    final sound = _reading;
    var played = 0.0;
    if (sound != null) {
      played = _loudness(sound, _at!() - (frame.lagMs ?? 0));
    } else if (_tail > 0) {
      _tail--;
    } else {
      _quiet.add(mic * mic);
      if (_quiet.length > 100) _quiet.removeFirst();
      return;
    }
    final loud = played >= _amplitude(_loudDb);
    if (loud) _loud++;
    if (_loud <= _settling) return;
    _heard.add((played: played, mic: mic, speech: frame.speech));
    if (_heard.length > _window) _heard.removeFirst();
    final judged = _loud - _settling;
    if (!loud || judged < _enough || judged - _judged < _again) return;
    _judged = judged;
    final found = measure();
    // Speech over the reading that is not like it may be the person: not known yet, and the
    // microphone goes on giving silence over readings until a stretch without.
    if (found.speech < _speaks) {
      _decide(SpeakerVerdict.clear);
    } else if (found.alike >= _follows(judged)) {
      _decide(SpeakerVerdict.leaks);
    }
  }

  /// Once heard to come through, it is not taken back in this conversation.
  void _decide(SpeakerVerdict verdict) {
    if (_verdict != SpeakerVerdict.leaks) _set(() => _verdict = verdict);
  }

  /// The loudness of the [_frameMs] of [sound] that end [at] ms into it.
  static double _loudness(Int16List sound, double at) {
    final to = (at * geminiLiveOutputRate / 1000).round().clamp(0, sound.length);
    const length = geminiLiveOutputRate * _frameMs ~/ 1000;
    final from = math.max(0, to - length);
    var sum = 0.0;
    for (var i = from; i < to; i++) {
      final v = sound[i] / 0x8000;
      sum += v * v;
    }
    return math.sqrt(sum / length);
  }

  /// What there is so far. The delay is where the microphone is most like the reading.
  SpeakerMeasure measure() {
    final frames = _heard.toList(growable: false);
    var alike = 0.0;
    var late = 0;
    for (var lag = 0; lag <= _latest && frames.length - lag >= 10; lag++) {
      final n = frames.length - lag;
      var mx = 0.0, my = 0.0;
      for (var i = 0; i < n; i++) {
        mx += frames[i + lag].mic;
        my += frames[i].played;
      }
      mx /= n;
      my /= n;
      var xy = 0.0, xx = 0.0, yy = 0.0;
      for (var i = 0; i < n; i++) {
        final x = frames[i + lag].mic - mx;
        final y = frames[i].played - my;
        xy += x * y;
        xx += x * x;
        yy += y * y;
      }
      final value = xx == 0 || yy == 0 ? 0.0 : xy / math.sqrt(xx * yy);
      if (value > alike) {
        alike = value;
        late = lag;
      }
    }
    var count = 0, speech = 0;
    var power = 0.0;
    for (var i = 0; i + late < frames.length; i++) {
      if (frames[i].played < _amplitude(_loudDb)) continue;
      final frame = frames[i + late];
      count++;
      if (frame.speech) speech++;
      power += frame.mic * frame.mic;
    }
    final quiet = _quiet.toList()..sort();
    return (
      quietDb: quiet.isEmpty ? null : _db(quiet[quiet.length ~/ 2]),
      playingDb: count == 0 ? null : _db(power / count),
      alike: alike,
      lagMs: late * _frameMs,
      speech: count == 0 ? 0.0 : speech / count,
    );
  }
}
