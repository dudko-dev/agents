// Reading answers aloud: a port of agent-web-ui's `voice/speak.ts`. The text an answer is read as
// (`speakableText`), the language it is read in (`languageOfText`), the voice (`voiceFor`), and two
// engines behind one shape ([SpeakText]) - the device's own voices ([createDeviceSpeaker]: on the
// web the browser's `speechSynthesis`, on a device whatever the host hands in) and any engine that
// makes audio ([createAudioSpeaker]: a provider's text-to-speech model). Both engines are SEAMS
// here: this package links no speech plugin and no audio player (`DeviceSpeechEngine`,
// `SpeechAudioPlayer` are the host's - the demo's `lib/engines/`). The web's `speechSynthesis`
// queues every piece at once; a device's engine is handed them one by one - the same reading.

import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortSignal;

import 'session/clock.dart' show voiceTimer;

/// Where a reading is: making its audio, playing, paused.
enum ReadAloudState { loading, playing, paused }

/// A reading under way.
abstract class SpeechPlayback {
  void pause();
  void resume();

  /// End it now; [done] then completes.
  void stop();

  /// Completes when the reading ends - read to the end, or stopped; completes with an error when
  /// it failed.
  Future<void> get done;
}

/// Start reading a text. [onState] hears every change of state until `done` settles.
typedef SpeakText =
    SpeechPlayback Function(
      String text, {
      String? lang,
      required void Function(ReadAloudState state) onState,
    });

// ── a voice that dies away ──────────────────────────────────────────────────

/// How long the voice the person speaks over takes to die away, in ms (`fadeOutMs`; 0 stops at
/// once).
const voiceFadeOutMs = 150;

/// A [SpeechPlayback] or a [SpeechAudioPlayer] whose sound can die away instead of stopping
/// mid-syllable. One without it is stopped at once.
abstract interface class FadingSound {
  /// Stop, with what sounds turned down to nothing over [ms]; completes once it is silent. Null
  /// when it cannot be turned down now: nothing was done, call `stop`. A `stop` during the fade
  /// ends it at once.
  Future<void>? fadeOut(num ms);
}

/// A [SpeechAudioPlayer] whose volume can be turned down while it plays, and up again
/// (`VoiceTurnsBargeIn.auto` turns a reading down while it hears the person out, and asks whether
/// the microphone followed). Without it, or where [volumeSettable] is false, `auto` is `off`.
abstract interface class DuckableSound {
  /// Whether [setVolume] changes what is heard here (a browser on iOS leaves the volume to the
  /// person, and says nothing).
  bool get volumeSettable;

  /// Play at this part of its own volume, 0 to 1, from now on. It may be asked for before `play`.
  void setVolume(double volume);
}

/// A [SpeechAudioPlayer] that tells where it is in what it plays: what the echo gate's reference
/// goes by (`VoiceTurnsBargeIn.auto`). Without it `auto` is `off`.
abstract interface class TimedSound {
  /// How far into the audio the sound is; null while that is not known. While it plays this is to
  /// move: one that stands still is taken for a sound that is paused or stalled.
  Duration? get position;
}

const _fadeStepMs = 15;

/// Turn a volume from [from] to [to] (default: nothing) over [ms], step by step, then call
/// [done]: for a player with a volume. Gives what ends it at once, where it is ([done] is called
/// then too, once).
void Function() rampVolume({
  required num from,
  num to = 0,
  required num ms,
  required void Function(double volume) setVolume,
  required void Function() done,
  void Function() Function(void Function() run, num ms) setTimer = voiceTimer,
}) {
  var over = false;
  void Function()? cancel;
  void end() {
    if (over) return;
    over = true;
    cancel?.call();
    done();
  }

  if (!(ms > 0) || !ms.isFinite) {
    if (to > 0) setVolume(to.toDouble());
    end();
    return end;
  }
  final steps = math.max(1, (ms / _fadeStepMs).round());
  var step = 0;
  void next() {
    cancel = setTimer(() {
      if (++step >= steps) {
        // Turned to nothing, it is stopped: there is no last step to set.
        if (to > 0) setVolume(to.toDouble());
        return end();
      }
      setVolume(from + (to - from) * (step / steps));
      next();
    }, ms / steps);
  }

  next();
  return end;
}

