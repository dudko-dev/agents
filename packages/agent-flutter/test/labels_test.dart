// The labels: 33 languages generated from agent-web-ui's catalogs (stale → this test fails: it
// runs the generator's --check), every catalog with English's keys and placeholders, the plural
// rules equal to the browser's `Intl.PluralRules` on the recorded samples.

import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/l10n/catalogs/all.g.dart';
import 'package:dudko_agent_flutter/src/l10n/plural.dart';
import 'package:flutter_test/flutter_test.dart';

import 'generated/plural_samples.g.dart';

void main() {
  test('the generated files are up to date with agent-web-ui (tool/gen_ui_data.mjs --check)', () {
    final r = Process.runSync('node', ['tool/gen_ui_data.mjs', '--check']);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  }, timeout: const Timeout(Duration(minutes: 3)));

  test('33 languages, in agent-web-ui order', () {
    expect(agentLabelLocales, hasLength(33));
    expect(agentLabelLocales.first, 'en');
    expect(agentLabelLocales, containsAll(['ru', 'uk', 'sr-Latn', 'pt-BR', 'fr-CA', 'gn']));
  });

  test("every catalog has English's keys, the same placeholders, its plural categories", () {
    final en = agentLabelData['en']!.catalog;
    final ph = RegExp(r'\{(\w+)\}');
    Set<String> names(Object v) => {
      for (final s in v is Map ? v.values : [v]) ...ph.allMatches('$s').map((m) => m[1]!),
    };
    for (final tag in agentLabelLocales) {
      final data = agentLabelData[tag]!;
      expect(data.catalog.keys.toSet(), en.keys.toSet(), reason: tag);
      for (final key in en.keys) {
        final v = data.catalog[key]!;
        expect(names(v).difference(names(en[key]!).union({'count'})), isEmpty, reason: '$tag $key');
        if (v is Map) {
          expect(v.keys.toSet().difference(data.plurals.toSet()), isEmpty, reason: '$tag $key');
          expect(v.containsKey('other'), isTrue, reason: '$tag $key');
        }
      }
    }
  });

  test("the plural rules are the browser's Intl.PluralRules, every language, every sample", () {
    for (final tag in agentLabelLocales) {
      final want = pluralSamples[tag]!;
      for (var i = 0; i < pluralSampleNumbers.length; i++) {
        final n = pluralSampleNumbers[i];
        expect(pluralCategoryOf(tag, n), want[i], reason: '$tag $n');
      }
    }
  });

  test('a phrase in Russian: plural form and number format', () {
    final ru = AgentLabels.forLocale('ru-RU');
    expect(ru.locale, 'ru');
    expect(ru.n('steps', 1), '1 шаг');
    expect(ru.n('steps', 3), '3 шага');
    expect(ru.n('steps', 5), '5 шагов');
    expect(ru.n('steps', 1234), '1\u00a0234 шага');
    expect(AgentLabels.forLocale('de').formatNumber(1234567), '1.234.567');
    expect(AgentLabels.forLocale('es').formatNumber(1234), '1234');
    expect(AgentLabels.english.t('replanned', {'reason': 'x'}), 'Plan changed: x');
  });

  test('locale resolution as agent-web-ui does it', () {
    expect(agentLabelLocaleOf('pt-BR'), 'pt-BR');
    expect(agentLabelLocaleOf('pt-PT'), 'pt');
    expect(agentLabelLocaleOf('sr-Latn-RS'), 'sr-Latn');
    expect(agentLabelLocaleOf('de-AT'), 'de');
    expect(agentLabelLocaleOf('no'), 'nb');
    expect(agentLabelLocaleOf('xx'), 'en');
    expect(agentLabelLocaleOf(''), 'en');
  });

  test('a host overrides a key', () {
    final l = AgentLabels.forLocale('fr').withOverrides({'send': 'Go', 'emptyState': 'Vide'});
    expect(l.t('send'), 'Go');
    expect(l.t('emptyState'), 'Vide');
    expect(AgentLabels.english.t('emptyState'), isNotEmpty);
    expect(l.t('stop'), isNot('stop'));
  });

  test('the labels this package once kept in English are the catalogs\' now, translated', () {
    final de = AgentLabels.forLocale('de');
    final ru = AgentLabels.forLocale('ru');
    expect(de.t('emptyState'), 'Bitten Sie den Assistenten, etwas zu erledigen.');
    expect(ru.t('emptyState'), 'Попросите ассистента что-нибудь сделать.');
    expect(de.t('subagentTools', {'names': 'a, b'}), 'Werkzeuge: a, b');
    expect(ru.t('subagentNoTools'), 'без инструментов');
    // Counted ones take the language's forms.
    expect(ru.n('mcpTools', 1), '1 инструмент');
    expect(ru.n('mcpTools', 3), '3 инструмента');
    expect(ru.n('mcpTools', 5), '5 инструментов');
    expect(de.n('appSamplingImages', 2), '2 Bilder');
    // In every language but English a moved label is not the English text.
    final en = agentLabelData['en']!.catalog;
    for (final tag in agentLabelLocales.where((t) => t != 'en')) {
      final catalog = agentLabelData[tag]!.catalog;
      for (final key in ['emptyState', 'restoring', 'notebookEmpty', 'mcpEmpty', 'stopSubagent']) {
        expect(catalog[key], isNot(en[key]), reason: '$tag $key');
      }
    }
  });

  test('an old name whose words a catalog key has: the same text, a host\'s override wins', () {
    final ru = AgentLabels.forLocale('ru');
    expect(agentLabelAliases, hasLength(10));
    for (final e in agentLabelAliases.entries) {
      expect(ru.has(e.key), isTrue, reason: e.key);
      expect(ru.has(e.value), isTrue, reason: e.value);
      expect(ru.t(e.key, {'index': 1, 'total': 2}), ru.t(e.value, {'index': 1, 'total': 2}));
    }
    expect(ru.t('appCancel'), 'Отмена');
    expect(ru.t('questionOf', {'index': 2, 'total': 3}), '2 из 3');
    expect(AgentLabels.forLocale('de').t('mcpReadOnly'), 'nur lesend');
    // The override under the old name, under the catalog's name, and the old name first.
    expect(ru.withOverrides({'appCancel': 'Нет'}).t('appCancel'), 'Нет');
    expect(ru.withOverrides({'cancel': 'Стоп'}).t('appCancel'), 'Стоп');
    expect(ru.withOverrides({'cancel': 'Стоп', 'appCancel': 'Нет'}).t('appCancel'), 'Нет');
    expect(ru.withOverrides({'appCancel': 'Нет'}).t('cancel'), 'Отмена');
    expect(ru.has('noSuchKey'), isFalse);
  });

  test('no label text in Dart: labels.dart holds key names only; every key asked for exists', () {
    // ignore: deprecated_member_use
    expect(flutterOnlyLabels, isEmpty);
    final en = agentLabelData['en']!.catalog;
    final source = File('lib/src/l10n/labels.dart').readAsStringSync();
    // No string literal of the file, comments aside, is words a person reads: two words in a row, or
    // a word that ends a phrase (the deprecation note is not a label).
    final code = source
        .split('\n')
        .where((l) => !l.trimLeft().startsWith('//') && !l.startsWith('@Deprecated('))
        .join('\n');
    final words = RegExp(r'\p{L}{2,} \p{L}{2,}|\p{L}{2,}[.!?…:]$', unicode: true);
    var literals = 0;
    for (final m in RegExp(r"'((?:[^'\\]|\\.)*)'").allMatches(code)) {
      final text = m[1]!;
      if (text.startsWith('package:') || text.endsWith('.dart')) continue;
      literals++;
      expect(words.hasMatch(text), isFalse, reason: 'label text in labels.dart: "$text"');
    }
    expect(literals, greaterThan(20));
    // A map's string value there is a catalog key (one word of English would pass the rule above).
    for (final m in RegExp(r"'[^']*':\s*'([^']*)'").allMatches(code)) {
      expect(en.containsKey(m[1]), isTrue, reason: 'not a catalog key: "${m[1]}"');
    }
    for (final e in agentLabelAliases.entries) {
      expect(en.containsKey(e.value), isTrue, reason: '${e.key} → ${e.value}');
      expect(en.containsKey(e.key), isFalse, reason: '${e.key} is a catalog key: no alias needed');
    }
    // Every literal key the package asks the labels for is in the catalogs (or names one).
    final asked = RegExp(r"\.(?:t|n)\(\s*'([A-Za-z][\w.\-]*)'");
    final missing = <String>{};
    var keys = 0;
    for (final f in Directory('lib/src').listSync(recursive: true).whereType<File>()) {
      if (!f.path.endsWith('.dart') || f.path.endsWith('.g.dart')) continue;
      for (final m in asked.allMatches(f.readAsStringSync())) {
        keys++;
        if (!AgentLabels.english.has(m[1]!)) missing.add('${f.path}: ${m[1]}');
      }
    }
    expect(keys, greaterThan(200));
    expect(missing, isEmpty);
  });
}
