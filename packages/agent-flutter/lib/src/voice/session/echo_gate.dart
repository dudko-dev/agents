// Whether what the microphone hears while an answer is read aloud is that answer come back (an
// echo) or the person: what is played is the reference. Pure: no widgets, no clock, no chance; fed
// one frame at a time, the microphone and the reference in the same speech bands.
//
// The reference reaches the microphone later (the loudspeaker's buffer, the room, a headset): the
// delay at which the two envelopes look most alike is found and followed. How loud the echo comes
// back is learned in each band while the two look alike, and the room's own noise while nothing is
// played. A voice is sound well above what echo and room explain, for a while, that does not look
// like the reference. Acoustics can be wrong: whoever uses the gate checks the words too.
//
// agent-web-ui's `voice/echo-gate.ts` is the same, line by line: change them together.

import 'dart:math' as math;

/// The speech bands both sides are measured in, Hz.
const echoGateBandsHz = [(300, 600), (600, 1200), (1200, 2200), (2200, 3400)];

/// The length of a frame.
const echoGateFrameMs = 20;

/// The latest the reference is looked for in the microphone.
const echoGateMaxLagMs = 600;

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

/// `bargeIn: auto`: how often its voice may turn out to be the reading before the microphone is
/// closed over readings for the rest of the session.
const echoGateStrikes = 2;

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

/// The thresholds of an [EchoGate], each the constant of its name.
class EchoGateOptions {
  const EchoGateOptions({
    this.maxLagMs = echoGateMaxLagMs,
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

  /// The microphone's sound has the tone of a voice (`VoiceFrame.voiced`).
  final bool? voiced;
}

/// Of one frame: the reference come back, nothing, or the person.
enum EchoGateVerdict { echo, silence, voice }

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
  _Heard(this.mic, this.loud, this.bands, this.ref, this.level, this.played);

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
}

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
  final _coupling = <double?>[for (final _ in _bands) null];
  num _learned = 0;
  num _sureOver = 0;

  /// The echo expected in each band, dying away.
  var _tail = <double>[for (final _ in _bands) 0];

  /// The quietest of each band while nothing was played: finished windows, and the one going.
  final _windows = <List<double>>[];
  var _quietest = <double>[for (final _ in _bands) double.infinity];
  num _elapsed = 0;
  num _run = 0;
  num _voiced = 0;
  var _told = false;
  var _speaking = false;
  num _hold = 0;
  var _louder = false;

  /// Since the person was last heard: the delay is not looked for in a stretch with their voice.
  num _unvoiced = double.infinity;

  /// The last frame was more than echo and room explain: it may become a voice.
  bool get louder => _louder;

  /// The delay found; null until the echo was heard.
  num? get lagMs => _lag == null ? null : _lag! * _frameMs;

  /// How alike the microphone and the reference [shift] frames earlier were, over [count] frames.
  double _alike(int shift, int count) {
    final from = math.max(shift, _heard.length - count);
    final n = _heard.length - from;
    if (n < count / 2) return 0;
    var mx = 0.0;
    var my = 0.0;
    for (var i = from; i < _heard.length; i++) {
      mx += _heard[i].loud;
      my += _heard[i - shift].played;
    }
    mx /= n;
    my /= n;
    var xy = 0.0;
    var xx = 0.0;
    var yy = 0.0;
    for (var i = from; i < _heard.length; i++) {
      final x = _heard[i].loud - mx;
      final y = _heard[i - shift].played - my;
      xy += x * y;
      xx += x * x;
      yy += y * y;
    }
    // Something that hardly moves says nothing of being alike.
    return xx == 0 || yy < options.steady * n * my * my ? 0 : xy / math.sqrt(xx * yy);
  }

  /// The loudest of the reference in each band between [first] and [last] frames ago.
  List<double> _playedBetween(int first, int last) {
    final most = <double>[for (final _ in _bands) 0];
    for (var ago = first; ago <= last && ago < _heard.length; ago++) {
      final ref = _heard[_heard.length - 1 - ago].ref;
      for (final b in _bands) {
        most[b] = math.max(most[b], ref[b]);
      }
    }
    return most;
  }

