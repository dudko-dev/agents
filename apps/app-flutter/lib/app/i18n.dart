// The app's own words (its start screen, Connect screens, Settings, dialogs, notices) in the 33
// languages of the web app (`apps/app`): `tr('key')`, `trn('key', count)`. The catalogs are
// GENERATED (`tool/gen_i18n.mjs` -> `i18n/*.g.dart`, `assets/i18n/<tag>.txt`): a key the web app
// has is its words in every language (`set.language`, `onb.title`, ...), a key starting with `fl.`
// is this app's own (`i18n/<tag>.json`). `{name}` placeholders are filled from the params, a
// number written as the language writes it, and `count` picks a plural form by the language's rules (the chat's
// `AgentLabels` does both). The chat's own labels are the package's (`AgentLabels`), in the same
// language.
//
// One language at a time: [setAppLanguage] switches it (the app's root does, from the setting),
// and the root rebuilds its whole tree, so a widget reads `tr` while it builds. English is compiled
// in; every other language is an asset read when it is picked ([loadAppLanguage]: before the
// first frame for the language the app starts in, else the root rebuilds once it is read).

import 'dart:async';
import 'dart:convert' show utf8;
import 'dart:ui' as ui;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:flutter/widgets.dart';
import 'package:material_ui/material_ui.dart' show GlobalMaterialLocalizations;
import 'package:intl/date_symbol_data_local.dart' show initializeDateFormatting;
import 'package:intl/intl.dart' show DateFormat, Intl, NumberFormat;

import 'i18n/all.g.dart';

export 'i18n/all.g.dart' show appLocales, appLocaleNames, appLocalesUnreviewed;

/// Each language's words read so far (English is compiled in; every other is an asset, read
/// when the language is picked - [loadAppLanguage]).
final _catalogs = <String, Map<String, Object>>{};
final _loading = <String, Future<void>>{};

final _voice = <String, Map<String, String>>{};

/// What a conversation by voice says and listens for in the app's language (the ui library's
/// catalog, read with the language's words); empty in English: the Flutter package's own.
Map<String, String> voiceCatalog() => _voice[appLanguage] ?? const {};

Map<String, Object> _catalogOf(String tag) =>
    _catalogs[tag] ?? (_catalogs['en'] ??= unpackAppWords(appWordsEn));

AgentLabels _words = _wordsOf('en');

AgentLabels _wordsOf(String tag) => AgentLabels.forLocale(tag).withOverrides(_catalogOf(tag));

/// Reads a language's packed words (its asset). A test may replace it.
Future<String> Function(String tag) readAppWords = (tag) async {
  final data = await rootBundle.load(appWordsAsset(tag));
  return utf8.decode(data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes));
};

/// Whether [tag]'s words are here ([setAppLanguage] switches to it at once).
bool appLanguageLoaded(String tag) => tag == 'en' || _catalogs.containsKey(tag);

/// Reads [tag]'s words (one of [appLocales]) once; a failure leaves the language unread (the app
/// stays in the language it is in) and a later call tries again.
Future<void> loadAppLanguage(String tag) {
  if (!appLocales.contains(tag) || appLanguageLoaded(tag)) return Future.value();
  return _loading[tag] ??= _read(tag);
}

Future<void> _read(String tag) async {
  try {
    final text = await readAppWords(tag);
    final voice = unpackVoiceWords(text);
    _catalogs[tag] = unpackAppWords(text);
    _voice[tag] = voice;
  } catch (_) {
    // Not read: the app stays in its language.
  } finally {
    _loading.removeWhere((t, _) => t == tag);
  }
}

/// Forgets every language read (the app back in English): for tests.
@visibleForTesting
void forgetAppLanguages() {
  _catalogs.removeWhere((tag, _) => tag != 'en');
  _voice.clear();
  _words = _wordsOf('en');
}

/// The language the app's words are in now (one of [appLocales]).
String get appLanguage => _words.locale;