/// A reading that failed in the engine itself (the device's voice, the audio player) - a code,
/// not words for the person: the Listen button says its own label. An error a host's
/// `synthesize` throws is shown with its message.
class SpeechOutputError implements Exception {
  const SpeechOutputError(this.code);
  final String code;
  @override
  String toString() => 'SpeechOutputError: $code';
}

/// A host's own failure, in its words (shown under the Listen button as they are).
class SpeechFailure implements Exception {
  const SpeechFailure(this.message);
  final String message;
  @override
  String toString() => message;
}

// ── the text that is read ───────────────────────────────────────────────────

// Every pattern and loop here runs on a model's text: each is linear on any (`test/read_aloud_test.dart`,
// "hostile shapes"), so no two runs of blanks are left side by side and no `[^x]*` is tried from
// more than one start.
final _fence = RegExp(r'^\s*(`{3,}|~{3,})');
final _tableRule = RegExp(r'^\s*(?:\|\s*)?:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*(?:\|\s*)?$');
final _break = RegExp(r'^\s*([-*_])\s*(\1\s*){2,}$');
final _tableRow = RegExp(r'^\s*\|.*\|\s*$');
final _ends = RegExp(r'[.!?…:;。！？]$');

/// An answer's Markdown as the words to say: no markers (`#`, `*`, `_`, backticks, `>`, list
/// bullets, table rules), a link as its text, a picture as its alt text, a bare URL as its host, a
/// code block NOT read symbol by symbol (left out, or said as [code]), inline code as its text, a
/// table's cells one after another. Blocks end in a stop so the voice pauses between them.
String speakableText(String markdown, {String? code}) {
  final out = <String>[];
  final lines = markdown.replaceAll(RegExp(r'\r\n?'), '\n').split('\n');
  String? fence;
  var fenceSaid = false;
  for (final raw in lines) {
    final line = raw.trimRight();
    final opener = _fence.firstMatch(line);
    if (fence != null) {
      final o = opener?[1];
      if (o != null && o[0] == fence[0] && o.length >= fence.length) fence = null;
      continue;
    }
    if (opener != null) {
      fence = opener[1];
      if (code != null && code.isNotEmpty && !fenceSaid) out.add(code);
      fenceSaid = true;
      continue;
    }
    fenceSaid = false;
    // A table's rule line, a thematic break: nothing to say.
    if (_tableRule.hasMatch(line)) continue;
    if (_break.hasMatch(line)) continue;
    var text = line
        .replaceFirst(RegExp(r'^\s{0,3}#{1,6}\s+'), '')
        .replaceFirst(RegExp(r'^\s*>\s?'), '')
        .replaceFirst(RegExp(r'^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?'), '');
    // A table row: its cells, one after another.
    if (_tableRow.hasMatch(text)) {
      text = text
          .replaceAll(RegExp(r'^\s*\||\|\s*$'), '')
          .split('|')
          .map((c) => c.trim())
          .where((c) => c.isNotEmpty)
          .join(', ');
    }
    text = _angleHosts(_linkWords(_linkWords(text, image: true), image: false))
        .replaceAllMapped(RegExp(r'\bhttps?://[^\s)]+'), (m) => _hostOf(m[0]!))
        .replaceAllMapped(RegExp(r'`+([^`]*)`+'), (m) => m[1]!)
        .replaceAllMapped(RegExp(r'(\*\*|__)(.+?)\1'), (m) => m[2]!)
        .replaceAllMapped(
          RegExp(r'(^|[^\w*])[*_]([^*_\s][^*_]*?)[*_](?=[^\w*]|$)'),
          (m) => '${m[1]}${m[2]}',
        )
        .replaceAllMapped(RegExp(r'~~(.+?)~~'), (m) => m[1]!);
    text = _dropTags(
      text,
    ).replaceAll(RegExp(r'[*_#`~|]'), ' ').replaceAll(RegExp(r'\s+'), ' ').trim();
    if (text.isEmpty) continue;
    out.add(_ends.hasMatch(text) ? text : '$text.');
  }
  return out.join(' ').trim();
}

