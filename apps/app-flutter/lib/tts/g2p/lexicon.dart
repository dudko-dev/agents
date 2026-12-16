// misaki's dictionary G2P (hexgrad/misaki 0.9.4, `misaki/en.py`'s Lexicon; Apache-2.0, © hexgrad)
// as misaki-js 0.2.0 ports it (`lexicon.js`, Apache-2.0), ported on to Dart line for line: the gold
// and silver lexicons (`us_gold.json`, … - downloaded from hexgrad/misaki at a pinned commit, the
// same bytes misaki-js ships), parts of speech, -s / -ed / -ing endings, numbers and currencies,
// acronyms, function words by context.

import '../../search/device/nfkc.dart';
import 'text.dart';
import 'tokens.dart' show stableSort;

const primary = 'ˈ';
const secondary = 'ˌ';
const _stresses = {secondary, primary};
final vowels = 'AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ'.split('').toSet();
final consonants = 'bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ'.split('').toSet();
final _usTaus = 'AIOWYiuæɑəɛɪɹʊʌ'.split('').toSet();
const currencies = {
  r'$': ['dollar', 'cent'],
  '£': ['pound', 'pence'],
  '€': ['euro', 'cent'],
};
const _ordinals = ['st', 'nd', 'rd', 'th'];
const _addSymbols = {'.': 'dot', '/': 'slash'};
const _symbols = {'%': 'percent', '&': 'and', '+': 'plus', '@': 'at'};

final _alpha = RegExp(r'^\p{L}+$', unicode: true);
final _digitsRe = RegExp(r'^[0-9]+$');
final _lexiconChars = RegExp(r"^[-'A-Za-z]*$");

bool isLowerText(String s) => s == s.toLowerCase();
bool isAlpha(String s) => _alpha.hasMatch(s);
bool isDigits(String s) => _digitsRe.hasMatch(s);
String _capitalize(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1).toLowerCase();
List<String> _chars(String s) => [for (final r in s.runes) String.fromCharCode(r)];

/// The context of the word after this one (misaki's TokenContext).
class G2pContext {
  const G2pContext({this.futureVowel, this.futureTo = false});
  final bool? futureVowel;
  final bool futureTo;
}

/// A word's phonemes and how sure the lexicon is (4 gold, 3 silver or a rule, 1 the fallback).
typedef Said = (String?, int?);

String applyStress(String ps, double? stress) {
  String restress(String p) {
    final chars = _chars(p);
    final pos = <double>[];
    for (var i = 0; i < chars.length; i++) {
      if (!_stresses.contains(chars[i])) {
        pos.add(i.toDouble());
        continue;
      }
      var j = -1;
      for (var k = i; k < chars.length; k++) {
        if (vowels.contains(chars[k])) {
          j = k;
          break;
        }
      }
      pos.add(j < 0 ? i.toDouble() : j - 0.5);
    }
    final pairs = [for (var i = 0; i < chars.length; i++) (pos[i], chars[i])];
    stableSort(pairs, (a, b) {
      final d = a.$1.compareTo(b.$1);
      return d != 0 ? d : a.$2.compareTo(b.$2);
    });
    return pairs.map((x) => x.$2).join();
  }

  bool hasStress() => _stresses.any(ps.contains);
  bool hasVowel() => _chars(ps).any(vowels.contains);
  if (stress == null) return ps;
  if (stress < -1) return ps.replaceAll(primary, '').replaceAll(secondary, '');
  if (stress == -1 || ((stress == 0 || stress == -0.5) && ps.contains(primary))) {
    return ps.replaceAll(secondary, '').replaceAll(primary, secondary);
  }
  if ((stress == 0 || stress == 0.5 || stress == 1) && !hasStress()) {
    return hasVowel() ? restress(secondary + ps) : ps;
  }
  if (stress >= 1 && !ps.contains(primary) && ps.contains(secondary)) {
    return ps.replaceAll(secondary, primary);
  }
  if (stress > 1 && !hasStress()) return hasVowel() ? restress(primary + ps) : ps;
  return ps;
}

Map<String, Object?> _grow(Map<String, Object?> d) {
  final extra = <String, Object?>{};
  for (final MapEntry(key: k, value: v) in d.entries) {
    if (k.length < 2) continue;
    if (k == k.toLowerCase()) {
      if (k != _capitalize(k)) extra[_capitalize(k)] = v;
    } else if (k == _capitalize(k.toLowerCase())) {
      extra[k.toLowerCase()] = v;
    }
  }
  extra.addAll(d);
  return extra;
}

