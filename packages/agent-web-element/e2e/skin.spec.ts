import { expect, test, type Locator, type Page } from '@playwright/test'
import { mockGemini } from '../../agent-web-react/e2e/gemini.ts'
import { answers, expectNoSidewaysScroll, lightDom, openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

// `<dd-agent-chat skin>`: the attribute and the property reach the chat's root
// (`data-awr-skin`), switch the look at run time, and - in a shadow root - the skins' tokens are
// the HOST's (by its custom states), so the page's rule on the element wins and a custom skin is
// the page's tokens on the element.

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

type ChatElement = HTMLElement & { skin?: string; theme?: string }

const tokenOf = (root: Locator, name: string) =>
  root.evaluate((n, t) => getComputedStyle(n).getPropertyValue(t).trim(), name)
const blurOf = (el: Locator) =>
  el.evaluate((n) => ({
    own: getComputedStyle(n).backdropFilter,
    layer: getComputedStyle(n, '::before').backdropFilter,
  }))
const setSkin = (page: Page, skin: string | undefined) =>
  page.evaluate((s) => {
    ;(document.getElementById('chat') as ChatElement).skin = s
  }, skin)

test('skin: the attribute and the property switch the look in place; default is untouched', async ({
  page,
}) => {
  await mockGemini(page, answers('Hi there.'))
  await openPage(page, site, 'skin.html', {
    body: `<dd-agent-chat id="chat" skin="glass" theme="light"></dd-agent-chat>`,
  })
  const chat = page.locator('#chat')
  const root = chat.locator('.awr-chat')
  await send(chat, 'hello')
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Hi there.')

  await expect(root).toHaveAttribute('data-awr-skin', 'glass')
  expect(await root.evaluate((n) => getComputedStyle(n).backgroundImage)).toMatch(/gradient/)
  expect((await blurOf(chat.locator('.awr-composer2'))).layer).toMatch(/blur\(18px\)/)
  expect(await tokenOf(root, '--awr-muted')).toBe('#374151')
  if (!lightDom()) expect(await chat.evaluate((n) => n.matches(':state(skin-glass)'))).toBe(true)

  // Dark, forced: the dark palette.
  await page.evaluate(() => ((document.getElementById('chat') as ChatElement).theme = 'dark'))
  await expect.poll(() => tokenOf(root, '--awr-muted')).toBe('#b8bec8')

  // The property wins over the attribute: default, nothing of glass left.
  const defaultMuted = '#9aa1ab'
  await setSkin(page, 'default')
  await expect(root).not.toHaveAttribute('data-awr-skin', /.*/)
  await expect.poll(() => tokenOf(root, '--awr-muted')).toBe(defaultMuted)
  expect(await tokenOf(root, '--awr-glass-surface')).toBe('')
  expect(await blurOf(chat.locator('.awr-composer2'))).toEqual({ own: 'none', layer: 'none' })
  expect(await root.evaluate((n) => getComputedStyle(n).backgroundImage)).toBe('none')
  if (!lightDom()) {
    expect(await chat.evaluate((n) => n.matches(':state(skin-glass)'))).toBe(false)
    expect(await chat.evaluate((n) => n.matches(':state(skin-default)'))).toBe(true)
  }
  // The answer is still there: switched, not rebuilt.
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Hi there.')

  // Back to glass by the property; an unknown value is the attribute's, then default.
  await setSkin(page, 'glass')
  await expect(root).toHaveAttribute('data-awr-skin', 'glass')
  await setSkin(page, 'no way!')
  await expect(root).toHaveAttribute('data-awr-skin', 'glass')
  await page.evaluate(() => document.getElementById('chat')!.removeAttribute('skin'))
  await expect(root).not.toHaveAttribute('data-awr-skin', /.*/)
  // `data-awr-skin` on the element works too.
  await page.evaluate(() => document.getElementById('chat')!.setAttribute('data-awr-skin', 'glass'))
  await expect(root).toHaveAttribute('data-awr-skin', 'glass')
})

test('skin: a custom name passes through, and the page’s tokens on the element reach the chat', async ({
  page,
}) => {
  await mockGemini(page, answers('Hi.'))
  await openPage(page, site, 'skin-custom.html', {
    head: `<style>
      dd-agent-chat[skin='paper'] { --awr-accent: rgb(138, 75, 22); }
      dd-agent-chat[skin='paper'] .awr-chat { --awr-accent: rgb(138, 75, 22); }
      dd-agent-chat[skin='glass'] { --awr-glass-backdrop: rgb(1, 2, 3); }
      dd-agent-chat[skin='glass'] .awr-chat { --awr-glass-backdrop: rgb(1, 2, 3); }
    </style>`,
    body: `<dd-agent-chat id="chat" skin="paper"></dd-agent-chat>`,
  })
  const chat = page.locator('#chat')
  const root = chat.locator('.awr-chat')
  await expect(root).toHaveAttribute('data-awr-skin', 'paper')
  expect(await tokenOf(root, '--awr-accent')).toBe('rgb(138, 75, 22)')
  if (!lightDom()) expect(await chat.evaluate((n) => n.matches(':state(skin-paper)'))).toBe(true)
  // The page's backdrop for glass wins over the skin's own.
  await page.evaluate(() => document.getElementById('chat')!.setAttribute('skin', 'glass'))
  await expect(root).toHaveAttribute('data-awr-skin', 'glass')
  await expect
    .poll(() => root.evaluate((n) => getComputedStyle(n).backgroundColor))
    .toBe('rgb(1, 2, 3)')
})

test('skin: glass turns opaque when the device asks for less transparency', async ({ page }) => {
  await mockGemini(page, answers('Hi.'))
  await openPage(page, site, 'skin-reduced.html', {
    body: `<dd-agent-chat id="chat" skin="glass"></dd-agent-chat>`,
  })
  const chat = page.locator('#chat')
  await expect(chat.locator('.awr-chat')).toHaveAttribute('data-awr-skin', 'glass')
  expect((await blurOf(chat.locator('.awr-composer2'))).layer).toMatch(/blur/)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
  })
  await expect.poll(async () => (await blurOf(chat.locator('.awr-composer2'))).layer).toBe('none')
  const bg = await chat
    .locator('.awr-composer2')
    .evaluate((n) => getComputedStyle(n, '::before').backgroundColor)
  expect(bg).toMatch(/^rgb\(/)
})

test('skin: glass at 320 px has no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await mockGemini(page, answers('A fairly long answer that wraps over several lines here.'))
  await openPage(page, site, 'skin-phone.html', {
    body: `<dd-agent-chat id="chat" skin="glass" style="height: 600px"></dd-agent-chat>`,
  })
  const chat = page.locator('#chat')
  await send(chat, 'hello')
  await expect(chat.locator('.awr-msg--assistant')).toContainText('several lines')
  await expectNoSidewaysScroll(page)
})