/// `[words](address)` - with [image], `![alt](address)` - as its words: what
/// `\[([^\]]+)\]\([^)]*\)` finds, in one pass (the next `]` and `)` are each looked for once).
String _linkWords(String text, {required bool image}) {
  final open = image ? '![' : '[';
  final out = StringBuffer();
  var copied = 0;
  var close = -1;
  var end = -1;
  for (var at = text.indexOf(open); at >= 0; at = text.indexOf(open, at)) {
    final from = at + open.length;
    if (close < from) close = text.indexOf(']', from);
    if (close < 0) break;
    // A link has words; a picture's text may be empty.
    if ((!image && close == from) || !text.startsWith('(', close + 1)) {
      at++;
      continue;
    }
    if (end < close + 2) end = text.indexOf(')', close + 2);
    if (end < 0) break;
    out
      ..write(text.substring(copied, at))
      ..write(text.substring(from, close));
    copied = at = end + 1;
  }
  out.write(text.substring(copied));
  return out.toString();
}

final _angleStart = RegExp(r'<https?://');
final _angleStop = RegExp(r'[>\s]');

/// `<https://address>` as its host, in one pass.
String _angleHosts(String text) {
  final out = StringBuffer();
  var copied = 0;
  var stop = -1;
  for (final m in _angleStart.allMatches(text)) {
    if (stop < m.end) stop = text.indexOf(_angleStop, m.end);
    if (stop < 0) break;
    if (m.start < copied || stop == m.end || text[stop] != '>') continue;
    out
      ..write(text.substring(copied, m.start))
      ..write(_hostOf(text.substring(m.start + 1, stop)));
    copied = stop + 1;
  }
  out.write(text.substring(copied));
  return out.toString();
}

/// Tags out, and every < and > that is left becomes a space: a scan, not a replace, so nothing one
/// pass removes can join into a new tag. The text is spoken, never put into a page.
String _dropTags(String text) {
  final out = StringBuffer();
  final letter = RegExp('[a-z]', caseSensitive: false);
  var end = 0; // the next > (looked for once: none left is none for every < after)
  for (var i = 0; i < text.length; i++) {
    final c = text[i];
    if (c == '<') {
      final at = i + 1 < text.length && text[i + 1] == '/' ? i + 2 : i + 1;
      final next = at < text.length ? text[at] : '';
      if (end >= 0 && end <= i) end = text.indexOf('>', i + 1);
      if (next.isNotEmpty && letter.hasMatch(next) && end > i) {
        i = end;
        continue;
      }
      out.write(' ');
    } else {
      out.write(c == '>' ? ' ' : c);
    }
  }
  return out.toString();
}

String _hostOf(String url) {
  final uri = Uri.tryParse(url);
  if (uri == null || uri.host.isEmpty) return '';
  return uri.host.replaceFirst(RegExp(r'^www\.'), '');
}

final _sentenceEnd = RegExp(r'[.!?…。！？;:](\s|$)');

/// A text in pieces of at most [max] characters, cut after a sentence where one ends in time,
/// else after a word: engines read long text badly in one go (Chrome's voices stop after some
/// seconds; a provider takes a few thousand characters per call).
List<String> splitForSpeech(String text, [int max = 220]) {
  final pieces = <String>[];
  // An index into the text: what is left is never copied.
  final all = text.trim();
  var from = 0;
  while (all.length - from > max) {
    final window = all.substring(from, from + max + 1);
    var cut = -1;
    for (final m in _sentenceEnd.allMatches(window)) {
      if (m.start + 1 <= max) cut = m.start + 1;
    }
    if (cut < max / 3) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = max;
    pieces.add(all.substring(from, from + cut).trim());
    from += cut;
    while (from < all.length && all[from].trim().isEmpty) {
      from++;
    }
  }
  if (from < all.length) pieces.add(all.substring(from));
  return pieces;
}

// ── the language of a text ──────────────────────────────────────────────────

