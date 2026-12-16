// Reading aloud on the device, each model's loop as the APP runs it (`apps/app/src/device-models/`:
// `tts.ts` for Kokoro, `kitten.ts`, `phonon.ts`), over ANY runtime that can run the model's ONNX
// parts and keep tensors between runs ([SttSessions]: ONNX Runtime's native library in an isolate,
// `tts_engine_native.dart`; onnxruntime-web's WebAssembly in a worker, `tts_engine_web.dart`; a
// fake one in the tests).
//
// - Kokoro-82M: the text's phonemes (misaki's, American for an `a*` voice, British for a `b*`), its
//   tokenizer's ids (`$` at both ends, at most 512), the voice's style row for that many tokens,
//   speed 1 → 24 kHz.
// - Kitten TTS 2 Mini: American phonemes (cut at 350), `[0] + ids + [10, 0]` from its vocabulary,
//   the voice pack's row `tokens - 1` → the waveform, clipped, the end token's frames cut and 5 ms
//   fades.
// - Phonon 31M: per sentence its tokenizer's ids in chunks of at most 50; `flow_lm` prompted once
//   with the voice, then with the chunk, then a 32-wide latent a frame (noise of variance 0.3) until
//   a few frames after its end-of-speech logit passes 4; `mimi_decoder` turns the latents into
//   24 kHz audio.

import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import '../speech/asr.dart';
import 'phonon_tokenizer.dart';

/// What a model said: samples in [-1, 1] at [rate].
class SaidAudio {
  const SaidAudio(this.audio, this.rate);
  final Float32List audio;
  final int rate;
}

/// One piece of text in one of the model's voices (by its name).
abstract class Sayer {
  /// [language]: the text's (ISO 639-1), for a model that reads several.
  Future<SaidAudio> say(String text, String voice, {String? language});
}

/// A text → phonemes, for an accent (`us` / `gb`).
typedef Phonemes = Future<String Function(String text)> Function(String accent);

/// A voice's file as numbers (its `.bin`, little-endian float32).
typedef VoiceFile = Future<Float32List> Function(String voice);

const ttsRate = 24000;

SttTensor _f32(List<int> shape, [Float32List? data]) =>
    SttTensor('float32', shape, data ?? Float32List(shape.fold(1, (a, b) => a * b)));
SttTensor _i64(List<int> shape, List<int> values) =>
    SttTensor('int64', shape, Int32List.fromList(values));

/// Little-endian float32 of [bytes] (a copy, aligned).
Float32List floatsOf(Uint8List bytes) {
  final d = ByteData.sublistView(bytes);
  final out = Float32List(bytes.length ~/ 4);
  for (var i = 0; i < out.length; i++) {
    out[i] = d.getFloat32(i * 4, Endian.little);
  }
  return out;
}

// ── Kokoro ──

const kokoroStyleWidth = 256;
const kokoroMaxTokens = 510;

/// Kokoro's tokenizer (its `tokenizer.json`): the symbols its normalizer keeps, one id each, `$`
/// (0) at both ends, at most 512 ids (transformers.js' truncation: the first 512).
class KokoroTokens {
  KokoroTokens._(this._keep, this._vocab);

  factory KokoroTokens.fromBytes(Uint8List bytes) {
    final json = jsonDecode(utf8.decode(bytes)) as Map<String, Object?>;
    final n = json['normalizer'] as Map;
    final model = json['model'] as Map;
    if (n['type'] != 'Replace' || (n['content'] ?? '') != '') {
      throw const FormatException('not its tokenizer');
    }
    final re = (n['pattern'] as Map)['Regex'] as String;
    return KokoroTokens._(RegExp(re, unicode: true), {
      for (final e in (model['vocab'] as Map).entries) e.key as String: e.value as int,
    });
  }

  final RegExp _keep;
  final Map<String, int> _vocab;
  static const maxLength = 512;

