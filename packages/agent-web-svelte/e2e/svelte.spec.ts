import { expect, test, type Page } from '@playwright/test'
import {
  mockGemini,
  plan,
  type GeminiCall,
  type GeminiReply,
} from '../../agent-web-react/e2e/gemini.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * The binding in a REAL Svelte component, Svelte 5 (runes) and Svelte 4, in Chromium: the
 * README's example compiled at test time against the built package, a real core and a scripted
 * Gemini. `$agent` renders the run, the consent and the question; the buttons reach the agent;
 * unmounting the component aborts the run and leaves no channel open; mounted again, it works.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

type Win = {
  hostReady?: boolean
  openChannels: number
  notes: string[]
  agentStore?: { agent: unknown; run: (goal: string) => Promise<{ stopped?: boolean } | undefined> }
  pending?: Promise<{ stopped?: boolean } | undefined>
  mountChat: (config: unknown) => void
  unmountChat: () => void
  testConfig: (extra?: unknown) => unknown
}

/** The scripted model: "note" → `save_note`, "ask" → `ask_user`, then `answer`. */
const script =
  (answer: string, hold?: Promise<unknown>) =>
  (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner') return hold ? { ...plan('Answer'), waitFor: hold } : plan('Answer')
    if (c.stage === 'replanner') return plan('Answer')
    if (c.stage === 'executor' && c.functionResponses.length === 0) {
      if (/\bnote\b/.test(c.user)) return { call: { name: 'save_note', args: { text: 'hi' } } }
      if (/\bask\b/.test(c.user))
        return {
          call: {
            name: 'ask_user',
            args: { question: 'Which colour?', options: [{ label: 'Red' }, { label: 'Blue' }] },
          },
        }
    }
    return { text: answer }
  }

const open = async (page: Page, major: 4 | 5): Promise<number> => {
  await page.goto(site.url(major))
  await page.waitForFunction(() => (window as unknown as Win).hostReady && 'mountChat' in window)
  // Channels open before the component (none expected; counted, not assumed).
  const before = await page.evaluate(() => (window as unknown as Win).openChannels)
  await page.evaluate(() => {
    const w = window as unknown as Win
    w.mountChat(w.testConfig())
  })
  await expect(page.locator('.status')).toHaveText('ready')
  return before
}

const send = async (page: Page, text: string): Promise<void> => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

for (const major of [5, 4] as const) {
  test.describe(`Svelte ${major}`, () => {
    test('$agent renders a run; the consent buttons reach the agent', async ({ page }) => {
      await mockGemini(page, script('All done.'))
      await open(page, major)
      await send(page, 'hello there')
      await expect(page.locator('.msg.user')).toHaveText('hello there')
      await expect(page.locator('.msg.assistant')).toHaveText('All done.')
      await expect(page.locator('.status')).toHaveText('ready')

      // Consent: ask-writes asks; Allow runs the tool.
      await send(page, 'take a note')
      await expect(page.locator('.approval')).toContainText('save_note')
      await expect(page.locator('.status')).toHaveText('running')
      await page.getByRole('button', { name: 'Allow' }).click()
      await expect(page.locator('.approval')).toHaveCount(0)
      await expect(page.locator('.msg.assistant')).toHaveCount(2)
      expect(await page.evaluate(() => (window as unknown as Win).notes)).toEqual(['hi'])

      // Deny: nothing runs.
      await send(page, 'another note')
      await page.getByRole('button', { name: 'Deny' }).click()
      await expect(page.locator('.msg.assistant')).toHaveCount(3)
      expect(await page.evaluate(() => (window as unknown as Win).notes)).toEqual(['hi'])
    })

    test('the model’s question is drawn from $pendingQuestions and answered by a click', async ({
      page,
    }) => {
      const calls = await mockGemini(page, script('Blue it is.'))
      await open(page, major)
      await send(page, 'ask me')
      await expect(page.locator('.question')).toContainText('Which colour?')
      await page.getByRole('button', { name: 'Blue' }).click()
      await expect(page.locator('.question')).toHaveCount(0)
      await expect(page.locator('.msg.assistant')).toHaveText('Blue it is.')
      const answered = calls.find((c) =>
        c.functionResponses.some((r) => JSON.stringify(r.response).includes('Blue')),
      )
      expect(answered, 'the answer reached the model').toBeTruthy()
    })

    test('unmounting the component aborts the run and leaves no channel; mounted again, it works', async ({
      page,
    }) => {
      let release: () => void = () => {}
      const held = new Promise<void>((resolve) => (release = resolve))
      let calls = 0
      await mockGemini(page, (c) => {
        calls += 1
        return script('Back again.', calls === 1 ? held : undefined)(c)
      })
      const before = await open(page, major)
      expect(
        await page.evaluate(() => (window as unknown as Win).openChannels),
        'the conversation is followed across tabs while mounted',
      ).toBeGreaterThan(before)

      // A run waits on the model; the component goes.
      await page.evaluate(() => {
        const w = window as unknown as Win
        w.pending = w.agentStore?.run('a slow one')
      })
      await expect(page.locator('.status')).toHaveText('running')
      const after = await page.evaluate(async () => {
        const w = window as unknown as Win
        w.unmountChat()
        // The controller goes a microtask after the last subscriber.
        await new Promise((r) => setTimeout(r, 20))
        const result = await w.pending
        return {
          stopped: result?.stopped,
          agent: w.agentStore?.agent,
          channels: w.openChannels,
          html: document
            .getElementById('root')!
            .innerHTML.replace(/<!---->/g, '')
            .trim(),
        }
      })
      release()
      expect(after.stopped, 'the run was aborted').toBe(true)
      expect(after.agent, 'the controller is gone').toBeUndefined()
      expect(after.channels, 'no channel left open').toBe(before)
      expect(after.html).toBe('')

      // Mounted again: a new store, a new agent, and it runs.
      await page.evaluate(() => {
        const w = window as unknown as Win
        w.mountChat(w.testConfig())
      })
      await expect(page.locator('.status')).toHaveText('ready')
      await send(page, 'and now?')
      await expect(page.locator('.msg.assistant')).toHaveText('Back again.')
    })
  })
}