/// A writing system, as far as a voice needs to know: the letters it can read.
enum SpeechScript {
  latin,
  cyrillic,
  greek,
  arabic,
  hebrew,
  han,
  kana,
  hangul,
  devanagari,
  thai,
  georgian,
  armenian,
}

final _scriptRanges = <(SpeechScript, RegExp)>[
  (SpeechScript.latin, RegExp(r'\p{Script=Latin}', unicode: true)),
  (SpeechScript.cyrillic, RegExp(r'\p{Script=Cyrillic}', unicode: true)),
  (SpeechScript.greek, RegExp(r'\p{Script=Greek}', unicode: true)),
  (SpeechScript.arabic, RegExp(r'\p{Script=Arabic}', unicode: true)),
  (SpeechScript.hebrew, RegExp(r'\p{Script=Hebrew}', unicode: true)),
  (SpeechScript.kana, RegExp(r'[\p{Script=Hiragana}\p{Script=Katakana}]', unicode: true)),
  (SpeechScript.han, RegExp(r'\p{Script=Han}', unicode: true)),
  (SpeechScript.hangul, RegExp(r'\p{Script=Hangul}', unicode: true)),
  (SpeechScript.devanagari, RegExp(r'\p{Script=Devanagari}', unicode: true)),
  (SpeechScript.thai, RegExp(r'\p{Script=Thai}', unicode: true)),
  (SpeechScript.georgian, RegExp(r'\p{Script=Georgian}', unicode: true)),
  (SpeechScript.armenian, RegExp(r'\p{Script=Armenian}', unicode: true)),
];

final _letter = RegExp(r'\p{L}', unicode: true);

/// The languages (BCP-47 base) written in a script other than Latin; any other is Latin.
const _languageScript = <String, SpeechScript>{
  'ru': SpeechScript.cyrillic,
  'uk': SpeechScript.cyrillic,
  'be': SpeechScript.cyrillic,
  'bg': SpeechScript.cyrillic,
  'sr': SpeechScript.cyrillic,
  'mk': SpeechScript.cyrillic,
  'kk': SpeechScript.cyrillic,
  'ky': SpeechScript.cyrillic,
  'tg': SpeechScript.cyrillic,
  'mn': SpeechScript.cyrillic,
  'el': SpeechScript.greek,
  'ar': SpeechScript.arabic,
  'fa': SpeechScript.arabic,
  'ur': SpeechScript.arabic,
  'he': SpeechScript.hebrew,
  'yi': SpeechScript.hebrew,
  'zh': SpeechScript.han,
  'ja': SpeechScript.kana,
  'ko': SpeechScript.hangul,
  'hi': SpeechScript.devanagari,
  'mr': SpeechScript.devanagari,
  'ne': SpeechScript.devanagari,
  'th': SpeechScript.thai,
  'ka': SpeechScript.georgian,
  'hy': SpeechScript.armenian,
};

/// The language a script is read in when none of the person's languages is written in it.
const _scriptDefault = <SpeechScript, String>{
  SpeechScript.latin: 'en',
  SpeechScript.cyrillic: 'ru',
  SpeechScript.greek: 'el',
  SpeechScript.arabic: 'ar',
  SpeechScript.hebrew: 'he',
  SpeechScript.han: 'zh',
  SpeechScript.kana: 'ja',
  SpeechScript.hangul: 'ko',
  SpeechScript.devanagari: 'hi',
  SpeechScript.thai: 'th',
  SpeechScript.georgian: 'ka',
  SpeechScript.armenian: 'hy',
};

/// The script a language (BCP-47) is written in: `sr-Latn` is Latin, `zh-*` Han, `ja` kana.
SpeechScript scriptOfLanguage(String lang) {
  final parts = lang.toLowerCase().replaceAll('_', '-').split('-');
  if (parts.contains('latn')) return SpeechScript.latin;
  if (parts.contains('cyrl')) return SpeechScript.cyrillic;
  return _languageScript[parts[0]] ?? SpeechScript.latin;
}

