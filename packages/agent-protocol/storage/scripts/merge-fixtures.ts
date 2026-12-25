// storage/fixtures/merge/cases.json - the rules of saving a chat that another window may have saved
// (the contract's "chat merge"), for a backend or a client in any language: each case is the
// inputs of `mergeChat` (reference/merge.ts) and what the REAL function answers -
// `mergeChatRecord` and `chatTitle` of @dudko.dev/agent-web-ui, the code the web app runs today.
//
//   node --experimental-strip-types scripts/merge-fixtures.ts           # write them
//   node --experimental-strip-types scripts/merge-fixtures.ts --check   # fail when they are stale
//
// A case marked `origin: "contract"` is one where the contract deliberately differs from that
// function (reference/merge.ts says where and why); its answer is written here by hand, not asked
// of it. fixtures/merge/ord.json (positions) has no TypeScript original and is written by hand.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { chatTitle, mergeChatRecord } from '@dudko.dev/agent-web-ui'
import { FIXTURES_DIR } from '../src/paths.ts'
import { pretty } from './pretty.ts'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Msg = { [key: string]: Json }

export interface IRecordJson {
  id: string
  title: string
  createdAt: number
  contentAt: number
  usage: Json
  source: string | null
  messages: Msg[]
}

// The chat as the store holds it: the record and the `changeSeq` of its header.
export interface IStoredJson extends IRecordJson {
  changeSeq: number
}

export interface IMergeCase {
  name: string
  note?: string
  origin: 'agent-web-ui' | 'contract'
  input: {
    view: IRecordJson
    stored: IStoredJson | null
    base: { contentAt: number; changeSeq: number; known: number[] } | null
    texts: { voiceMessage?: string } | null
  }
  output: { merged: boolean; record: IRecordJson }
}

export interface ITitleCase {
  name: string
  note?: string
  origin: 'agent-web-ui' | 'contract'
  messages: Msg[]
  texts: { voiceMessage?: string } | null
  title: string
}

export const FIXTURE_FILE = join(FIXTURES_DIR, 'merge', 'cases.json')

// ---- authoring

const msg = (id: string, role: string, content: string, extra: Msg = {}): Msg => ({
  id,
  role,
  content,
  pending: false,
  ...extra,
})
const user = (id: string, content: string, extra: Msg = {}): Msg => msg(id, 'user', content, extra)
const bot = (id: string, content: string, extra: Msg = {}): Msg =>
  msg(id, 'assistant', content, extra)
const tokens = (total: number): Msg => ({ totalTokens: total })

const record = (o: Partial<IRecordJson>): IRecordJson => ({
  id: 'c',
  title: 'title',
  createdAt: 1,
  contentAt: 20,
  usage: null,
  source: null,
  messages: [],
  ...o,
})

// ---- what the real functions answer

// The TypeScript ChatRecord of a record (`updatedAt` is the header's `contentAt`).
const toTs = (r: IRecordJson, own: Msg[]): Record<string, unknown> => ({
  id: r.id,
  title: r.title,
  createdAt: r.createdAt,
  updatedAt: r.contentAt,
  source: r.source,
  ...(r.usage === null ? {} : { totalUsage: r.usage }),
  messages: own,
})
const fromTs = (r: Record<string, unknown>): IRecordJson => ({
  id: r.id as string,
  title: r.title as string,
  createdAt: r.createdAt as number,
  contentAt: r.updatedAt as number,
  usage: (r.totalUsage ?? null) as Json,
  source: (r.source ?? null) as string | null,
  messages: JSON.parse(JSON.stringify(r.messages)) as Msg[],
})

