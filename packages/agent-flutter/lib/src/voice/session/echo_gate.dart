// Whether what the microphone hears while an answer is read aloud is that answer come back (an
// echo) or the person: what is played is the reference. Pure: no widgets, no clock, no chance; fed
// one frame at a time, the microphone and the reference in the same speech bands.
//
// IT FAILS CLOSED: what the gate cannot explain is not a voice. It says `voice` only when nothing
// was played for longer than the sound could be on its way, or when it can account for the echo: a
// delay found (`maxLagMs` at most) and how loud the echo comes back learned from it, or no echo at
// all, proven by a microphone that stayed quiet for longer than any loudspeaker is late
// (`longestDelayMs`) after the reference sounded. The proof is for one reading, and ends the
// moment something follows the reference. Sound it cannot account for, for `lostMs`, and it says so
// (`lost`). Acoustics can still be wrong: whoever uses the gate turns the reference down and asks
// whether the microphone followed (`probe`), and checks the words.
//
// agent-web-ui's `voice/echo-gate.ts` is the same, line by line: change them together.

import 'dart:math' as math;

/// The speech bands both sides are measured in, Hz.
const echoGateBandsHz = [(300, 600), (600, 1200), (1200, 2200), (2200, 3400)];

/// The length of a frame.
const echoGateFrameMs = 20;

/// The latest echo the gate takes: later than this it cannot explain it.
const echoGateMaxLagMs = 600;

/// No loudspeaker is later than this. The delay is looked for up to here, and only a microphone
/// that stayed quiet this long after the reference sounded says that there is no echo.
const echoGateLongestDelayMs = 2500;

/// So much of the reference must have sounded before that quiet.
const echoGateProofMs = 500;

/// The stretch that says whether sound follows the reference at some delay.
const echoGateFollowMs = 1000;

/// This alike over that stretch, it follows it.
const echoGateFollowCorrelation = 0.9;

/// So much sound that nothing explains, while the reference plays, and the gate gives up.
const echoGateLostMs = 4000;

/// The stretch of the two envelopes the delay is found in.
const echoGateLagWindowMs = 2000;

/// Two envelopes this alike (-1 to 1) give the delay.
const echoGateLockCorrelation = 0.6;

/// Another delay is taken only when its envelopes are this much more alike.
const echoGateLagStep = 0.05;

/// The last stretch a frame is judged by.
const echoGateCorrelationMs = 600;

/// This alike at the delay found, what is heard is taken for the reference.
const echoGateEchoCorrelation = 0.75;

/// This alike at any delay, it is the reference: the delay has changed.
const echoGateSureCorrelation = 0.92;

/// What must be heard of the echo before anything louder than it may be a voice.
const echoGateLearnMs = 400;

/// The reference is looked at this far around the delay: a player's position is not exact.
const echoGateJitterMs = 60;

/// How fast the echo of a room dies away.
const echoGateTailDbPerS = 100;

/// A voice is never quieter than this, dBFS.
const echoGateMinDb = -55;

/// And is this far above the room's noise.
const echoGateNoiseMarginDb = 9;

/// A room's noise in one band is never taken to be louder, dBFS.
const echoGateMaxNoiseDb = -45;

/// A voice is this far above the echo expected...
const echoGateMarginDb = 6;

/// ...in this many bands at least.
const echoGateLouderBands = 2;

/// For this long before it is a voice: a knock or a breath drawn is not.
const echoGateSustainMs = 200;

/// Of which this much has the tone of a voice, where the detector tells (`voiced`).
const echoGateVoicedMs = 60;

/// Once a voice, it stays one over pauses this long.
const echoGateHoldMs = 400;

/// Below this the reference is silent, dBFS.
const echoGateSilentDb = -70;

/// An envelope that varies less than this of its mean (both squared) says nothing of being alike.
const echoGateSteady = 0.04;

/// So long must what is above the echo expected surely be the reference to be learned from.
const echoGateRiseMs = 300;

/// A probe is judged on at least this much sound after the reference was turned down...
const echoGateProbeMs = 200;

/// ...and on this much at most; then it cannot be told.
const echoGateProbeMostMs = 1000;

/// Less alike than this at every delay, a stretch of sound is not the reference ([EchoGate.apart]).
const echoGateApartCorrelation = 0.8;

