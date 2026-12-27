import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { beforeTheSwitch, modelListKeys } from './saved.ts'
import { connectGoogle, mockGemini } from './providers.ts'

/**
 * An install from when the app still offered Cloudflare (removed 2026-11-28: it cannot be called
 * from a browser). What it holds of that provider - the credential in the vault, the model list
 * and the person's choices, the role and the model choice in the settings - is removed when the
 * app opens, and the app opens on what is left.
 */

/**
 * Make the page's storage an old install's: a Cloudflare credential in the vault (a real encrypted
 * record, under the removed provider's ref), its stored model list with an override, and
 * version-2 settings that chose it for the chat. `keepGoogle`: Google stays connected beside it.
 */
const seedOldInstall = (page: Page, keepGoogle: boolean) =>
  page.evaluate(async (keepGoogle) => {
    const request = <T>(r: IDBRequest<T>) =>
      new Promise<T>((ok, ko) => {
        r.onsuccess = () => ok(r.result)
        r.onerror = () => ko(r.error)
      })
    const open = (name: string) => request(indexedDB.open(name))
    const core = await open('agent-app')
    const secrets = () => core.transaction('secrets', 'readwrite').objectStore('secrets')
    const record = await request(secrets().get('app:google'))
    if (!record) throw new Error('no Google credential to copy')
    await request(secrets().put(record, 'app:cloudflare'))
    if (!keepGoogle) await request(secrets().delete('app:google'))
    core.close()
    const models = await open('agent-app-models')
    const store = () => models.transaction('models', 'readwrite').objectStore('models')
    await request(
      store().put({
        provider: 'cloudflare',
        listing: {
          provider: 'cloudflare',
          models: [{ id: '@cf/zai-org/glm-5.3', label: 'GLM-5.3', tools: true }],
          source: 'static',
          fetchedAt: Date.now(),
          schema: 1,
        },
        overrides: { smart: '@cf/zai-org/glm-5.3' },
      }),
    )
    if (!keepGoogle) await request(store().delete('google'))
    models.close()
    localStorage.setItem(
      'agent-app:settings',
      JSON.stringify({
        v: 2,
        language: 'auto',
        roles: { chat: 'cloudflare' },
        approvalMode: 'ask-writes',
        imageGeneration: true,
        chatModel: { cloudflare: '@cf/zai-org/glm-5.3' },
        skillsOff: [],
      }),
    )
  }, keepGoogle)

/** The keys of the vault's secrets and of the stored model lists, as they are at rest. */
const stored = async (page: Page) => ({
  secrets: await page.evaluate(async () => {
    const request = <T>(r: IDBRequest<T>) =>
      new Promise<T>((ok, ko) => {
        r.onsuccess = () => ok(r.result)
        r.onerror = () => ko(r.error)
      })
    const db = await request(indexedDB.open('agent-app'))
    const out = await request(db.transaction('secrets').objectStore('secrets').getAllKeys())
    db.close()
    return out.map(String)
  }),
  models: await modelListKeys(page),
})

/** Everything the page complains of while it opens. */
const complaints = (page: Page) => {
  const seen: string[] = []
  page.on('pageerror', (err) => seen.push(`pageerror ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') seen.push(`console ${msg.text()}`)
  })
  return seen
}

test('an old install with only Cloudflare connected opens on the start screen, and nothing of it is left', async ({
  page,
}) => {
  await mockGemini(page)
  await page.goto('./')
  await connectGoogle(page)
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  await beforeTheSwitch(page)
  await seedOldInstall(page, false)
  expect(await stored(page)).toEqual({ secrets: ['app:cloudflare'], models: ['cloudflare'] })

  const seen = complaints(page)
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  await expect(page.locator('.provider__name')).toHaveCount(10)
  await expect(page.locator('.providers .badge')).toHaveCount(0)
  // The removed provider is gone; "Cloudflare AI Gateway" is another one, and not connected.
  await expect(page.getByText('Cloudflare', { exact: true })).toHaveCount(0)
  await expect(page.locator('.provider__name', { hasText: 'Cloudflare' })).toHaveText(
    'Cloudflare AI Gateway',
  )
  await expect(page.getByRole('button', { name: 'Reload' })).toHaveCount(0)
  // The secret of a provider that no longer exists is deleted, with its model list.
  await expect.poll(() => stored(page)).toEqual({ secrets: [], models: [] })
  expect(seen).toEqual([])
})

test('an old install with Cloudflare and Google opens the chat on Google', async ({ page }) => {
  await mockGemini(page)
  await page.goto('./')
  await connectGoogle(page)
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible()
  await beforeTheSwitch(page)
  await seedOldInstall(page, true)

  const seen = complaints(page)
  await page.goto('./')
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await expect(page.locator('.awr-tchip__label')).toHaveText('Google AI · Auto')
  await expect.poll(() => stored(page)).toEqual({ secrets: ['app:google'], models: ['google'] })
  // Settings lists the providers the app has: Google answers, none is Cloudflare.
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.locator('[data-provider="google"] .badge').first()).toHaveText(
    'Answers in the chat',
  )
  await expect(page.locator('[data-provider]')).toHaveCount(10)
  await expect(page.locator('[data-provider="cloudflare"]')).toHaveCount(0)
  await expect(page.getByText('Cloudflare', { exact: true })).toHaveCount(0)
  expect(seen).toEqual([])
})
