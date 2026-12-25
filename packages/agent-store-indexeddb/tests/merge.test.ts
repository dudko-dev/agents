// The chat-merge rules (merge.ts) held to the contract's fixtures AND to the reference they were
// copied from: the copy carries none of the reference's deliberately wrong variants, and a random
// input must not tell the two apart.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { chatTitle, mergeChat, placeOrds, sumUsage, type MergeInput } from '../src/merge.ts'
import type { Json } from '../src/ports.ts'
import { fromContract, rng, STORAGE_DIR } from './support.ts'

interface MergeCase {
  name: string
  input: MergeInput
  output: { merged: boolean; record: unknown }
}
interface TitleCase {
  name: string
  messages: any[]
  texts: { voiceMessage?: string } | null
  title: string
}
interface Cases {
  merge: MergeCase[]
  titles: TitleCase[]
}
const cases = JSON.parse(
  readFileSync(join(STORAGE_DIR, 'fixtures/merge/cases.json'), 'utf8'),
) as Cases
const ord = JSON.parse(readFileSync(join(STORAGE_DIR, 'fixtures/merge/ord.json'), 'utf8')) as {
  cases: { name: string; have: (number | null)[]; ords: number[]; renumbered: boolean }[]
}

test('mergeChat answers every merge case', () => {
  assert.ok(cases.merge.length >= 25)
  for (const c of cases.merge) {
    const out = mergeChat(c.input)
    assert.deepEqual({ merged: out.merged, record: out.record }, c.output, c.name)
    assert.equal(out.placed.length, out.record.messages.length, c.name)
  }
})

test('chatTitle answers every title case', () => {
  assert.ok(cases.titles.length >= 25)
  for (const c of cases.titles) assert.equal(chatTitle(c.messages, c.texts), c.title, c.name)
})

test('placeOrds answers every position case', () => {
  assert.ok(ord.cases.length >= 15)
  for (const c of ord.cases) {
    assert.deepEqual(placeOrds(c.have), { ords: c.ords, renumbered: c.renumbered }, c.name)
  }
})

test('the copy and the reference answer alike on random chats saved from two windows', async () => {
  const ref = await fromContract<{
    mergeChat: (i: MergeInput) => unknown
    placeOrds: (h: (number | null)[]) => unknown
    chatTitle: (m: unknown[], t: unknown) => string
    sumUsage: (b: unknown, m: unknown[]) => unknown
  }>('reference/merge.ts')
  const next = rng(2024)
  const pick = <T>(xs: T[]): T => xs[Math.floor(next() * xs.length)]!
  const message = (i: number): Record<string, unknown> => {
    const m: Record<string, unknown> = {
      id: pick([`msg-${i}`, `msg-${i}`, `x${i}`, `msg-${i + 40}`]),
      role: pick(['user', 'assistant', 'assistant']),
      content: pick([
        'hello  world',
        '  ',
        'a\u00a0b',
        '\u001b[1ma \u0002 b\u007f',
        'x'.repeat(70),
        '\u{1f600}'.repeat(40),
        '',
      ]),
    }
    if (next() < 0.5) m.startedAt = pick([1, 2, 3, 3, 10, 20])
    if (next() < 0.2) m.remote = true
    if (m.role === 'assistant' && next() < 0.6) {
      m.usage = { inputTokens: Math.floor(next() * 9), outputTokens: Math.floor(next() * 9) }
      if (next() < 0.5) Object.assign(m.usage as object, { mediaCalls: Math.floor(next() * 3) })
    }
    if (m.role === 'user' && next() < 0.2) {
      m.attachments = [{ name: 'f.txt', mediaType: pick(['text/plain', 'audio/mp3', 'AUDIO/ogg']) }]
    }
    return m
  }
  const chat = (n: number) => ({
    id: 'c',
    title: 't',
    createdAt: 5,
    contentAt: Math.floor(next() * 50),
    usage: pick<Json>([null, {}, { inputTokens: 3, extra: 1 }, { mediaCalls: 2, cost: 'n/a' }]),
    source: pick([null, 'web']),
    messages: Array.from({ length: n }, (_, i) => message(i)) as never[],
  })
  for (let round = 0; round < 600; round += 1) {
    const view = chat(Math.floor(next() * 6))
    const stored =
      next() < 0.2 ? null : { ...chat(Math.floor(next() * 6)), changeSeq: Math.floor(next() * 5) }
    const base =
      next() < 0.25
        ? null
        : {
            contentAt: Math.floor(next() * 50),
            changeSeq: Math.floor(next() * 5),
            known: view.messages.map((_, i) => i).filter(() => next() < 0.5),
          }
    const input: MergeInput = { view, stored, base, texts: pick([null, { voiceMessage: 'Voice' }]) }
    assert.deepEqual(mergeChat(input), ref.mergeChat(input), `round ${round}`)
  }
  for (let round = 0; round < 300; round += 1) {
    const have = Array.from({ length: Math.floor(next() * 7) }, () =>
      next() < 0.5 ? null : Math.floor(next() * 6) / (next() < 0.3 ? 3 : 1),
    )
    assert.deepEqual(placeOrds(have), ref.placeOrds(have), JSON.stringify(have))
  }
  assert.deepEqual(
    sumUsage({ a: 1, inputTokens: 2 }, [{ inputTokens: 3 }, null]),
    ref.sumUsage({ a: 1, inputTokens: 2 }, [{ inputTokens: 3 }, null]),
  )
})
