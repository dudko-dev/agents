import { expect, type Page } from '@playwright/test'
import {
  connectGoogle,
  mockGemini,
  type GeminiCall,
  type GeminiReply,
} from '../../app/e2e/providers.ts'
import type { Extension, Site } from './extension.ts'

/**
 * Helpers shared by the specs: the side panel (the app, at `app/index.html`) with a provider
 * connected, sending, a scripted model. Gemini is the app's own scripted stand-in
 * (`apps/app/e2e/providers.ts`: the model listing too, which the app reads when a key is
 * connected), on the CONTEXT's routes.
 */

/** The panel's size in Chrome's side panel (its default width, a laptop's height). */
export const PANEL_SIZE = { width: 400, height: 800 }

/** The key `connectGoogle` types - a dummy, never a real one. */
export const TEST_KEY = 'AIza-test-key'

/** Abort and record every request that is not the extension's, the site's or the scripted API. */
export const guardNetwork = async (ext: Extension, site: Site, leaked: string[]): Promise<void> => {
  await ext.context.route(
    (url) =>
      !url.href.startsWith('chrome-extension://') &&
      !url.href.startsWith(site.origin) &&
      !url.href.startsWith('https://generativelanguage.googleapis.com/'),
    async (route) => {
      leaked.push(route.request().url())
      await route.abort()
    },
  )
}

/** The panel page, as Chrome's side panel shows it (opened as a tab of its own here). */
export const panelPage = async (ext: Extension): Promise<Page> => {
  const panel = await ext.context.newPage()
  await panel.setViewportSize(PANEL_SIZE)
  await panel.goto(ext.url('app/index.html'))
  return panel
}

/** The panel with Google connected (a dummy key) through the app's own onboarding, on the chat. */
export const openPanel = async (ext: Extension): Promise<Page> => {
  const panel = await panelPage(ext)
  await expect(
    panel.getByRole('heading', { name: 'Your assistant, in this browser' }),
  ).toBeVisible()
  await connectGoogle(panel)
  await panel.getByRole('button', { name: 'Start chatting' }).click()
  await expect(panel.getByRole('textbox', { name: 'Message' })).toBeVisible()
  return panel
}

/** The chat (the React package's `AgentChat`, the app's `.chat`). */
export const chatOf = (panel: Page) => panel.locator('.chat')

export const send = async (panel: Page, text: string): Promise<void> => {
  await panel.getByRole('textbox', { name: 'Message' }).fill(text)
  await panel.getByRole('button', { name: 'Send', exact: true }).click()
}

export const lastAnswer = (panel: Page) =>
  panel.locator('.awr-msg--assistant .awr-msg__bubble').last()

/** Settings, on a tab ("Browser" is the extension's). */
export const openSettings = async (panel: Page, tab?: string): Promise<void> => {
  await panel.getByRole('button', { name: 'Settings' }).first().click()
  if (tab) await panel.getByRole('tab', { name: tab }).click()
}

/**
 * What a tool answered the model: a tool with its own model output (the page tools) answers
 * `{ name, content }` with its JSON as text - parsed here.
 */
export const parsed = (response: unknown): unknown => {
  const res = response as { content?: unknown }
  if (res && typeof res.content === 'string') {
    try {
      return JSON.parse(res.content)
    } catch {
      return res.content
    }
  }
  return response
}

/** The executor makes these calls one by one (`args` may read the earlier responses), then `final`. */
export const callsInTurn =
  (
    steps: {
      name: string
      args: (responses: { name: string; response: unknown }[]) => Record<string, unknown>
    }[],
    final: (c: GeminiCall) => string,
  ) =>
  (c: GeminiCall): GeminiReply => {
    // The app's catalogue with the browser's tools is over the core's tool-search threshold: the
    // executor starts a step with the tools its plan suggests (and `find_tools`), as with a real
    // planner, which sees the condensed catalogue.
    if (c.stage === 'planner' || c.stage === 'replanner')
      return {
        text: JSON.stringify({
          thought: 'On it.',
          steps: [
            {
              description: 'Work on the page',
              suggestedTools: [...new Set(steps.map((s) => s.name))],
            },
          ],
        }),
      }
    if (c.stage === 'executor') {
      const step = steps[c.functionResponses.length]
      if (!step) return { text: 'Done.' }
      const responses = c.functionResponses.map((r) => ({
        name: r.name,
        response: parsed(r.response),
      }))
      return { call: { name: step.name, args: step.args(responses) } }
    }
    return { text: final(c) }
  }

/** The executor calls `name(args)` once, then answers `done`; the synthesizer answers `final`. */
export const callsTool = (
  name: string,
  args: Record<string, unknown>,
  final: (c: GeminiCall) => string,
) => callsInTurn([{ name, args: () => args }], final)

/** Gemini scripted on the context's routes: the calls it was sent. */
export const scripted = async (
  ext: Extension,
  reply: (c: GeminiCall) => GeminiReply,
): Promise<GeminiCall[]> => (await mockGemini(ext.context as unknown as Page, reply)).calls

/** The response the model got for its call of `name` (the n-th, from 0). */
export const toolResponse = (calls: GeminiCall[], name: string, n = 0): unknown => {
  const seen = new Set<string>()
  const all: unknown[] = []
  for (const c of calls)
    c.functionResponses.forEach((r, i) => {
      const key = `${i}:${r.name}`
      if (r.name === name && !seen.has(key)) {
        seen.add(key)
        all.push(parsed(r.response))
      }
    })
  return all[n]
}

/** The person's DevTools switch (`dd-agent/devtools`), as Settings → Browser sets it. */
export const setDevtools = async (ext: Extension, on: boolean) => {
  await ext.worker.evaluate((v) => chrome.storage.local.set({ 'dd-agent/devtools': v }), on)
}

/** Set the person's rule for a site (as Settings → Browser does). */
export const setSiteRule = async (ext: Extension, site: string, rule: 'allow' | 'ask' | 'deny') => {
  await ext.worker.evaluate(
    async ([s, r]) => {
      const key = 'dd-agent/site-rules'
      const all = (await chrome.storage.local.get(key))[key] ?? {}
      await chrome.storage.local.set({ [key]: { ...all, [s]: r } })
    },
    [site, rule] as const,
  )
}

/** The chat's consent card buttons. */
export const allowOnce = (panel: Page) => chatOf(panel).getByRole('button', { name: 'Allow once' })