/// Switches the app's words to [tag] (one of [appLocales]; anything else is English). A language
/// whose words are not read yet is not switched to: the app stays in its language until
/// [loadAppLanguage] has read them and this is called again.
void setAppLanguage(String tag) {
  final next = appLocales.contains(tag) ? tag : 'en';
  if (next != _words.locale && appLanguageLoaded(next)) _words = _wordsOf(next);
}

/// The app's text of [key] in the current language, `{placeholders}` filled from [params].
String tr(String key, [Map<String, Object?> params = const {}]) => _words.t(key, params);

/// [key]'s plural form for [count] (`{count}` filled, as the language writes the number).
String trn(String key, int count, [Map<String, Object?> params = const {}]) =>
    _words.n(key, count, params);

/// A number as the current language writes it ("1 234" in Russian, "1.234" in German).
String trNumber(num value) => _words.formatNumber(value);

/// A day as the app's language writes it, the month in words ("Dec 16, 2026", "16 дек. 2026 г.").
/// A language whose date data intl lacks writes it as English does.
String trDate(DateTime d) => _dateFormat(DateFormat.yMMMd, d);

/// A day and a time of day as the app's language writes them (Intl's medium date, short time):
/// "Dec 16, 2026, 3:04 PM" - the web's English, comma and all -, "16 дек. 2026 г. 15:04".
String trDateTime(DateTime d) {
  final t = d.toLocal();
  if (appLanguage == 'en') {
    const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec';
    final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
    final m = t.minute.toString().padLeft(2, '0');
    return '${months.split(' ')[t.month - 1]} ${t.day}, ${t.year}, $h:$m '
        '${t.hour < 12 ? 'AM' : 'PM'}';
  }
  return _dateFormat((l) => DateFormat.yMMMd(l).add_jm(), t);
}

/// A count in the current language's compact notation, one decimal at most ("131,1 тыс."); null
/// in English, whose words the callers keep as the web writes them ("131.1K").
String? trCompact(num n) {
  if (appLanguage == 'en') return null;
  try {
    final locale = Intl.verifiedLocale(
      appLanguage.replaceAll('-', '_'),
      NumberFormat.localeExists,
      onFailure: (_) => 'en',
    );
    return (NumberFormat.compact(locale: locale)..maximumFractionDigits = 1).format(n);
  } catch (_) {
    return null;
  }
}

var _dateData = false;

String _dateFormat(DateFormat Function(String locale) of, DateTime d) {
  if (!_dateData) {
    // intl's date data of every language, bundled: set at once (the future only reports it).
    unawaited(initializeDateFormatting());
    _dateData = true;
  }
  try {
    final locale = Intl.verifiedLocale(
      appLanguage.replaceAll('-', '_'),
      DateFormat.localeExists,
      onFailure: (_) => 'en',
    );
    return of(locale ?? 'en').format(d);
  } catch (_) {
    return of('en').format(d);
  }
}

/// Whether [tag] is written right to left. None of the 33 is today; a language added later that
/// is (Arabic, Hebrew, Persian, Urdu) lays out from the right through [appTextDirection].
bool isRtlLanguage(String tag) =>
    const {'ar', 'he', 'fa', 'ur', 'yi', 'ps', 'sd', 'ckb', 'dv'}.contains(tag.split('-').first);

/// The text direction of the app's language.
TextDirection appTextDirection(String tag) =>
    isRtlLanguage(tag) ? TextDirection.rtl : TextDirection.ltr;

/// The locale Material's own words are in for [tag]: [tag]'s, or English when Material has no
/// words for it (ht, qu, gn) - MaterialApp would find no MaterialLocalizations otherwise.
Locale materialLocaleOf(String tag) {
  final locale = appLocaleOf(tag);
  return GlobalMaterialLocalizations.delegate.isSupported(locale) ? locale : const Locale('en');
}

/// The Flutter locale of one of [appLocales] (`sr-Latn` → sr, script Latn; `es-419` → es, 419).
Locale appLocaleOf(String tag) {
  final parts = tag.split('-');
  if (parts.length == 1) return Locale(parts.first);
  final second = parts[1];
  return second.length == 4
      ? Locale.fromSubtags(languageCode: parts.first, scriptCode: second)
      : Locale(parts.first, second);
}

