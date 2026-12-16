// Tagged tokens → Kokoro's phonemes: misaki's G2P class (`misaki/en.py`; Apache-2.0, © hexgrad) as
// misaki-js 0.2.0 ports it (`g2p.js`, Apache-2.0), ported on to Dart line for line - the same
// rules: the words from the lexicon (`lexicon.dart`), the ones it does not know from the neural
// fallback (`bart.dart`). Output as Kokoro's `KPipeline.en_tokenize`: the tokens' phonemes joined
// by spaces.

import 'lexicon.dart';
import 'tokens.dart' show stableSort;

final _subtokenRe = RegExp(
  r"^['‘’]+|\p{Lu}(?=\p{Lu}\p{Ll})|(?:^-)?(?:\d?[,.]?\d)+|[-_]+|['‘’]{2,}|\p{L}*?(?:['‘’]\p{L})*?\p{Ll}(?=\p{Lu})|\p{L}+(?:['‘’]\p{L})*|[^-_\p{L}'‘’\d]|['‘’]+$",
  unicode: true,
);
final _junks = "',-._‘’/".split('').toSet();
final _puncts = ';:,.!?—…"“”'.split('').toSet();
final _nonQuotePuncts = _puncts.where((p) => !'"“”'.contains(p)).toSet();
const _punctTags = {'.', ',', '-LRB-', '-RRB-', '``', '""', "''", ':', r'$', '#', 'NFP'};
const _punctTagPhonemes = {'-LRB-': '(', '-RRB-': ')', '``': '“', '""': '”', "''": '”'};
final _diphthongs = 'AIOQWYʤʧ'.split('').toSet();
final _space = RegExp(r'\s');
final _lowerAz = RegExp('[a-z]');

List<String> _chars(String s) => [for (final r in s.runes) String.fromCharCode(r)];

int _stressWeight(String? ps) => ps == null || ps.isEmpty
    ? 0
    : _chars(ps).fold(0, (a, c) => a + (_diphthongs.contains(c) ? 2 : 1));

class _Tok {
  _Tok({
    this.text = '',
    this.tag,
    this.whitespace = '',
    this.phonemes,
    this.isHead = true,
    this.stress,
    this.currency,
    this.prespace = false,
  });
  String text;
  String? tag;
  String whitespace;
  String? phonemes;
  int? rating;
  bool isHead;
  String? alias;
  double? stress;
  String? currency;
  bool prespace;
}

_Tok _merge(List<_Tok> tokens, [String? unk]) {
  final stress = {
    for (final t in tokens)
      if (t.stress != null) t.stress!,
  };
  final currency = [
    for (final t in tokens)
      if (t.currency != null) t.currency!,
  ]..sort();
  String? phonemes;
  if (unk != null) {
    final b = StringBuffer();
    for (final tk in tokens) {
      final now = b.toString();
      if (tk.prespace &&
          now.isNotEmpty &&
          !_space.hasMatch(now[now.length - 1]) &&
          (tk.phonemes?.isNotEmpty ?? false)) {
        b.write(' ');
      }
      b.write(tk.phonemes ?? unk);
    }
    phonemes = b.toString();
  }
  int weight(_Tok t) => _chars(t.text).fold(0, (a, c) => a + (c == c.toLowerCase() ? 1 : 2));
  var tagged = tokens.first;
  for (final t in tokens) {
    if (weight(t) > weight(tagged)) tagged = t;
  }
  return _Tok(
    text:
        tokens.sublist(0, tokens.length - 1).map((t) => t.text + t.whitespace).join() +
        tokens.last.text,
    tag: tagged.tag,
    whitespace: tokens.last.whitespace,
    phonemes: phonemes,
    isHead: tokens.first.isHead,
    stress: stress.length == 1 ? stress.first : null,
    currency: currency.isNotEmpty ? currency.last : null,
    prespace: tokens.first.prespace,
  );
}

