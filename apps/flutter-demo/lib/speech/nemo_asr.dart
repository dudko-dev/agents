// NVIDIA's speech models on the device, each the app's loop over ANY runtime that runs its ONNX
// parts and keeps tensors between runs ([SttSessions], as Whisper's and Moonshine's in `asr.dart`).
// Every recording in 30-second pieces (the app's `piecesOf`), each piece's text joined with a space.
//
// - Parakeet CTC (the app's transformers.js pipeline, `_call_wav2vec2`): the piece's features
//   (`ParakeetFeatures`) and their mask through the one graph, the most likely token of each frame,
//   decoded by its tokenizer (`ParakeetTokens`).
// - Parakeet TDT (the app's `nemo.ts` `loadTdt`): its own preprocessor graph, the encoder, then
//   greedy TDT over the frames with the joint network - at each frame the token's argmax (the
//   vocabulary, `<blk>` last) and the duration's (0-4 frames); a token other than the blank moves
//   the prediction network on; the duration moves the frame on, and with none the blank (or
//   [tdtMaxSymbols] tokens on one frame) moves it one.
// - Canary (`loadCanary`): NeMo's features made here (`nemoFeatures`), the encoder once, then the
//   decoder greedy on its own memories after Canary 2's prompt, until `<|endoftext|>` or
//   [canaryMaxTokens].
// - Nemotron (`loadNemotron`): features not normalised, the encoder fed [NemotronShape.cache]
//   frames of context then [NemotronShape.chunk] new ones, time first, its caches carried chunk to
//   chunk, the language found by itself; greedy RNN-T per encoder frame, at most
//   [NemotronShape.maxSymbols] tokens a frame.

import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortError, AbortSignal;

import 'asr.dart';
import 'nemo_mel.dart';
import 'nemo_tokens.dart';

/// The index of the largest of [data] in `[from, to)`, less [from]; the first of equals (the app's
/// `argmax`, and transformers.js's `max`).
int argmaxIn(List<double> data, int from, int to) {
  var best = from;
  for (var i = from + 1; i < to; i++) {
    if (data[i] > data[best]) best = i;
  }
  return best - from;
}

SttTensor _f32(List<int> shape, Float32List data) => SttTensor('float32', shape, data);
SttTensor _i64(List<int> shape, List<int> data) =>
    SttTensor('int64', shape, Int32List.fromList(data));
SttTensor _i32(List<int> shape, List<int> data) =>
    SttTensor('int32', shape, Int32List.fromList(data));

void _check(AbortSignal signal) {
  if (signal.aborted) throw signal.reason ?? AbortError();
}

/// The pieces' texts as the app joins them: trimmed, the empty ones left out.
String _joined(List<String> parts) =>
    parts.map((p) => p.trim()).where((p) => p.isNotEmpty).join(' ');

/// Parakeet CTC over [sessions] (its part `model`).
class ParakeetCtcTranscriber {
  ParakeetCtcTranscriber(this.sessions, this.features, this.tokens);
  final SttSessions sessions;
  final ParakeetFeatures features;
  final ParakeetTokens tokens;

  Future<String> transcribe(Float32List samples, {required AbortSignal signal}) async {
    final parts = <String>[];
    for (final piece in piecesOf(samples)) {
      _check(signal);
      if (piece.isEmpty) continue;
      final f = features(piece);
      final out = await sessions.run(
        'model',
        {
          'input_features': FeedTensor(_f32([1, f.frames, features.bands], f.data)),
          'attention_mask': FeedTensor(
            _i64([1, f.frames], [for (var t = 0; t < f.frames; t++) t < f.valid ? 1 : 0]),
          ),
        },
        fetch: const ['logits'],
      );
      final logits = out['logits']!;
      final vocab = logits.shape.last;
      final rows = logits.floats.length ~/ vocab;
      final ids = [
        for (var r = 0; r < rows; r++) argmaxIn(logits.floats, r * vocab, (r + 1) * vocab),
      ];
      parts.add(tokens.decode(ids).trim());
    }
    return _joined(parts);
  }
}

/// At most this many tokens on one frame before it moves on (NeMo's and onnx-asr's 10).
const tdtMaxSymbols = 10;