// ── the device's language (the web app's `detectLocale`) ───────────────────────

/// Languages the app does not have, mapped to the nearest one it has: only when nothing in the
/// device's list matches.
const nearestAppLocale = {'bs': 'hr', 'mk': 'bg', 'gl': 'es', 'eu': 'es', 'ay': 'es', 'lb': 'de'};

/// Spanish of Latin America and the Caribbean: CLDR's `es-419`, which `es-US` belongs to too.
const _latam = {
  '419', 'AR', 'BO', 'BR', 'BZ', 'CL', 'CO', 'CR', 'CU', 'DO', 'EC', 'GT', 'HN', 'MX', 'NI', //
  'PA', 'PE', 'PR', 'PY', 'SV', 'US', 'UY', 'VE', 'AG', 'AI', 'AW', 'BB', 'BL', 'BM', 'BQ', //
  'BS', 'CW', 'DM', 'FK', 'GD', 'GF', 'GP', 'GY', 'HT', 'JM', 'KN', 'KY', 'LC', 'MF', 'MQ', //
  'MS', 'SR', 'SX', 'TC', 'TT', 'VC', 'VG', 'VI',
};

/// Where Serbian is written in Latin letters by default (CLDR's likely subtags).
const _serbianLatin = {'ME', 'RO', 'RU', 'TR', 'XK'};

final _tagShape = RegExp(r'^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$');

/// The app's language for one BCP 47 tag (`_` read as `-`), or null: the exact tag, then by
/// script and region (`es-MX` → `es-419`, `pt-PT` → `pt`, `sr-Latn-RS` → `sr-Latn`, `sr-ME` →
/// `sr-Latn`, `no` / `nn` → `nb`, `en-GB` → `en`), then the language alone.
String? matchAppLocale(String tag) {
  final t = tag.replaceAll('_', '-');
  if (!_tagShape.hasMatch(t)) return null;
  final parts = t.split('-');
  final language = parts.first.toLowerCase();
  String? script;
  String? region;
  for (final p in parts.skip(1)) {
    if (p.length == 4 && script == null) {
      script = '${p[0].toUpperCase()}${p.substring(1).toLowerCase()}';
    }
    if ((p.length == 2 || (p.length == 3 && int.tryParse(p) != null)) && region == null) {
      region = p.toUpperCase();
    }
  }
  final exact = [language, ?script, ?region].join('-').toLowerCase();
  for (final l in appLocales) {
    if (l.toLowerCase() == exact) return l;
  }
  switch (language) {
    case 'es':
      return region != null && _latam.contains(region) ? 'es-419' : 'es';
    case 'pt':
      return region == 'BR' ? 'pt-BR' : 'pt';
    case 'fr':
      return region == 'CA' ? 'fr-CA' : 'fr';
    case 'sr':
      return script == 'Latn' || (script == null && _serbianLatin.contains(region))
          ? 'sr-Latn'
          : 'sr';
    case 'sh':
      return 'sr-Latn';
    case 'no' || 'nn':
      return 'nb';
  }
  return appLocales.contains(language) ? language : null;
}

/// The app's language for the device's list of languages, in the person's order: the first the
/// app has, else the nearest one for a language it does not have, else English.
String detectAppLocale(Iterable<String> tags) {
  for (final tag in tags) {
    final found = matchAppLocale(tag);
    if (found != null) return found;
  }
  for (final tag in tags) {
    final nearest = nearestAppLocale[tag.replaceAll('_', '-').split('-').first.toLowerCase()];
    if (nearest != null) return nearest;
  }
  return 'en';
}

/// The app's language for the device's own list (the platform's preferred locales, in order). A
/// test may replace it.
String Function() deviceLanguage = () =>
    detectAppLocale([for (final l in ui.PlatformDispatcher.instance.locales) l.toLanguageTag()]);
