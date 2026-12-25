// The side panel's words on the screens of the storage move: every language of the app has each of
// them, and none of them says "tab" where the app's own string does.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LOCALES } from '../../app/src/i18n/detect.ts'
import { placeholdersOf } from '../../app/src/i18n/format.ts'
import { en, loadSwitchTexts } from '../../app/src/switch/texts/index.ts'
import { PANEL_SWITCH_TEXTS } from '../src/app-host/switch-texts.ts'

/** The app's strings of the move that speak of a tab. */
const TAB_KEYS = Object.entries(en)
  .filter(([, text]) => /\btabs?\b/i.test(text))
  .map(([key]) => key)
  .sort()

test('every language of the app has the panel words of every string that says "tab"', async () => {
  assert.ok(TAB_KEYS.length >= 5, TAB_KEYS.join())
  assert.deepEqual(Object.keys(PANEL_SWITCH_TEXTS).sort(), [...LOCALES].sort())
  for (const locale of LOCALES) {
    const own = await loadSwitchTexts(locale)
    const panel = PANEL_SWITCH_TEXTS[locale]
    assert.deepEqual(Object.keys(panel).sort(), TAB_KEYS, locale)
    for (const [key, text] of Object.entries(panel) as [keyof typeof en, string][]) {
      assert.ok(text.trim(), `${locale} ${key}`)
      assert.deepEqual(placeholdersOf(text), placeholdersOf(en[key]), `${locale} ${key}`)
      assert.notEqual(text, own[key], `${locale} ${key}`)
      if (locale !== 'en') assert.notEqual(text, PANEL_SWITCH_TEXTS.en[key as never], locale)
    }
  }
})

test('the panel words go over the app words, and only over them', async () => {
  for (const locale of LOCALES) {
    const own = await loadSwitchTexts(locale)
    const merged = await loadSwitchTexts(locale, async (l) => PANEL_SWITCH_TEXTS[l])
    assert.deepEqual(merged, { ...own, ...PANEL_SWITCH_TEXTS[locale] }, locale)
  }
  // The host's words do not load: the app's own are better than none.
  assert.deepEqual(await loadSwitchTexts('en', () => Promise.reject(new Error('no chunk'))), en)
  assert.doesNotMatch(Object.values(PANEL_SWITCH_TEXTS.en).join(' '), /\btabs?\b/i)
})
