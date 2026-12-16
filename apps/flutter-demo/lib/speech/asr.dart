// Speech to text on the device, the model's loop as the app's runtime runs it (transformers.js
// 4.3.2, `AutomaticSpeechRecognitionPipeline` + `generate`, greedy), over ANY runtime that can run
// the model's two ONNX parts and keep tensors between runs ([SttSessions]: ONNX Runtime's native
// library in an isolate, `stt_engine_native.dart`; onnxruntime-web's WebAssembly in a worker,
// `stt_engine_web.dart`; a fake one in the tests).
//
// - Whisper: the recording in 30-second windows that overlap by 5 seconds on each side (the app's
//   `chunk_length_s: 30, stride_length_s: 5`), each window's log-mel features (`mel.dart`) through
//   the encoder, then the merged decoder token by token with its cache - the prompt
//   `<|startoftranscript|><|lang|><|transcribe|><|notimestamps|>`, the generation config's
//   suppressed tokens (and `begin_suppress_tokens` on the first one written), the most likely next
//   token, until `<|endoftext|>` or `max_length` - and the windows merged into one text
//   (`stt_tokens.dart`).
// - Moonshine: the recording in 30-second pieces (the app's `piecesOf`), each piece's samples
//   through the encoder, then the decoder from token 1 to token 2 (its end), at most six tokens a
//   whole second of the piece (`max_new_tokens`) and at least one; the pieces' texts joined.

import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortError, AbortSignal;

import 'mel.dart';
import 'stt_tokens.dart';

/// A tensor handed to or read from the runtime: `float32` (Float32List), `int64` (held as an
/// Int32List: token ids and lengths fit, and the web's JavaScript has no Int64List), `int32`
/// (Int32List) or `bool` (Uint8List of 0 / 1).
class SttTensor {
  const SttTensor(this.type, this.shape, this.data);
  final String type;
  final List<int> shape;
  final TypedData data;

  /// The values as float32 (an int64 output's - lengths, durations - widened, exact).
  Float32List get floats => switch (data) {
    Float32List f => f,
    Int32List i => Float32List.fromList([for (final v in i) v.toDouble()]),
    _ => throw StateError('not a number tensor'),
  };
  Int32List get ints => data as Int32List;
}

/// What an input is fed: a tensor, or an output the runtime kept from an earlier run (by the name
/// it was kept under).
sealed class SttFeed {
  const SttFeed();
}

class FeedTensor extends SttFeed {
  const FeedTensor(this.tensor);
  final SttTensor tensor;
}

class FeedKept extends SttFeed {
  const FeedKept(this.name);
  final String name;
}

/// The runtime of one model: its sessions (by part: Whisper's `encoder` and `decoder`, the NVIDIA
/// models' own - `DeviceSpeechModel.parts`), and the tensors it keeps.
abstract class SttSessions {
  /// Run [part] on [feeds]; return the outputs named in [fetch] (float32, or int64 as Int32List),
  /// and keep those in [keep] (output name → the name it is kept under, replacing - and letting go
  /// of - what was kept there).
  Future<Map<String, SttTensor>> run(
    String part,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  });

  /// Let go of every kept tensor.
  Future<void> clear();
}

/// A model's settings, read from its own (pinned) `config.json` and `generation_config.json`.
class WhisperSettings {
  WhisperSettings.fromJson(Map<String, Object?> config, Map<String, Object?> generation)
    : layers = config['decoder_layers'] as int,
      heads = config['decoder_attention_heads'] as int,
      headDim = (config['d_model'] as int) ~/ (config['decoder_attention_heads'] as int),
      mels = config['num_mel_bins'] as int? ?? 80,
      start = generation['decoder_start_token_id'] as int,
      eos = generation['eos_token_id'] as int,
      maxLength = generation['max_length'] as int? ?? 448,
      noTimestamps = generation['no_timestamps_token_id'] as int,
      suppress = [for (final t in generation['suppress_tokens'] as List? ?? const []) t as int],
      beginSuppress = [
        for (final t in generation['begin_suppress_tokens'] as List? ?? const []) t as int,
      ],
      langToId = ((generation['lang_to_id'] as Map?) ?? const {}).cast<String, int>(),
      taskToId = ((generation['task_to_id'] as Map?) ?? const {}).cast<String, int>();