  List<int> encode(String phonemes) {
    final kept = phonemes.replaceAll(_keep, '');
    final ids = [0, for (final r in kept.runes) ?_vocab[String.fromCharCode(r)], 0];
    return ids.length > maxLength ? ids.sublist(0, maxLength) : ids;
  }
}

/// The voice's style row for [tokens] tokens (the app's `kokoroStyle`).
Float32List kokoroStyle(Float32List voice, int tokens) {
  final rows = voice.length ~/ kokoroStyleWidth;
  final row = math.min(math.max(tokens, 0), rows - 1);
  return Float32List.fromList(voice.sublist(row * kokoroStyleWidth, (row + 1) * kokoroStyleWidth));
}

class KokoroSayer implements Sayer {
  KokoroSayer(this.sessions, this.tokens, {required this.voiceFile, required this.phonemes});
  final SttSessions sessions;
  final KokoroTokens tokens;
  final VoiceFile voiceFile;
  final Phonemes phonemes;

  @override
  Future<SaidAudio> say(String text, String voice, {String? language}) async {
    final accent = voice.startsWith('a')
        ? 'us'
        : voice.startsWith('b')
        ? 'gb'
        : throw ArgumentError('not a voice of English');
    final ids = tokens.encode((await phonemes(accent))(text));
    final n = math.min(math.max(ids.length - 2, 0), kokoroMaxTokens - 1);
    final out = await sessions.run(
      'model',
      {
        'input_ids': FeedTensor(_i64([1, ids.length], ids)),
        'style': FeedTensor(_f32([1, kokoroStyleWidth], kokoroStyle(await voiceFile(voice), n))),
        'speed': FeedTensor(_f32([1], Float32List.fromList([1]))),
      },
      fetch: const ['waveform'],
    );
    return SaidAudio(out['waveform']!.floats, ttsRate);
  }
}

// ── Kitten ──

const kittenStyle = 256;
const kittenRows = 510;
const kittenEnd = 10;
const kittenMaxPhonemes = 350;
const kittenFade = 120;

/// The voice packs of an `.npz` (an uncompressed ZIP of `.npy` arrays): each `<name>.npy` of
/// little-endian float32 `(510, 256)`. Anything else refused (the app's `readVoicePacks`).
Map<String, Float32List> readVoicePacks(Uint8List bytes) {
  final d = ByteData.sublistView(bytes);
  final out = <String, Float32List>{};
  var at = 0;
  while (at + 30 <= bytes.length && d.getUint32(at, Endian.little) == 0x04034b50) {
    final method = d.getUint16(at + 8, Endian.little);
    final size = d.getUint32(at + 18, Endian.little);
    final nameLength = d.getUint16(at + 26, Endian.little);
    final extra = d.getUint16(at + 28, Endian.little);
    final name = utf8.decode(bytes.sublist(at + 30, at + 30 + nameLength));
    final start = at + 30 + nameLength + extra;
    if (method != 0 || start + size > bytes.length) throw const FormatException('not its voices');
    final m = RegExp(r'^(\w+)\.npy$').firstMatch(name);
    if (m == null) throw const FormatException('not its voices');
    out[m[1]!] = _npyRows(Uint8List.sublistView(bytes, start, start + size));
    at = start + size;
  }
  if (out.isEmpty) throw const FormatException('not its voices');
  return out;
}

Float32List _npyRows(Uint8List npy) {
  if (npy.length < 10 || npy[0] != 0x93 || String.fromCharCodes(npy.sublist(1, 6)) != 'NUMPY') {
    throw const FormatException('not its voices');
  }
  if (npy[6] != 1) throw const FormatException('not its voices');
  final headerLength = ByteData.sublistView(npy).getUint16(8, Endian.little);
  final header = utf8.decode(npy.sublist(10, 10 + headerLength));
  if (!header.contains("'descr': '<f4'") ||
      !header.contains("'fortran_order': False") ||
      !header.contains("'shape': ($kittenRows, $kittenStyle)")) {
    throw const FormatException('not its voices');
  }
  final data = Uint8List.sublistView(npy, 10 + headerLength);
  if (data.length != kittenRows * kittenStyle * 4) throw const FormatException('not its voices');
  return floatsOf(data);
}