/// The shortest stretch that says so.
const echoGateApartMs = 600;

/// `bargeIn: auto`: how often its voice may turn out to be the reading before the microphone is
/// closed over readings for the rest of the session.
const echoGateStrikes = 2;

/// A strike is forgotten after this many readings in a row without one.
const echoGateStrikeReadings = 3;

/// `bargeIn: auto`: the volume of a reading while what was heard over it is being recognised.
const echoGateDuckVolume = 0.25;

/// Digital silence (nothing captured yet) says nothing of the room.
const _noSoundDb = -100;
const _noiseWindowMs = 500;
const _noiseWindows = 8;

/// The delay is looked for again every this many frames.
const _lagEvery = 5;

/// How fast the learned echo goes up and down, per frame.
const _up = 0.3;
const _down = 0.02;

/// Frames further apart than this more than their length: some are missing.
const _gapMs = 100;

/// What the room and a loudspeaker add after a delay before the reference is gone.
const _decayMs = 200;

/// A proof and a probe go by a reference that is this far above silence, dB.
const _loudRefDb = 20;

/// Of the sound before a probe, what is this recent.
const _beforeMs = 400;

/// Of the sound after a probe, so much must still be the gate's voice to be the person.
const _stillMs = 100;

/// The thresholds of an [EchoGate], each the constant of its name.
class EchoGateOptions {
  const EchoGateOptions({
    this.maxLagMs = echoGateMaxLagMs,
    this.longestDelayMs = echoGateLongestDelayMs,
    this.lostMs = echoGateLostMs,
    this.lagWindowMs = echoGateLagWindowMs,
    this.lockCorrelation = echoGateLockCorrelation,
    this.lagStep = echoGateLagStep,
    this.correlationMs = echoGateCorrelationMs,
    this.echoCorrelation = echoGateEchoCorrelation,
    this.sureCorrelation = echoGateSureCorrelation,
    this.learnMs = echoGateLearnMs,
    this.jitterMs = echoGateJitterMs,
    this.tailDbPerS = echoGateTailDbPerS,
    this.minDb = echoGateMinDb,
    this.noiseMarginDb = echoGateNoiseMarginDb,
    this.maxNoiseDb = echoGateMaxNoiseDb,
    this.marginDb = echoGateMarginDb,
    this.louderBands = echoGateLouderBands,
    this.sustainMs = echoGateSustainMs,
    this.voicedMs = echoGateVoicedMs,
    this.holdMs = echoGateHoldMs,
    this.silentDb = echoGateSilentDb,
    this.steady = echoGateSteady,
    this.riseMs = echoGateRiseMs,
  });

  final num maxLagMs;
  final num longestDelayMs;
  final num lostMs;
  final num lagWindowMs;
  final num lockCorrelation;
  final num lagStep;
  final num correlationMs;
  final num echoCorrelation;
  final num sureCorrelation;
  final num learnMs;
  final num jitterMs;
  final num tailDbPerS;
  final num minDb;
  final num noiseMarginDb;
  final num maxNoiseDb;
  final num marginDb;
  final int louderBands;
  final num sustainMs;
  final num voicedMs;
  final num holdMs;
  final num silentDb;
  final num steady;
  final num riseMs;
}

/// One frame as the gate takes it.
class EchoGateFrame {
  const EchoGateFrame({
    required this.ms,
    required this.at,
    required this.mic,
    this.ref,
    this.unknown = false,
    this.voiced,
  });

  /// Its length.
  final num ms;

  /// When it ended, on a monotonic clock in ms: a jump says that frames are missing.
  final num at;

  /// The microphone's mean square in each band.
  final List<double> mic;

  /// The same of what was played at that moment; null: nothing was.
  final List<double>? ref;

  /// What was played at that moment cannot be told (the player does not say where it is).
  final bool unknown;

  /// The microphone's sound has the tone of a voice (`VoiceFrame.voiced`).
  final bool? voiced;
}

/// Of one frame: the reference come back, nothing, or the person.
enum EchoGateVerdict { echo, silence, voice }

/// Of the sound before and after the reference was turned down: it followed, or it did not.
enum EchoGateProbe { person, echo }

