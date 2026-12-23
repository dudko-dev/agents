// The strings of the start of a build with the storage switch: every locale of the app has every
// one of them, with the same placeholders.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LOCALES, type Locale } from '../src/i18n/detect.ts'
import { placeholdersOf } from '../src/i18n/format.ts'
import { LOADERS, en, loadSwitchTexts } from '../src/switch/texts/index.ts'

test('every locale of the app has the strings', () => {
  assert.deepEqual(Object.keys(LOADERS).sort(), LOCALES.filter((l) => l !== 'en').sort())
})

test("every locale has English's keys and placeholders, and none left in English", async () => {
  const keys = Object.keys(en) as (keyof typeof en)[]
  for (const locale of LOCALES) {
    const texts = await loadSwitchTexts(locale as Locale)
    assert.deepEqual(Object.keys(texts).sort(), [...keys].sort(), locale)
    for (const key of keys) {
      assert.ok(texts[key].trim(), `${locale} ${key}`)
      assert.deepEqual(placeholdersOf(texts[key]), placeholdersOf(en[key]), `${locale} ${key}`)
      if (locale !== 'en') assert.notEqual(texts[key], en[key], `${locale} ${key}`)
    }
  }
})