/// The phonemes as ids (the app's `kittenTokens`).
List<int> kittenTokens(String phonemes, Map<String, int> vocab) {
  final ids = <int>[];
  for (final r in phonemes.replaceAll('g', 'ɡ').runes) {
    final ch = String.fromCharCode(r);
    final id = ch == 'ʉ' ? null : vocab[ch];
    if (id != null) {
      ids.add(id);
    } else if (ch == '(' || ch == ')') {
      final comma = vocab[','];
      if (comma != null) ids.add(comma);
    }
  }
  return [0, ...ids, kittenEnd, 0];
}

/// The pack's style row for a piece of [tokens] ids: row `tokens - 1`.
Float32List kittenStyleOf(Float32List pack, int tokens) {
  final row = math.min(math.max(tokens - 1, 0), kittenRows - 1);
  return Float32List.fromList(pack.sublist(row * kittenStyle, (row + 1) * kittenStyle));
}

/// The waveform as the reference keeps it (the app's `kittenTrim`).
Float32List kittenTrim(Float32List wave, List<int> durations) {
  var w = Float32List.fromList([for (final v in wave) math.max(-1.0, math.min(1.0, v))]);
  final total = durations.fold(0, (a, b) => a + b);
  final spf = math.max(1, (w.length / math.max(total, 1)).round());
  final trail = math.max(0, (durations.isEmpty ? 0 : durations.last) - 1) * spf;
  if (trail != 0 && trail + spf < w.length) w = Float32List.sublistView(w, 0, w.length - trail);
  final f = math.min(kittenFade, w.length ~/ 8);
  final den = f - 1 == 0 ? 1 : f - 1;
  for (var i = 0; i < f; i++) {
    w[i] = w[i] * (i / den);
    w[w.length - 1 - i] = w[w.length - 1 - i] * (i / den);
  }
  return Float32List.fromList(w);
}

class KittenSayer implements Sayer {
  KittenSayer(this.sessions, this.vocab, this.packs, {required this.phonemes});
  final SttSessions sessions;
  final Map<String, int> vocab;
  final Map<String, Float32List> packs;
  final Phonemes phonemes;

  @override
  Future<SaidAudio> say(String text, String voice, {String? language}) async {
    final pack = packs[voice] ?? (throw ArgumentError('not its voice'));
    var ps = (await phonemes('us'))(text).trim();
    if (ps.length > kittenMaxPhonemes) ps = ps.substring(0, kittenMaxPhonemes);
    final tokens = kittenTokens(ps, vocab);
    if (tokens.length <= 3) return SaidAudio(Float32List(0), ttsRate);
    final out = await sessions.run(
      'model',
      {
        'input_ids': FeedTensor(_i64([1, tokens.length], tokens)),
        'style': FeedTensor(_f32([1, kittenStyle], kittenStyleOf(pack, tokens.length))),
        'speed': FeedTensor(_f32([1], Float32List.fromList([1]))),
      },
      fetch: const ['waveform', 'durations'],
    );
    final durations = [for (final v in out['durations']!.floats) v.round()];
    return SaidAudio(kittenTrim(out['waveform']!.floats, durations), ttsRate);
  }
}

// ── Phonon ──

const phononLatent = 32;
const phononVoiceDim = 512;
const phononFrameRate = 12.5;
const phononMaxTokens = 50;
const _flowLayers = 6, _mimiLayers = 2, _heads = 8, _headDim = 64;
const _temperature = 0.3;
const _eosThreshold = 4.0;