class _Band {
  _Band(this.b, this.a1, this.a2);
  final double b;
  final double a1;
  final double a2;
  double z1 = 0;
  double z2 = 0;
  double sum = 0;
}

/// The mean square of sound in the speech bands, with a filter for each.
class BandMeter {
  BandMeter(int sampleRate)
    : _filters = [
        // A band-pass of the second order for each (peak gain 1); one above half the rate hears
        // nothing.
        for (final (low, high) in echoGateBandsHz) _filter(sampleRate, low, high),
      ];

  static _Band _filter(int sampleRate, int low, int high) {
    final centre = math.sqrt(low * high);
    final angle = 2 * math.pi * centre / sampleRate;
    final alpha = math.sin(angle) * (high - low) / (2 * centre);
    return _Band(
      high < sampleRate / 2 ? alpha / (1 + alpha) : 0,
      -2 * math.cos(angle) / (1 + alpha),
      (1 - alpha) / (1 + alpha),
    );
  }

  final List<_Band> _filters;
  var _count = 0;

  /// One sample, -1 to 1.
  void add(double sample) {
    for (final f in _filters) {
      final out = f.b * sample + f.z1;
      f.z1 = f.z2 - f.a1 * out;
      f.z2 = -f.b * sample - f.a2 * out;
      f.sum += out * out;
    }
    _count++;
  }

  /// The mean square in each band of the samples since the last call.
  List<double> take() {
    final bands = [for (final f in _filters) _count > 0 ? f.sum / _count : 0.0];
    for (final f in _filters) {
      f.sum = 0;
    }
    _count = 0;
    return bands;
  }
}

/// Sound as the gate takes it: the bands of each frame of [echoGateFrameMs] of [samples].
List<List<double>> bandFrames(List<double> samples, int sampleRate) {
  final meter = BandMeter(sampleRate);
  final size = sampleRate * echoGateFrameMs / 1000;
  final frames = <List<double>>[];
  for (var i = 0; i < samples.length; i++) {
    meter.add(samples[i]);
    if (i + 1 >= (size * (frames.length + 1)).round()) frames.add(meter.take());
  }
  return frames;
}

double _powerOf(num db) => math.pow(10, db / 10).toDouble();
double _dbOf(double power) => 10 * math.log(power + 1e-12) / math.ln10;
double _total(List<double> bands) => bands.fold(0, (sum, v) => sum + v);

class _Heard {
  _Heard(this.at, this.mic, this.loud, this.bands, this.ref, this.level, this.played);

  /// When it ended.
  final num at;

  /// The microphone, all bands, dB.
  final double mic;

  /// The same as an amplitude: what is compared, so that what is louder than an echo shows.
  final double loud;

  /// The microphone in each band, dB.
  final List<double> bands;

  /// The reference in each band, mean square.
  final List<double> ref;

  /// The reference, all bands, dB.
  final double level;

  /// The same as an amplitude; 0 when it is silent.
  final double played;

  /// Above the room's noise, and no less than a voice is.
  var sound = false;
}

/// The microphone and the reference, added up over some frames, each band's mean square.
class _Sum {
  var frames = 0;
  final mic = <double>[0, 0, 0, 0];
  final ref = <double>[0, 0, 0, 0];
}

class _Probe {
  _Probe(this.from, this.fadeMs, this.lag);

  /// When the reference began to be turned down.
  final num from;
  final num fadeMs;

  /// The delay then, in frames; null: not known.
  final int? lag;
  final before = _Sum();
  final after = _Sum();

  /// How long of `after` was the gate's voice, or might have become it.
  num still = 0;

  /// Of `after`, the frames in which the reference sounded: microphone and reference, all bands.
  final pairs = <({double mic, double ref})>[];
}

/// The middle one.
double _median(List<double> values) => (values..sort())[values.length >> 1];

const _bands = [0, 1, 2, 3];

/// The echo gate (`createEchoGate`).
class EchoGate {
  EchoGate([this.options = const EchoGateOptions()]);
  final EchoGateOptions options;

  /// The newest last.
  var _heard = <_Heard>[];
  num? _lastAt;
  var _frames = 0;

  /// The delay, in frames.
  int? _lag;
  num _frameMs = echoGateFrameMs;