/// TDT's durations (Parakeet TDT v3: 0 to 4 frames).
const tdtDurations = [0, 1, 2, 3, 4];

/// The prediction network's state: two LSTM layers of 640.
const tdtState = [2, 1, 640];

/// One step of the joint: the frame, the last token, the state → its output and the new state.
typedef TdtJoint =
    Future<({List<double> out, (Float32List, Float32List) state})> Function(
      Float32List frame,
      int token,
      (Float32List, Float32List) state,
    );

/// Greedy TDT over an encoder's output (`frames(t)` the frame at `t`, [count] of them): the ids
/// written (the app's `tdtGreedy`). [vocab] is the vocabulary's size with the blank (its last id);
/// the durations follow it.
Future<List<int>> tdtGreedy(
  Float32List Function(int t) frames,
  int count,
  int vocab,
  List<int> durations,
  TdtJoint joint, {
  AbortSignal? signal,
}) async {
  final blank = vocab - 1;
  final size = tdtState[0] * tdtState[1] * tdtState[2];
  var state = (Float32List(size), Float32List(size));
  final tokens = <int>[];
  var t = 0;
  var emitted = 0;
  while (t < count) {
    if (signal != null) _check(signal);
    final step = await joint(frames(t), tokens.isEmpty ? blank : tokens.last, state);
    final token = argmaxIn(step.out, 0, vocab);
    final d = argmaxIn(step.out, vocab, vocab + durations.length);
    final skip = d < durations.length ? durations[d] : 0;
    if (token != blank) {
      state = step.state;
      tokens.add(token);
      emitted += 1;
    }
    if (skip > 0) {
      t += skip;
      emitted = 0;
    } else if (token == blank || emitted >= tdtMaxSymbols) {
      t += 1;
      emitted = 0;
    }
  }
  return tokens;
}

/// Parakeet TDT over [sessions] (its parts `preprocessor`, `encoder`, `decoder_joint`).
class ParakeetTdtTranscriber {
  ParakeetTdtTranscriber(this.sessions, this.vocab) {
    if (vocab.isEmpty || vocab.last != '<blk>') throw ArgumentError('no blank');
  }
  final SttSessions sessions;
  final List<String> vocab;

  Future<String> transcribe(Float32List samples, {required AbortSignal signal}) async {
    final texts = <String>[];
    try {
      for (final piece in piecesOf(samples)) {
        _check(signal);
        texts.add(nemoText(vocab, await _piece(piece, signal)));
        await sessions.clear();
      }
    } finally {
      await sessions.clear();
    }
    return texts.where((t) => t.isNotEmpty).join(' ');
  }

  Future<List<int>> _piece(Float32List samples, AbortSignal signal) async {
    if (samples.isEmpty) return const [];
    await sessions.run(
      'preprocessor',
      {
        'waveforms': FeedTensor(_f32([1, samples.length], Float32List.fromList(samples))),
        'waveforms_lens': FeedTensor(_i64([1], [samples.length])),
      },
      keep: const {'features': 'features', 'features_lens': 'features_lens'},
    );
    final enc = await sessions.run(
      'encoder',
      {'audio_signal': const FeedKept('features'), 'length': const FeedKept('features_lens')},
      fetch: const ['outputs', 'encoded_lengths'],
    );
    final out = enc['outputs']!;
    final depth = out.shape[1];
    final frames = out.shape[2];
    final lengths = enc['encoded_lengths']!.ints;
    final count = lengths.isEmpty ? frames : (lengths[0] < frames ? lengths[0] : frames);
    final data = out.floats;
    // Channels first: the frame at t is every channel's t.
    Float32List frame(int t) {
      final f = Float32List(depth);
      for (var d = 0; d < depth; d++) {
        f[d] = data[d * frames + t];
      }
      return f;
    }

    return tdtGreedy(frame, count, vocab.length, tdtDurations, (f, token, state) async {
      final r = await sessions.run(
        'decoder_joint',
        {
          'encoder_outputs': FeedTensor(_f32([1, depth, 1], f)),
          'targets': FeedTensor(_i32([1, 1], [token])),
          'target_length': FeedTensor(_i32([1], [1])),
          'input_states_1': FeedTensor(_f32(tdtState, state.$1)),
          'input_states_2': FeedTensor(_f32(tdtState, state.$2)),
        },
        fetch: const ['outputs', 'output_states_1', 'output_states_2'],
      );
      return (
        out: r['outputs']!.floats,
        state: (r['output_states_1']!.floats, r['output_states_2']!.floats),
      );
    }, signal: signal);
  }
}