List<Object> _retokenize(List<_Tok> tokens) {
  final words = <Object>[];
  String? currency;
  for (var i = 0; i < tokens.length; i++) {
    final tok = tokens[i];
    final tks = tok.alias == null && tok.phonemes == null
        ? [
            for (final m in _subtokenRe.allMatches(tok.text))
              _Tok(text: m[0]!, tag: tok.tag, stress: tok.stress),
          ]
        : [tok];
    if (tks.isEmpty) continue;
    tks.last.whitespace = tok.whitespace;
    for (var j = 0; j < tks.length; j++) {
      final tk = tks[j];
      if (tk.alias != null || tk.phonemes != null) {
        // already resolved
      } else if (tk.tag == r'$' && currencies.containsKey(tk.text)) {
        currency = tk.text;
        tk.phonemes = '';
        tk.rating = 4;
      } else if (tk.tag == ':' && (tk.text == '-' || tk.text == '–')) {
        tk.phonemes = '—';
        tk.rating = 3;
      } else if (_punctTags.contains(tk.tag) &&
          !_chars(tk.text).every((c) => _lowerAz.hasMatch(c.toLowerCase()))) {
        tk.phonemes = _punctTagPhonemes[tk.tag] ?? _chars(tk.text).where(_puncts.contains).join();
        tk.rating = 4;
      } else if (currency != null) {
        if (tk.tag != 'CD') {
          currency = null;
        } else if (j + 1 == tks.length && (i + 1 == tokens.length || tokens[i + 1].tag != 'CD')) {
          tk.currency = currency;
        }
      } else if (j > 0 && j < tks.length - 1 && tk.text == '2') {
        final before = tks[j - 1].text;
        final after = tks[j + 1].text;
        final pair =
            (before.isEmpty ? '' : before.substring(before.length - 1)) +
            (after.isEmpty ? 'undefined' : after[0]);
        if (isAlpha(pair)) tk.alias = 'to';
      }
      final last = words.isEmpty ? null : words.last;
      if (tk.alias != null || tk.phonemes != null) {
        words.add(tk);
      } else if (last is List<_Tok> && last.last.whitespace.isEmpty) {
        tk.isHead = false;
        last.add(tk);
      } else {
        words.add(tk.whitespace.isNotEmpty ? tk : <_Tok>[tk]);
      }
    }
  }
  return [for (final w in words) w is List<_Tok> && w.length == 1 ? w.first : w];
}

G2pContext _context(G2pContext ctx, String? ps, _Tok tk) {
  var vowel = ctx.futureVowel;
  if (ps != null && ps.isNotEmpty) {
    for (final c in _chars(ps)) {
      if (vowels.contains(c) || consonants.contains(c) || _nonQuotePuncts.contains(c)) {
        vowel = _nonQuotePuncts.contains(c) ? null : vowels.contains(c);
        break;
      }
    }
  }
  final futureTo =
      tk.text == 'to' || tk.text == 'To' || (tk.text == 'TO' && (tk.tag == 'TO' || tk.tag == 'IN'));
  return G2pContext(futureVowel: vowel, futureTo: futureTo);
}

void _resolve(List<_Tok> tokens) {
  final text =
      tokens.sublist(0, tokens.length - 1).map((t) => t.text + t.whitespace).join() +
      tokens.last.text;
  final classes = {
    for (final c in _chars(text))
      if (!_junks.contains(c))
        isAlpha(c)
            ? 0
            : isDigits(c)
            ? 1
            : 2,
  };
  final prespace = text.contains(' ') || text.contains('/') || classes.length > 1;
  for (var i = 0; i < tokens.length; i++) {
    final tk = tokens[i];
    if (tk.phonemes == null) {
      if (i == tokens.length - 1 && _nonQuotePuncts.contains(tk.text)) {
        tk.phonemes = tk.text;
        tk.rating = 3;
      } else if (_chars(tk.text).every(_junks.contains)) {
        tk.phonemes = '';
        tk.rating = 3;
      }
    } else if (i > 0) {
      tk.prespace = prespace;
    }
  }
  if (prespace) return;
  var idx = [
    for (var i = 0; i < tokens.length; i++)
      if (tokens[i].phonemes?.isNotEmpty ?? false)
        (tokens[i].phonemes!.contains(primary) ? 1 : 0, _stressWeight(tokens[i].phonemes), i),
  ];
  if (idx.length == 2 && tokens[idx[0].$3].text.length == 1) {
    final i = idx[1].$3;
    tokens[i].phonemes = applyStress(tokens[i].phonemes!, -0.5);
    return;
  }
  if (idx.length < 2 || idx.fold(0, (a, x) => a + x.$1) <= (idx.length + 1) ~/ 2) return;
  stableSort(idx, (a, b) {
    if (a.$1 != b.$1) return a.$1 - b.$1;
    if (a.$2 != b.$2) return a.$2 - b.$2;
    return a.$3 - b.$3;
  });
  idx = idx.sublist(0, idx.length ~/ 2);
  for (final (_, _, i) in idx) {
    tokens[i].phonemes = applyStress(tokens[i].phonemes!, -0.5);
  }
}