export const answer = (input: IMergeCase['input']): IMergeCase['output'] => {
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
  const viewMessages = clone(input.view.messages)
  const view = toTs(input.view, viewMessages)
  const stored = input.stored ? toTs(input.stored, clone(input.stored.messages)) : undefined
  const base = input.base
    ? {
        updatedAt: input.base.contentAt,
        known: new Set(input.base.known.map((i) => viewMessages[i]!)),
      }
    : undefined
  const out = (
    mergeChatRecord as unknown as (
      v: unknown,
      s: unknown,
      b: unknown,
      t: unknown,
    ) => { record: Record<string, unknown>; merged: boolean }
  )(view, stored, base, input.texts ?? undefined)
  return { merged: out.merged, record: fromTs(out.record) }
}

export const titleOf = (messages: Msg[], texts: ITitleCase['texts']): string =>
  (chatTitle as unknown as (m: unknown, t: unknown) => string)(
    JSON.parse(JSON.stringify(messages)),
    texts ?? undefined,
  )

// ---- the cases

// What the author writes of a case: the stored chat and the base as the web function sees them,
// by times. The contract tells "saved since" by the store's counter instead, so the generator gives
// the counter the value that says what the times say: the window read the chat at `READ_SEQ`; the
// stored chat is at the next number when it says another time than the base, at the same one when
// it says the same.
const READ_SEQ = 10
interface IAuthored {
  view: IRecordJson
  stored?: IRecordJson | null
  base?: { contentAt: number; known: number[] } | null
  texts?: { voiceMessage?: string } | null
}

const merge = (name: string, note: string | undefined, input: IAuthored): IMergeCase => {
  const { stored, base } = { stored: null, base: null, ...input }
  const full: IMergeCase['input'] = {
    stored: stored
      ? {
          ...stored,
          changeSeq: base && stored.contentAt !== base.contentAt ? READ_SEQ + 1 : READ_SEQ,
        }
      : null,
    base: base ? { contentAt: base.contentAt, changeSeq: READ_SEQ, known: base.known } : null,
    texts: input.texts ?? null,
    view: input.view,
  }
  // The function's answer, but for the one thing the contract does otherwise on every path: the
  // header's `contentAt` is the greater of the stored one and the view's, never moved back.
  const web = answer(full)
  const contentAt = full.stored
    ? Math.max(full.stored.contentAt, full.view.contentAt)
    : web.record.contentAt
  const same = contentAt === web.record.contentAt
  return {
    name,
    ...(same
      ? note
        ? { note }
        : {}
      : {
          note: `${note ? `${note} ` : ''}The function writes \`contentAt\` ${web.record.contentAt} (over a stored chat always a later time than its own); the contract keeps the greater of the stored one and the view's, ${contentAt}.`,
        }),
    origin: same ? 'agent-web-ui' : 'contract',
    input: full,
    output: { merged: web.merged, record: { ...web.record, contentAt } },
  }
}

const hello = [user('msg-0', 'hello'), bot('msg-1', 'Hi.')]
// A turn: the user's goal and the answer, both stamped with when the turn began.
const turn = (ids: [string, string], goal: string, said: string, at: number, extra: Msg = {}) => [
  user(ids[0], goal, { startedAt: at }),
  bot(ids[1], said, { startedAt: at, ...extra }),
]

