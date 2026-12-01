import { expect, type Page } from '@playwright/test'
import {
  mockGemini,
  plan,
  type GeminiCall,
  type GeminiReply,
} from '../../../packages/agent-web-react/e2e/gemini.ts'
import type { Extension, Site } from './extension.ts'

/** Helpers shared by the specs: the panel with a key, sending, a scripted model. */

/** A dummy key for the scripted API - never a real one. */
export const TEST_KEY = 'AIza-test-key-not-real-0000000000000'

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

/** The panel with a Google key saved through its form. */
export const openPanel = async (ext: Extension): Promise<Page> => {
  const panel = await ext.context.newPage()
  await panel.goto(ext.url('sidepanel.html'))
  await expect(panel.locator('#settings')).toBeVisible()
  await expect(panel.locator('#chat')).toBeHidden()
  await panel.locator('#provider').selectOption('google')
  await panel.locator('#model').fill('gemini-2.5-flash')
  await panel.locator('#api-key').fill(TEST_KEY)
  await panel.getByRole('button', { name: 'Save' }).click()
  await expect(panel.locator('#settings')).toBeHidden()
  await expect(panel.locator('#chat')).toBeVisible()
  return panel
}

export const send = async (panel: Page, text: string): Promise<void> => {
  const chat = panel.locator('#chat')
  await chat.getByRole('textbox').first().fill(text)
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
}

export const lastAnswer = (panel: Page) => panel.locator('#chat .awr-msg--assistant .awr-md').last()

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
    if (c.stage === 'planner' || c.stage === 'replanner') return plan('Work on the page')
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

export const scripted = (ext: Extension, reply: (c: GeminiCall) => GeminiReply) =>
  mockGemini(ext.context as unknown as Page, reply)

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

/** Set the person's rule for a site (as the panel's settings do). */
/** The person's DevTools switch (`dd-agent/devtools`), as the panel's button sets it. */
export const setDevtools = async (ext: Extension, on: boolean) => {
  await ext.worker.evaluate((v) => chrome.storage.local.set({ 'dd-agent/devtools': v }), on)
}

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
export const allowOnce = (panel: Page) =>
  panel.locator('#chat').getByRole('button', { name: 'Allow once' })
