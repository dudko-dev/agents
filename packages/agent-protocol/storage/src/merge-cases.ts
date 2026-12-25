// The chat-merge fixtures (fixtures/merge/cases.json) as scenarios any backend can run: each case
// stores the chat it names (`chats.put`, `messages.put` at positions 1..n), saves the view with
// `messages.saveChat`, and expects what the case answers. So the pure rules (reference/merge.ts)
// and the operation that applies them are held to the same file.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FIXTURES_DIR } from './paths.ts'
import type { IStorageScenario, IStorageStep } from './scenario.ts'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

export interface IRecordCase {
  id: string
  title: string
  createdAt: number
  contentAt: number
  usage: Json
  source: string | null
  messages: { [key: string]: Json }[]
}

export interface IStoredCase extends IRecordCase {
  changeSeq: number
}

export interface IMergeCaseFile {
  protocolVersion: string
  merge: {
    name: string
    note?: string
    origin: 'agent-web-ui' | 'contract'
    input: {
      view: IRecordCase
      stored: IStoredCase | null
      base: { contentAt: number; changeSeq: number; known: number[] } | null
      texts: { voiceMessage?: string } | null
    }
    output: { merged: boolean; record: IRecordCase }
  }[]
  titles: {
    name: string
    origin: 'agent-web-ui' | 'contract'
    messages: { [key: string]: Json }[]
    texts: { voiceMessage?: string } | null
    title: string
  }[]
}

export const MERGE_CASES_PATH = join(FIXTURES_DIR, 'merge', 'cases.json')
export const MERGE_ORD_PATH = join(FIXTURES_DIR, 'merge', 'ord.json')

export const loadMergeCases = (path = MERGE_CASES_PATH): IMergeCaseFile =>
  JSON.parse(readFileSync(path, 'utf8')) as IMergeCaseFile

const keysOf = (v: Json | undefined): string[] =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.keys(v) : []

// The expected total of a chat. The runner checks only the keys an expectation names, so a counter
// the case's messages or stored total hold and the result does not is named as one not to be there.
const usageOf = (usage: Json, held: (Json | undefined)[]): unknown => {
  if (keysOf(usage).length === 0) return usage
  const gone = held.flatMap(keysOf).filter((key) => !keysOf(usage).includes(key))
  return { ...(usage as object), ...Object.fromEntries(gone.map((k) => [k, { $absent: true }])) }
}

export const mergeCaseScenarios = (file = loadMergeCases()): IStorageScenario[] =>
  file.merge.map((c) => {
    const { view, stored, base, texts } = c.input
    const steps: IStorageStep[] = []
    if (stored) {
      steps.push({
        op: 'chats.put',
        args: {
          id: stored.id,
          title: stored.title,
          createdAt: stored.createdAt,
          contentAt: stored.contentAt,
          usage: stored.usage,
          source: stored.source,
        },
      })
      stored.messages.forEach((json, i) => {
        steps.push({
          op: 'messages.put',
          args: {
            chatId: stored.id,
            msgId: json.id,
            ord: i + 1,
            json,
            contentAt: stored.contentAt,
          },
        })
      })
    }
    // The counter is the store's, so a case cannot name its value: a window that read the chat as
    // it is takes it from the chat (`$var`), one that read it before the other saved holds 0 - older
    // than any chat a store has written.
    let heldSeq: unknown = base?.changeSeq
    if (stored && base) {
      if (base.changeSeq > stored.changeSeq) {
        throw new Error(`${c.name}: the base is ahead of the stored chat; no store can be there`)
      }
      steps.push({
        op: 'chats.get',
        args: { id: stored.id },
        expect: { id: stored.id },
        capture: { seq: 'changeSeq' },
      })
      heldSeq = base.changeSeq === stored.changeSeq ? { $var: 'seq' } : 0
    }
    const out = c.output.record
    steps.push({
      op: 'messages.saveChat',
      args: {
        id: view.id,
        title: view.title,
        createdAt: view.createdAt,
        contentAt: view.contentAt,
        usage: view.usage,
        source: view.source,
        messages: view.messages.map((json) => ({ json })),
        ...(base ? { base: { ...base, changeSeq: heldSeq } } : {}),
        ...(texts ? { texts } : {}),
      },
      expect: {
        merged: c.output.merged,
        chat: {
          id: out.id,
          title: out.title,
          createdAt: out.createdAt,
          contentAt: out.contentAt,
          usage: usageOf(out.usage, [stored?.usage, ...view.messages.map((m) => m.usage)]),
          source: out.source,
        },
        messages: out.messages.map((json) => ({ msgId: json.id, json })),
      },
    })
    // What is saved is what is read back, in the same order.
    steps.push({
      op: 'messages.list',
      args: { chatId: view.id },
      expect: { items: out.messages.map((json) => ({ msgId: json.id, json })) },
    })
    return {
      protocolVersion: file.protocolVersion,
      name: `merge-case-${c.name}`,
      description: c.note ?? `The chat-merge fixture ${c.name}.`,
      steps,
    }
  })