  /// The echo in each band over the reference, dB.
  final _coupling = <double?>[null, null, null, null];

  /// With a proof that there is no echo: what it could be at most, over the reference, dB.
  List<double?>? _proven;
  num _learned = 0;
  num _sureOver = 0;

  /// The echo expected in each band, dying away.
  var _tail = <double>[0, 0, 0, 0];

  /// The quietest of each band while nothing was played: finished windows, and the one going.
  final _windows = <List<double>>[];
  var _quietest = <double>[for (final _ in _bands) double.infinity];
  num _elapsed = 0;
  var _noiseDb = _noSoundDb.toDouble();
  num _run = 0;
  num _voiced = 0;
  var _told = false;
  var _speaking = false;
  num _hold = 0;
  var _louder = false;

  /// Since the person was last heard: the delay is not looked for in a stretch with their voice.
  num _unvoiced = double.infinity;

  /// What is heard follows the reference at a delay that is not the one accounted for.
  var _follows = false;

  /// Sound that nothing explains, in all.
  num _unexplained = 0;

  /// When the reference last sounded, or may have.
  num _playedAt = double.negativeInfinity;

  /// Frames since some were missing, or were not known.
  num _since = double.infinity;

  /// Frames of this reading: a proof is of them alone.
  num _fresh = 0;
  _Probe? _probing;
  EchoGateProbe? _probed;

  /// The last frame was more than echo and room explain: it may become a voice.
  bool get louder => _louder;

  /// The delay found; null until the echo was heard.
  num? get lagMs => _lag == null ? null : _lag! * _frameMs;

  /// The echo can be accounted for: found and learned, or proven not to be there.
  bool get sure => _known || _proven != null;

  /// Too much sound that nothing explains: do not go by this gate any more.
  bool get lost => _unexplained >= options.lostMs;

  /// How long after the reference is gone its echo may still come, in ms.
  num get tailMs {
    final late = sure ? (_lag ?? _count(options.maxLagMs)) * _frameMs : options.longestDelayMs;
    return late + _count(options.jitterMs) * _frameMs + _decayMs;
  }

  /// What the probe told; null: nothing yet, or it cannot be told.
  EchoGateProbe? get probed => _probed;

  bool get _known => _lag != null && _learned >= options.learnMs;

  int _count(num length) => (length / _frameMs).round();

  /// How alike the microphone from [from] to [to] and the reference [shift] frames earlier were.
  double _alikeIn(int shift, int from, int to) {
    final first = math.max(shift, from);
    final n = to - first;
    if (n < (to - from) / 2 || n < 2) return 0;
    var mx = 0.0;
    var my = 0.0;
    for (var i = first; i < to; i++) {
      mx += _heard[i].loud;
      my += _heard[i - shift].played;
    }
    mx /= n;
    my /= n;
    var xy = 0.0;
    var xx = 0.0;
    var yy = 0.0;
    for (var i = first; i < to; i++) {
      final x = _heard[i].loud - mx;
      final y = _heard[i - shift].played - my;
      xy += x * y;
      xx += x * x;
      yy += y * y;
    }
    // Something that hardly moves says nothing of being alike.
    return xx == 0 || yy == 0 || yy < options.steady * n * my * my ? 0 : xy / math.sqrt(xx * yy);
  }

  /// The same over the last [length] frames.
  double _alike(int shift, int length) => _alikeIn(shift, _heard.length - length, _heard.length);

  /// The loudest of the reference in each band between [first] and [last] frames ago.
  List<double> _playedBetween(int first, int last) {
    final most = <double>[0, 0, 0, 0];
    for (var ago = first; ago <= last && ago < _heard.length; ago++) {
      final ref = _heard[_heard.length - 1 - ago].ref;
      for (final b in _bands) {
        most[b] = math.max(most[b], ref[b]);
      }
    }
    return most;
  }

  /// Whether the reference sounded in the last [length] frames.
  bool _sounded(num length) {
    for (var ago = 0; ago <= length && ago < _heard.length; ago++) {
      if (_heard[_heard.length - 1 - ago].level > options.silentDb) return true;
    }
    return false;
  }