export const mergeCases = (): IMergeCase[] => {
  const cases: IMergeCase[] = []
  const later = [
    user('msg-0', 'later', { startedAt: 200 }),
    bot('msg-1', 'Later.', { startedAt: 200 }),
  ]
  const mine = [user('m-1', 'mine', { startedAt: 100 }), bot('m-2', 'Mine.', { startedAt: 100 })]
  // The whole stored chat of the placement cases: this window saved nothing of its own yet.
  const placing = (stored: Msg[], own: Msg[], name: string, note?: string): void => {
    cases.push(
      merge(name, note, {
        view: record({ contentAt: 30, messages: own }),
        stored: record({ contentAt: 20, messages: stored }),
        base: { contentAt: 10, known: [] },
      }),
    )
  }

  cases.push(
    merge(
      'first-save',
      'Nothing stored: the view as it is, minus a turn followed from another window.',
      {
        view: record({
          title: 'hello',
          messages: [...hello, user('msg-2', 'followed', { remote: true }), bot('msg-3', 'Yes.')],
        }),
      },
    ),
    merge(
      'nobody-saved-since',
      'Stored is no newer than what the window read (equal): its view wins - an edit, a trim, its title and usage.',
      {
        view: record({
          title: 'my own title',
          contentAt: 60,
          usage: tokens(9),
          messages: [
            user('msg-0', 'hello'),
            bot('msg-1', 'Hi, edited.'),
            bot('msg-2', 'More.', { remote: true }),
          ],
        }),
        stored: record({
          contentAt: 50,
          title: 'hello',
          messages: [...hello, bot('msg-2', 'Gone.')],
        }),
        base: { contentAt: 50, known: [0] },
      },
    ),
    merge('stored-older-than-base', undefined, {
      view: record({ contentAt: 60, messages: [user('msg-0', 'only mine')] }),
      stored: record({ contentAt: 40, messages: hello }),
      base: { contentAt: 50, known: [] },
    }),
    merge(
      'other-window-saved-since',
      'Both windows numbered their new messages msg-2, msg-3: the own ones are renumbered past the stored ones, the usage is summed.',
      {
        view: record({
          contentAt: 30,
          usage: tokens(10),
          messages: [
            ...hello,
            user('msg-2', 'A job'),
            bot('msg-3', 'A.', { usage: { inputTokens: 4, outputTokens: 3, totalTokens: 7 } }),
          ],
        }),
        stored: record({
          contentAt: 20,
          title: 'hello',
          usage: { inputTokens: 60, outputTokens: 40, totalTokens: 100 },
          messages: [
            ...hello,
            user('msg-2', 'B job', { startedAt: 200 }),
            bot('msg-3', 'B.', { startedAt: 200 }),
          ],
        }),
        base: { contentAt: 10, known: [0, 1] },
      },
    ),
    merge('chat-the-window-never-read', 'No base: everything of the view is its own.', {
      view: record({
        contentAt: 30,
        title: 'mine',
        messages: [user('msg-0', 'mine'), bot('msg-1', 'Mine.')],
      }),
      stored: record({ contentAt: 20, title: 'hello', messages: hello }),
    }),
    merge(
      'edited-copy-is-own',
      "Known by position, not by id: an edited copy of a message is the window's own and is added after the stored one.",
      {
        view: record({ contentAt: 30, messages: [user('msg-0', 'hello, edited'), hello[1]!] }),
        stored: record({ contentAt: 20, messages: hello }),
        base: { contentAt: 10, known: [1] },
      },
    ),
    merge(
      'dropped-stays-dropped',
      'The window reset or trimmed its view: nothing of its own, and what it dropped is not brought back or taken from the stored chat.',
      {
        view: record({ contentAt: 30, title: 'x', messages: [hello[0]!] }),
        stored: record({
          contentAt: 20,
          messages: [...hello, user('msg-2', 'from B', { startedAt: 90 })],
        }),
        base: { contentAt: 10, known: [0] },
      },
    ),
    merge(
      'remote-turn-never-saved',
      "A turn followed from another window is not the window's own, known or not.",
      {
        view: record({
          contentAt: 30,
          messages: [
            ...hello,
            user('msg-2', 'relayed', { remote: true, startedAt: 100 }),
            bot('msg-3', 'Relayed.', { remote: true, startedAt: 100 }),
            ...turn(['msg-4', 'msg-5'], 'mine', 'Mine.', 120),
          ],
        }),
        stored: record({ contentAt: 20, messages: hello }),
        base: { contentAt: 10, known: [0, 1] },
      },
    ),
  )

  placing(
    [...hello, ...turn(['msg-2', 'msg-3'], 'second job', 'Second.', 200)],
    turn(['msg-2', 'msg-3'], 'first job', 'First.', 100),
    'late-turn-keeps-its-place',
    'This window was frozen: its turn began before the stored one, so it goes before it.',
  )
  placing(
    [...hello, ...turn(['msg-2', 'msg-3'], 'second job', 'Second.', 200)],
    [
      ...turn(['x-1', 'x-2'], 'first job', 'First.', 100),
      ...turn(['x-3', 'x-4'], 'third job', 'Third.', 300),
    ],
    'own-turns-around-a-stored-one',
    'One own turn before the stored turn, one after.',
  )
  placing(
    [
      user('msg-0', 'old'),
      bot('msg-1', 'Old.'),
      ...later.map((m, i) => ({ ...m, id: `msg-${i + 2}` })),
    ],
    mine,
    'untimed-stored-never-passed',
    'A chat saved before turns had times: the own after the old ones, still before a later timed turn.',
  )
  placing(
    [
      user('msg-0', 'early', { startedAt: 50 }),
      bot('msg-1', 'refused'),
      ...later.map((m, i) => ({ ...m, id: `msg-${i + 2}` })),
    ],
    mine,
    'untimed-in-the-middle',
    'A stored message without a time is never passed, even with a later turn after it.',
  )
  placing(
    [
      user('msg-0', 'early', { startedAt: 50 }),
      bot('msg-1', 'refused'),
      ...later.map((m, i) => ({ ...m, id: `msg-${i + 2}` })),
    ],
    [user('m-1', 'older', { startedAt: 30 }), bot('m-2', 'Older.', { startedAt: 30 })],
    'older-than-what-is-before-an-untimed',
    'The own turn began before a stored one, but an untimed stored message lies between: it goes after the untimed one, never before it.',
  )
  placing(
    later.map((m) => ({ ...m, startedAt: 100 })),
    mine,
    'equal-time-stored-first',
  )
  placing(
    later,
    [mine[0]!, bot('m-3', 'no time'), mine[1]!],
    'own-untimed-after-everything',
    'An own message without a time goes after all that is stored, and so does every own one after it.',
  )
  placing(
    [user('msg-0', 'old'), bot('msg-1', 'Old.')],
    [user('m-1', 'mine'), bot('m-2', 'Mine.')],
    'no-times-at-all',
  )
  for (const [label, value] of [
    ['a-string', '300'],
    ['null', null],
    ['an-object', { at: 300 }],
  ] as [string, Json][]) {
    placing(
      later.map((m) => ({ ...m, startedAt: value })),
      mine,
      `stored-time-is-${label}`,
      'What is not a number is no time: never passed.',
    )
  }

  placing(
    [
      user('msg-3', 'a'),
      bot('abc', 'b'),
      user('msg-10', 'c'),
      bot('msg-007', 'd'),
      user('x-msg-99', 'e'),
      bot('msg-1a', 'f'),
      user('msg-', 'g'),
    ],
    [user('m-1', 'one'), bot('m-2', 'two'), user('m-3', 'three')],
    'renumber-past-the-highest',
    'Only `msg-<digits>` counts (msg-007 is 7); the next is past the highest.',
  )
  placing(
    [
      user('9f1c0d1e-0000-4000-8000-000000000001', 'uuid'),
      bot('9f1c0d1e-0000-4000-8000-000000000002', 'ids'),
    ],
    [user('m-1', 'one'), bot('m-2', 'two')],
    'renumber-without-numbered-ids',
    'No `msg-<n>` among the stored ones: start at msg-0.',
  )
  cases.push(
    merge('stored-without-messages', undefined, {
      view: record({ contentAt: 30, title: 'mine', messages: [user('msg-0', 'mine')] }),
      stored: record({ contentAt: 20, title: 'New chat', messages: [] }),
      base: { contentAt: 10, known: [] },
    }),
    merge(
      'nothing-new-nothing-own',
      'A merge with nothing to add: the stored messages, their title and usage (every key present).',
      {
        view: record({ contentAt: 30, messages: [] }),
        stored: record({ contentAt: 20, title: 'whatever', messages: hello }),
      },
    ),
    merge(
      'usage-summed',
      'Only the own ASSISTANT messages add their usage; keys the stored total has besides the six are kept.',
      {
        view: record({
          contentAt: 30,
          usage: tokens(1),
          messages: [
            user('m-1', 'q', { usage: tokens(1000) }),
            bot('m-2', 'a', {
              usage: {
                inputTokens: 5,
                outputTokens: 2,
                totalTokens: 7,
                reasoningTokens: 3,
                cachedInputTokens: 1,
              },
            }),
            bot('m-3', 'b'),
            bot('m-4', 'c', { usage: { totalTokens: 10, cacheWriteTokens: 4 } }),
          ],
        }),
        stored: record({
          contentAt: 20,
          usage: { inputTokens: 3, totalTokens: 100, models: 2 },
          messages: hello,
        }),
        base: { contentAt: 10, known: [] },
      },
    ),
    merge(
      'usage-media-and-decisions',
      'Every counter of the own answers is summed, not the token counts only. One besides the tokens that comes to nothing is left out; what only the stored total holds stays.',
      {
        view: record({
          contentAt: 30,
          messages: [
            user('m-1', 'q', { usage: { mediaCalls: 1000 } }),
            bot('m-2', 'a', {
              usage: {
                inputTokens: 5,
                outputTokens: 2,
                totalTokens: 7,
                mediaCalls: 2,
                imagesGenerated: 1,
                transcriptionSeconds: 1.5,
                decisionCalls: 0,
              },
            }),
            bot('m-3', 'b', {
              usage: {
                totalTokens: 1,
                mediaCalls: 1,
                speechCharacters: 120,
                transcriptionSeconds: 2.25,
                imagesGenerated: 'two',
              },
            }),
          ],
        }),
        stored: record({
          contentAt: 20,
          usage: { totalTokens: 100, mediaCalls: 4, decisionCalls: 0, otherCalls: 0, cost: 'n/a' },
          messages: hello,
        }),
        base: { contentAt: 10, known: [] },
      },
    ),
    merge('usage-of-nothing', 'No usage anywhere: all six keys are 0.', {
      view: record({ contentAt: 30, messages: [user('m-1', 'q'), bot('m-2', 'a')] }),
      stored: record({ contentAt: 20, usage: null, messages: hello }),
    }),
    merge(
      'title-follows-the-merged-chat',
      'The title is made again from the merged messages (here the first one is a recording).',
      {
        view: record({
          contentAt: 30,
          title: 'view title',
          messages: [user('m-1', 'later question')],
        }),
        stored: record({
          contentAt: 20,
          title: 'stale',
          messages: [
            user('msg-0', '', { attachments: [{ name: 'a.m4a', mediaType: 'audio/mp4' }] }),
            bot('msg-1', 'It is noon.', {
              transcripts: [{ source: 'attachment', text: ' what is  the\ntime ' }],
            }),
          ],
        }),
        base: { contentAt: 10, known: [] },
      },
    ),
    merge(
      'created-at-source-and-content-at',
      "The stored `createdAt` wins; `source` and `contentAt` are the view's.",
      {
        view: record({
          createdAt: 5,
          contentAt: 99,
          source: 'device',
          messages: [user('m-1', 'q')],
        }),
        stored: record({ createdAt: 1, contentAt: 20, source: 'web', messages: hello }),
        base: { contentAt: 10, known: [] },
      },
    ),
  )

  cases.push(
    merge(
      'title-control-characters',
      'The escape codes of pasted terminal output and the stray bytes of a PDF are dropped from a title, not made into spaces; the message keeps them.',
      {
        view: record({ contentAt: 30, title: 'view', messages: [user('m-1', 'later')] }),
        stored: record({
          contentAt: 20,
          title: 'stale',
          messages: [
            user('msg-0', '\u001b[31mERROR\u001b[0m\u0002 in\u0008 the\u007f build\u000e \u001f '),
            bot('msg-1', 'ok'),
          ],
        }),
        base: { contentAt: 10, known: [] },
      },
    ),
    merge('title-white-space', 'The merged title is the first user message on one line.', {
      view: record({ contentAt: 30, title: 'view', messages: [user('m-1', 'later')] }),
      stored: record({
        contentAt: 20,
        title: 'stale',
        messages: [
          user('msg-0', ' \u00a0 Plan\u3000the \ufefftrip\n\n for  May \u2028 '),
          bot('msg-1', 'ok'),
        ],
      }),
      base: { contentAt: 10, known: [] },
    }),
    merge(
      'title-cut',
      'Longer than 60 UTF-16 units: the first 59 and an ellipsis (counted in units, not in characters).',
      {
        view: record({ contentAt: 30, title: 'view', messages: [user('m-1', 'later')] }),
        stored: record({
          contentAt: 20,
          title: 'stale',
          messages: [user('msg-0', `a${'\u{1F600}'.repeat(30)}`), bot('msg-1', 'ok')],
        }),
        base: { contentAt: 10, known: [] },
      },
    ),
  )

  // Where the contract differs from the function (reference/merge.ts): written by hand.
  const handwritten: IMergeCase = {
    name: 'ids-with-too-many-digits-are-not-numbered',
    note: 'The function reads `msg-<digits>` with Number and loses digits past 2^53; the contract numbers at most 15 digits.',
    origin: 'contract',
    input: {
      view: record({ contentAt: 30, title: 'v', messages: [user('m-1', 'one')] }),
      stored: {
        ...record({
          contentAt: 20,
          messages: [user('msg-1234567890123456', 'long'), bot('msg-4', 'four')],
        }),
        changeSeq: READ_SEQ + 1,
      },
      base: { contentAt: 10, changeSeq: READ_SEQ, known: [] },
      texts: null,
    },
    output: {
      merged: true,
      record: record({
        contentAt: 30,
        title: 'long',
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          reasoningTokens: 0,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
        },
        messages: [
          user('msg-1234567890123456', 'long'),
          bot('msg-4', 'four'),
          user('msg-5', 'one'),
        ],
      }),
    },
  }
  cases.push(handwritten)

  // Where another window's clock has a say: the saved-since test is the counter's, and the header's
  // `contentAt` never moves back. The first two are the function's answers but for `contentAt`
  // (`merge` says so in the note); the third is a save that the times cannot tell.
  const behind = [...hello, ...turn(['msg-2', 'msg-3'], 'their job', 'Theirs.', 200)]
  cases.push(
    merge(
      'slow-clock-keeps-content-at',
      'Another window saved at 500, this one reads it and saves at 300 (its clock is behind): nobody saved since, the view is saved as it is.',
      {
        view: record({
          contentAt: 300,
          title: 'hello',
          messages: [...behind, user('msg-4', 'mine')],
        }),
        stored: record({ contentAt: 500, title: 'hello', messages: behind }),
        base: { contentAt: 500, known: [0, 1, 2, 3] },
      },
    ),
    merge(
      'slow-clock-merge-keeps-content-at',
      'The same, but the other window saved once more after this one read: merged, and the header stays at 500.',
      {
        view: record({
          contentAt: 300,
          title: 'hello',
          messages: [
            ...hello,
            user('m-9', 'mine', { startedAt: 100 }),
            bot('m-10', 'Mine.', { startedAt: 100 }),
          ],
        }),
        stored: record({ contentAt: 500, title: 'hello', messages: behind }),
        base: { contentAt: 100, known: [0, 1] },
      },
    ),
  )
  // The window read the chat when it was saved at 500 (by counter 10); the other window saved
  // again in that same millisecond (counter 11). Times: equal, so "nobody saved since" - and the
  // other window's turn would be deleted. The counter says it was.
  const sameMillisecond = merge('saved-since-in-the-same-millisecond', undefined, {
    view: record({
      contentAt: 500,
      title: 'hello',
      messages: [
        ...hello,
        user('m-9', 'mine', { startedAt: 100 }),
        bot('m-10', 'Mine.', { startedAt: 100 }),
      ],
    }),
    stored: record({ contentAt: 500, title: 'hello', messages: behind }),
    base: { contentAt: 100, known: [0, 1] },
  })
  cases.push({
    ...sameMillisecond,
    note: 'The window read the chat saved at 500; another window saved again with that very time (a release whose saves say the writer\'s own clock). The times are equal, so the function takes it for "nobody saved since" and deletes that turn; the counter says it was saved.',
    origin: 'contract',
    input: {
      ...sameMillisecond.input,
      base: { ...sameMillisecond.input.base!, contentAt: 500 },
    },
  })
  return cases
}