/// Its decoder's convolution states, by input name.
const phononConvStates = {
  'past_conv.upsample': [1, 512, 16],
  'past_conv.init_conv': [1, 512, 6],
  'past_conv.up0': [1, 256, 6],
  'past_conv.up0.res0.conv1': [1, 256, 2],
  'past_conv.up1': [1, 128, 5],
  'past_conv.up1.res0.conv1': [1, 128, 2],
  'past_conv.up2': [1, 64, 4],
  'past_conv.up2.res0.conv1': [1, 64, 2],
  'past_conv.final_conv': [1, 64, 2],
};

/// A sentence as its runtime reads it (the app's `phononText`).
String phononText(String sentence) {
  final t = sentence.trim().replaceAll(RegExp(r'\s+', unicode: true), ' ');
  if (t.isEmpty) return '';
  final first = String.fromCharCode(t.runes.first);
  final capital = first.toUpperCase() + t.substring(first.length);
  return RegExp(r'[\p{L}\p{N}]$', unicode: true).hasMatch(capital) ? '$capital.' : capital;
}

/// A piece cut into sentences (the app's `phononSentences`).
List<String> phononSentences(String text) => [
  for (final s in text.split(RegExp(r'(?<=[.!?…])\s+', unicode: true)))
    if (s.trim().isNotEmpty) s.trim(),
];

/// Ids of at most 50, cut where a word starts (the app's `phononChunks`).
List<List<int>> phononChunks(List<int> ids, bool Function(int id) wordStart) {
  final out = <List<int>>[];
  var at = 0;
  while (at < ids.length) {
    var end = math.min(ids.length, at + phononMaxTokens);
    if (end < ids.length) {
      var cut = end;
      while (cut > at + 1 && !wordStart(ids[cut])) {
        cut--;
      }
      if (cut > at + 1) end = cut;
    }
    out.add(ids.sublist(at, end));
    at = end;
  }
  return out;
}

/// Frames a chunk of [tokens] ids may take at most.
int phononMaxFrames(int tokens) => ((tokens / 3 + 2) * phononFrameRate).ceil();

class PhononSayer implements Sayer {
  PhononSayer(this.sessions, this.tokenizer, {required this.voiceFile, double Function()? random})
    : random = random ?? math.Random().nextDouble;
  final SttSessions sessions;
  final PhononTokenizer tokenizer;
  final VoiceFile voiceFile;
  final double Function() random;
  String? _prompted;

  double _randn() => math.sqrt(-2 * math.log(1 - random())) * math.cos(2 * math.pi * random());

  static Iterable<String> _cache(int layers) sync* {
    for (var i = 0; i < layers; i++) {
      for (final k in const ['key', 'value']) {
        yield '$i.$k';
      }
    }
  }

  Map<String, SttFeed> _empty(int layers) => {
    for (final c in _cache(layers))
      'past_key_values.$c': FeedTensor(_f32([1, _heads, 0, _headDim])),
  };

  Map<String, SttFeed> _kept(String as) => {
    for (final c in _cache(_flowLayers)) 'past_key_values.$c': FeedKept('$as.$c'),
  };

  Map<String, String> _keep(String as) => {
    for (final c in _cache(_flowLayers)) 'present.$c': '$as.$c',
  };

  Future<Map<String, SttTensor>> _flow(
    Map<String, SttFeed> past,
    String keepAs, {
    List<int> text = const [],
    Float32List? voice,
    Float32List? latent,
    List<String> fetch = const [],
  }) => sessions.run(
    'flow',
    {
      'text_ids': FeedTensor(_i64([1, text.length], text)),
      'voice_latents': FeedTensor(
        voice != null
            ? _f32([1, phononVoiceDim, voice.length ~/ phononVoiceDim], voice)
            : _f32([1, phononVoiceDim, 0]),
      ),
      'latent': FeedTensor(
        latent != null ? _f32([1, 1, phononLatent], latent) : _f32([1, 0, phononLatent]),
      ),
      'noise': FeedTensor(
        _f32(
          [1, phononLatent],
          latent != null
              ? Float32List.fromList([
                  for (var i = 0; i < phononLatent; i++) _randn() * math.sqrt(_temperature),
                ])
              : null,
        ),
      ),
      'num_speakers': FeedTensor(_i64([1], [1])),
      'duration_delta': FeedTensor(_f32([1])),
      ...past,
    },
    fetch: fetch,
    keep: _keep(keepAs),
  );