  /// What was going on is not known any more; what was learned of the echo stays.
  void _forget() {
    _heard = [];
    _tail = [0, 0, 0, 0];
    _run = _voiced = _hold = _sureOver = 0;
    _told = _speaking = _louder = _follows = false;
    _unvoiced = double.infinity;
    _proven = null;
    _probing = null;
    _since = _fresh = 0;
  }

  /// Another reading begins: that there is no echo is to be proven anew.
  void newReading() {
    _fresh = 0;
    _proven = null;
    _follows = false;
    _probing = null;
    _probed = null;
  }

  /// One frame into a sum: the microphone, and the reference that could be in it.
  ({double mic, double ref}) _add(_Sum sum, int i, int? delay, int jitter) {
    final from = delay == null ? 0 : math.max(0, delay - jitter);
    final to = delay == null ? _count(options.maxLagMs) + jitter : delay + jitter;
    final ref = <double>[0, 0, 0, 0];
    for (var ago = from; ago <= to && ago <= i; ago++) {
      for (final b in _bands) {
        ref[b] = math.max(ref[b], _heard[i - ago].ref[b]);
      }
    }
    final mic = [for (final b in _bands) _powerOf(_heard[i].bands[b])];
    for (final b in _bands) {
      sum.mic[b] += mic[b];
      sum.ref[b] += ref[b];
    }
    sum.frames++;
    return (mic: _total(mic), ref: _total(ref));
  }

  /// The reference is turned down from the last frame on, over [fadeMs]: watch whether the
  /// microphone follows it.
  void probe(num fadeMs) {
    _probed = null;
    final probe = _probing = _Probe(_lastAt ?? 0, math.max(0, fadeMs), _lag);
    final jitter = _count(options.jitterMs);
    for (var i = math.max(0, _heard.length - _count(_beforeMs)); i < _heard.length; i++) {
      if (_heard[i].sound) _add(probe.before, i, _lag, jitter);
    }
  }

  /// Whether the microphone came down with the reference: to what its echo would be now, frame by
  /// frame. Looked at in each frame by itself - a person who has stopped, added to a quiet room,
  /// would average out like an echo turned down.
  bool _followed(_Probe probe, double micBefore, double micAfter) {
    final before = probe.before;
    final after = probe.after;
    final pairs = probe.pairs;
    final refBefore = _total(before.ref) / before.frames;
    final echo = refBefore > 0 ? micBefore * _total(after.ref) / after.frames / refBefore : 0.0;
    // Turned down enough to tell, and the microphone with it.
    if (!(refBefore > 0) || echo * 3 > micBefore || micAfter * 3 > micBefore) return false;
    if (pairs.length < _count(echoGateProbeMs)) return false;
    final was = micBefore / refBefore;
    final over = _median([for (final p in pairs) p.mic / p.ref]);
    // More than a fifth of them far louder than the echo could be: something else was there.
    final louderStill = pairs.where((p) => p.mic > p.ref * was * 4).length;
    return over <= was * 4 &&
        over * 4 >= was &&
        louderStill * 5 <= pairs.length &&
        _dbOf(_median([for (final p in pairs) p.mic])) >= _noiseDb + options.noiseMarginDb;
  }

  /// Whether the microphone followed the reference down.
  void _judgeProbe(_Probe probe, int jitter) {
    final before = probe.before;
    final after = probe.after;
    final now = _heard.last;
    final lag = probe.lag;
    // Not turned down in the microphone yet, where the delay is known: still the sound before.
    if (lag != null && now.at <= probe.from + (lag - jitter) * _frameMs) {
      if (now.sound) _add(before, _heard.length - 1, lag, jitter);
      return;
    }
    final late = lag ?? _count(options.maxLagMs);
    if (now.at <= probe.from + probe.fadeMs + (late + jitter) * _frameMs) return;
    final pair = _add(after, _heard.length - 1, lag, jitter);
    if (pair.ref > _powerOf(options.silentDb)) probe.pairs.add(pair);
    if (_louder) probe.still += _frameMs;
    if (after.frames < _count(echoGateProbeMs) || before.frames == 0) return;
    final micBefore = _total(before.mic) / before.frames;
    final micAfter = _total(after.mic) / after.frames;
    final refBefore = _total(before.ref) / before.frames;
    final refAfter = _total(after.ref) / after.frames;
    // What the echo of the reference alone would be now, were the sound before all echo.
    final echo = refBefore > 0 ? micBefore * refAfter / refBefore : 0.0;
    if (probe.still >= _stillMs && micAfter * 4 >= micBefore && micAfter >= echo * 4) {
      _probed = EchoGateProbe.person;
      _probing = null;
    } else if (_followed(probe, micBefore, micAfter)) {
      _probed = EchoGateProbe.echo;
      _probing = null;
      // It is that loud, then.
      for (final b in _bands) {
        if (!(before.ref[b] > 0)) continue;
        final value = _dbOf(before.mic[b] / before.frames) - _dbOf(before.ref[b] / before.frames);
        _coupling[b] = math.max(_coupling[b] ?? value, value);
      }
      _proven = null;
      _run = _voiced = _hold = 0;
      _told = _speaking = _louder = false;
    } else if (after.frames >= _count(echoGateProbeMostMs)) {
      _probing = null;
    }
  }