/// The script most of a text's letters are written in (digits, signs and spaces do not count);
/// a text with any kana is Japanese (it is mostly Han letters too). Null: no letters.
SpeechScript? scriptOfText(String text) {
  final counts = <SpeechScript, int>{};
  for (final ch in text.runes.map(String.fromCharCode)) {
    if (!_letter.hasMatch(ch)) continue;
    for (final (script, re) in _scriptRanges) {
      if (re.hasMatch(ch)) {
        counts[script] = (counts[script] ?? 0) + 1;
        break;
      }
    }
  }
  if (counts.containsKey(SpeechScript.kana)) {
    counts[SpeechScript.kana] = counts[SpeechScript.kana]! + (counts[SpeechScript.han] ?? 0);
    counts.remove(SpeechScript.han);
  }
  SpeechScript? best;
  var most = 0;
  for (final e in counts.entries) {
    if (e.value > most) {
      best = e.key;
      most = e.value;
    }
  }
  return best;
}

/// The language to read a text in: the first of [preferred] (the UI's language, then the
/// device's) written in the text's script - so a Russian answer in an English interface is read
/// in Russian, not spelled by an English voice -, else the script's usual language. A text
/// without letters: the first preferred. Which of the languages of ONE script (English or French)
/// cannot be told from the letters: the person's order decides.
String? languageOfText(String text, [List<String?> preferred = const []]) {
  final mine = [
    for (final l in preferred)
      if (l != null && l.isNotEmpty) l,
  ];
  final script = scriptOfText(text);
  if (script == null) return mine.firstOrNull;
  for (final l in mine) {
    if (scriptOfLanguage(l) == script) return l;
  }
  return _scriptDefault[script];
}

// ── the device's voices ─────────────────────────────────────────────────────

/// A voice of the device (the web's `SpeechSynthesisVoice`: [id] is its `voiceURI`).
class SpeechVoice {
  const SpeechVoice({
    required this.id,
    required this.name,
    required this.lang,
    this.localService,
    this.isDefault = false,
  });
  final String id;
  final String name;
  final String lang;

  /// On the device (works offline); false: an online voice, the text goes to its maker.
  final bool? localService;
  final bool isDefault;
}

String _norm(String l) => l.toLowerCase().replaceAll('_', '-');

/// The voice to read a language with: the person's (by [preferred], its id) while the device has
/// it and it reads that language's script; else one of exactly that language (`pt-BR`), then of
/// its base (`pt`) - a voice on the device before a network one, the default of the language
/// first. Null: none for the language (the engine then reads with its own default).
SpeechVoice? voiceFor(List<SpeechVoice> voices, String? lang, [String? preferred]) {
  if (preferred != null && preferred.isNotEmpty) {
    // The person's voice - for a text it can read: a voice of another script spells it.
    final chosen = voices.where((v) => v.id == preferred).firstOrNull;
    if (chosen != null &&
        (lang == null || scriptOfLanguage(chosen.lang) == scriptOfLanguage(lang))) {
      return chosen;
    }
  }
  if (lang == null) return null;
  final want = _norm(lang);
  final base = want.split('-')[0];
  SpeechVoice best(List<SpeechVoice> list) {
    final sorted = [...list]
      ..sort((a, b) {
        final la = a.localService == true ? 1 : 0;
        final lb = b.localService == true ? 1 : 0;
        if (lb != la) return lb - la;
        final da = a.isDefault ? 1 : 0;
        final db = b.isDefault ? 1 : 0;
        if (db != da) return db - da;
        return a.name.compareTo(b.name);
      });
    return sorted.first;
  }

  final exact = voices.where((v) => _norm(v.lang) == want).toList();
  if (exact.isNotEmpty) return best(exact);
  final same = voices.where((v) => _norm(v.lang).split('-')[0] == base).toList();
  return same.isEmpty ? null : best(same);
}

/// The voices of a language ([voiceFor]'s matching), for a picker.
List<SpeechVoice> voicesOf(List<SpeechVoice> voices, String? lang) {
  if (lang == null) return [...voices];
  final base = lang.toLowerCase().split(RegExp('[-_]'))[0];
  return voices.where((v) => v.lang.toLowerCase().split(RegExp('[-_]'))[0] == base).toList();
}

