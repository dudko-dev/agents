// NVIDIA's speech models on fake sessions: each loop as the app's `nemo.ts` / transformers.js'
// pipeline runs it (what is fed, what is kept, when it stops), the tokens back to text against the
// app's (`tool/gen_stt_nemo.mjs` → test/fixtures/stt_nemo_decode.json), and the catalogue's
// guards - what the worker may load, how each model is told its language, its licence's text.
// The real graphs: `stt_engine_test.dart`.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortSignal;
import 'package:dudko_agent_app/decisions/decision_catalog.dart';
import 'package:dudko_agent_app/pictures/picture_catalog.dart';
import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/speech/asr.dart';
import 'package:dudko_agent_app/speech/nemo_asr.dart';
import 'package:dudko_agent_app/speech/nemo_mel.dart';
import 'package:dudko_agent_app/speech/nemo_tokens.dart';
import 'package:dudko_agent_app/speech/stt_catalog.dart';
import 'package:dudko_agent_app/speech/stt_engine.dart';
import 'package:dudko_agent_app/speech/stt_ui.dart' show listOf, odLanguagesOf;
import 'package:dudko_agent_app/speech/stt_worker_parts.dart';
import 'package:flutter_test/flutter_test.dart';

typedef Call = ({
  String part,
  Map<String, SttFeed> feeds,
  List<String> fetch,
  Map<String, String> keep,
});

/// Sessions that answer by a script and record every run.
class FakeSessions implements SttSessions {
  FakeSessions(this.answer);
  final Map<String, SttTensor> Function(Call call, int index) answer;
  final calls = <Call>[];
  final kept = <String>{};
  var clears = 0;

  @override
  Future<Map<String, SttTensor>> run(
    String part,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  }) async {
    for (final f in feeds.values) {
      if (f is FeedKept && !kept.contains(f.name)) throw StateError('nothing kept as ${f.name}');
    }
    final call = (part: part, feeds: feeds, fetch: fetch, keep: keep);
    calls.add(call);
    final out = answer(call, calls.length - 1);
    kept.addAll(keep.values);
    return {for (final name in fetch) name: out[name]!};
  }

  @override
  Future<void> clear() async {
    clears++;
    kept.clear();
  }
}

SttTensor f32(List<int> shape, List<double> data) =>
    SttTensor('float32', shape, Float32List.fromList(data));
SttTensor i64(List<int> shape, List<int> data) =>
    SttTensor('int64', shape, Int32List.fromList(data));
SttTensor tensorOf(SttFeed f) => (f as FeedTensor).tensor;

/// Logits with [hot] the largest of [size] (and a tie after it: the first maximum wins).
List<double> onehot(int size, int hot, {int? tie}) => [
  for (var i = 0; i < size; i++) i == hot || i == tie ? 5.0 : 0.0,
];

AbortSignal get go => AbortController().signal;