String? parentTag(String? tag) {
  if (tag == null) return tag;
  if (tag.startsWith('VB')) return 'VERB';
  if (tag.startsWith('NN')) return 'NOUN';
  if (tag.startsWith('ADV') || tag.startsWith('RB')) return 'ADV';
  if (tag.startsWith('ADJ') || tag.startsWith('JJ')) return 'ADJ';
  return tag;
}

bool _has(Map<Object?, Object?> o, String? k) => k != null && o.containsKey(k);

/// A token as the lexicon reads it.
class LexToken {
  LexToken({
    required this.text,
    this.alias,
    this.tag,
    this.currency,
    this.stress,
    this.isHead = true,
  });
  final String text;
  final String? alias;
  final String? tag;
  final String? currency;
  final double? stress;
  final bool isHead;
}

class Lexicon {
  Lexicon({
    required Map<String, Object?> gold,
    required Map<String, Object?> silver,
    required this.british,
  }) : _golds = _grow(gold),
       _silvers = _grow(silver);

  final bool british;
  static const _capStresses = [0.5, 2.0];
  final Map<String, Object?> _golds;
  final Map<String, Object?> _silvers;

  Said _nnp(String word) {
    final ps = <String>[];
    for (final c in _chars(word)) {
      if (!isAlpha(c)) continue;
      final p = _golds[c.toUpperCase()];
      if (p == null) return (null, null);
      ps.add(p as String);
    }
    final s = applyStress(ps.join(), 0);
    final i = s.lastIndexOf(secondary);
    return (i < 0 ? s : s.substring(0, i) + primary + s.substring(i + 1), 3);
  }

  Said _specialCase(String word, String? tag, double? stress, G2pContext? ctx) {
    final t = tag ?? '';
    if (tag == 'ADD' && _addSymbols.containsKey(word)) {
      return lookup(_addSymbols[word]!, null, -0.5, ctx);
    }
    if (_symbols.containsKey(word)) return lookup(_symbols[word]!, null, null, ctx);
    final stripped = word.replaceAll(RegExp(r'^\.+|\.+$'), '');
    if (stripped.contains('.') &&
        isAlpha(word.replaceAll('.', '')) &&
        word.split('.').map((x) => x.length).reduce((a, b) => a > b ? a : b) < 3) {
      return _nnp(word);
    }
    if (word == 'a' || word == 'A') return (tag == 'DT' ? 'ɐ' : 'ˈA', 4);
    if (const ['am', 'Am', 'AM'].contains(word)) {
      if (t.startsWith('NN')) return _nnp(word);
      if (ctx?.futureVowel == null || word != 'am' || (stress != null && stress > 0)) {
        return (_golds['am'] as String?, 4);
      }
      return ('ɐm', 4);
    }
    if (const ['an', 'An', 'AN'].contains(word)) {
      if (word == 'AN' && t.startsWith('NN')) return _nnp(word);
      return ('ɐn', 4);
    }
    if (word == 'I' && tag == 'PRP') return ('${secondary}I', 4);
    if (const ['by', 'By', 'BY'].contains(word) && parentTag(tag) == 'ADV') return ('bˈI', 4);
    if (word == 'to' || word == 'To' || (word == 'TO' && (tag == 'TO' || tag == 'IN'))) {
      final fv = ctx?.futureVowel;
      return (
        fv == null
            ? _golds['to'] as String?
            : fv
            ? 'tʊ'
            : 'tə',
        4,
      );
    }
    if (word == 'in' || word == 'In' || (word == 'IN' && tag != 'NNP')) {
      return ('${ctx?.futureVowel == null || tag != 'IN' ? primary : ''}ɪn', 4);
    }
    if (word == 'the' || word == 'The' || (word == 'THE' && tag == 'DT')) {
      return (ctx?.futureVowel == true ? 'ði' : 'ðə', 4);
    }
    if (tag == 'IN' && RegExp(r'^vs\.?$', caseSensitive: false).hasMatch(word)) {
      return lookup('versus', null, null, ctx);
    }
    if (const ['used', 'Used', 'USED'].contains(word)) {
      final u = _golds['used']! as Map;
      return (
        (tag == 'VBD' || tag == 'JJ') && ctx != null && ctx.futureTo
            ? u['VBD'] as String?
            : u['DEFAULT'] as String?,
        4,
      );
    }
    return (null, null);
  }