/// A word the lexicon does not know → its phonemes (the neural fallback).
typedef G2pFallback = String Function(String word);

/// A tagged token: its text, its part of speech and the whitespace after it.
typedef TaggedToken = ({String text, String tag, String whitespace});

/// misaki's G2P over [lexicon], [fallback] for the words it does not know.
class MisakiG2p {
  MisakiG2p({required this.lexicon, this.fallback, this.unk = ''});
  final Lexicon lexicon;
  final G2pFallback? fallback;
  final String unk;

  (String?, int?) _lex(_Tok tk, G2pContext ctx) => lexicon.call(
    LexToken(
      text: tk.text,
      alias: tk.alias,
      tag: tk.tag,
      currency: tk.currency,
      stress: tk.stress,
      isHead: tk.isHead,
    ),
    ctx,
  );

  static void _set(_Tok tk, (String?, int?) said) {
    tk.phonemes = said.$1;
    tk.rating = said.$2;
  }

  (String?, int?) _fb(_Tok tk) => fallback != null ? (fallback!(tk.text), 1) : (null, null);

  /// The phonemes of [tagged].
  String call(List<TaggedToken> tagged) {
    final words = _retokenize([
      for (final t in tagged) _Tok(text: t.text, tag: t.tag, whitespace: t.whitespace),
    ]);
    var ctx = const G2pContext();
    for (var i = words.length - 1; i >= 0; i--) {
      final w = words[i];
      if (w is _Tok) {
        if (w.phonemes == null) _set(w, _lex(w, ctx));
        if (w.phonemes == null && fallback != null) _set(w, _fb(w));
        ctx = _context(ctx, w.phonemes, w);
        continue;
      }
      w as List<_Tok>;
      var left = 0;
      var right = w.length;
      var shouldFallback = false;
      while (left < right) {
        final part = w.sublist(left, right);
        final tk = part.any((t) => t.alias != null || t.phonemes != null) ? null : _merge(part);
        final (ps, rating) = tk == null ? (null, null) : _lex(tk, ctx);
        if (ps != null) {
          w[left].phonemes = ps;
          w[left].rating = rating;
          for (final x in w.sublist(left + 1, right)) {
            x.phonemes = '';
          }
          ctx = _context(ctx, ps, tk!);
          right = left;
          left = 0;
        } else if (left + 1 < right) {
          left += 1;
        } else {
          right -= 1;
          final t = w[right];
          if (t.phonemes == null) {
            if (_chars(t.text).every(_junks.contains)) {
              t.phonemes = '';
              t.rating = 3;
            } else if (fallback != null) {
              shouldFallback = true;
              break;
            }
          }
          left = 0;
        }
      }
      if (shouldFallback) {
        _set(w[0], _fb(_merge(w)));
        for (final x in w.sublist(1)) {
          x.phonemes = '';
        }
      } else {
        _resolve(w);
      }
    }
    final tokens = [for (final w in words) w is List<_Tok> ? _merge(w, unk) : w as _Tok];
    for (final tk in tokens) {
      if (tk.phonemes?.isNotEmpty ?? false) {
        tk.phonemes = tk.phonemes!.replaceAll('ɾ', 'T').replaceAll('ʔ', 't');
      }
    }
    return tokens
        .map((t) => (t.phonemes ?? unk) + (t.whitespace.isNotEmpty ? ' ' : ''))
        .join()
        .trim();
  }
}