  EchoGateVerdict push(EchoGateFrame frame) {
    final o = options;
    final margin = _powerOf(o.marginDb);
    final ms = _frameMs = frame.ms > 0 ? frame.ms : echoGateFrameMs;
    int count(num length) => (length / ms).round();
    final maxLag = count(o.maxLagMs);
    final jitter = count(o.jitterMs);
    if (_lastAt != null && frame.at - _lastAt! > ms + _gapMs) {
      // What was learned stays; what was going on is not known any more.
      _heard = [];
      _tail = [for (final _ in _bands) 0];
      _run = _voiced = _hold = _sureOver = 0;
      _told = _speaking = false;
      _unvoiced = double.infinity;
    }
    _lastAt = frame.at;
    _frames++;

    final mic = [for (final b in _bands) b < frame.mic.length ? frame.mic[b] : 0.0];
    final played_ = frame.ref;
    final ref = [for (final b in _bands) played_ != null && b < played_.length ? played_[b] : 0.0];
    final micDb = [for (final v in mic) _dbOf(v)];
    final level = _dbOf(_total(mic));
    final playing = _dbOf(_total(ref));
    _heard.add(
      _Heard(
        level,
        math.sqrt(_total(mic)),
        micDb,
        ref,
        playing,
        playing > o.silentDb ? math.sqrt(_total(ref)) : 0,
      ),
    );
    final kept = count(math.max(o.lagWindowMs, 2 * o.maxLagMs)) + maxLag + jitter + 1;
    if (_heard.length > kept) _heard.removeAt(0);

    // ── the room's noise ──
    final reach = maxLag + jitter;
    var played = false;
    for (var ago = 0; ago <= reach && ago < _heard.length; ago++) {
      if (_heard[_heard.length - 1 - ago].level > o.silentDb) played = true;
    }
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
    final recent = _heard.sublist(math.max(0, _heard.length - count(o.lagWindowMs)));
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
    final noiseDb = _dbOf(_total([for (final v in noise) _powerOf(v)]));

    // ── the delay ──
    // (No delay yet: looked for all the same.)
    _unvoiced = _speaking ? 0 : _unvoiced + ms;
    if (played && _frames % _lagEvery == 0 && (_lag == null || _unvoiced >= o.lagWindowMs)) {
      final window = count(o.lagWindowMs);
      var sounding = 0;
      for (var i = math.max(0, _heard.length - window); i < _heard.length; i++) {
        if (_heard[i].level > o.silentDb) sounding++;
      }
      if (sounding >= count(500)) {
        var best = 0;
        var most = -1.0;
        for (var shift = 0; shift <= maxLag; shift++) {
          final value = _alike(shift, window);
          if (value > most) {
            most = value;
            best = shift;
          }
        }
        if (most >= o.lockCorrelation &&
            (_lag == null || most > _alike(_lag!, window) + o.lagStep)) {
          _lag = best;
        }
      }
    }

    // ── the echo expected ──
    final known = _learned >= o.learnMs;
    final lag = _lag;
    final most = lag == null
        ? _playedBetween(0, reach)
        : _playedBetween(math.max(0, lag - jitter), lag + jitter);
    final release = _powerOf(-o.tailDbPerS * ms / 1000);
    _tail = [
      for (final b in _bands)
        math.max(known ? most[b] * _powerOf(_coupling[b] ?? 0) : 0.0, _tail[b] * release),
    ];

    // ── alike ──
    var here = 0.0;
    var anywhere = 0.0;
    final window = count(o.correlationMs);
    var sounded = false;
    for (var ago = 0; ago <= reach + window && ago < _heard.length; ago++) {
      if (_heard[_heard.length - 1 - ago].level > o.silentDb) sounded = true;
    }
    if (sounded) {
      for (var shift = 0; shift <= maxLag; shift++) {
        final value = _alike(shift, window);
        anywhere = math.max(anywhere, value);
        if (lag == null || (shift - lag).abs() <= jitter) here = math.max(here, value);
      }
    }

    // ── louder than echo and room? ──
    final sound = level >= math.max(noiseDb + o.noiseMarginDb, o.minDb);
    // A pause of the reference: no echo is expected above the room's noise.
    final pause = known ? _total(_tail) <= _powerOf(noiseDb) : !played;
    bool above(int b) =>
        mic[b] > (_tail[b] + _powerOf(noise[b])) * margin && micDb[b] > noise[b] + o.noiseMarginDb;
    final over = _bands.where(above).length;
    // At another delay than the one found, the reference could be this loud at most. What is
    // not, and looks like it somewhere, is taken for the reference: the delay has changed.
    final could = anywhere >= o.sureCorrelation ? _playedBetween(0, reach) : null;
    final explained =
        could != null &&
        (!known ||
            _bands.where((b) {
                  final most = could[b] * _powerOf(_coupling[b] ?? 0) + _powerOf(noise[b]);
                  return mic[b] > most * margin;
                }).length <
                o.louderBands);
    _louder =
        sound &&
        !explained &&
        (pause || (known && here < o.echoCorrelation && over >= o.louderBands));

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
        if (known && above(b) && _sureOver < o.riseMs) continue;
        any = true;
        final sample = micDb[b] - from;
        final now = _coupling[b];
        _coupling[b] = now == null ? sample : now + (sample - now) * (sample > now ? _up : _down);
      }
      if (any) _learned += ms;
    }
    // Quiet for twice the longest delay: whatever was played in the first half would have been
    // heard by now. So a headset, which lets nothing back, is learned too.
    final quiet = 2 * maxLag;
    if (_heard.length >= quiet &&
        _heard.skip(_heard.length - quiet).every((f) => f.mic < noiseDb + o.noiseMarginDb)) {
      final early = _playedBetween(quiet - maxLag, quiet - 1);
      for (final b in _bands) {
        final from = _dbOf(early[b]);
        if (from <= o.silentDb + 20) continue;
        final bound = noise[b] + o.noiseMarginDb - from;
        if (_coupling[b] == null || _coupling[b]! > bound) _coupling[b] = bound;
        _learned = math.max(_learned, o.learnMs);
      }
    }

    // ── for long enough, and a voice ──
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
    return _speaking
        ? EchoGateVerdict.voice
        : sound
        ? EchoGateVerdict.echo
        : EchoGateVerdict.silence;
  }
}