/// The device's own speech synthesis, as [createDeviceSpeaker] drives it: the browser's
/// `speechSynthesis` on the web ([browserSpeechEngine]), a platform's through a host's plugin.
abstract class DeviceSpeechEngine {
  /// The voices it has (may be empty until the platform has loaded them).
  Future<List<SpeechVoice>> voices();

  /// Read one piece: completes when it was read to its end, or when [cancel] cut it; fails with a
  /// [SpeechOutputError] when the engine could not. [onStart] when the voice is heard.
  Future<void> say(
    String text, {
    String? lang,
    SpeechVoice? voice,
    double rate = 1,
    void Function()? onStart,
  });

  /// Stop what is being read (the piece's `say` completes).
  void cancel();

  /// Pause in place; false when this engine cannot (then the piece is read again on resume).
  bool pause();

  /// Go on after [pause] answered true.
  void resume();
}

class _Playback implements SpeechPlayback, FadingSound {
  _Playback({required this.onPause, required this.onResume, required this.onStop, this.onFade});
  final void Function() onPause;
  final void Function() onResume;
  final void Function() onStop;
  final Future<void>? Function(num ms)? onFade;
  final _done = Completer<void>();

  @override
  Future<void>? fadeOut(num ms) => over ? null : onFade?.call(ms);

  bool get over => _done.isCompleted;

  void end([Object? error]) {
    if (_done.isCompleted) return;
    if (error != null) {
      _done.completeError(error);
    } else {
      _done.complete();
    }
  }

  @override
  Future<void> get done => _done.future;
  @override
  void pause() {
    if (!over) onPause();
  }

  @override
  void resume() {
    if (!over) onResume();
  }

  @override
  void stop() {
    if (!over) onStop();
  }
}

/// Read with the device's own voices ([engine]): on the device (a local voice works offline),
/// free. The text goes in pieces ([splitForSpeech]); one reading at a time - starting one cancels
/// any other. [voice] is the person's voice (its id); else one of the text's language.
SpeakText createDeviceSpeaker(DeviceSpeechEngine engine, {String? voice, double rate = 1}) {
  return (text, {lang, required onState}) {
    final pieces = splitForSpeech(text);
    var started = false;
    var paused = false;
    var inPlace = false;
    var index = 0;
    late final _Playback playback;
    Completer<void>? waiting;
    playback = _Playback(
      onPause: () {
        paused = true;
        inPlace = engine.pause();
        if (!inPlace) engine.cancel();
        onState(ReadAloudState.paused);
      },
      onResume: () {
        if (!paused) return;
        paused = false;
        if (inPlace) engine.resume();
        onState(ReadAloudState.playing);
        final w = waiting;
        waiting = null;
        w?.complete();
      },
      onStop: () {
        engine.cancel();
        playback.end();
        final w = waiting;
        waiting = null;
        w?.complete();
      },
    );
    playback.done.catchError((_) {});
    engine.cancel();
    if (pieces.isEmpty) {
      playback.end();
      return playback;
    }
    onState(ReadAloudState.loading);
    () async {
      try {
        final chosen = voiceFor(await engine.voices(), lang, voice);
        while (index < pieces.length && !playback.over) {
          await engine.say(
            pieces[index],
            lang: chosen?.lang ?? lang,
            voice: chosen,
            rate: rate,
            onStart: () {
              if (!started && !playback.over) onState(ReadAloudState.playing);
              started = true;
            },
          );
          if (playback.over) return;
          if (paused && !inPlace) {
            // Cut by a pause the engine cannot hold: this piece again once resumed.
            final w = waiting = Completer<void>();
            await w.future;
            continue;
          }
          index += 1;
        }
        playback.end();
      } catch (err) {
        playback.end(err is SpeechOutputError ? err : SpeechOutputError('$err'));
      }
    }();
    return playback;
  };
}

// ── an engine that makes audio ───────────────────────────────────────────────

/// Audio a text-to-speech model made: its bytes and their type (`audio/mpeg`, `audio/wav`).
class SpeechAudio {
  const SpeechAudio(this.bytes, this.mediaType);
  final Uint8List bytes;
  final String mediaType;
}