/// Canary 2's task prompt: transcribe in the given language, punctuated, no timestamps.
List<String> canaryPrompt(String language) => [
  '<|startofcontext|>', '<|startoftranscript|>', '<|emo:undefined|>', '<|$language|>', //
  '<|$language|>', '<|pnc|>', '<|noitn|>', '<|notimestamp|>', '<|nodiarize|>',
];

/// At most this many tokens a piece writes (onnx-asr's bound for the whole sequence).
const canaryMaxTokens = 1024;

/// Canary over [sessions] (its parts `encoder`, `decoder`).
class CanaryTranscriber {
  CanaryTranscriber(this.sessions, this.vocab)
    : _ids = {for (var i = 0; i < vocab.length; i++) vocab[i]: i} {
    _eos = _idOf('<|endoftext|>');
  }
  final SttSessions sessions;
  final List<String> vocab;
  final Map<String, int> _ids;
  late final int _eos;

  int _idOf(String t) => _ids[t] ?? (throw ArgumentError('no $t'));

  Future<String> transcribe(
    Float32List samples, {
    String? language,
    required AbortSignal signal,
  }) async {
    final texts = <String>[];
    try {
      for (final piece in piecesOf(samples)) {
        _check(signal);
        texts.add(nemoText(vocab, await _piece(piece, language ?? 'en', signal)));
        await sessions.clear();
      }
    } finally {
      await sessions.clear();
    }
    return texts.where((t) => t.isNotEmpty).join(' ');
  }

  Future<List<int>> _piece(Float32List samples, String language, AbortSignal signal) async {
    if (samples.isEmpty) return const [];
    final prompt = canaryPrompt(language).map(_idOf).toList();
    final f = nemoFeatures(samples);
    await sessions.run(
      'encoder',
      {
        'audio_signal': FeedTensor(_f32([1, nemoBands, f.frames], f.data)),
        'length': FeedTensor(_i64([1], [f.frames])),
      },
      keep: const {'encoder_embeddings': 'enc', 'encoder_mask': 'mask'},
    );
    var input = prompt;
    var first = true;
    final out = <int>[];
    while (out.length < canaryMaxTokens) {
      _check(signal);
      final r = await sessions.run(
        'decoder',
        {
          'input_ids': FeedTensor(_i64([1, input.length], input)),
          'encoder_embeddings': const FeedKept('enc'),
          'encoder_mask': const FeedKept('mask'),
          'decoder_mems': first
              ? FeedTensor(_f32(const [10, 1, 0, 1024], Float32List(0)))
              : const FeedKept('mems'),
        },
        fetch: const ['logits'],
        keep: const {'decoder_hidden_states': 'mems'},
      );
      final logits = r['logits']!;
      final len = logits.shape[1];
      final size = logits.shape[2];
      final next = argmaxIn(logits.floats, (len - 1) * size, len * size);
      if (next == _eos) break;
      out.add(next);
      input = [next];
      first = false;
    }
    return out;
  }
}

/// Nemotron 3.5 ASR streaming's shapes (the app's `NEMOTRON`).
abstract final class NemotronShape {
  static const cache = 9;
  static const chunk = 112;
  static const layers = 24;
  static const model = 1024;
  static const channelCache = 56;
  static const timeCache = 8;
  static const hidden = 640;
  static const maxSymbols = 10;

  /// `lang_id` for "find it by itself".
  static const auto = 101;
  static const logGuard = 1e-10;
}

/// Nemotron over [sessions] (its parts `encoder`, `decoder`, `joint`).
class NemotronTranscriber {
  NemotronTranscriber(this.sessions, this.vocab) {
    if (vocab.isEmpty || (vocab.last != '<blank>' && vocab.last != '<blk>')) {
      throw ArgumentError('no blank');
    }
  }
  final SttSessions sessions;
  final List<String> vocab;