  bool isKnown(String word) {
    if (_golds.containsKey(word) || _symbols.containsKey(word) || _silvers.containsKey(word)) {
      return true;
    }
    if (!isAlpha(word) || !_lexiconChars.hasMatch(word)) return false;
    if (word.length == 1) return true;
    if (word == word.toUpperCase() && _golds.containsKey(word.toLowerCase())) return true;
    return word.substring(1) == word.substring(1).toUpperCase();
  }

  Said lookup(String word, String? tag, double? stress, G2pContext? ctx) {
    bool? isNnp;
    if (word == word.toUpperCase() && !_golds.containsKey(word)) {
      word = word.toLowerCase();
      isNnp = tag == 'NNP';
    }
    Object? ps = _golds[word];
    var rating = 4;
    if (ps == null && isNnp != true) {
      ps = _silvers[word];
      rating = 3;
    }
    if (ps is Map) {
      if (ctx != null && ctx.futureVowel == null && _has(ps, 'None')) {
        tag = 'None';
      } else if (!_has(ps, tag)) {
        tag = parentTag(tag);
      }
      ps = _has(ps, tag) ? ps[tag] : ps['DEFAULT'];
    }
    if (ps == null || (isNnp == true && !(ps as String).contains(primary))) {
      final (p, r) = _nnp(word);
      if (p != null) return (p, r);
      ps = null;
    }
    return (ps == null ? null : applyStress(ps as String, stress), rating);
  }

  String? _s(String? stem) {
    if (stem == null || stem.isEmpty) return null;
    final last = stem[stem.length - 1];
    if ('ptkfθ'.contains(last)) return '${stem}s';
    if ('szʃʒʧʤ'.contains(last)) return '$stem${british ? 'ɪ' : 'ᵻ'}z';
    return '${stem}z';
  }

  Said stemS(String word, String? tag, double? stress, G2pContext? ctx) {
    if (word.length < 3 || !word.endsWith('s')) return (null, null);
    final String stem;
    if (!word.endsWith('ss') && isKnown(word.substring(0, word.length - 1))) {
      stem = word.substring(0, word.length - 1);
    } else if ((word.endsWith("'s") ||
            (word.length > 4 && word.endsWith('es') && !word.endsWith('ies'))) &&
        isKnown(word.substring(0, word.length - 2))) {
      stem = word.substring(0, word.length - 2);
    } else if (word.length > 4 &&
        word.endsWith('ies') &&
        isKnown('${word.substring(0, word.length - 3)}y')) {
      stem = '${word.substring(0, word.length - 3)}y';
    } else {
      return (null, null);
    }
    final (ps, rating) = lookup(stem, tag, stress, ctx);
    return (_s(ps), rating);
  }

  String? _ed(String? stem) {
    if (stem == null || stem.isEmpty) return null;
    final last = stem[stem.length - 1];
    if ('pkfθʃsʧ'.contains(last)) return '${stem}t';
    if (last == 'd') return '$stem${british ? 'ɪ' : 'ᵻ'}d';
    if (last != 't') return '${stem}d';
    if (british || stem.length < 2) return '$stemɪd';
    if (_usTaus.contains(stem[stem.length - 2])) {
      return '${stem.substring(0, stem.length - 1)}ɾᵻd';
    }
    return '$stemᵻd';
  }

  Said stemEd(String word, String? tag, double? stress, G2pContext? ctx) {
    if (word.length < 4 || !word.endsWith('d')) return (null, null);
    final String stem;
    if (!word.endsWith('dd') && isKnown(word.substring(0, word.length - 1))) {
      stem = word.substring(0, word.length - 1);
    } else if (word.length > 4 &&
        word.endsWith('ed') &&
        !word.endsWith('eed') &&
        isKnown(word.substring(0, word.length - 2))) {
      stem = word.substring(0, word.length - 2);
    } else {
      return (null, null);
    }
    final (ps, rating) = lookup(stem, tag, stress, ctx);
    return (_ed(ps), rating);
  }

