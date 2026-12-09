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

  test('a host overrides a key; Flutter-only keys have English defaults', () {
    final l = AgentLabels.forLocale('fr').withOverrides({'send': 'Go', 'emptyState': 'Vide'});
    expect(l.t('send'), 'Go');
    expect(l.t('emptyState'), 'Vide');
    expect(AgentLabels.english.t('emptyState'), isNotEmpty);
    expect(l.t('stop'), isNot('stop'));
  });
}
