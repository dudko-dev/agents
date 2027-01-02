// The app's own words in 33 languages (`lib/app/i18n.dart`, the catalogs `tool/gen_i18n.mjs`
// generates from apps/app/src/i18n and i18n/*.json): every key in every language with the same
// placeholders and the language's plural forms, the device's language matched as the web app
// matches it, the start-up option and the setting over it, the shell drawn at 320 px in every
// language with nothing overflowing, the direction, and no English left in what a person reads.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_app/app/i18n.dart';
import 'package:dudko_agent_app/app/i18n/all.g.dart'
    show appWordKeys, appWordsAsset, appWordsEn, unpackAppWords;
import 'package:dudko_agent_app/app/screens.dart' show LanguageSelect;
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

/// `Intl.PluralRules(tag).resolvedOptions().pluralCategories` for whole numbers, as the generator
/// checks them.
Set<String> _categories(String tag) => switch (tag) {
  'ru' || 'uk' || 'be' || 'pl' || 'cs' || 'sk' => {'one', 'few', 'many', 'other'},
  'hr' || 'sr' || 'sr-Latn' || 'ro' => {'one', 'few', 'other'},
  'fr' ||
  'it' ||
  'es' ||
  'pt' ||
  'ca' ||
  'es-419' ||
  'pt-BR' ||
  'fr-CA' => {'one', 'many', 'other'},
  _ => {'one', 'other'},
};

final _placeholder = RegExp(r'\{(\w+)\}');

Set<String> _placeholders(Object value) => {
  for (final text in value is Map ? value.values.cast<String>() : [value as String])
    for (final m in _placeholder.allMatches(text)) m.group(1)!,
};

final _read = <String, Map<String, Object>>{};

/// A language's words as the build carries them: English compiled in, the others the assets.
Map<String, Object> _wordsOf(String tag) => _read[tag] ??= unpackAppWords(
  tag == 'en' ? appWordsEn : File(appWordsAsset(tag)).readAsStringSync(),
);

final _fromBundle = readAppWords;

/// The assets read from the files: the bundle answers on real I/O, which a widget test's fake
/// clock never lets finish.
Future<void> _readAllFromFiles() async {
  readAppWords = (tag) async => File(appWordsAsset(tag)).readAsStringSync();
  for (final tag in appLocales) {
    await loadAppLanguage(tag);
  }
}