  Future<String> transcribe(Float32List samples, {required AbortSignal signal}) async {
    final texts = <String>[];
    try {
      for (final piece in piecesOf(samples)) {
        _check(signal);
        texts.add(nemoText(vocab, await _piece(piece, signal)));
        await sessions.clear();
      }
    } finally {
      await sessions.clear();
    }
    return texts.where((t) => t.isNotEmpty).join(' ');
  }

  Future<List<int>> _piece(Float32List samples, AbortSignal signal) async {
    if (samples.isEmpty) return const [];
    const n = NemotronShape.chunk;
    const c = NemotronShape.cache;
    const h = NemotronShape.hidden;
    const m = NemotronShape.model;
    final size = vocab.length;
    final blank = size - 1;
    final f = nemoFeatures(samples, normalize: false, logGuard: NemotronShape.logGuard);
    const window = c + n;
    var hState = Float32List(2 * h);
    var cState = Float32List(2 * h);
    var dec = Float32List(h);
    Future<void> step(int token) async {
      final r = await sessions.run(
        'decoder',
        {
          'targets': FeedTensor(_i64([1, 1], [token])),
          'h_in': FeedTensor(_f32(const [2, 1, h], hState)),
          'c_in': FeedTensor(_f32(const [2, 1, h], cState)),
        },
        fetch: const ['h_out', 'c_out', 'decoder_output'],
      );
      hState = r['h_out']!.floats;
      cState = r['c_out']!.floats;
      dec = r['decoder_output']!.floats;
    }

    await step(blank);
    var channelLength = 0;
    final out = <int>[];
    for (var base = 0; base < f.frames; base += n) {
      _check(signal);
      // Time first: the chunk's frames with the context before them (zeros before the start).
      final audio = Float32List(window * nemoBands);
      for (var i = 0; i < window; i++) {
        final t = base - c + i;
        if (t < 0 || t >= f.frames) continue;
        for (var b = 0; b < nemoBands; b++) {
          audio[i * nemoBands + b] = f.data[b * f.frames + t];
        }
      }
      final fresh = f.frames - base < n ? f.frames - base : n;
      final first = base == 0;
      const l = NemotronShape.layers;
      final r = await sessions.run(
        'encoder',
        {
          'audio_signal': FeedTensor(_f32(const [1, window, nemoBands], audio)),
          'length': FeedTensor(_i64([1], [c + fresh])),
          'cache_last_channel': first
              ? FeedTensor(
                  _f32(const [1, l, NemotronShape.channelCache, m], Float32List(l * 56 * m)),
                )
              : const FeedKept('cch'),
          'cache_last_time': first
              ? FeedTensor(_f32(const [1, l, m, NemotronShape.timeCache], Float32List(l * m * 8)))
              : const FeedKept('cct'),
          'cache_last_channel_len': FeedTensor(_i64([1], [channelLength])),
          'lang_id': FeedTensor(_i64([1], [NemotronShape.auto])),
        },
        fetch: const ['outputs', 'cache_last_channel_len_next'],
        keep: const {'cache_last_channel_next': 'cch', 'cache_last_time_next': 'cct'},
      );
      final lengths = r['cache_last_channel_len_next']!.ints;
      channelLength = lengths.isEmpty ? 0 : lengths[0];
      final enc = r['outputs']!;
      final count = enc.shape.length > 1 ? enc.shape[1] : 0;
      for (var t = 0; t < count; t++) {
        final frame = Float32List.sublistView(enc.floats, t * m, (t + 1) * m);
        for (var k = 0; k < NemotronShape.maxSymbols; k++) {
          final j = await sessions.run(
            'joint',
            {
              'encoder_output': FeedTensor(_f32(const [1, 1, m], Float32List.fromList(frame))),
              'decoder_output': FeedTensor(_f32(const [1, 1, h], dec)),
            },
            fetch: const ['joint_output'],
          );
          final token = argmaxIn(j['joint_output']!.floats, 0, size);
          if (token == blank) break;
          out.add(token);
          await step(token);
        }
      }
    }
    return out;
  }
}