  final int layers;
  final int heads;
  final int headDim;
  final int mels;
  final int start;
  final int eos;
  final int maxLength;
  final int noTimestamps;
  final List<int> suppress;
  final List<int> beginSuppress;
  final Map<String, int> langToId;
  final Map<String, int> taskToId;

  /// The prompt: start, the language (English when none is given or it is not one of Whisper's),
  /// transcribe, no timestamps.
  List<int> prompt(String? language) => [
    start,
    langToId['<|${language ?? 'en'}|>'] ?? langToId['<|en|>']!,
    taskToId['transcribe']!,
    noTimestamps,
  ];
}

class MoonshineSettings {
  MoonshineSettings.fromJson(Map<String, Object?> config, Map<String, Object?> generation)
    : layers = config['decoder_num_hidden_layers'] as int,
      heads =
          config['decoder_num_key_value_heads'] as int? ??
          config['decoder_num_attention_heads'] as int,
      headDim = (config['hidden_size'] as int) ~/ (config['decoder_num_attention_heads'] as int),
      start = generation['decoder_start_token_id'] as int? ?? 1,
      eos = generation['eos_token_id'] as int? ?? 2;
  final int layers;
  final int heads;
  final int headDim;
  final int start;
  final int eos;
}

/// The window, the overlap on each side and the step of Whisper's windows, in samples.
const whisperWindow = 30 * whisperRate;
const whisperStride = 5 * whisperRate;
const whisperJump = whisperWindow - 2 * whisperStride;

/// A recording's Whisper windows (the pipeline's `chunk_length_s` loop): each `[start, end)` and
/// its stride `[length, left, right]` in samples.
List<({int start, int end, List<int> stride})> whisperWindows(int samples) {
  final out = <({int start, int end, List<int> stride})>[];
  var offset = 0;
  while (true) {
    final end = math.min(offset + whisperWindow, samples);
    final first = offset == 0;
    final last = offset + whisperWindow >= samples;
    out.add((
      start: offset,
      end: end,
      stride: [end - offset, first ? 0 : whisperStride, last ? 0 : whisperStride],
    ));
    if (last) return out;
    offset += whisperJump;
  }
}

/// The pieces Moonshine is given a recording in (the app's `PIECE_SECONDS`).
const sttPieceSamples = 30 * whisperRate;

/// A recording in pieces of 30 seconds (the last one shorter); an empty one is one empty piece.
List<Float32List> piecesOf(Float32List samples) {
  if (samples.length <= sttPieceSamples) return [samples];
  return [
    for (var at = 0; at < samples.length; at += sttPieceSamples)
      Float32List.sublistView(samples, at, math.min(at + sttPieceSamples, samples.length)),
  ];
}

/// The shortest piece Moonshine's encoder takes (its frames: a few hundred samples at least); a
/// shorter one is no speech.
const moonshineMinSamples = 1600;

/// The index of the largest of [logits]'s last row (`vocab` wide), [banned] left out.
int _argmax(Float32List logits, int vocab, Set<int> banned) {
  final base = logits.length - vocab;
  var best = -1;
  var max = double.negativeInfinity;
  for (var i = 0; i < vocab; i++) {
    if (banned.contains(i)) continue;
    final v = logits[base + i];
    if (v > max) {
      max = v;
      best = i;
    }
  }
  return best;
}

SttTensor _ids(List<int> ids) => SttTensor('int64', [1, ids.length], Int32List.fromList(ids));

SttTensor _flag(bool on) => SttTensor('bool', const [1], Uint8List.fromList([on ? 1 : 0]));

