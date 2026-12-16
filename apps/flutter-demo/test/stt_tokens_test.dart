// The speech models' tokens back to text against the app's runtime (transformers.js,
// `tool/gen_stt.mjs` → test/fixtures/stt_decode.json, each tokenizer.json cut to the cases' ids).

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_demo/speech/stt_tokens.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final fixture =
      jsonDecode(File('test/fixtures/stt_decode.json').readAsStringSync()) as Map<String, Object?>;
  final tokenizers = fixture['tokenizers'] as Map<String, Object?>;
  final whisper = WhisperTokens.fromJson(tokenizers['whisper'] as Map<String, Object?>);
  final moonshine = MoonshineTokens.fromJson(tokenizers['moonshine'] as Map<String, Object?>);

  test('Whisper decodes as the app does: byte-level pieces, specials as text, the clean-up', () {
    for (final c in fixture['whisper'] as List) {
      c as Map;
      expect(whisper.decode((c['ids'] as List).cast<int>()), c['text'], reason: '${c['ids']}');
    }
  });

  test('Whisper\'s windows merge as the app\'s do (`_decode_asr`, no timestamps)', () {
    for (final c in fixture['merges'] as List) {
      c as Map;
      final windows = [
        for (final k in c['chunks'] as List)
          (
            tokens: ((k as Map)['tokens'] as List).cast<int>(),
            stride: [for (final x in k['stride'] as List) (x as num).toDouble()],
          ),
      ];
      expect(whisper.decodeWindows(windows), c['text']);
    }
  });

  test('Whisper\'s special tokens and its first timestamp are found by their text', () {
    expect(whisper.idOf('<|startoftranscript|>'), 50258);
    expect(whisper.idOf('<|endoftext|>'), 50257);
    expect(whisper.timestampBegin, 50364);
    expect(whisper.special, containsAll([50257, 50258, 50259, 50359, 50363]));
    expect(whisper.special, isNot(contains(50364)));
  });

  test('a timestamp a model writes anyway is not a word', () {
    final ids = [50258, 50259, 50359, 50363, 50364, 400, 50400, 50257];
    expect(
      whisper.decodeWindows([
        (tokens: ids, stride: [5.0, 0.0, 0.0]),
      ]),
      whisper.decode([400]),
    );
  });

  test('Moonshine decodes as the app does: ▁ as a space, byte fallback, one space stripped', () {
    for (final c in fixture['moonshine'] as List) {
      c as Map;
      expect(moonshine.decode((c['ids'] as List).cast<int>()), c['text'], reason: '${c['ids']}');
    }
  });

  test('the clean-up joins punctuation and contractions', () {
    expect(
      cleanUpTokenization(" It 's a test , is n't it ? Yes ! I 'm . We 've , they 're"),
      " It's a test, isn't it? Yes! I'm. We've, they're",
    );
  });

  test('the longest common sequence splits the overlap in its middle', () {
    expect(
      longestCommonSequence([
        [1, 2, 3, 4, 5],
        [4, 5, 6, 7],
      ]),
      [1, 2, 3, 4, 5, 6, 7],
    );
    // No overlap of more than one token: the next sequence follows whole.
    expect(
      longestCommonSequence([
        [1, 2, 3],
        [9, 8],
      ]),
      [1, 2, 3, 9, 8],
    );
  });
}