const FILLER = 'x'.repeat(58)
export const titleCases = (): ITitleCase[] => {
  const cases: ITitleCase[] = []
  const t = (
    name: string,
    messages: Msg[],
    texts: ITitleCase['texts'] = null,
    note?: string,
  ): void => {
    cases.push({
      name,
      ...(note ? { note } : {}),
      origin: 'agent-web-ui',
      messages,
      texts,
      title: titleOf(messages, texts),
    })
  }
  const q = (content: string): Msg[] => [user('m', content)]
  const audio = { name: 'voice.m4a', mediaType: 'audio/mp4' }
  const image = { name: 'photo.png', mediaType: 'image/png' }
  const withFiles = (files: Msg[], rest: Msg[] = []): Msg[] => [
    user('m', '', { attachments: files }),
    ...rest,
  ]

  t('plain', q('hello'))
  t('white-space-collapsed', q('  a \t b\n\n c  '))
  t(
    'unicode-white-space',
    q('\u00a0\u3000x\u2003\u2028y\ufeff\u202fz\u2009'),
    null,
    'No-break, ideographic, em, line separator, narrow no-break, thin spaces and U+FEFF are white space.',
  )
  t('not-white-space', q('a\u0085b\u200bc\u180ed'), null, 'U+0085, U+200B and U+180E are not.')
  t(
    'control-characters',
    q('\u001b[31mERROR\u001b[0m\u0002 in\u0008 the\u0000 build\u007f'),
    null,
    'The C0 controls that are not white space, and DEL, are dropped.',
  )
  t('only-control-characters', q('\u0002\u0003 \u001b'))
  t(
    'control-characters-do-not-count-for-the-cut',
    q(`${'x'.repeat(30)}${'\u0001'.repeat(30)}${'y'.repeat(30)}`),
  )
  t('c1-controls-stay', q('a\u0080b\u009fc'))
  t(
    'control-characters-in-what-was-heard',
    withFiles(
      [audio],
      [bot('a', 'ok', { transcripts: [{ source: 'attachment', text: 'the\u0007 time' }] })],
    ),
  )
  t(
    'control-characters-in-names',
    withFiles(
      [{ name: 'a\u0007b.png', mediaType: 'image/png' }],
      [bot('a', 'ok', { transcripts: [{ source: 'attachment', text: '\u0001\u0002' }] })],
    ),
  )
  t('exactly-sixty', q('x'.repeat(60)))
  t('sixty-one', q('x'.repeat(61)))
  t('long-words-collapsed-before-the-cut', q(`${'ab '.repeat(40)}`))
  t(
    'astral-before-the-cut',
    q(`a${'😀'.repeat(30)}`),
    null,
    'Length in UTF-16 units: 61, so cut; the cut falls between two pairs.',
  )
  t('astral-within-sixty-units', q('😀'.repeat(30)), null, '60 units: not cut.')
  t('nothing-said', q(''))
  t('only-white-space', q(' \n\t '))
  t('no-messages', [])
  t('no-user-message', [bot('m', 'an answer')])
  t('first-user-message-only', [user('m1', ''), user('m2', 'second')])
  t('content-wins-over-attachments', [user('m', 'say it', { attachments: [audio] })])
  t('voice-message', withFiles([audio]))
  t('voice-message-words', withFiles([audio]), { voiceMessage: 'Голосовое сообщение' })
  t('voice-message-words-empty', withFiles([audio]), { voiceMessage: '' })
  t('audio-in-any-case', withFiles([{ name: 'x', mediaType: 'Audio/MPEG' }]))
  t('files-by-name', withFiles([image, { name: 'notes.txt', mediaType: 'text/plain' }]))
  t('audio-and-image-by-name', withFiles([audio, image]))
  t(
    'what-was-heard',
    withFiles(
      [audio],
      [bot('a', 'ok', { transcripts: [{ source: 'attachment', text: '  what\nis the  time ' }] })],
    ),
  )
  t(
    'heard-only-from-the-first-answer',
    withFiles(
      [audio],
      [bot('a', 'ok'), bot('b', 'ok', { transcripts: [{ source: 'attachment', text: 'late' }] })],
    ),
  )
  t(
    'heard-by-another-source-is-not-it',
    withFiles([image], [bot('a', 'ok', { transcripts: [{ source: 'image', text: 'a cat' }] })]),
  )
  t(
    'heard-nothing',
    withFiles([audio], [bot('a', 'ok', { transcripts: [{ source: 'attachment', text: ' \n ' }] })]),
  )
  t('answer-before-the-question-is-not-it', [
    bot('a', 'hm', { transcripts: [{ source: 'attachment', text: 'early' }] }),
    ...withFiles([audio]),
  ])
  t(
    'heard-and-long',
    withFiles(
      [audio],
      [bot('a', 'ok', { transcripts: [{ source: 'attachment', text: 'w'.repeat(80) }] })],
    ),
  )

  // Where the contract differs: a cut that would split a surrogate pair is made one unit earlier.
  const split = q(`${FILLER}😀${'y'.repeat(10)}`)
  cases.push({
    name: 'cut-never-splits-a-pair',
    note: 'The function leaves half of the pair; the contract cuts before it.',
    origin: 'contract',
    messages: split,
    texts: null,
    title: `${FILLER.slice(0, 58)}…`,
  })
  return cases
}