  String? _ing(String? stem) {
    if (stem == null || stem.isEmpty) return null;
    final last = stem[stem.length - 1];
    if (british) {
      if (last == 'ə' || last == 'ː') return null;
    } else if (stem.length > 1 && last == 't' && _usTaus.contains(stem[stem.length - 2])) {
      return '${stem.substring(0, stem.length - 1)}ɾɪŋ';
    }
    return '$stemɪŋ';
  }

  static final _doubled = RegExp(r'([bcdgklmnprstvxz])\1ing$|cking$');

  Said stemIng(String word, String? tag, double? stress, G2pContext? ctx) {
    if (word.length < 5 || !word.endsWith('ing')) return (null, null);
    final String stem;
    final base = word.substring(0, word.length - 3);
    if (word.length > 5 && isKnown(base)) {
      stem = base;
    } else if (isKnown('${base}e')) {
      stem = '${base}e';
    } else if (word.length > 5 &&
        _doubled.hasMatch(word) &&
        isKnown(word.substring(0, word.length - 4))) {
      stem = word.substring(0, word.length - 4);
    } else {
      return (null, null);
    }
    final (ps, rating) = lookup(stem, tag, stress, ctx);
    return (_ing(ps), rating);
  }

  Said _word(String word, String? tag, double? stress, G2pContext? ctx) {
    final special = _specialCase(word, tag, stress, ctx);
    if (special.$1 != null) return special;
    final wl = word.toLowerCase();
    bool truthy(String? s) => s != null && s.isNotEmpty;
    if (word.length > 1 &&
        isAlpha(word.replaceAll("'", '')) &&
        word != wl &&
        (tag != 'NNP' || word.length > 7) &&
        !_golds.containsKey(word) &&
        !_silvers.containsKey(word) &&
        (word == word.toUpperCase() || word.substring(1) == word.substring(1).toLowerCase()) &&
        (_golds.containsKey(wl) ||
            _silvers.containsKey(wl) ||
            truthy(stemS(wl, tag, stress, ctx).$1) ||
            truthy(stemEd(wl, tag, stress, ctx).$1) ||
            truthy(stemIng(wl, tag, stress, ctx).$1))) {
      word = wl;
    }
    if (isKnown(word)) return lookup(word, tag, stress, ctx);
    if (word.endsWith("s'") && isKnown("${word.substring(0, word.length - 2)}'s")) {
      return lookup("${word.substring(0, word.length - 2)}'s", tag, stress, ctx);
    }
    if (word.endsWith("'") && isKnown(word.substring(0, word.length - 1))) {
      return lookup(word.substring(0, word.length - 1), tag, stress, ctx);
    }
    var r = stemS(word, tag, stress, ctx);
    if (r.$1 != null) return r;
    r = stemEd(word, tag, stress, ctx);
    if (r.$1 != null) return r;
    r = stemIng(word, tag, stress ?? 0.5, ctx);
    if (r.$1 != null) return r;
    return (null, null);
  }

  static bool _isCurrency(String word) {
    if (!word.contains('.')) return true;
    final parts = word.split('.');
    if (parts.length > 2) return false;
    return parts[1].length < 3;
  }

  static final _suffixRe = RegExp(r"[a-z']+$");