  Future<Float32List> _chunk(List<int> ids, int words) async {
    await _flow(_kept('prompt'), 'state', text: ids);
    var latent = Float32List(phononLatent)..fillRange(0, phononLatent, double.nan);
    final latents = <Float32List>[];
    final after = words <= 4 ? 3 : 1;
    int? countdown;
    for (var frame = 0; frame < phononMaxFrames(ids.length); frame++) {
      final step = await _flow(
        _kept('state'),
        'state',
        latent: latent,
        fetch: const ['latent_out', 'eos_logit'],
      );
      latent = Float32List.fromList(step['latent_out']!.floats);
      if (latent.length != phononLatent) throw StateError('not its latent');
      latents.add(latent);
      final eos = step['eos_logit']!.floats[0];
      if (countdown == null && eos > _eosThreshold) countdown = after;
      if (countdown != null && countdown-- == 0) break;
    }
    if (latents.isEmpty) return Float32List(0);
    final all = Float32List(latents.length * phononLatent);
    for (var i = 0; i < latents.length; i++) {
      all.setRange(i * phononLatent, (i + 1) * phononLatent, latents[i]);
    }
    final decoded = await sessions.run(
      'mimi',
      {
        'latent': FeedTensor(_f32([1, latents.length, phononLatent], all)),
        'past_offset': FeedTensor(_i64([1], [0])),
        ..._empty(_mimiLayers),
        for (final MapEntry(:key, :value) in phononConvStates.entries) key: FeedTensor(_f32(value)),
      },
      fetch: const ['audio'],
    );
    return decoded['audio']!.floats;
  }

  @override
  Future<SaidAudio> say(String text, String voice, {String? language}) async {
    if (_prompted != voice) {
      final v = await voiceFile(voice);
      if (v.isEmpty || v.length % phononVoiceDim != 0) throw ArgumentError('not its voice');
      _prompted = null;
      await _flow(_empty(_flowLayers), 'prompt', voice: v);
      _prompted = voice;
    }
    final parts = <Float32List>[];
    for (final sentence in phononSentences(text)) {
      final t = phononText(sentence);
      if (t.isEmpty) continue;
      final words = t.split(' ').length;
      for (final ids in phononChunks(tokenizer.encode(t), tokenizer.wordStart)) {
        parts.add(await _chunk(ids, words));
      }
    }
    final audio = Float32List(parts.fold(0, (n, p) => n + p.length));
    var at = 0;
    for (final p in parts) {
      audio.setRange(at, at + p.length, p);
      at += p.length;
    }
    return SaidAudio(audio, ttsRate);
  }
}

// ── reading a text ──

/// A text in pieces of at most [max] characters, cut after a sentence or a space where it can
/// (the app's `piecesOf`).
List<String> textPiecesOf(String text, int max) {
  final out = <String>[];
  var rest = text.trim();
  while (rest.length > max) {
    final head = rest.substring(0, max);
    final cut = [
      head.lastIndexOf('. '),
      head.lastIndexOf('! '),
      head.lastIndexOf('? '),
    ].reduce(math.max);
    final space = head.lastIndexOf(' ');
    final at = cut > max / 3
        ? cut + 1
        : space > max / 3
        ? space
        : max;
    out.add(rest.substring(0, at).trim());
    rest = rest.substring(at).trim();
  }
  if (rest.isNotEmpty) out.add(rest);
  return out;
}
