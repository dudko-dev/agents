// The voice models' loops (`lib/tts/sayers.dart`) on a fake runtime: what each feeds its parts,
// which style row it picks, what it keeps between runs and how it stops - the app's adapters'
// rules (`apps/app/src/device-models/{tts,kitten,phonon}.ts`) - and the text's pieces and the WAV
// as the app cuts and writes them.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_demo/speech/asr.dart';
import 'package:dudko_agent_demo/speech/wav.dart';
import 'package:dudko_agent_demo/tts/phonon_tokenizer.dart';
import 'package:dudko_agent_demo/tts/sayers.dart';
import 'package:dudko_agent_demo/tts/supertonic.dart';
import 'package:dudko_agent_demo/tts/tts_catalog.dart';
import 'package:flutter_test/flutter_test.dart';

typedef Call = ({
  String part,
  Map<String, SttFeed> feeds,
  List<String> fetch,
  Map<String, String> keep,
});

class FakeSessions implements SttSessions {
  FakeSessions(this.answer);
  final Map<String, SttTensor> Function(Call call, int n) answer;
  final calls = <Call>[];
  final kept = <String>{};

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
    final c = (part: part, feeds: feeds, fetch: fetch, keep: keep);
    calls.add(c);
    kept.addAll(keep.values);
    return answer(c, calls.length - 1);
  }

  @override
  Future<void> clear() async => kept.clear();
}

SttTensor tensorOf(Call c, String name) => (c.feeds[name]! as FeedTensor).tensor;
SttTensor floats(List<double> v) => SttTensor('float32', [v.length], Float32List.fromList(v));

Uint8List npz(Map<String, Float32List> packs, {String descr = '<f4', int rows = 510}) {
  final out = BytesBuilder();
  packs.forEach((name, data) {
    var header = "{'descr': '$descr', 'fortran_order': False, 'shape': ($rows, 256), }";
    while ((10 + header.length + 1) % 64 != 0) {
      header += ' ';
    }
    header += '\n';
    final npy = BytesBuilder()
      ..add([0x93, ...'NUMPY'.codeUnits, 1, 0])
      ..add([header.length & 0xff, header.length >> 8])
      ..add(header.codeUnits)
      ..add(data.buffer.asUint8List());
    final body = npy.toBytes();
    final file = utf8.encode('$name.npy');
    final h = ByteData(30)
      ..setUint32(0, 0x04034b50, Endian.little)
      ..setUint16(8, 0, Endian.little)
      ..setUint32(18, body.length, Endian.little)
      ..setUint32(22, body.length, Endian.little)
      ..setUint16(26, file.length, Endian.little);
    out
      ..add(h.buffer.asUint8List())
      ..add(file)
      ..add(body);
  });
  return out.toBytes();
}