/// The merged decoder token by token: [prompt] first (no cache), then each token written with the
/// cache, until [eos] or [maxLength] tokens (prompt included) - at least one written. The encoder's
/// output is kept as `enc`. Returns the prompt and the tokens written.
Future<List<int>> _decode(
  SttSessions sessions, {
  required List<int> prompt,
  required int layers,
  required int heads,
  required int headDim,
  required int eos,
  required int maxLength,
  required Set<int> suppress,
  required Set<int> beginSuppress,
  required AbortSignal signal,
}) async {
  final tokens = [...prompt];
  final empty = SttTensor('float32', [1, heads, 0, headDim], Float32List(0));
  String past(int i, String side, String kv) => 'past_key_values.$i.$side.$kv';
  String present(int i, String side, String kv) => 'present.$i.$side.$kv';
  while (true) {
    if (signal.aborted) throw signal.reason ?? AbortError();
    final first = tokens.length == prompt.length;
    final feeds = <String, SttFeed>{
      'input_ids': FeedTensor(_ids(first ? prompt : [tokens.last])),
      'encoder_hidden_states': const FeedKept('enc'),
      'use_cache_branch': FeedTensor(_flag(!first)),
      for (var i = 0; i < layers; i++)
        for (final side in const ['decoder', 'encoder'])
          for (final kv in const ['key', 'value'])
            past(i, side, kv): first ? FeedTensor(empty) : FeedKept(past(i, side, kv)),
    };
    // The decoder's cache after every step; the encoder's (its cross-attention) after the first
    // only - in the cache branch the graph hands back nothing new for it.
    final keep = <String, String>{
      for (var i = 0; i < layers; i++)
        for (final side in first ? const ['decoder', 'encoder'] : const ['decoder'])
          for (final kv in const ['key', 'value']) present(i, side, kv): past(i, side, kv),
    };
    final out = await sessions.run('decoder', feeds, fetch: const ['logits'], keep: keep);
    final logits = out['logits']!;
    final vocab = logits.shape.last;
    final next = _argmax(logits.floats, vocab, first ? {...suppress, ...beginSuppress} : suppress);
    if (next < 0) break;
    tokens.add(next);
    if (next == eos || tokens.length >= maxLength) break;
  }
  return tokens;
}

/// Whisper over [sessions].
class WhisperTranscriber {
  WhisperTranscriber(this.sessions, this.settings, this.tokens)
    : _features = WhisperFeatures(mels: settings.mels);
  final SttSessions sessions;
  final WhisperSettings settings;
  final WhisperTokens tokens;
  final WhisperFeatures _features;

  Future<String> transcribe(
    Float32List samples, {
    String? language,
    required AbortSignal signal,
  }) async {
    final windows = <({List<int> tokens, List<double> stride})>[];
    try {
      for (final w in whisperWindows(samples.length)) {
        if (signal.aborted) throw signal.reason ?? AbortError();
        final features = _features(Float32List.sublistView(samples, w.start, w.end));
        await sessions.run(
          'encoder',
          {
            'input_features': FeedTensor(
              SttTensor('float32', [1, settings.mels, whisperFrames], features),
            ),
          },
          keep: const {'last_hidden_state': 'enc'},
        );
        final written = await _decode(
          sessions,
          prompt: settings.prompt(language),
          layers: settings.layers,
          heads: settings.heads,
          headDim: settings.headDim,
          eos: settings.eos,
          maxLength: settings.maxLength,
          suppress: settings.suppress.toSet(),
          beginSuppress: settings.beginSuppress.toSet(),
          signal: signal,
        );
        windows.add((tokens: written, stride: [for (final s in w.stride) s / whisperRate]));
      }
    } finally {
      await sessions.clear();
    }
    return tokens.decodeWindows(windows).trim();
  }
}

/// Moonshine over [sessions].
class MoonshineTranscriber {
  MoonshineTranscriber(this.sessions, this.settings, this.tokens);
  final SttSessions sessions;
  final MoonshineSettings settings;
  final MoonshineTokens tokens;

  Future<String> transcribe(Float32List samples, {required AbortSignal signal}) async {
    final parts = <String>[];
    try {
      for (final piece in piecesOf(samples)) {
        if (signal.aborted) throw signal.reason ?? AbortError();
        if (piece.length < moonshineMinSamples) continue;
        await sessions.run(
          'encoder',
          {
            'input_values': FeedTensor(
              SttTensor('float32', [1, piece.length], Float32List.fromList(piece)),
            ),
          },
          keep: const {'last_hidden_state': 'enc'},
        );
        // At most six tokens a whole second (the pipeline's `max_new_tokens`), at least one.
        final written = await _decode(
          sessions,
          prompt: [settings.start],
          layers: settings.layers,
          heads: settings.heads,
          headDim: settings.headDim,
          eos: settings.eos,
          maxLength: 1 + math.max(1, (piece.length ~/ whisperRate) * 6),
          suppress: const {},
          beginSuppress: const {},
          signal: signal,
        );
        parts.add(tokens.decode(written).trim());
        await sessions.clear();
      }
    } finally {
      await sessions.clear();
    }
    return parts.where((p) => p.isNotEmpty).join(' ');
  }
}
