import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LOADERS, loadCatalog } from '../src/i18n/catalogs.ts'
import { detectLocale, LOCALES, matchLocale, type Locale } from '../src/i18n/detect.ts'
import { en, type MessageKey } from '../src/i18n/en.ts'
import { createTranslator, formatBytes, placeholdersOf } from '../src/i18n/format.ts'
import { LOCALE_META } from '../src/i18n/meta.ts'
import { toSerbianLatin } from '../src/i18n/translit.ts'
import type { Entry } from '../src/i18n/types.ts'

const KEYS = Object.keys(en).sort()
const isPlural = (e: Entry): e is Exclude<Entry, string> => typeof e !== 'string'
const textsOf = (e: Entry): string[] => (isPlural(e) ? Object.values(e) : [e])

describe('detection', () => {
  const cases: [string[], Locale][] = [
    [['es-MX'], 'es-419'],
    [['es-419'], 'es-419'],
    [['es-US', 'en'], 'es-419'],
    [['es-ES'], 'es'],
    [['es'], 'es'],
    [['pt-PT'], 'pt'],
    [['pt-BR'], 'pt-BR'],
    [['pt'], 'pt'],
    [['fr-CA'], 'fr-CA'],
    [['fr-BE'], 'fr'],
    [['sr-Latn-RS'], 'sr-Latn'],
    [['sr-RS'], 'sr'],
    [['sr'], 'sr'],
    [['sr-ME'], 'sr-Latn'],
    [['no'], 'nb'],
    [['nn-NO'], 'nb'],
    [['nb-NO'], 'nb'],
    [['en-US'], 'en'],
    [['en-GB'], 'en'],
    [['de-AT', 'en'], 'de'],
    [['zh-CN', 'ja', 'ru-RU'], 'ru'],
    [['zh-CN', 'ja'], 'en'],
    [[], 'en'],
    [['not a tag!', 'uk-UA'], 'uk'],
    [['ht'], 'ht'],
    [['qu-PE'], 'qu'],
    [['gn-PY'], 'gn'],
  ]
  for (const [languages, expected] of cases) {
    test(`${JSON.stringify(languages)} → ${expected}`, () =>
      assert.equal(detectLocale(languages), expected))
  }
  test('a language the app does not have maps to its nearest one only when nothing else matches', () => {
    assert.equal(detectLocale(['bs-BA']), 'hr')
    assert.equal(detectLocale(['mk']), 'bg')
    assert.equal(detectLocale(['gl-ES']), 'es')
    assert.equal(detectLocale(['eu']), 'es')
    assert.equal(detectLocale(['ay']), 'es')
    assert.equal(detectLocale(['lb-LU']), 'de')
    assert.equal(detectLocale(['lb', 'fr']), 'fr', 'a second language the app has wins')
    assert.equal(detectLocale(['bs', 'sr-Latn']), 'sr-Latn')
    assert.equal(detectLocale(['is']), 'en', 'no natural neighbour: English')
    assert.equal(detectLocale(['et', 'lv', 'lt', 'sl', 'mt', 'ga', 'cy']), 'en')
  })
  test('matchLocale', () => {
    assert.equal(matchLocale('SR-latn'), 'sr-Latn')
    assert.equal(matchLocale('x'), undefined)
  })
})