export const buildFixture = (): string => {
  const doc = {
    protocolVersion: '1',
    description:
      'The rules of saving a chat that another window may have saved: `merge` cases are the inputs of `mergeChat` and its answer, `titles` the title of a chat. Written by storage/scripts/merge-fixtures.ts from @dudko.dev/agent-web-ui; an `origin: "contract"` case is where the contract differs from it. A message is a ChatMessage object; `known` lists the indexes of `view.messages` the window already knew.',
    merge: mergeCases(),
    titles: titleCases(),
  }
  return `${pretty(doc)}\n`
}

// Whether the file on disk is what the real functions answer today.
export const staleMerge = (): boolean => {
  try {
    return readFileSync(FIXTURE_FILE, 'utf8') !== buildFixture()
  } catch {
    return true
  }
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const { values } = parseArgs({ options: { check: { type: 'boolean', default: false } } })
  if (values.check) {
    if (staleMerge()) {
      console.error(
        'storage/fixtures/merge/cases.json is stale: run `pnpm --filter @dudko.dev/agent-protocol storage:merge`',
      )
      process.exit(1)
    }
    console.log('merge fixtures are up to date')
  } else {
    writeFileSync(FIXTURE_FILE, buildFixture())
    console.log(`wrote ${FIXTURE_FILE}`)
  }
}