void main() {
  test('argmax takes the first of equal values (the app\'s and transformers.js\')', () {
    expect(argmaxIn([1, 3, 3, 2], 0, 4), 1);
    expect(argmaxIn([9, 1, 3, 3, 2], 1, 5), 1);
    expect(argmaxIn([0, 0], 0, 2), 0);
  });

  group('Parakeet CTC', () {
    final tokens = ParakeetTokens.fromJson({
      'model': {
        'vocab': {'▁hel': 3, 'lo': 4, '▁world': 5},
        'unk_token': '<unk>',
      },
      'added_tokens': [
        {'id': 0, 'content': '<unk>', 'special': true},
        {'id': 1024, 'content': '<pad>', 'special': true},
      ],
      'decoder': {'type': 'Metaspace', 'replacement': '▁'},
    });

    test('the most likely token of each frame, no repeat folded, the pad left out', () async {
      final s = FakeSessions((call, i) {
        final frames = tensorOf(call.feeds['input_features']!).shape[1];
        final rows = [3, 3, 1024, 4, 5, 1024];
        return {
          'logits': f32(
            [1, frames, 1025],
            [for (var t = 0; t < frames; t++) ...onehot(1025, t < rows.length ? rows[t] : 1024)],
          ),
        };
      });
      final c = ParakeetCtcTranscriber(s, ParakeetFeatures(), tokens);
      expect(await c.transcribe(Float32List(16000), signal: go), 'hel hello world');
      final call = s.calls.single;
      expect(call.part, 'model');
      final features = tensorOf(call.feeds['input_features']!);
      expect(features.shape, [1, 101, 80]);
      // The mask: every frame of the recording, not the padding one.
      final mask = tensorOf(call.feeds['attention_mask']!);
      expect(mask.type, 'int64');
      expect(mask.ints.where((x) => x == 1).length, 100);
      expect(mask.ints.last, 0);
    });

    test('in 30-second pieces, each trimmed, empty ones left out, joined with a space', () async {
      final s = FakeSessions((call, i) {
        final frames = tensorOf(call.feeds['input_features']!).shape[1];
        final first = i == 1 ? 1024 : 5;
        return {
          'logits': f32(
            [1, frames, 1025],
            [for (var t = 0; t < frames; t++) ...onehot(1025, t == 0 ? first : 1024)],
          ),
        };
      });
      final c = ParakeetCtcTranscriber(s, ParakeetFeatures(), tokens);
      expect(await c.transcribe(Float32List(16000 * 65), signal: go), 'world world');
      expect(s.calls.length, 3);
      expect(tensorOf(s.calls[0].feeds['input_features']!).shape[1], 3001);
    });

    test('a stop before a piece ends it', () async {
      final s = FakeSessions((call, i) => throw StateError('ran'));
      final stop = AbortController()..abort();
      await expectLater(
        ParakeetCtcTranscriber(
          s,
          ParakeetFeatures(),
          tokens,
        ).transcribe(Float32List(16000), signal: stop.signal),
        throwsA(anything),
      );
      expect(s.calls, isEmpty);
    });
  });

  group('greedy TDT', () {
    // A joint scripted per call: (token, duration index).
    Future<List<int>> run(List<(int, int)> script, int count, {List<int>? statesSeen}) {
      var k = 0;
      return tdtGreedy((t) => Float32List.fromList([t.toDouble()]), count, 4, tdtDurations, (
        frame,
        token,
        state,
      ) async {
        statesSeen?.add(state.$1[0].toInt());
        final (tok, d) = k < script.length ? script[k] : (3, 1);
        k++;
        final next = Float32List(2 * 640)..[0] = k.toDouble();
        return (out: [...onehot(4, tok), ...onehot(5, d)], state: (next, next));
      });
    }

    test('a duration moves the frame on; the blank with none moves it one', () async {
      // vocab 4: the blank is 3.
      expect(await run([(0, 2), (3, 0), (1, 1)], 4), [0, 1]);
    });

    test('at most ten tokens on one frame, then the frame moves on', () async {
      expect(await run(List.filled(12, (2, 0)), 1), List.filled(10, 2));
    });

    test('the state moves on only with a token, never with the blank', () async {
      final seen = <int>[];
      await run([(3, 1), (0, 1), (3, 1), (1, 1)], 4, statesSeen: seen);
      // Calls 1-4: zero state, still zero after the blank, call 2's after its token, the same
      // after the next blank.
      expect(seen, [0, 0, 2, 2]);
    });
  });

  group('Parakeet TDT', () {
    final vocab = ['▁so', '▁my', ',', '<blk>'];

    test('the preprocessor, the encoder on what it kept, the joint per frame', () async {
      final s = FakeSessions((call, i) {
        switch (call.part) {
          case 'preprocessor':
            return {};
          case 'encoder':
            // Channels first: depth 2, 3 frames, 2 of them valid.
            return {
              'outputs': f32([1, 2, 3], [1, 2, 3, 4, 5, 6]),
              'encoded_lengths': i64([1], [2]),
            };
          default:
            final frame = tensorOf(call.feeds['encoder_outputs']!).floats;
            final tok = frame[0] == 1 ? (i == 2 ? 0 : 3) : (i == 4 ? 2 : 3);
            return {
              'outputs': f32([1, 1, 1, 9], [...onehot(4, tok), ...onehot(5, 0)]),
              'output_states_1': f32([2, 1, 640], List.filled(1280, 0)),
              'output_states_2': f32([2, 1, 640], List.filled(1280, 0)),
            };
        }
      });
      final t = ParakeetTdtTranscriber(s, vocab);
      expect(await t.transcribe(Float32List(16000), signal: go), 'so,');
      expect(s.calls.map((c) => c.part).take(2), ['preprocessor', 'encoder']);
      final pre = s.calls[0];
      expect(tensorOf(pre.feeds['waveforms']!).shape, [1, 16000]);
      expect(tensorOf(pre.feeds['waveforms_lens']!).ints, [16000]);
      expect(pre.keep, {'features': 'features', 'features_lens': 'features_lens'});
      expect((s.calls[1].feeds['audio_signal'] as FeedKept).name, 'features');
      // Frame 0 is channel 0's 1 and channel 1's 4 (channels first); the third frame is past
      // the encoded length and never run.
      final joint = s.calls.where((c) => c.part == 'decoder_joint').toList();
      expect(tensorOf(joint.first.feeds['encoder_outputs']!).floats, [1, 4]);
      expect(joint.map((c) => tensorOf(c.feeds['encoder_outputs']!).floats[0]).toSet(), {1, 2});
      expect(tensorOf(joint.first.feeds['targets']!).type, 'int32');
      // The first step is fed the blank; after a token, that token.
      expect(tensorOf(joint[0].feeds['targets']!).ints, [3]);
      expect(tensorOf(joint[1].feeds['targets']!).ints, [0]);
      expect(s.clears, greaterThanOrEqualTo(1));
      expect(s.kept, isEmpty);
    });

    test('a vocabulary without its blank last is refused', () {
      expect(
        () => ParakeetTdtTranscriber(FakeSessions((_, _) => {}), ['a', 'b']),
        throwsArgumentError,
      );
    });
  });

  group('Canary', () {
    final vocab = [
      '<|endoftext|>', '<|startofcontext|>', '<|startoftranscript|>', '<|emo:undefined|>', //
      '<|en|>', '<|de|>', '<|pnc|>', '<|noitn|>', '<|notimestamp|>', '<|nodiarize|>', '▁Hallo',
      '▁Welt',
    ];

    FakeSessions sessions(List<int> writes) => FakeSessions((call, i) {
      if (call.part == 'encoder') return {};
      final len = tensorOf(call.feeds['input_ids']!).shape[1];
      final next = i - 1 < writes.length ? writes[i - 1] : 0;
      return {
        'logits': f32(
          [1, len, vocab.length],
          [for (var r = 0; r < len; r++) ...onehot(vocab.length, r == len - 1 ? next : 0)],
        ),
      };
    });

    test('its prompt in the language given, then the decoder on its own memories', () async {
      final s = sessions([10, 11, 0]);
      final c = CanaryTranscriber(s, vocab);
      expect(await c.transcribe(Float32List(16000), language: 'de', signal: go), 'Hallo Welt');
      final enc = s.calls[0];
      expect(tensorOf(enc.feeds['audio_signal']!).shape, [1, nemoBands, 101]);
      expect(tensorOf(enc.feeds['length']!).ints, [101]);
      final dec = s.calls.skip(1).toList();
      expect(dec.length, 3);
      expect(tensorOf(dec[0].feeds['input_ids']!).ints, [1, 2, 3, 5, 5, 6, 7, 8, 9]);
      expect(tensorOf(dec[0].feeds['decoder_mems']!).shape, [10, 1, 0, 1024]);
      expect(tensorOf(dec[1].feeds['input_ids']!).ints, [10]);
      expect((dec[1].feeds['decoder_mems'] as FeedKept).name, 'mems');
      expect(dec[1].keep, {'decoder_hidden_states': 'mems'});
    });

    test('no language: English', () async {
      final s = sessions([0]);
      await CanaryTranscriber(s, vocab).transcribe(Float32List(16000), signal: go);
      expect(tensorOf(s.calls[1].feeds['input_ids']!).ints.sublist(3, 5), [4, 4]);
    });

    test('at most $canaryMaxTokens tokens a piece', () async {
      final s = sessions(List.filled(2000, 10));
      final text = await CanaryTranscriber(s, vocab).transcribe(Float32List(16000), signal: go);
      expect(s.calls.length, 1 + canaryMaxTokens);
      expect(text.split(' ').length, canaryMaxTokens);
    });

    test('a vocabulary without its end is refused', () {
      expect(() => CanaryTranscriber(FakeSessions((_, _) => {}), ['a']), throwsArgumentError);
    });
  });

  group('Nemotron', () {
    final vocab = ['▁hi', '▁there', '<ru-RU>', '<blank>'];
    const m = NemotronShape.model;
    const h = NemotronShape.hidden;

    test('chunks with their context, the caches carried, greedy RNN-T', () async {
      var joints = 0;
      final s = FakeSessions((call, i) {
        switch (call.part) {
          case 'decoder':
            return {
              'h_out': f32([2, 1, h], List.filled(2 * h, 0)),
              'c_out': f32([2, 1, h], List.filled(2 * h, 0)),
              'decoder_output': f32([1, 1, h], List.filled(h, 0)),
            };
          case 'encoder':
            return {
              'outputs': f32([1, 2, m], List.filled(2 * m, 0)),
              'cache_last_channel_len_next': i64([1], [7]),
            };
          default:
            joints++;
            // Per frame: "hi", the tag, then the blank.
            final k = (joints - 1) % 3;
            return {
              'joint_output': f32([1, 1, 1, 4], onehot(4, k == 0 ? 0 : (k == 1 ? 2 : 3))),
            };
        }
      });
      final n = NemotronTranscriber(s, vocab);
      // 1.5 s: 151 frames, two chunks of 112.
      expect(await n.transcribe(Float32List(24000), signal: go), 'hi hi hi hi');
      // The first decoder step is fed the blank.
      expect(s.calls.first.part, 'decoder');
      expect(tensorOf(s.calls.first.feeds['targets']!).ints, [3]);
      final enc = s.calls.where((c) => c.part == 'encoder').toList();
      expect(enc.length, 2);
      final a = tensorOf(enc[0].feeds['audio_signal']!);
      expect(a.shape, [1, NemotronShape.cache + NemotronShape.chunk, nemoBands]);
      // Before the start: zeros, time first.
      expect(a.floats.sublist(0, NemotronShape.cache * nemoBands).every((x) => x == 0), isTrue);
      expect(tensorOf(enc[0].feeds['length']!).ints, [NemotronShape.cache + 112]);
      expect(tensorOf(enc[1].feeds['length']!).ints, [NemotronShape.cache + 151 - 112]);
      expect(tensorOf(enc[0].feeds['cache_last_channel']!).shape, [1, 24, 56, m]);
      expect(tensorOf(enc[0].feeds['cache_last_channel_len']!).ints, [0]);
      expect((enc[1].feeds['cache_last_channel'] as FeedKept).name, 'cch');
      expect((enc[1].feeds['cache_last_time'] as FeedKept).name, 'cct');
      expect(tensorOf(enc[1].feeds['cache_last_channel_len']!).ints, [7]);
      expect(tensorOf(enc[0].feeds['lang_id']!).ints, [NemotronShape.auto]);
    });

    test('at most ${NemotronShape.maxSymbols} tokens an encoder frame', () async {
      final s = FakeSessions(
        (call, i) => switch (call.part) {
          'decoder' => {
            'h_out': f32([2, 1, h], List.filled(2 * h, 0)),
            'c_out': f32([2, 1, h], List.filled(2 * h, 0)),
            'decoder_output': f32([1, 1, h], List.filled(h, 0)),
          },
          'encoder' => {
            'outputs': f32([1, 1, m], List.filled(m, 0)),
            'cache_last_channel_len_next': i64([1], [0]),
          },
          _ => {
            'joint_output': f32([1, 1, 1, 4], onehot(4, 1)),
          },
        },
      );
      final text = await NemotronTranscriber(s, vocab).transcribe(Float32List(1600), signal: go);
      expect(text.split(' ').length, NemotronShape.maxSymbols);
    });
  });

  group('the vocabularies decode as the app\'s', () {
    final file = File('test/fixtures/stt_nemo_decode.json');
    final fixture = jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
    final vocabs = fixture['vocabs'] as Map<String, Object?>;
    for (final MapEntry(key: id, value: cases)
        in (fixture['nemo'] as Map<String, Object?>).entries) {
      test('$id: nemoText', () {
        final v = vocabs[id] as Map<String, Object?>;
        final vocab = List.filled(v['size'] as int, '');
        for (final MapEntry(:key, :value) in (v['pieces'] as Map<String, Object?>).entries) {
          vocab[int.parse(key)] = value as String;
        }
        for (final c in cases as List) {
          c as Map;
          expect(nemoText(vocab, (c['ids'] as List).cast<int>()), c['text'], reason: '${c['ids']}');
        }
      });
    }
    test('Parakeet CTC: its tokenizer as the pipeline decodes', () {
      final t = ParakeetTokens.fromJson(fixture['ctcTokenizer'] as Map<String, Object?>);
      for (final c in fixture['ctc'] as List) {
        c as Map;
        expect(
          t.decode((c['ids'] as List).cast<int>()).trim(),
          (c['text'] as String).trim(),
          reason: '${c['ids']}',
        );
      }
    });
    test('vocab.txt both ways: "<token> <id>" lines, or one token a line', () {
      expect(nemoVocab('<unk> 0\n▁a 1\n<blk> 2\n'), ['<unk>', '▁a', '<blk>']);
      expect(nemoVocab('<unk>\n▁a\n<blk>\n'), ['<unk>', '▁a', '<blk>']);
    });
  });

  group('the catalogue', () {
    final nvidia = [parakeetCtc, parakeetTdt, canary, nemotron];

    test('every part, text and weight file is one of the model\'s pinned files', () {
      for (final m in deviceSpeechModels) {
        final paths = {for (final f in m.files) f.path};
        expect(
          paths,
          containsAll([...m.parts.values, ...m.texts, ...m.externalData.values]),
          reason: m.id,
        );
        expect(m.externalData.keys.every(m.parts.values.contains), isTrue, reason: m.id);
      }
    });

    test('guard: the worker loads exactly the parts the catalogue names, nothing else', () {
      final worker = File('tool/ort/stt-worker.js').readAsStringSync();
      final listed = RegExp(r'const PARTS = \[([^\]]*)\]').firstMatch(worker)!.group(1)!;
      final allowed = {for (final m in RegExp(r"'([a-z_]+)'").allMatches(listed)) m.group(1)!};
      expect(allowed, {
        for (final m in deviceSpeechModels) ...m.parts.keys,
        for (final m in deviceDecisionModels) ...m.parts.keys,
        // The graphics chip's models run in the picture worker on the web, never in this one.
        for (final m in deviceImageModels)
          if (!m.webgpu) ...m.parts.keys,
      });
      expect(worker, contains("if (!PARTS.includes(part)) throw new Dead('failed')"));
    });

    test('the worker gets each graph\'s weights apart by the name the graph gives them', () {
      final parts = workerParts(nemotron);
      expect(parts.keys, ['encoder', 'decoder', 'joint']);
      final enc = parts['encoder']!;
      expect(enc.url, modelFileUrl(nemotron, 'encoder.onnx'));
      expect(enc.data!.path, 'encoder.onnx.data');
      expect(enc.data!.url, modelFileUrl(nemotron, 'encoder.onnx.data'));
      expect(enc.data!.sha256, nemotron.file('encoder.onnx.data').sha256);
      expect(workerParts(parakeetCtc)['model']!.data!.path, 'model_quantized.onnx_data');
      expect(workerParts(canary)['encoder']!.data, isNull);
      expect(workerParts(whisperBase).keys, ['encoder', 'decoder']);
    });

    test('Canary is told the app\'s language when it is one of its own, else English', () {
      expect(sttLanguage(canary, 'de-AT'), 'de');
      expect(sttLanguage(canary, 'ja'), 'en');
      expect(sttHears(canary, 'ru'), (kind: 'given', language: 'ru'));
      for (final m in [parakeetCtc, parakeetTdt, nemotron]) {
        expect(sttLanguage(m, 'de'), isNull, reason: m.id);
      }
    });

    test('what each model hears: English only, or found by itself', () {
      expect(sttHears(parakeetCtc, 'de').kind, 'english');
      expect(sttHears(parakeetTdt, 'de').kind, 'auto');
      expect(sttHears(nemotron, 'de').kind, 'auto');
      expect(sttHears(whisperBase, 'de'), (kind: 'given', language: 'de'));
    });

    test('the bounds are the app\'s', () {
      Duration b(DeviceSpeechModel m) => transcribeBound(m, 10);
      expect(b(parakeetCtc), const Duration(milliseconds: 90000 + 100000));
      expect(b(parakeetTdt), const Duration(milliseconds: 90000 + 100000));
      expect(b(canary), const Duration(milliseconds: 120000 + 150000));
      expect(b(nemotron), const Duration(milliseconds: 120000 + 120000));
      expect(b(whisperBase), const Duration(milliseconds: 60000 + 30000));
    });

    test('guard: every offered model links its licence\'s own text', () {
      for (final DeviceModel m in [...deviceEmbeddingModels, ...deviceSpeechModels]) {
        expect(licenceTexts[m.license], isNotNull, reason: '${m.id}: ${m.license}');
        expect(m.licenseTextUrl, startsWith('https://'), reason: m.id);
      }
      expect({for (final m in nvidia) m.license}, {'CC-BY-4.0', 'OpenMDW-1.1'});
      expect(nemotron.license, 'OpenMDW-1.1');
    });

    test('an int64 output (lengths, a voice model\'s durations) reads as floats too, exactly', () {
      final t = SttTensor('int64', const [3], Int32List.fromList([0, 7, -2]));
      expect(t.ints, [0, 7, -2]);
      expect(t.floats, [0.0, 7.0, -2.0]);
      expect(SttTensor('float32', const [1], Float32List.fromList([0.5])).floats, [0.5]);
    });

    test('a model\'s languages are listed as the app lists them (Intl.ListFormat)', () {
      expect(listOf(['English']), 'English');
      expect(listOf(['English', 'German']), 'English and German');
      expect(listOf(['English', 'German', 'French']), 'English, German, and French');
      expect(odLanguagesOf(nemotron), startsWith('Languages: English, Spanish, German, '));
      expect(odLanguagesOf(nemotron), endsWith(', Maltese, and Slovenian'));
      expect(odLanguagesOf(parakeetCtc), 'English only');
    });

    test('each NVIDIA model\'s loop is the one its arch names', () {
      final texts = {
        'preprocessor_config.json': utf8.encode('{}'),
        'tokenizer.json': utf8.encode('{"model": {"vocab": {}}}'),
        'vocab.txt': utf8.encode('<|endoftext|> 0\n<blank> 1\n'),
      };
      final s = FakeSessions((_, _) => {});
      for (final m in [parakeetCtc, canary, nemotron]) {
        expect(
          transcriberOf(m, s, {for (final p in m.texts) p: Uint8List.fromList(texts[p]!)}),
          isNotNull,
          reason: m.id,
        );
      }
      // TDT's vocabulary needs its <blk>.
      expect(
        () => transcriberOf(parakeetTdt, s, {'vocab.txt': Uint8List.fromList(texts['vocab.txt']!)}),
        throwsArgumentError,
      );
      // A small file missing is refused by its name, never read as empty.
      for (final m in [parakeetCtc, parakeetTdt, canary, nemotron]) {
        for (final gone in m.texts) {
          expect(
            () => transcriberOf(m, s, {
              for (final p in m.texts)
                if (p != gone) p: Uint8List.fromList(texts[p]!),
            }),
            throwsA(isArgumentError.having((e) => e.message, 'message', 'no $gone')),
            reason: '${m.id} without $gone',
          );
        }
      }
    });
  });
}