describe('catalogs', () => {
  test('33 locales: English and one chunk each for the rest, every one in the metadata table', () => {
    assert.equal(LOCALES.length, 33)
    assert.deepEqual(Object.keys(LOADERS).sort(), LOCALES.filter((l) => l !== 'en').sort())
    assert.deepEqual(Object.keys(LOCALE_META).sort(), [...LOCALES].sort())
  })
  test('reviewed: false exactly for ht, qu, gn', () => {
    assert.deepEqual(
      LOCALES.filter((l) => !LOCALE_META[l].reviewed),
      ['ht', 'qu', 'gn'],
    )
  })
  for (const locale of LOCALES) {
    test(`${locale}: every key, no extra, placeholders as English, plural forms as the language has`, async () => {
      const catalog = (await loadCatalog(locale)) as Record<string, Entry>
      assert.deepEqual(Object.keys(catalog).sort(), KEYS)
      const categories = new Intl.PluralRules(locale)
        .resolvedOptions()
        .pluralCategories.slice()
        .sort()
      for (const key of KEYS) {
        const source = en[key as MessageKey] as Entry
        const entry = catalog[key]
        assert.equal(isPlural(entry), isPlural(source), `${key}: plural in English, plural here`)
        const expected = placeholdersOf(textsOf(source).join(' '))
        for (const text of textsOf(entry)) {
          assert.equal(typeof text, 'string')
          assert.ok(text.trim().length > 0, `${locale} ${key} is empty`)
          if (!isPlural(source))
            assert.deepEqual(placeholdersOf(text), expected, `${locale} ${key}`)
        }
        if (isPlural(entry)) {
          assert.deepEqual(Object.keys(entry).sort(), categories, `${locale} ${key}: categories`)
          // Every form names its number (or the form is for exactly one, where a language may drop it).
          for (const [category, text] of Object.entries(entry)) {
            const allowed = new Set([...expected, 'count'])
            for (const p of placeholdersOf(text))
              assert.ok(allowed.has(p), `${locale} ${key}.${category}: {${p}}`)
            if (category !== 'one')
              assert.ok(text.includes('{count}'), `${locale} ${key}.${category} needs {count}`)
          }
        }
      }
    })
  }
  test('a translation differs from English (no catalog is English in disguise)', async () => {
    for (const locale of LOCALES.filter((l) => l !== 'en')) {
      const catalog = (await loadCatalog(locale)) as Record<string, Entry>
      const same = KEYS.filter(
        (k) => JSON.stringify(catalog[k]) === JSON.stringify(en[k as MessageKey]),
      )
      assert.ok(
        same.length < KEYS.length * 0.1,
        `${locale}: ${same.length} entries are the English text`,
      )
    }
  })
})

describe('formatting', () => {
  test('plural forms through Intl.PluralRules, numbers through Intl.NumberFormat', async () => {
    const ru = createTranslator('ru', await loadCatalog('ru'), en)
    const forms = [1, 2, 5, 21].map((count) => ru('awr.steps', { count }))
    assert.equal(new Set(forms.map((f) => f.replace(/\d+/, ''))).size, 3, forms.join(' | '))
    const t = createTranslator('en', en, en)
    assert.equal(t('awr.steps', { count: 1 }), '1 step')
    assert.equal(t('awr.steps', { count: 1234 }), '1,234 steps')
    assert.equal(
      t('err.server', { status: 502 }),
      'The provider answered with an error (502). Try again in a while.',
    )
    const de = createTranslator('de', await loadCatalog('de'), en)
    assert.match(de('tiers.count', { count: 1234 }), /1\.234/)
  })
  test('Serbian Latin is the Cyrillic catalog, transliterated', async () => {
    assert.equal(
      toSerbianLatin('Подешавања {count} Љубљана Џак'),
      'Podešavanja {count} Ljubljana Džak',
    )
    const sr = (await loadCatalog('sr')) as Record<string, Entry>
    const latn = (await loadCatalog('sr-Latn')) as Record<string, Entry>
    assert.equal(latn['set.title'], toSerbianLatin(sr['set.title'] as string))
    assert.doesNotMatch(JSON.stringify(latn), /[Ѐ-ӿ]/)
  })
})

test('sizes: bytes are written in full ("25 bytes", not "25 byte"), kB and MB short', () => {
  assert.equal(formatBytes('en', 25), '25 bytes')
  assert.equal(formatBytes('en', 1), '1 byte')
  assert.equal(formatBytes('ru', 25), '25 байт')
  assert.equal(formatBytes('en', 2048), '2 kB')
  assert.equal(formatBytes('en', 1.5 * 1024 * 1024), '1.5 MB')
})