  /// Whether what has sounded since [at] cannot be the reference come back.
  bool apart(num at) {
    final gone = _playedAt + tailMs;
    var first = -1;
    var last = -1;
    num after = 0;
    for (var i = 0; i < _heard.length; i++) {
      final f = _heard[i];
      if (f.at < at || !f.sound) continue;
      if (first < 0) first = i;
      last = i;
      if (f.at > gone) after += _frameMs;
    }
    // Still sounding when the reference is long gone.
    if (after >= _stillMs) return true;
    if (first < 0 || (last + 1 - first) * _frameMs < echoGateApartMs) return false;
    for (var shift = 0; shift <= _count(options.longestDelayMs); shift++) {
      if (_alikeIn(shift, first, last + 1) >= echoGateApartCorrelation) return false;
    }
    return true;
  }

  EchoGateVerdict push(EchoGateFrame frame) {
    final o = options;
    final margin = _powerOf(o.marginDb);
    final ms = _frameMs = frame.ms > 0 ? frame.ms : echoGateFrameMs;
    final maxLag = _count(o.maxLagMs);
    final jitter = _count(o.jitterMs);
    final longest = _count(math.max(o.maxLagMs, o.longestDelayMs));
    if (_lastAt != null && frame.at - _lastAt! > ms + _gapMs) _forget();
    _lastAt = frame.at;
    if (frame.unknown) {
      // Nothing is known of what is in it, nor of what follows from it.
      _forget();
      _playedAt = frame.at;
      return EchoGateVerdict.silence;
    }
    _frames++;
    _since++;
    _fresh++;

    final mic = [for (final b in _bands) b < frame.mic.length ? frame.mic[b] : 0.0];
    final given = frame.ref;
    final ref = [for (final b in _bands) given != null && b < given.length ? given[b] : 0.0];
    final micDb = [for (final v in mic) _dbOf(v)];
    final level = _dbOf(_total(mic));
    final playing = _dbOf(_total(ref));
    final entry = _Heard(
      frame.at,
      level,
      math.sqrt(_total(mic)),
      micDb,
      ref,
      playing,
      playing > o.silentDb ? math.sqrt(_total(ref)) : 0,
    );
    _heard.add(entry);
    if (playing > o.silentDb) _playedAt = frame.at;
    final kept = _count(math.max(o.lagWindowMs, math.max(echoGateFollowMs, echoGateProofMs * 2)));
    if (_heard.length > kept + longest + jitter + 1) _heard.removeAt(0);

    // ── the room's noise ──
    final played = _sounded(longest + jitter);
    double quietestOf(int b) => _windows.fold(_quietest[b], (low, w) => math.min(low, w[b]));
    if (level > _noSoundDb) {
      _elapsed += ms;
      // While something is played the floor only falls.
      final floor = [for (final b in _bands) quietestOf(b)];
      for (final b in _bands) {
        if (!played || micDb[b] < floor[b]) _quietest[b] = math.min(_quietest[b], micDb[b]);
      }
      if (_elapsed >= _noiseWindowMs) {
        if (_quietest.every((v) => v != double.infinity)) _windows.add(_quietest);
        if (_windows.length > _noiseWindows) _windows.removeAt(0);
        _quietest = [for (final _ in _bands) double.infinity];
        _elapsed = 0;
      }
    }
    final recent = _heard.sublist(math.max(0, _heard.length - _count(o.lagWindowMs)));
    final noise = [
      for (final b in _bands)
        () {
          var low = quietestOf(b);
          // Nothing was quiet yet: the quietest of late, whatever played.
          if (low == double.infinity) {
            for (final f in recent) {
              if (f.bands[b] > _noSoundDb) low = math.min(low, f.bands[b]);
            }
          }
          return low == double.infinity
              ? _noSoundDb.toDouble()
              : math.min(low, o.maxNoiseDb.toDouble());
        }(),
    ];
    final noiseDb = _noiseDb = _dbOf(_total([for (final v in noise) _powerOf(v)]));
    final sound = level >= math.max(noiseDb + o.noiseMarginDb, o.minDb);
    entry.sound = sound;

    // ── the delay ──
    // (No delay yet: looked for all the same.)
    _unvoiced = _speaking ? 0 : _unvoiced + ms;
    if (played && _frames % _lagEvery == 0 && (_lag == null || _unvoiced >= o.lagWindowMs)) {
      final window = _count(o.lagWindowMs);
      var sounding = 0;
      for (var i = math.max(0, _heard.length - window); i < _heard.length; i++) {
        if (_heard[i].level > o.silentDb) sounding++;
      }
      if (sounding >= _count(500)) {
        var best = 0;
        var most = -1.0;
        // As far as any loudspeaker is late: a delay beyond `maxLag` is not to be taken for a
        // shorter one that looks a little like it.
        for (var shift = 0; shift <= longest; shift++) {
          final value = _alike(shift, window);
          if (value > most) {
            most = value;
            best = shift;
          }
        }
        if (best <= maxLag + jitter) {
          if (most >= o.lockCorrelation &&
              (_lag == null || most > _alike(_lag!, window) + o.lagStep)) {
            _lag = best;
          }
        }
        // Surely later than it takes: the delay known is not so any more. (A person's voice
        // looks a little like the reference at some delay, never this much.)
        else if (_lag != null &&
            most >= echoGateFollowCorrelation &&
            most > _alike(_lag!, window) + o.lagStep) {
          _lag = null;
        }
      }
    }

    // ── follows the reference? ──
    if (!played || !sound) {
      _follows = false;
    } else if (_frames % _lagEvery == 0) {
      final window = _count(echoGateFollowMs);
      final lag = _lag;
      _follows = false;
      for (var shift = 0; shift <= longest && !_follows; shift++) {
        _follows =
            (lag == null || (shift - lag).abs() > jitter) &&
            _alike(shift, window) >= echoGateFollowCorrelation;
      }
      // Something lets the reference back after all.
      if (_follows) _proven = null;
    }

    // ── the echo expected ──
    final lag = _lag;
    final most = lag == null
        ? _playedBetween(0, maxLag + jitter)
        : _playedBetween(math.max(0, lag - jitter), lag + jitter);
    final release = _powerOf(-o.tailDbPerS * ms / 1000);
    final known = _known;
    final expected = known ? _coupling : _proven;
    _tail = [
      for (final b in _bands)
        math.max(
          expected?[b] == null ? 0.0 : most[b] * _powerOf(expected![b]!),
          _tail[b] * release,
        ),
    ];

    // ── alike ──
    var here = 0.0;
    var anywhere = 0.0;
    final window = _count(o.correlationMs);
    if (_sounded(maxLag + jitter + window)) {
      // The delay may be found a little beyond the longest taken: within the margin around it.
      for (var shift = 0; shift <= maxLag + jitter; shift++) {
        final value = _alike(shift, window);
        anywhere = math.max(anywhere, value);
        if (lag == null || (shift - lag).abs() <= jitter) here = math.max(here, value);
      }
    }

    // ── louder than echo and room? ──
    // The sound can be accounted for: the echo is known, or proven not to be there, or nothing
    // was played for as long as it could be on its way.
    final onItsWay = known ? _sounded(lag! + jitter) : played;
    // After frames were missing, not before the reference is known as far back as it is looked at.
    final covered = _since > (known ? lag! + jitter + window : longest + jitter);
    final accounted = covered && (known || _proven != null || !onItsWay);
    // A pause of the reference: no echo is expected above the room's noise.
    final pause = expected != null ? _total(_tail) <= _powerOf(noiseDb) : !onItsWay;
    bool above(int b) =>
        mic[b] > (_tail[b] + _powerOf(noise[b])) * margin && micDb[b] > noise[b] + o.noiseMarginDb;
    final over = _bands.where(above).length;
    // At another delay than the one found, the reference could be this loud at most. What is
    // not, and looks like it somewhere, is taken for the reference: the delay has changed.
    final could = anywhere >= o.sureCorrelation ? _playedBetween(0, maxLag + jitter) : null;
    final explained =
        could != null &&
        (!known ||
            _bands.where((b) {
                  final most = could[b] * _powerOf(_coupling[b] ?? 0) + _powerOf(noise[b]);
                  return mic[b] > most * margin;
                }).length <
                o.louderBands);
    // Where there is a delay to compare at, it must not look like the reference there. Where it
    // was proven that nothing comes back, only a sure likeness says otherwise (`explained`).
    final unlike = known ? here < o.echoCorrelation : _proven != null;
    _louder =
        accounted &&
        sound &&
        !explained &&
        !_follows &&
        (pause || (unlike && over >= o.louderBands));

    // ── what the echo is like ──
    // A band above what is expected is learned from only once such frames were surely the
    // reference for a while (the volume went up): a voice that has just begun would be taken
    // for a louder echo, and be explained away.
    _sureOver = over >= o.louderBands && here >= o.sureCorrelation ? _sureOver + ms : 0;
    if (lag != null && !_louder && here >= o.echoCorrelation) {
      var any = false;
      for (final b in _bands) {
        final from = _dbOf(most[b]);
        if (from <= o.silentDb) continue;
        if (_known && above(b) && _sureOver < o.riseMs) continue;
        any = true;
        final sample = micDb[b] - from;
        final now = _coupling[b];
        _coupling[b] = now == null ? sample : now + (sample - now) * (sample > now ? _up : _down);
      }
      if (any) _learned += ms;
    }

    // ── no echo at all? ──
    // Quiet for longer than any loudspeaker is late, and the reference sounded before that: it
    // would have been heard. So a headset, which lets nothing back, is accounted for too.
    final proof = _count(echoGateProofMs);
    final quiet = longest + proof;
    if (_proven == null &&
        math.min(_fresh, _heard.length) >= quiet &&
        _heard.skip(_heard.length - quiet).every((f) => f.mic < noiseDb + o.noiseMarginDb) &&
        _heard
                    .sublist(_heard.length - quiet, _heard.length - longest)
                    .where((f) => f.level > o.silentDb + _loudRefDb)
                    .length *
                2 >=
            proof) {
      final early = _playedBetween(longest, quiet - 1);
      _proven = [
        for (final b in _bands)
          _dbOf(early[b]) <= o.silentDb + _loudRefDb
              ? null
              : noise[b] + o.noiseMarginDb - _dbOf(early[b]),
      ];
    }

    // ── or nothing of it ──
    if (_known || _proven != null) {
      _unexplained = 0;
    } else if (sound && playing > o.silentDb) {
      _unexplained += ms;
    }

    // ── for long enough, and a voice ──
    if (!accounted || _follows) {
      _run = _voiced = _hold = 0;
      _told = _speaking = false;
    }
    _run = _louder ? math.min(_run + ms, o.sustainMs) : math.max(0, _run - ms);
    if (_louder && frame.voiced != null) _told = true;
    if (_louder && (frame.voiced ?? false)) _voiced += ms;
    if (_run == 0) {
      _voiced = 0;
      _told = false;
    }
    if (_louder && _run >= o.sustainMs && (!_told || _voiced >= o.voicedMs)) {
      _speaking = true;
      _hold = o.holdMs;
    } else if (_speaking) {
      _hold = _louder ? o.holdMs : _hold - ms;
      if (_hold <= 0) {
        _speaking = false;
        _run = _voiced = 0;
        _told = false;
      }
    }
    final probing = _probing;
    if (probing != null) _judgeProbe(probing, jitter);
    return _speaking
        ? EchoGateVerdict.voice
        : sound
        ? EchoGateVerdict.echo
        : EchoGateVerdict.silence;
  }
}