/// Make the audio of a text: the host's call to a text-to-speech model. [signal] aborts it.
typedef SynthesizeSpeech =
    Future<SpeechAudio> Function(String text, {String? lang, required AbortSignal signal});

/// What plays the audio (the web's `HTMLAudioElement`; on a device the host's player).
abstract class SpeechAudioPlayer {
  /// Play [audio] from its start; [onEnded] when it has played to its end, [onError] when it
  /// could not. Completes once it plays; fails when it cannot start.
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  });
  void pause();
  Future<void> resume();

  /// Stop and let the audio go (no [play]'s callbacks after it).
  Future<void> stop();

  /// Inside the person's tap, before the audio is made: what a browser needs to play it later
  /// (iOS Safari). Nothing elsewhere.
  void unlock() {}
}

/// Read with an engine that makes audio - a provider's text-to-speech model: each piece of the
/// text ([maxChars]) is made by [synthesize] and played by the [player] it is given, the next
/// made while one plays. Stopping aborts a call in flight. Nothing is stored.
SpeakText createAudioSpeaker({
  required SynthesizeSpeech synthesize,
  required SpeechAudioPlayer Function() player,
  int maxChars = 2000,
}) {
  return (text, {lang, required onState}) {
    final audio = player();
    final controller = AbortController();
    final pieces = splitForSpeech(text, maxChars);
    var paused = false;
    var playing = false;
    // A piece is heard now; and the reading dies away.
    var sounding = false;
    Future<void>? silent;
    final made = <int, Future<SpeechAudio>>{};
    late final _Playback playback;
    Future<SpeechAudio> make(int i) => made.putIfAbsent(i, () {
      final f = synthesize(pieces[i], lang: lang, signal: controller.signal);
      f.ignore();
      return f;
    });
    void end([Object? error]) {
      if (playback.over) return;
      controller.abort();
      Future.sync(audio.stop).ignore();
      playback.end(error);
    }

    Future<void> playFrom(int i) async {
      if (playback.over || silent != null) return;
      if (i >= pieces.length) return end();
      onState(i == 0 || !playing ? ReadAloudState.loading : ReadAloudState.playing);
      SpeechAudio bytes;
      try {
        bytes = await make(i);
      } catch (err) {
        return end(err);
      }
      if (playback.over || silent != null) return;
      // The next piece is made while this one plays.
      if (i + 1 < pieces.length) unawaited(make(i + 1));
      try {
        await audio.play(
          bytes,
          onEnded: () {
            sounding = false;
            unawaited(playFrom(i + 1));
          },
          onError: (_) {
            if (silent == null) end(const SpeechOutputError('playback-failed'));
          },
        );
        playing = true;
        sounding = true;
        if (paused) {
          audio.pause();
          return onState(ReadAloudState.paused);
        }
        if (!playback.over) onState(ReadAloudState.playing);
      } catch (err) {
        end(err is SpeechOutputError ? err : const SpeechOutputError('playback-failed'));
      }
    }

    playback = _Playback(
      onPause: () {
        if (silent != null) return;
        paused = true;
        audio.pause();
        onState(ReadAloudState.paused);
      },
      onResume: () {
        if (!paused || silent != null) return;
        paused = false;
        if (playing) {
          audio.resume().then(
            (_) => playback.over ? null : onState(ReadAloudState.playing),
            onError: (Object err) => end(const SpeechOutputError('playback-failed')),
          );
        } else {
          onState(ReadAloudState.loading);
        }
      },
      onStop: () => end(),
      onFade: (ms) {
        if (silent != null) return silent;
        if (!sounding || paused || audio is! FadingSound) return null;
        final faded = (audio as FadingSound).fadeOut(ms);
        if (faded == null) return null;
        // Nothing of it is made or begun any more.
        controller.abort();
        return silent = faded.then((_) => end(), onError: (Object _) => end());
      },
    );
    playback.done.catchError((_) {});
    if (pieces.isEmpty) {
      playback.end();
    } else {
      // Inside the tap: what lets a browser play once the audio is made.
      audio.unlock();
      unawaited(playFrom(0));
    }
    return playback;
  };
}