void main() {
  group('Kokoro', () {
    final tokens = KokoroTokens.fromBytes(
      utf8.encode(
        jsonEncode({
          'normalizer': {
            'type': 'Replace',
            'pattern': {'Regex': '[^abc ]'},
            'content': '',
          },
          'model': {
            'vocab': {'\$': 0, 'a': 1, 'b': 2, 'c': 3, ' ': 4},
          },
        }),
      ),
    );

    test('ids with `\$` at both ends, others dropped, at most 512', () {
      expect(tokens.encode('ab xc'), [0, 1, 2, 4, 3, 0]);
      final long = tokens.encode('a' * 600);
      expect(long, hasLength(512));
      expect(long.first, 0);
      expect(long.last, 1);
    });

    test('the voice\'s row for the tokens it reads, its phonemes by the voice\'s accent', () async {
      final voice = Float32List(4 * 256);
      for (var i = 0; i < voice.length; i++) {
        voice[i] = (i ~/ 256).toDouble();
      }
      final accents = <String>[];
      final fake = FakeSessions(
        (c, _) => {
          'waveform': floats([0.1, 0.2]),
        },
      );
      final sayer = KokoroSayer(
        fake,
        tokens,
        voiceFile: (_) async => voice,
        phonemes: (accent) async {
          accents.add(accent);
          return (String text) => text;
        },
      );
      final said = await sayer.say('abc', 'bf_emma');
      expect(said.rate, 24000);
      expect(said.audio, [closeTo(0.1, 1e-6), closeTo(0.2, 1e-6)]);
      expect(accents, ['gb']);
      final c = fake.calls.single;
      expect(c.part, 'model');
      expect(tensorOf(c, 'input_ids').shape, [1, 5]);
      expect(tensorOf(c, 'input_ids').type, 'int64');
      // 3 tokens without the two `$`: row 3.
      expect(tensorOf(c, 'style').shape, [1, 256]);
      expect(tensorOf(c, 'style').floats.toSet(), {3.0});
      expect(tensorOf(c, 'speed').floats, [1.0]);
      // More tokens than rows: the last row.
      await sayer.say('abcabc', 'af_heart');
      expect(tensorOf(fake.calls.last, 'style').floats.toSet(), {3.0});
      expect(accents, ['gb', 'us']);
      await expectLater(sayer.say('a', 'zz_none'), throwsArgumentError);
    });

    test('kokoroStyle clamps to its rows', () {
      final v = Float32List.fromList(List.generate(512, (i) => i < 256 ? 0 : 1));
      expect(kokoroStyle(v, -3).toSet(), {0.0});
      expect(kokoroStyle(v, 9).toSet(), {1.0});
    });
  });

  group('Kitten', () {
    test('its voice packs: only uncompressed float32 (510, 256) arrays', () {
      final a = Float32List(510 * 256)..[256] = 0.5;
      final packs = readVoicePacks(npz({'eleanor': a, 'otis': Float32List(510 * 256)}));
      expect(packs.keys, ['eleanor', 'otis']);
      expect(packs['eleanor']![256], 0.5);
      expect(() => readVoicePacks(npz({'x': a}, descr: '<f8')), throwsFormatException);
      expect(
        () => readVoicePacks(npz({'x': Float32List(10 * 256)}, rows: 10)),
        throwsFormatException,
      );
      expect(() => readVoicePacks(Uint8List(40)), throwsFormatException);
    });

    test('the row `tokens - 1`, clamped', () {
      final pack = Float32List.fromList(List.generate(510 * 256, (i) => (i ~/ 256).toDouble()));
      expect(kittenStyleOf(pack, 5).toSet(), {4.0});
      expect(kittenStyleOf(pack, 0).toSet(), {0.0});
      expect(kittenStyleOf(pack, 9999).toSet(), {509.0});
    });

    test('the trim: clipped, the end token\'s frames cut, 5 ms fades', () {
      final wave = Float32List.fromList(List.filled(2000, 2.0));
      // 20 frames of 100 samples; the last token's 3 frames less one cut.
      final out = kittenTrim(wave, [10, 7, 3]);
      expect(out, hasLength(1800));
      expect(out[0], 0);
      expect(out[out.length - 1], 0);
      expect(out[900], 1.0);
      expect(out[119], closeTo(1.0, 1e-6));
      expect(out[60], closeTo(60 / 119, 1e-6));
      // Nothing cut when the cut would leave less than a frame.
      expect(kittenTrim(Float32List(150), [0, 3]), hasLength(150));
    });

    test('American phonemes, cut at 350; a piece with nothing to read is silence', () async {
      final fake = FakeSessions(
        (c, _) => {
          'waveform': floats(List.filled(800, 0.5)),
          'durations': floats([2, 2, 2, 2]),
        },
      );
      final accents = <String>[];
      final sayer = KittenSayer(
        fake,
        {'a': 5},
        {'eleanor': Float32List(510 * 256)},
        phonemes: (accent) async {
          accents.add(accent);
          return (String text) => text;
        },
      );
      final said = await sayer.say('a' * 400, 'eleanor');
      expect(accents, ['us']);
      expect(tensorOf(fake.calls.single, 'input_ids').shape, [1, 353]);
      expect(said.audio, hasLength(800 - 100));
      expect((await sayer.say('???', 'eleanor')).audio, isEmpty);
      expect(fake.calls, hasLength(1));
      await expectLater(sayer.say('a', 'nobody'), throwsArgumentError);
    });
  });

  group('Phonon', () {
    final tokenizer = PhononTokenizer.fromJson({
      'normalizer': null,
      'pre_tokenizer': {'type': 'Metaspace', 'replacement': '▁'},
      'model': {
        'type': 'Unigram',
        'unk_id': 0,
        'vocab': [
          ['<unk>', 0],
          ['▁hi', -1],
          ['▁there', -1],
          ['.', -1],
          ['▁', -2],
          ['h', -3],
          ['i', -3],
        ],
      },
    });

    test('text, sentences, chunks and frames as the app makes them', () {
      expect(phononText('  hello   world '), 'Hello world.');
      expect(phononText('ok?'), 'Ok?');
      expect(phononSentences('One. Two!  Three… four'), ['One.', 'Two!', 'Three…', 'four']);
      final ids = List.generate(120, (i) => i);
      final chunks = phononChunks(ids, (id) => id % 10 == 0);
      expect(chunks.map((c) => c.length), [50, 50, 20]);
      expect(phononChunks(ids, (id) => id == 45).map((c) => c.length), [45, 50, 25]);
      expect(phononMaxFrames(6), 50);
    });

    test(
      'the voice prompted once, frames until its end, the decoder from an empty state',
      () async {
        var frames = 0;
        final fake = FakeSessions((c, n) {
          if (c.part == 'mimi') {
            final f = tensorOf(c, 'latent').shape[1];
            return {'audio': floats(List.filled(f * 1920, 0.1))};
          }
          final latent = tensorOf(c, 'latent');
          if (latent.shape[1] == 0) return {};
          frames++;
          // The end-of-speech logit passes 4 on the 3rd frame of each chunk.
          return {
            'latent_out': floats(List.filled(32, frames.toDouble())),
            'eos_logit': floats([frames % 100 == 3 ? 5.0 : 0.0]),
          };
        });
        final voice = Float32List(512 * 2);
        var reads = 0;
        final sayer = PhononSayer(
          fake,
          tokenizer,
          voiceFile: (_) async {
            reads++;
            return voice;
          },
          random: () => 0.5,
        );
        final said = await sayer.say('hi there', 'Zoey');
        // Prompt, text, frames 1..3 then 3 more (four words or fewer), the decoder.
        expect(fake.calls.map((c) => c.part), [...List.filled(8, 'flow'), 'mimi']);
        final prompt = fake.calls[0];
        expect(tensorOf(prompt, 'voice_latents').shape, [1, 512, 2]);
        expect(tensorOf(prompt, 'past_key_values.0.key').shape, [1, 8, 0, 64]);
        expect(prompt.keep['present.5.value'], 'prompt.5.value');
        final text = fake.calls[1];
        expect(tensorOf(text, 'text_ids').shape, [1, tokenizer.encode('Hi there.').length]);
        expect((text.feeds['past_key_values.0.key']! as FeedKept).name, 'prompt.0.key');
        final first = fake.calls[2];
        expect(tensorOf(first, 'latent').floats.every((v) => v.isNaN), isTrue);
        // Box-Muller of 0.5 and 0.5, of variance 0.3.
        expect(tensorOf(first, 'noise').floats.first, closeTo(-0.644888, 1e-5));
        expect((first.feeds['past_key_values.0.key']! as FeedKept).name, 'state.0.key');
        expect(tensorOf(fake.calls[3], 'latent').floats.first, 1.0);
        expect(tensorOf(first, 'num_speakers').type, 'int64');
        expect(tensorOf(first, 'num_speakers').data, [1]);
        final mimi = fake.calls.last;
        expect(tensorOf(mimi, 'latent').shape, [1, 6, 32]);
        expect(tensorOf(mimi, 'past_conv.upsample').shape, [1, 512, 16]);
        expect(tensorOf(mimi, 'past_key_values.1.value').shape, [1, 8, 0, 64]);
        expect(said.audio, hasLength(6 * 1920));
        // The same voice again: no new prompt.
        await sayer.say('hi', 'Zoey');
        expect(
          fake.calls.where((c) => c.keep.values.any((k) => k.startsWith('prompt'))),
          hasLength(1),
        );
        expect(reads, 1);
        await sayer.say('hi', 'Maeve');
        expect(reads, 2);
        await expectLater(
          PhononSayer(fake, tokenizer, voiceFile: (_) async => Float32List(3)).say('hi', 'Zoey'),
          throwsArgumentError,
        );
      },
    );
  });

  test('pieces as the app cuts them', () {
    expect(textPiecesOf('  short  ', 300), ['short']);
    final s = '${'a' * 150}. ${'b' * 200}';
    expect(textPiecesOf(s, 300), ['${'a' * 150}.', 'b' * 200]);
    expect(textPiecesOf('x' * 650, 300).map((p) => p.length), [300, 300, 50]);
    expect(textPiecesOf('${'w ' * 60}${'y' * 290}', 300).first, ('w ' * 60).trim());
  });

  test('the WAV as the app writes it: 16-bit mono, clamped, not-finite as silence', () {
    final wav = encodeWav([
      Float32List.fromList([0, 1, -1]),
      Float32List.fromList([2, double.nan, 0.5]),
    ], 24000);
    final d = ByteData.sublistView(wav);
    expect(String.fromCharCodes(wav.sublist(0, 4)), 'RIFF');
    expect(d.getUint32(24, Endian.little), 24000);
    expect(d.getUint32(40, Endian.little), 12);
    expect(
      [for (var i = 0; i < 6; i++) d.getInt16(44 + i * 2, Endian.little)],
      [0, 32767, -32767, 32767, 0, 16384],
    );
    expect(decodeWav(wav), hasLength(4));
  });

  test('Kokoro, Kitten and Phonon read English only, Supertonic its 31; a voice\'s label', () {
    for (final m in [kokoro82m, kittenTts2Mini, phonon31m]) {
      expect(ttsSpeaks(m, 'en-GB'), isTrue);
      expect(ttsSpeaks(m, 'de'), isFalse);
    }
    expect(supertonic3.languages, hasLength(31));
    expect(ttsSpeaks(supertonic3, 'de-AT'), isTrue);
    expect(ttsSpeaks(supertonic3, 'ja'), isTrue);
    expect(ttsSpeaks(supertonic3, 'zh'), isFalse);
    expect(presetVoiceLabel(supertonic3, 'M3'), 'M3');
    expect(presetVoiceLabel(kokoro82m, 'af_heart'), 'Heart · American English');
    expect(presetVoiceLabel(phonon31m, 'Elodie_Rose'), 'Elodie-Rose · British English');
    expect(presetVoiceLabel(kittenTts2Mini, 'otis'), 'Otis · American English');
  });

  group('Supertonic', () {
    final tokenizer = SupertonicTokenizer.fromBytes(
      utf8.encode(
        jsonEncode({
          'normalizer': {
            'type': 'Sequence',
            'normalizers': [
              {'type': 'NFKD'},
              {
                'type': 'Replace',
                'pattern': {'Regex': r'\s+'},
                'content': ' ',
              },
            ],
          },
          'pre_tokenizer': {'type': 'FixedLength', 'length': 1},
          'model': {
            'type': 'WordLevel',
            'unk_token': '?',
            'vocab': {
              '?': 0,
              '<': 1,
              '>': 2,
              '/': 3,
              'e': 4,
              'n': 5,
              'a': 6,
              'h': 7,
              'i': 8,
              ' ': 9,
            },
          },
        }),
      ),
      utf8.encode('{"model_max_length": 20}'),
    );
    final config = SupertonicConfig.fromBytes(
      utf8.encode(
        '{"base_chunk_size": 2, "chunk_compress_factor": 3, "latent_dim": 2, '
        '"sampling_rate": 44100, "style_dim": 4}',
      ),
    );

    test('the text in its tag, tags of its own out; `na` for a language it lacks', () {
      expect(supertonicTag(['en', 'de'], 'de'), 'de');
      expect(supertonicTag(['en', 'de'], 'zh'), 'na');
      expect(supertonicTag(['en', 'de'], null), 'na');
      expect(supertonicText(' hi <FR>there</fr> ', 'en'), '<en>hi  there</en>');
    });

    test('ids: NFKD first, a code unit each, unknown as its token, the first max', () {
      expect(tokenizer.encode('<en>hä  i</en>'), [1, 4, 5, 2, 7, 6, 0, 9, 8, 1, 3, 4, 5, 2]);
      expect(tokenizer.encode('a' * 30), hasLength(20));
    });

    test(
      'the loop: encoder, 5 denoising steps on its own latents, the decoder, cut at the duration',
      () async {
        final s = FakeSessions((c, n) {
          switch (c.part) {
            case 'text_encoder':
              // 0.21 s at speed 1.05 → 0.2 s → 8820 samples → 1470 columns of 6.
              return {
                'durations': floats([0.21]),
              };
            case 'voice_decoder':
              return {
                'waveform': SttTensor('float32', [
                  1,
                  9000,
                ], Float32List(9000)..fillRange(0, 9000, 0.5)),
              };
            default:
              return {};
          }
        });
        var draws = 0;
        final sayer = SupertonicSayer(
          s,
          tokenizer,
          config,
          voiceFile: (v) async => Float32List.fromList([1, 2, 3, 4, 5, 6, 7, 8]),
          languages: const ['en'],
          random: () => (draws++ % 7 + 1) / 8,
        );
        final said = await sayer.say('hi', 'F1', language: 'en');
        expect(said.rate, 44100);
        expect(said.audio, hasLength(8820));
        expect(s.calls.map((c) => c.part), [
          'text_encoder',
          ...List.filled(5, 'latent_denoiser'),
          'voice_decoder',
        ]);
        final enc = s.calls.first;
        expect(tensorOf(enc, 'input_ids').shape, [1, 11]);
        expect(tensorOf(enc, 'input_ids').type, 'int64');
        expect((tensorOf(enc, 'attention_mask').data as Int32List).every((x) => x == 1), isTrue);
        expect(tensorOf(enc, 'style').shape, [1, 2, 4]);
        expect(enc.keep, {'last_hidden_state': 'encoder'});
        final steps = s.calls.sublist(1, 6);
        final noise = tensorOf(steps.first, 'noisy_latents');
        expect(noise.shape, [1, 6, 1470]);
        expect(draws, 6 * 1470, reason: 'a uniform draw per value, two per pair');
        for (var i = 0; i < 5; i++) {
          final c = steps[i];
          expect(tensorOf(c, 'timestep').floats, [i.toDouble()]);
          expect(tensorOf(c, 'num_inference_steps').floats, [5.0]);
          expect(tensorOf(c, 'latent_mask').shape, [1, 1470]);
          expect((c.feeds['encoder_outputs']! as FeedKept).name, 'encoder');
          if (i > 0) expect((c.feeds['noisy_latents']! as FeedKept).name, 'latents${(i - 1) % 2}');
        }
        expect((s.calls.last.feeds['latents']! as FeedKept).name, 'latents0');
        expect(s.kept, isEmpty, reason: 'everything let go after the piece');
      },
    );

    test('a voice file that is not rows of its style is refused, and nothing is kept', () async {
      final s = FakeSessions((c, n) => {});
      final sayer = SupertonicSayer(
        s,
        tokenizer,
        config,
        voiceFile: (v) async => Float32List(6),
        languages: const ['en'],
      );
      await expectLater(sayer.say('hi', 'F1'), throwsArgumentError);
      expect(s.calls, isEmpty);
    });
  });
}
