// The plural category of a whole number in each of the chat's 33 languages: the CLDR rules
// `Intl.PluralRules(tag).select(n)` applies (integers - a label's count is a count). Held to the
// browser's own answers by `test/labels_test.dart` (`test/generated/plural_samples.g.dart`, recorded
// by tool/gen_ui_data.mjs).

String _slavic(int n) {
  final m10 = n % 10;
  final m100 = n % 100;
  if (m10 == 1 && m100 != 11) return 'one';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'few';
  return 'many';
}

String _westSlavicPl(int n) {
  if (n == 1) return 'one';
  final m10 = n % 10;
  final m100 = n % 100;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'few';
  return 'many';
}

String _czech(int n) {
  if (n == 1) return 'one';
  if (n >= 2 && n <= 4) return 'few';
  return 'other';
}

String _southSlavic(int n) {
  final m10 = n % 10;
  final m100 = n % 100;
  if (m10 == 1 && m100 != 11) return 'one';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'few';
  return 'other';
}

String _romanian(int n) {
  if (n == 1) return 'one';
  final m100 = n % 100;
  if (n == 0 || (m100 >= 1 && m100 <= 19)) return 'few';
  return 'other';
}

bool _million(int n) => n != 0 && n % 1000000 == 0;

String _french(int n) {
  if (n == 0 || n == 1) return 'one';
  return _million(n) ? 'many' : 'other';
}

String _romanceOne(int n) {
  if (n == 1) return 'one';
  return _million(n) ? 'many' : 'other';
}

String _one(int n) => n == 1 ? 'one' : 'other';

/// `Intl.PluralRules(tag).select(n)` for a whole number, in one of the chat's languages.
String pluralCategoryOf(String tag, int n) {
  final c = n.abs();
  return switch (tag) {
    'ru' || 'uk' || 'be' => _slavic(c),
    'pl' => _westSlavicPl(c),
    'cs' || 'sk' => _czech(c),
    'hr' || 'sr' || 'sr-Latn' => _southSlavic(c),
    'ro' => _romanian(c),
    'fr' || 'fr-CA' || 'pt' || 'pt-BR' => _french(c),
    'it' || 'es' || 'es-419' || 'ca' => _romanceOne(c),
    _ => _one(c),
  };
}