  Said _number(String word, String? currency, bool isHead) {
    final m = _suffixRe.firstMatch(word);
    final suffix = m?[0];
    if (suffix != null) word = word.substring(0, word.length - suffix.length);
    final result = <Said>[];
    if (word.startsWith('-')) {
      result.add(lookup('minus', null, null, null));
      word = word.substring(1);
    }
    void extend(String text) {
      for (final w in text.split(RegExp('[^a-z]+'))) {
        if (w != 'and') result.add(lookup(w, null, w == 'point' ? -2 : null, null));
      }
    }

    void extendNum(BigInt n) => extend(cardinal(n));
    if (isDigits(word) && suffix != null && _ordinals.contains(suffix)) {
      extend(ordinal(BigInt.parse(word)));
    } else if (result.isEmpty &&
        word.length == 4 &&
        !currencies.containsKey(currency) &&
        isDigits(word)) {
      extend(year(int.parse(word)));
    } else if (!isHead && !word.contains('.')) {
      final num = word.replaceAll(',', '');
      if ((num.isNotEmpty && num[0] == '0') || num.length > 3) {
        for (final n in num.split('')) {
          extendNum(bigOf(n));
        }
      } else if (num.length == 3 && !num.endsWith('00')) {
        extendNum(bigOf(num[0]));
        if (num[1] == '0') {
          result.add(lookup('O', null, -2, null));
          extendNum(bigOf(num[2]));
        } else {
          extendNum(bigOf(num.substring(1)));
        }
      } else {
        extendNum(bigOf(num));
      }
    } else if (word.split('.').length > 2 || !isHead) {
      for (final num in word.replaceAll(',', '').split('.')) {
        if (num.isEmpty) continue;
        if (num[0] == '0' || (num.length != 2 && num.substring(1).split('').any((n) => n != '0'))) {
          for (final n in num.split('')) {
            extendNum(bigOf(n));
          }
        } else {
          extendNum(bigOf(num));
        }
      }
    } else if (currencies.containsKey(currency) && _isCurrency(word)) {
      final units = currencies[currency]!;
      final split = word.replaceAll(',', '').split('.');
      var pairs = [
        for (var i = 0; i < split.length && i < 2; i++)
          (split[i].isEmpty ? 0.0 : double.parse(split[i]), units[i]),
      ];
      if (pairs.length > 1) {
        if (pairs[1].$1 == 0) {
          pairs = pairs.sublist(0, 1);
        } else if (pairs[0].$1 == 0) {
          pairs = pairs.sublist(1);
        }
      }
      for (var i = 0; i < pairs.length; i++) {
        final (num, unit) = pairs[i];
        if (i > 0) result.add(lookup('and', null, null, null));
        extendNum(BigInt.from(num));
        result.add(
          num.abs() != 1 && unit != 'pence'
              ? stemS('${unit}s', null, null, null)
              : lookup(unit, null, null, null),
        );
      }
    } else {
      final String text;
      if (isDigits(word)) {
        text = cardinal(BigInt.parse(word));
      } else if (!word.contains('.')) {
        final n = word.replaceAll(',', '');
        text = suffix != null && _ordinals.contains(suffix)
            ? ordinal(bigOf(n))
            : cardinal(bigOf(n));
      } else {
        final w = word.replaceAll(',', '');
        text = w[0] == '.'
            ? 'point ${w.substring(1).split('').map((n) => cardinal(bigOf(n))).join(' ')}'
            : decimal(w);
      }
      extend(text);
    }
    if (result.isEmpty || result.any((r) => r.$1 == null)) return (null, null);
    final ps = result.map((r) => r.$1!).join(' ');
    final rating = result.map((r) => r.$2!).reduce((a, b) => a < b ? a : b);
    if (suffix == 's' || suffix == "'s") return (_s(ps), rating);
    if (suffix == 'ed' || suffix == "'d") return (_ed(ps), rating);
    if (suffix == 'ing') return (_ing(ps), rating);
    return (ps, rating);
  }

  String _appendCurrency(String ps, String? currency) {
    if (currency == null || currency.isEmpty) return ps;
    final c = currencies[currency];
    final name = c != null ? stemS('${c[0]}s', null, null, null).$1 : null;
    return name != null && name.isNotEmpty ? '$ps $name' : ps;
  }

  static bool _isNumber(String word, bool isHead) {
    if (!_chars(word).any(isDigits)) return false;
    for (final s in const ['ing', "'d", 'ed', "'s", 'st', 'nd', 'rd', 'th', 's']) {
      if (word.endsWith(s)) {
        word = word.substring(0, word.length - s.length);
        break;
      }
    }
    final c = _chars(word);
    for (var i = 0; i < c.length; i++) {
      if (!(isDigits(c[i]) || c[i] == ',' || c[i] == '.' || (isHead && i == 0 && c[i] == '-'))) {
        return false;
      }
    }
    return true;
  }

  /// A token → its phonemes (or null) and their rating.
  Said call(LexToken tk, G2pContext? ctx) {
    final word = nfkc((tk.alias ?? tk.text).replaceAll('‘', "'").replaceAll('’', "'"));
    final stress = isLowerText(word) ? null : _capStresses[word == word.toUpperCase() ? 1 : 0];
    final (ps, rating) = _word(word, tk.tag, stress, ctx);
    if (ps != null) return (applyStress(_appendCurrency(ps, tk.currency), tk.stress), rating);
    if (_isNumber(word, tk.isHead)) {
      final (p, r) = _number(word, tk.currency, tk.isHead);
      return (p == null ? null : applyStress(p, tk.stress), r);
    }
    return (null, null);
  }
}
