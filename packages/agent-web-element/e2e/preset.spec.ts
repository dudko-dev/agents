import { expect, test, type Locator, type Page } from './test.ts'
import { mockGemini } from '../../agent-web-react/e2e/gemini.ts'
import { answers, lightDom, openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

// `<dd-agent-chat preset>`: the attribute and the property put a whole look on the chat - its
// tokens, its theme and its skin - and change it live (set, changed, removed). A base to tweak:
// the page's `theme` / `skin` and its own `--awr-*` win over the preset. Both projects: in a shadow
// root the tokens are the host's (by its custom state), in the light DOM the chat sheet's.

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

type ChatElement = HTMLElement & { preset?: string; skin?: string; theme?: string }

const tokenOf = (root: Locator, name: string) =>
  root.evaluate((n, t) => getComputedStyle(n).getPropertyValue(t).trim(), name)
const setPreset = (page: Page, preset: string | undefined) =>
  page.evaluate((p) => {
    ;(document.getElementById('chat') as ChatElement).preset = p
  }, preset)
const attr = (page: Page, name: string, value: string | null) =>
  page.evaluate(
    ([n, v]) => {
      const el = document.getElementById('chat')!
      if (v === null) el.removeAttribute(n!)
      else el.setAttribute(n!, v)
    },
    [name, value] as const,
  )

test('preset: the attribute sets the look, a change switches it in place, removed it is gone', async ({
  page,
}) => {
  await mockGemini(page, answers('Hi there.'))
  await openPage(page, site, 'preset.html', {
    body: `<dd-agent-chat id="chat" preset="paper"></dd-agent-chat>`,
  })
  const chat = page.locator('#chat')
  const root = chat.locator('.awr-chat')
  await send(chat, 'hello')
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Hi there.')

  // Paper: its id, its light theme, its tokens.
  await expect(root).toHaveAttribute('data-awr-preset', 'paper')
  await expect(root).toHaveAttribute('data-awr-theme', 'light')
  expect(await tokenOf(root, '--awr-bg')).toBe('#fbf7ef')
  expect(await tokenOf(root, '--awr-accent')).toBe('#a84a24')
  expect(await root.evaluate((n) => getComputedStyle(n).backgroundColor)).toBe('rgb(251, 247, 239)')
  if (!lightDom()) expect(await chat.evaluate((n) => n.matches(':state(preset-paper)'))).toBe(true)

  // Changed: Liquid glass - dark, the glass skin, its palette over the skin's own dark one.
  await attr(page, 'preset', 'liquid')
  await expect(root).toHaveAttribute('data-awr-preset', 'liquid')
  await expect(root).toHaveAttribute('data-awr-skin', 'glass')
  await expect(root).toHaveAttribute('data-awr-theme', 'dark')
  await expect.poll(() => tokenOf(root, '--awr-glass-fg')).toBe('#f6f4ff')
  expect(await tokenOf(root, '--awr-radius')).toBe('22px')
  if (!lightDom()) {
    expect(await chat.evaluate((n) => n.matches(':state(preset-paper)'))).toBe(false)
    expect(await chat.evaluate((n) => n.matches(':state(preset-liquid)'))).toBe(true)
  }

  // The property wins over the attribute; `undefined` gives it back.
  await setPreset(page, 'terminal')
  await expect(root).toHaveAttribute('data-awr-preset', 'terminal')
  await expect.poll(() => tokenOf(root, '--awr-accent')).toBe('#3ddc63')
  await setPreset(page, undefined)
  await expect(root).toHaveAttribute('data-awr-preset', 'liquid')

  // Removed: the chat as it was - no preset, no skin, no forced theme, its own tokens.
  await attr(page, 'preset', null)
  await expect(root).not.toHaveAttribute('data-awr-preset', /.*/)
  await expect(root).not.toHaveAttribute('data-awr-skin', /.*/)
  await expect(root).not.toHaveAttribute('data-awr-theme', /.*/)
  await expect.poll(() => tokenOf(root, '--awr-radius')).not.toBe('22px')
  expect(await tokenOf(root, '--awr-glass-fg')).toBe('')
  if (!lightDom())
    expect(await chat.evaluate((n) => n.matches(':state(preset-liquid)'))).toBe(false)
  // An unknown id is no preset.
  await attr(page, 'preset', 'liquid-glass')
  await expect(root).not.toHaveAttribute('data-awr-preset', /.*/)
  // The answer is still there: switched, not rebuilt.
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Hi there.')
})

test('preset: the page’s skin, theme and own tokens win over the preset', async ({ page }) => {
  await mockGemini(page, answers('Hi.'))
  // The page's tokens, the way each mode takes them: on the element (a shadow root's host) or on
  // the chat inside it (the light DOM, where the chat's root declares its tokens).
  await openPage(page, site, 'preset-precedence.html', {
    head: `<style>
      dd-agent-chat { --awr-accent: rgb(1, 2, 3); }
      dd-agent-chat .awr-chat { --awr-accent: rgb(1, 2, 3); }
    </style>`,
    body: `<dd-agent-chat id="chat" preset="liquid" skin="default" theme="light"></dd-agent-chat>`,
  })
  const chat = page.locator('#chat')
  const root = chat.locator('.awr-chat')
  await expect(root).toHaveAttribute('data-awr-preset', 'liquid')
  // The page's skin and theme, not the preset's (glass, dark)...
  await expect(root).not.toHaveAttribute('data-awr-skin', /.*/)
  await expect(root).toHaveAttribute('data-awr-theme', 'light')
  expect(await chat.evaluate((n) => (n as ChatElement).skin)).toBe('default')
  expect(await chat.evaluate((n) => (n as ChatElement).theme)).toBe('light')
  // ...the preset's tokens under them...
  expect(await tokenOf(root, '--awr-radius')).toBe('22px')
  // ...and the page's own token over the preset's.
  await attr(page, 'skin', null)
  await attr(page, 'theme', null)
  await expect(root).toHaveAttribute('data-awr-skin', 'glass')
  await expect(root).toHaveAttribute('data-awr-theme', 'dark')
  expect(await tokenOf(root, '--awr-accent')).toBe('rgb(1, 2, 3)')
  await attr(page, 'preset', 'paper')
  await expect(root).toHaveAttribute('data-awr-preset', 'paper')
  await expect.poll(() => tokenOf(root, '--awr-bg')).toBe('#fbf7ef')
  expect(await tokenOf(root, '--awr-accent')).toBe('rgb(1, 2, 3)')
  // In a shadow root the element's inline style is the page's too, and wins.
  if (!lightDom()) {
    await chat.evaluate((n) => n.style.setProperty('--awr-bg', 'rgb(4, 5, 6)'))
    await expect.poll(() => tokenOf(root, '--awr-bg')).toBe('rgb(4, 5, 6)')
  }
})
