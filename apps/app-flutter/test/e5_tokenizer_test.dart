// The on-device embedding model's text side, held to the APP's own outputs (`tool/gen_e5.mjs`):
// NFKC against Node's, the tokenizer against transformers.js on the same texts (with every
// vocabulary piece those texts can reach), and the shaping around the model - the window split,
// padding, mean pooling, unit length - as the app's.

import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/nfkc.dart';
import 'package:dudko_agent_app/search/device/nfkc.g.dart';
import 'package:dudko_agent_app/search/device/tokenizer.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, Object?> _fixture(String name) =>
    jsonDecode(File('test/fixtures/$name').readAsStringSync()) as Map<String, Object?>;

E5Tokenizer _tokenizer() {
  final f = _fixture('e5_tokenizer.json');
  return E5Tokenizer(
    pieces: {
      for (final row in f['vocab'] as List)
        (row as List)[0] as String: (id: row[2] as int, score: (row[1] as num).toDouble()),
    },
    minScore: (f['minScore'] as num).toDouble(),
  );
}

void main() {
  group('NFKC', () {
    final f = _fixture('nfkc_cases.json');
    test('the tables are of the Unicode the cases were written with', () {
      expect(f['unicode'], nfkcUnicodeVersion);
    });
    test('every case as Node normalises it', () {
      final cases = f['cases'] as List;
      expect(cases.length, greaterThan(600));
      var wrong = 0;
      for (final c in cases) {
        final [input as String, want as String] = c as List;
        if (nfkc(input) != want) wrong++;
      }
      expect(wrong, 0);
    });
    test('plain text is returned as it is', () {
      const s = 'plain ASCII, 123';
      expect(identical(nfkc(s), s), isTrue);
    });
    test('compatibility forms, marks out of order, Hangul', () {
      expect(nfkc('ﬁ①Ａ'), 'fi1A');
      expect(nfkc('ậ'), 'ậ');
      expect(nfkc('ậ'), 'ậ');
      expect(nfkc('각'), '각');
      expect(nfkc('Å'), 'Å');
    });
  });

  group('tokenizer', () {
    final f = _fixture('e5_tokenizer.json');
    final tok = _tokenizer();
    test('the app pins the revision the fixtures were made at', () {
      expect(f['revision'], e5Small.revision);
    });
    for (final c in f['cases'] as List) {
      final [text as String, ids as List] = c as List;
      final name = text.length > 40 ? '${text.substring(0, 40)}…' : text;
      test('ids as the app\'s: ${jsonEncode(name)}', () {
        expect(tok.encode(text), ids.cast<int>());
      });
    }
    test('cut at 512 ids, the tail (with </s>) gone', () {
      final long = (f['cases'] as List).map((c) => (c as List)[1] as List).where((ids) {
        return ids.length == e5MaxIds;
      });
      expect(long, isNotEmpty);
      for (final ids in long) {
        expect(ids.last, isNot(2));
      }
    });
    test('special tokens in the text are their own ids', () {
      final ids = tok.encode('<mask>');
      expect(ids, [0, 250001, 2]);
    });
    test('from tokenizer.json: a vocabulary of another shape is refused', () {
      expect(
        () => E5Tokenizer.fromJson({
          'model': {'type': 'BPE'},
        }),
        throwsFormatException,
      );
      expect(
        () => E5Tokenizer.fromJson({
          'model': {
            'type': 'Unigram',
            'unk_id': 3,
            'vocab': [
              ['a'],
            ],
          },
        }),
        throwsFormatException,
      );
    });
    test('from tokenizer.json: ids by place, the lowest score known', () {
      final t = E5Tokenizer.fromJson({
        'model': {
          'type': 'Unigram',
          'unk_id': 3,
          'vocab': [
            ['<s>', 0.0],
            ['<pad>', 0.0],
            ['</s>', 0.0],
            ['<unk>', 0.0],
            ['▁', -2.0],
            ['▁ab', -1.0],
            ['a', -3.0],
            ['b', -3.0],
          ],
        },
      });
      expect(t.encode('ab'), [0, 5, 2]);
      expect(t.encode('ba'), [0, 4, 7, 6, 2]);
      // Unknown characters fused into one <unk>.
      expect(t.encode('xyz'), [0, 4, 3, 2]);
    });
  });

  group('around the model, as the app', () {
    test('prefixes', () {
      expect(e5Input('query', 'x'), 'query: x');
      expect(e5Input('document', 'x'), 'passage: x');
    });
    test('a text that fits is one piece; a long one in pieces that are the whole text', () {
      expect(splitForWindow('short'), ['short']);
      final long = List.filled(400, 'word').join(' ');
      final pieces = splitForWindow(long);
      expect(pieces.length, greaterThan(1));
      expect(pieces.join(), long);
      for (final p in pieces) {
        expect(p.length, lessThanOrEqualTo(e5WindowChars));
      }
      // Cut at a space.
      expect(pieces.first.endsWith(' '), isTrue);
      // Chinese is bounded by the token estimate, not the characters.
      final zh = List.filled(900, '中').join();
      expect(splitForWindow(zh).first.length, lessThan(900));
    });
    test('the mean of unit vectors is of unit length', () {
      final v = meanVector([
        [1.0, 0.0],
        [0.0, 1.0],
      ]);
      expect(v[0], closeTo(math.sqrt1_2, 1e-12));
      expect(v[1], closeTo(math.sqrt1_2, 1e-12));
      final one = [0.6, 0.8];
      expect(identical(meanVector([one]), one), isTrue);
    });
    test('padding to the longest, the mask over the ids', () {
      final b = padBatch([
        [0, 5, 2],
        [0, 2],
      ], padId: e5PadId);
      expect(b.rows, 2);
      expect(b.columns, 3);
      expect(b.ids, [0, 5, 2, 0, 2, 1]);
      expect(b.mask, [1, 1, 1, 1, 1, 0]);
    });
    test('mean pooling over the mask, then unit length; another shape refused', () {
      // 2 rows × 2 columns × 2 dims; the second row's second column is padding.
      final hidden = Float32List.fromList([1, 0, 3, 0, 0, 2, 9, 9]);
      final mask = Int32List.fromList([1, 1, 1, 0]);
      final out = meanPool(hidden, mask, rows: 2, columns: 2, dims: 2);
      expect(out[0], [1.0, 0.0]);
      expect(out[1], [0.0, 1.0]);
      expect(() => meanPool(hidden, mask, rows: 2, columns: 2, dims: 3), throwsArgumentError);
      // More numbers than the shape (no index out of range to give it away): refused too.
      expect(
        () => meanPool(hidden, Int32List.fromList([1, 1]), rows: 1, columns: 2, dims: 2),
        throwsArgumentError,
      );
    });
    test('the vectors are e5-small\'s 384', () {
      final f = _fixture('e5_vectors.json');
      for (final v in f['vectors'] as List) {
        expect((v as List).length, e5Small.dimensions);
      }
      expect(e5Small.dimensions, 384);
    });
    test('the key and the size as the app writes them', () {
      expect(
        deviceEmbeddingKey(e5Small),
        'device|multilingual-e5-small@761b726dd34fb83930e26aab4e9ac3899aa1fa78|384',
      );
      expect(e5Small.bytes, 135392016);
      expect(formatModelSize(e5Small.bytes), '129.1 MB');
      expect(formatModelSize(658), '658 bytes');
      expect(formatModelSize(17082730), '16.3 MB');
    });
    test('the float16 weights: their own key, their size, the app\'s vectors within 0.995', () {
      expect(
        deviceEmbeddingKey(e5SmallFp16),
        'device|multilingual-e5-small@761b726dd34fb83930e26aab4e9ac3899aa1fa78+fp16|384',
      );
      expect(e5SmallFp16.bytes, 252420563);
      expect(formatModelSize(e5SmallFp16.bytes), '240.7 MB');
      final q8 = _fixture('e5_vectors.json');
      final fp16 = _fixture('e5_vectors_fp16.json');
      expect(fp16['texts'], q8['texts']);
      final want = (q8['vectors'] as List).cast<List<Object?>>();
      final got = (fp16['vectors'] as List).cast<List<Object?>>();
      for (var i = 0; i < want.length; i++) {
        final a = got[i].cast<num>(), b = want[i].cast<num>();
        expect(a.length, e5SmallFp16.dimensions);
        var dot = 0.0;
        for (var d = 0; d < a.length; d++) {
          dot += a[d] * b[d];
        }
        expect(dot, greaterThan(0.995), reason: '${q8['texts']}');
      }
    });
  });
}
