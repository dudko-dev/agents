// A measurement, not a test: what the chat history costs at 100, 1000 and 5000 messages, the UI's
// `ChatHistoryStore` beside `PortChatHistory` with the backend behind a real `MessagePort`, in a
// fresh context and in a profile on disk. Skipped unless `DUDKO_MEASURE=1`; prints one line per
// side, size and place.
//
//   DUDKO_MEASURE=1 pnpm exec playwright test e2e/adapters-chats-measure.spec.ts --trace off
import { chromium } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromiumOptions, serve } from '../tool/serve.ts'
import { ORIGIN, expect, test } from './helpers.ts'

test.skip(process.env.DUDKO_MEASURE !== '1', 'a measurement: set DUDKO_MEASURE=1')

const measure = async ({ side, count }: { side: string; count: number }) => {
  const backend = await __ad.IndexedDbStorage.open(`m-${side}-${count}`, {
    broadcast: false,
  })
  const make = () =>
    side === 'old'
      ? new __ad.ChatHistoryStore({ dbName: `old-m-${count}` })
      : new __ad.PortChatHistory(__ad.behindPort(backend))
  // A turn as the app keeps one: a question, and an answer with a step and its usage.
  const text = 'a sentence of a chat, of the length one usually has. '.repeat(6)
  const turn = (i: number) => [
    {
      id: `msg-${2 * i}`,
      role: 'user',
      content: `${i} ${text}`,
      pending: false,
      startedAt: 1000 + i,
    },
    {
      id: `msg-${2 * i + 1}`,
      role: 'assistant',
      content: `${i} ${text}${text}`,
      pending: false,
      startedAt: 1000 + i,
      steps: [{ id: `s${i}`, title: 'a step', status: 'done', toolCalls: [] }],
      usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    },
  ]
  const times: Record<string, number[]> = { first: [], turn: [], list: [], open: [] }
  const timed = async (name: string, f: () => Promise<unknown>) => {
    const t = performance.now()
    const value = await f()
    times[name]!.push(performance.now() - t)
    return value
  }
  let w: any
  for (let run = 0; run < 3; run += 1) {
    const store = make()
    w = __ad.chatWindow(store, `chat-${run}`)
    const all = Array.from({ length: count / 2 }, (_, i) => turn(i)).flat()
    await timed('first', () => w.save(all, 5000))
  }
  const store = make()
  w = __ad.chatWindow(store, 'chat-0')
  await w.read()
  for (let i = 0; i < 9; i += 1) {
    const next = [...w.messages, ...turn(count / 2 + i)]
    const saved: any = await timed('turn', () => w.save(next, 6000 + i))
    if (saved.merged) throw new Error('a turn was merged: nothing else wrote')
    await timed('list', () => store.list())
  }
  for (let i = 0; i < 5; i += 1) {
    const fresh = make()
    const got: any = await timed('open', () => fresh.get('chat-0'))
    if (got.messages.length !== count + 18) throw new Error(`read ${got.messages.length}`)
  }
  return Object.fromEntries(
    Object.entries(times).map(([name, list]) => {
      const sorted = [...list].sort((a, b) => a - b)
      return [
        name,
        {
          median: Math.round(sorted[Math.floor(sorted.length / 2)]!),
          worst: Math.round(sorted.at(-1)!),
        },
      ]
    }),
  )
}

const show = (where: string, side: string, count: number, out: object) =>
  console.log('MEASURE', JSON.stringify({ where, side, count, ...out }))

for (const count of [100, 1000, 5000]) {
  for (const side of ['old', 'port'] as const) {
    test(`${side}, ${count} messages`, async ({ adapters }) => {
      test.setTimeout(900_000)
      const fresh = await adapters.evaluate(measure, { side, count })
      show('fresh', side, count, fresh)
      const dir = mkdtempSync(join(tmpdir(), 'dudko-measure-'))
      try {
        const context = await chromium.launchPersistentContext(dir, chromiumOptions())
        await serve(context)
        const page = await context.newPage()
        await page.goto(`${ORIGIN}/adapters.html`)
        await page.waitForFunction(() => (globalThis as { __ready?: boolean }).__ready === true)
        const disk = await page.evaluate(measure, { side, count })
        show('disk', side, count, disk)
        expect(disk.turn!.median).toBeGreaterThanOrEqual(0)
        await context.close()
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
}