void main() {
  setUpAll(_readAllFromFiles);

  group('catalogs', () {
    test('the 33 languages are the chat\'s, in the web app\'s order', () {
      expect(appLocales, agentLabelLocales);
      expect(appLocales, hasLength(33));
      expect(appLocaleNames.keys, appLocales);
      expect(appLocalesUnreviewed, {'ht', 'qu', 'gn'});
    });

    test('every key in every language, with English\'s placeholders', () {
      final en = _wordsOf('en');
      expect(en.length, greaterThan(600));
      for (final tag in appLocales) {
        final words = _wordsOf(tag);
        expect(words.keys.toSet(), en.keys.toSet(), reason: tag);
        for (final key in en.keys) {
          expect(_placeholders(words[key]!), _placeholders(en[key]!), reason: '$tag $key');
        }
      }
    });

    test('a plural key has exactly the language\'s forms', () {
      final en = _wordsOf('en');
      final plurals = [
        for (final e in en.entries)
          if (e.value is Map) e.key,
      ];
      expect(plurals, contains('fl.bk.byte'));
      for (final tag in appLocales) {
        for (final key in plurals) {
          final forms = _wordsOf(tag)[key];
          expect(forms, isA<Map<String, String>>(), reason: '$tag $key');
          expect((forms! as Map).keys.toSet(), _categories(tag), reason: '$tag $key');
        }
      }
    });

    test('a translated language says its own words, not English\'s', () {
      final en = _wordsOf('en');
      for (final tag in appLocales.where((t) => t != 'en')) {
        final words = _wordsOf(tag);
        final own = [
          for (final k in en.keys.where((k) => k.startsWith('fl.')))
            if (words[k] is String && words[k] == en[k] && (en[k]! as String).contains(' ')) k,
        ];
        // A few lines are the same in every language (a model's name, "Ollama, LM Studio, ...").
        expect(own.length, lessThan(6), reason: '$tag repeats English: $own');
      }
    });

    test('English is compiled in, every other language is an asset of the build', () {
      expect(_wordsOf('en'), hasLength(appWordKeys.length));
      final pubspec = File('pubspec.yaml').readAsStringSync();
      expect(pubspec, contains('    - assets/i18n/\n'));
      final assets = Directory('assets/i18n').listSync().map((f) => f.uri.pathSegments.last);
      expect(assets.toSet(), {for (final t in appLocales.skip(1)) '$t.txt'});
      expect(appLocales.first, 'en');
    });

    test('the bundle holds each language\'s words', () async {
      final ru = await _fromBundle('ru');
      expect(unpackAppWords(ru), _wordsOf('ru'));
    });

    test(
      'a language is switched to only once its words are read; a failed read leaves it',
      () async {
        addTearDown(_readAllFromFiles);
        forgetAppLanguages();
        expect(appLanguageLoaded('ru'), isFalse);
        setAppLanguage('ru');
        expect(appLanguage, 'en', reason: 'not read yet');
        readAppWords = (_) async => throw const FormatException('gone');
        await loadAppLanguage('ru');
        expect(appLanguageLoaded('ru'), isFalse);
        setAppLanguage('ru');
        expect(appLanguage, 'en');
        readAppWords = (_) async => 'not the words';
        await loadAppLanguage('ru');
        expect(appLanguageLoaded('ru'), isFalse, reason: 'a text without every key is refused');
        var reads = 0;
        readAppWords = (tag) async {
          reads++;
          return File(appWordsAsset(tag)).readAsStringSync();
        };
        await Future.wait([loadAppLanguage('ru'), loadAppLanguage('ru')]);
        expect(reads, 1, reason: 'one read for two calls');
        await loadAppLanguage('ru');
        await loadAppLanguage('en');
        await loadAppLanguage('xx');
        expect(reads, 1);
        setAppLanguage('ru');
        expect(appLanguage, 'ru');
        expect(tr('set.language'), _wordsOf('ru')['set.language']);
        setAppLanguage('en');
      },
    );

    tearDown(() => setAppLanguage('en'));

    test('tr / trn fill placeholders and pick the language\'s plural form', () {
      setAppLanguage('ru');
      expect(trn('fl.bk.byte', 1), '1 байт');
      expect(trn('fl.bk.byte', 3), '3 байта');
      expect(trn('fl.bk.byte', 5), '5 байт');
      expect(tr('fl.modelWaits', {'model': 'M', 'provider': 'P'}), contains('M'));
      setAppLanguage('de');
      expect(tr('set.language'), 'Sprache');
      setAppLanguage('xx');
      expect(appLanguage, 'en');
      expect(tr('set.language'), 'Language');
    });
  });

  group('the device\'s language', () {
    test('matched as the web app matches it', () {
      const cases = {
        'en-US': 'en',
        'en_GB': 'en',
        'ru-RU': 'ru',
        'de-AT': 'de',
        'es-ES': 'es',
        'es-MX': 'es-419',
        'es-US': 'es-419',
        'pt-PT': 'pt',
        'pt-BR': 'pt-BR',
        'fr-FR': 'fr',
        'fr-CA': 'fr-CA',
        'sr-Cyrl-RS': 'sr',
        'sr-Latn-RS': 'sr-Latn',
        'sr-ME': 'sr-Latn',
        'sr': 'sr',
        'sh': 'sr-Latn',
        'no': 'nb',
        'nn-NO': 'nb',
        'nb-NO': 'nb',
        'ht-HT': 'ht',
        'qu-PE': 'qu',
        'gn-PY': 'gn',
      };
      for (final e in cases.entries) {
        expect(matchAppLocale(e.key), e.value, reason: e.key);
      }
      expect(matchAppLocale('ja-JP'), isNull);
      expect(matchAppLocale('not a tag'), isNull);
    });

    test('the first one the app has, else the nearest, else English', () {
      expect(detectAppLocale(['ja-JP', 'uk-UA', 'en-US']), 'uk');
      expect(detectAppLocale(['ja-JP', 'bs-BA']), 'hr');
      expect(detectAppLocale(['mk-MK']), 'bg');
      expect(detectAppLocale(['eu-ES']), 'es');
      expect(detectAppLocale(['ja-JP', 'zh-CN']), 'en');
      expect(detectAppLocale(const []), 'en');
    });

    test('the setting until one is picked is the device\'s', () {
      final device = deviceLanguage;
      addTearDown(() => deviceLanguage = device);
      deviceLanguage = () => 'el';
      expect(DemoSettings(const {}).lang, 'el');
      expect(DemoSettings(const {'lang': 'pl'}).lang, 'pl');
    });
  });

  group('direction', () {
    test('none of the 33 is written right to left; one that is would lay out from the right', () {
      for (final tag in appLocales) {
        expect(appTextDirection(tag), TextDirection.ltr, reason: tag);
      }
      for (final tag in ['ar', 'he', 'fa', 'ur', 'ar-EG']) {
        expect(isRtlLanguage(tag), isTrue, reason: tag);
        expect(appTextDirection(tag), TextDirection.rtl, reason: tag);
      }
    });

    test('Material\'s words: the language\'s, English\'s where Material has none', () {
      expect(materialLocaleOf('ru'), const Locale('ru'));
      expect(materialLocaleOf('pt-BR'), const Locale('pt', 'BR'));
      expect(materialLocaleOf('sr-Latn').scriptCode, 'Latn');
      for (final tag in ['ht', 'qu', 'gn']) {
        expect(materialLocaleOf(tag), const Locale('en'), reason: tag);
      }
    });
  });

  group('the shell in every language', () {
    var dbs = 0;

    Future<void> settle(WidgetTester tester) async {
      for (var i = 0; i < 6; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
        await tester.pump(const Duration(milliseconds: 50));
      }
    }

    Future<void> tap(WidgetTester tester, Finder finder) async {
      await tester.ensureVisible(finder.first);
      await tester.pump();
      await tester.tap(finder.first);
      await settle(tester);
    }

    Future<void> page(
      WidgetTester tester, {
      Map<String, Object?> settings = const {},
      Map<String, String> options = const {},
      bool key = false,
    }) async {
      tester.view.physicalSize = const Size(320, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      addTearDown(() => setAppLanguage('en'));
      final db = (await tester.runAsync(
        () => databaseFactoryMemory.openDatabase('i18n-${dbs++}'),
      ))!;
      final vault = MemoryVaultForTests();
      await tester.runAsync(() async {
        if (key) {
          await ProviderCredentialStore(
            vault,
          ).saveKey(ref: 'google', providerType: 'google', apiKey: 'a-test-key');
        }
        await SettingsStore(SembastRecords.main(db)).save(DemoSettings(settings));
      });
      await tester.pumpWidget(
        DemoApp(
          key: UniqueKey(),
          deps: DemoDeps(
            storage: SembastStorage(db),
            vault: vault,
            mcp: McpServers(
              vault: MemoryVaultForTests(),
              redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
            ),
            options: options,
            openLink: (_) async {},
          ),
        ),
      );
      await settle(tester);
    }

    testWidgets('the `lang` start-up option and the setting pick the language', (tester) async {
      // Not read yet: each is read before the first screen is drawn in it.
      forgetAppLanguages();
      addTearDown(_readAllFromFiles);
      await page(tester, options: const {'lang': 'de'});
      expect(appLanguage, 'de');
      expect(find.text(_wordsOf('de')['fl.onbTitle']! as String), findsWidgets);

      await page(tester, settings: const {'lang': 'ru'});
      expect(appLanguage, 'ru');
      expect(find.text(_wordsOf('ru')['fl.onbTitle']! as String), findsWidgets);
      final material = tester.widget<MaterialApp>(find.byType(MaterialApp));
      expect(material.locale, const Locale('ru'));
    });

    testWidgets('picked in Settings → App and data, the whole shell follows', (tester) async {
      // French not read yet: read when picked, and the shell is drawn again once it is.
      forgetAppLanguages();
      addTearDown(_readAllFromFiles);
      await page(tester, key: true);
      await tap(tester, find.byKey(const ValueKey('open-settings')));
      await tap(tester, find.byKey(const ValueKey('tab-app')));
      expect(find.text('LANGUAGE'), findsWidgets);
      final picker = find.byKey(const ValueKey('select-lang'));
      expect(tester.widget<LanguageSelect>(picker).names.keys, appLocales);
      tester.widget<LanguageSelect>(picker).onChanged('fr');
      expect(appLanguageLoaded('fr'), isFalse);
      await settle(tester);
      expect(appLanguageLoaded('fr'), isTrue);
      expect(appLanguage, 'fr');
      expect(find.text((_wordsOf('fr')['set.language']! as String).toUpperCase()), findsWidgets);
      expect(find.text('LANGUAGE'), findsNothing);
    });

    for (final tag in appLocales) {
      testWidgets('$tag at 320 px: start, Connect, every Settings tab - nothing overflows', (
        tester,
      ) async {
        await page(tester, settings: {'lang': tag});
        expect(appLanguage, tag);
        expect(tester.takeException(), isNull, reason: '$tag start');
        await tap(tester, find.byKey(const ValueKey('provider-google')));
        expect(tester.takeException(), isNull, reason: '$tag connect');

        await page(tester, settings: {'lang': tag}, key: true);
        await tap(tester, find.byKey(const ValueKey('open-settings')));
        for (final tab in ['providers', 'models', 'memory', 'skills', 'mcp', 'voice', 'app']) {
          final found = find.byKey(ValueKey('tab-$tab'));
          if (found.evaluate().isEmpty) continue;
          await tap(tester, found);
          expect(tester.takeException(), isNull, reason: '$tag $tab');
        }
      });
    }
  });

  group('no English left', () {
    // A string literal handed straight to something a person reads. A pragmatic scan: what it
    // finds is either moved to the catalogs (`tr`) or named here, with why.
    final sink = RegExp(
      r'''(?:\bText\(\s*|\b(?:tooltip|labelText|hintText|helperText|semanticLabel|semanticsLabel|'''
      r'''title|label|message|hint|subtitle|text|placeholder|description|errorText|confirm|'''
      r'''cancel)\s*:\s*)(?:const\s+)?(['"])((?:\\.|(?!\1).)*)\1''',
    );
    final interpolation = RegExp(r'\$\{[^}]*\}|\$\w+');
    final word = RegExp('[A-Za-z]{3,}');

    /// file → the start of each literal allowed there.
    const allowed = <String, List<String>>{
      // Text the MODEL reads (tool descriptions, instructions), never shown: English on purpose,
      // as the web app's.
      'lib/app/helpers.dart': [
        'The strongest model available',
        'The cheapest capable model',
        r'${on(o.provider',
      ],
      'lib/files/pdf.dart': [r'$begin The rest', r'$begin The whole text'],
      'lib/memory/tools.dart': ['Keep a short note', 'Forget one of your notes'],
      'lib/search/tools.dart': [
        'Search the text of',
        'Search the user',
        'Read a message of an earlier',
      ],
      // The assistant's tools for changing the app; the card's own words go through `tr`.
      'lib/self_settings.dart': [
        'The one model that answers',
        'The look of the app',
        "The app's language",
        'The language THIS CHAT speaks',
        'Who makes pictures',
        'When the user asks for a picture',
        'Web search. It can cost money',
        'The voice that reads answers',
        'A skill on or off',
        'Add a remote MCP server',
        "The server's address",
        "The server's name",
        'A short name for it',
        'Switch off one of the MCP servers',
        "Open the app's form",
        'Which provider',
        'Show one page of Settings',
        'Which page',
      ],
      'lib/settings/demo_settings.dart': ['Answer from tool results', 'provider'],
      // The self-check's tool, read by the model on the device and never shown.
      'lib/device_models.dart': ['Look up an order by its id'],
      // The brand, in every language.
      // The app's name and the site's.
      'lib/app/about.dart': ['AI Agent', 'by dudko.dev', '© 2026 dudko.dev'],
      'lib/demo_app.dart': ['AI Agent by dudko.dev'],
      'lib/storage/update_screen.dart': ['AI Agent by dudko.dev'],
      'lib/storage/error_screen.dart': ['AI Agent by dudko.dev'],
      // Placeholders that are addresses, keys or code, the same in every language.
      'lib/settings/agent_settings_panel.dart': ['AIza'],
      'lib/settings/model_panel.dart': ['https://agent.example.com', 'token'],
      'lib/servers/server_form.dart': ['http://localhost:11434', 'x/z-image-turbo', 'tts-1-hd'],
      'lib/servers/gateway_form.dart': [
        'https://ai.example.com',
        '@cf/black-forest-labs/flux-1-schnell',
      ],
      // Models' own names.
      'lib/search/device/catalog.dart': ['multilingual-e5-small'],
      'lib/decisions/decision_catalog.dart': ['mDeBERTa-v3 XNLI'],
      'lib/pictures/picture_catalog.dart': [
        'Janus-Pro-1B',
        'LCM-Dreamshaper v7',
        'FLUX.2 klein 4B',
        'SANA-Sprint 0.6B',
      ],
      'lib/speech/stt_catalog.dart': [
        'Whisper base',
        'Whisper small',
        'Moonshine base',
        'Parakeet',
        'Canary',
        'Nemotron',
      ],
      'lib/tts/tts_catalog.dart': ['Supertonic', 'Kokoro', 'Kitten TTS', 'Phonon'],
      // What a quick model is asked about a spoken answer (the web app's words): no person reads
      // it.
      'lib/voice_chat/logic.dart': [
        'It plainly allows the action.',
        'It refuses, or asks to stop or to wait.',
        'Anything else: another request',
      ],
      // Interpolations whose words are `tr` / `labels.t` inside.
      'lib/app/roles_screen.dart': [r'${named ? '],
      'lib/app/search_ui.dart': [r' ${r.host}'],
    };

    // The generator takes the keys `tr` is called with by name: a key handed on in a variable is
    // left out of the words, and the screen then shows the key itself.
    test('every key the code names has its words', () {
      final known = {
        for (final m in RegExp(
          r"^\s*'([a-z]\w*(?:\.[\w-]+)+)':",
          multiLine: true,
        ).allMatches(File('../app/src/i18n/en.ts').readAsStringSync()))
          m.group(1)!,
        ...(jsonDecode(File('i18n/en.json').readAsStringSync()) as Map<String, Object?>).keys,
      };
      expect(known, contains('cfg.address'));
      final named = <String>{};
      final files = Directory('lib')
          .listSync(recursive: true)
          .whereType<File>()
          .where(
            (f) => f.path.endsWith('.dart') && !f.path.replaceAll(r'\', '/').contains('/i18n/'),
          );
      for (final file in files) {
        for (final m in RegExp(r"'([a-z]\w*(?:\.[\w-]+)+)'").allMatches(file.readAsStringSync())) {
          if (known.contains(m.group(1))) named.add(m.group(1)!);
        }
      }
      expect(named.difference(appWordKeys.toSet()), isEmpty);
    });

    test('every literal a person reads goes through tr, or is named here', () {
      final found = <String>[];
      final used = <String>{};
      final files = Directory('lib')
          .listSync(recursive: true)
          .whereType<File>()
          .where((f) => f.path.endsWith('.dart') && !f.path.endsWith('.g.dart'));
      for (final file in files) {
        final path = file.path.replaceAll(r'\', '/');
        final src = file.readAsStringSync();
        for (final m in sink.allMatches(src)) {
          final text = m.group(2)!;
          if (!word.hasMatch(text.replaceAll(interpolation, ''))) continue;
          final allow = (allowed[path] ?? const []).where(text.startsWith);
          if (allow.isNotEmpty) {
            used.add('$path ${allow.first}');
            continue;
          }
          final line = '\n'.allMatches(src.substring(0, m.start)).length + 1;
          found.add('$path:$line: $text');
        }
      }
      expect(found, isEmpty, reason: 'English a person reads, not through tr()');
      // An entry nothing matches any more is taken out.
      final stale = [
        for (final e in allowed.entries)
          for (final start in e.value)
            if (!used.contains('${e.key} $start')) '${e.key} $start',
      ];
      expect(stale, isEmpty);
    });
  });
}
