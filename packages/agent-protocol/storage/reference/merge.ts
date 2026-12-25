// The rules of saving a chat that another window may have saved too - `mergeChatRecord` of
// @dudko.dev/agent-web-ui (packages/agent-web-ui/src/chat-history.ts) as a contract: pure
// functions over JSON, with no store in them, so a backend in any language can be held to the same
// fixtures (fixtures/merge/cases.json, generated from the real function; fixtures/merge/ord.json).
//
// The port operation `messages.saveChat` is these rules plus rows: it reads the stored chat, runs
// `mergeChat`, gives every message a position with `placeOrds`, and writes what changed - all in
// one transaction (reference/memory.ts).
//
// Where this differs from the TypeScript function, on purpose (each is a value no real chat has,
// and each is in the fixtures marked `origin: "contract"`):
//   - an id `msg-<digits>` with more than 15 digits is not numbered (the TypeScript one reads it
//     with `Number`, which loses digits; a port with 64-bit integers would disagree);
//   - a title's cut never splits a surrogate pair (the TypeScript one can leave half of one, which
//     a UTF-8 store cannot hold);
//   - a value that is not of the type the rules read (a `startedAt` that is a string, a `content`
//     that is a number) counts as absent, where the TypeScript one would throw or concatenate;
//   - "saved since" is told by the store's own counter (`changeSeq`), never by a clock: the
//     TypeScript one compares the times written (`updatedAt`). It writes a later time than the
//     stored one, but a window of a release before that writes its own clock's, which may be the
//     very time the reader saw - and then it overwrites what that window saved, a message lost.
//     The record's `contentAt` is the greater of the stored one and the view's, so a slow clock
//     never moves it back either.
//
// `faults` makes a deliberately wrong variant (see memory.ts): each breaks one rule below, and
// some fixture or scenario must catch it.

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Obj = { [key: string]: Json }

// The wrong variants (`faults`), each breaking one rule of this file; a fixture or a scenario must
// fail for every one (tests/merge.test.ts, tests/mutants.test.ts).
export const MERGE_FAULTS = [
  'mergeNoRenumber',
  'renumberFromCount',
  'mergeAppendOnly',
  'mergeUntimedPassed',
  'mergeEqualTimePassed',
  'mergeKnownByCount',
  'mergeNoUsageSum',
  'mergeViewTitle',
  'mergeViewCreatedAt',
  'mergeEqualIsNewer',
  'mergeSavedByTime',
  'mergeContentAtMovesBack',
  'mergeKeepsRemote',
  'mergeTokenUsageOnly',
  'mergeKeepsZeroCounters',
  'titleKeepsControls',
  'titleAsciiSpace',
  'titleCodePointLength',
  'ordRewriteAll',
  'ordNoGuard',
] as const
export type MergeFault = (typeof MERGE_FAULTS)[number]

export type Faults = ReadonlySet<string>
const NONE: Faults = new Set()

// A chat as the rules see it. `messages` are the chat's ChatMessage objects in reading order.
export interface IChatRecord {
  id: string
  title: string
  createdAt: number
  contentAt: number
  usage: Json
  source: string | null
  messages: Json[]
}

// The chat as the store holds it: the record and the header's `changeSeq`, the number the store
// gave it when it last wrote it (no clock has a say in it).
export interface IStoredChat extends IChatRecord {
  changeSeq: number
}

// What a window last read or wrote of the chat: the header's `changeSeq` and `contentAt` it saw,
// and which of the view's messages it already knew - by position in `view.messages` (the
// TypeScript function compares the objects themselves; an edited copy of a known message is a new
// object, so it is not listed). Only `changeSeq` decides whether the chat was saved since; a
// window takes it from the answer of its own last save, or from the last read of the chat.
export interface IMergeBase {
  contentAt: number
  changeSeq: number
  known: number[]
}

export interface IMergeInput {
  view: IChatRecord
  stored: IStoredChat | null
  base: IMergeBase | null
  texts: { voiceMessage?: string } | null
}

// Where a message of the result came from: the stored chat, or the view (an index into
// `view.messages`).
export type Placed = { source: 'stored' | 'view'; index: number }

export interface IMergeOutput {
  merged: boolean
  record: IChatRecord
  placed: Placed[]
}

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const field = (m: Json | undefined, key: string): Json | undefined =>
  isObj(m) ? m[key] : undefined

// ---- the title

// What `\s` and `String.trim` call white space in ECMAScript - spelled out, because another
// language's own idea of it differs (Rust's and Go's take U+0085 and leave U+FEFF out).
const WS = '\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff'
const WS_RUN = new RegExp(`[${WS}]+`, 'g')
const ASCII_WS_RUN = /[ \t\n\r]+/g

// The C0 controls that are not white space, and DEL: the escape codes of pasted terminal output,
// what a PDF's text carries.
const CONTROL = /[\u0000-\u0008\u000e-\u001f\u007f]/g

// A text on one line: the control characters dropped, then runs of white space become one space,
// none at either end.
export const oneLine = (text: unknown, faults: Faults = NONE): string => {
  const raw = str(text)
  return (faults.has('titleKeepsControls') ? raw : raw.replace(CONTROL, ''))
    .replace(faults.has('titleAsciiSpace') ? ASCII_WS_RUN : WS_RUN, ' ')
    .replace(/^ /, '')
    .replace(/ $/, '')
}

const TITLE_MAX = 60

// A message of attachments only, in words: `voiceMessage` when every attachment is audio (the
// media type's start, `audio/`, in any case of ASCII letters), else the files' names.
export const attachmentsText = (
  attachments: Json[],
  texts: { voiceMessage?: string } | null,
): string =>
  attachments.length > 0 &&
  attachments.every((a) => str(field(a, 'mediaType')).toLowerCase().startsWith('audio/'))
    ? typeof texts?.voiceMessage === 'string'
      ? texts.voiceMessage
      : 'Voice message'
    : attachments.map((a) => str(field(a, 'name'))).join(', ')

// A chat's title: its first user message on one line; when that is attachments only, what the
// next answer transcribed of them, else `attachmentsText`; 'New chat' when there is nothing.
// Longer than 60 UTF-16 code units: the first 59, cut where a pair of units is not split, and '…'.
export const chatTitle = (
  messages: Json[],
  texts: { voiceMessage?: string } | null = null,
  faults: Faults = NONE,
): string => {
  const at = messages.findIndex((m) => field(m, 'role') === 'user')
  const user = at >= 0 ? messages[at] : undefined
  let first = oneLine(field(user, 'content'), faults)
  const attachments = field(user, 'attachments')
  if (!first && Array.isArray(attachments) && attachments.length > 0) {
    const answer = messages.slice(at + 1).find((m) => field(m, 'role') === 'assistant')
    const transcripts = field(answer, 'transcripts')
    const heard = Array.isArray(transcripts)
      ? transcripts.find((t) => field(t, 'source') === 'attachment')
      : undefined
    first =
      oneLine(field(heard, 'text'), faults) || oneLine(attachmentsText(attachments, texts), faults)
  }
  if (!first) return 'New chat'
  if (faults.has('titleCodePointLength')) {
    const points = [...first]
    return points.length > TITLE_MAX ? `${points.slice(0, TITLE_MAX - 1).join('')}…` : first
  }
  if (first.length <= TITLE_MAX) return first
  let cut = TITLE_MAX - 1
  const last = first.charCodeAt(cut - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut -= 1
  return `${first.slice(0, cut)}…`
}

// ---- the usage

const USAGE_KEYS = [
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'reasoningTokens',
  'cachedInputTokens',
  'cacheWriteTokens',
] as const

// The stored total plus the usage of the given messages, counter by counter: every number a usage
// holds, so the media and decision calls of a turn merged in are counted too. The six token counts
// are all present (0 when nowhere); another counter a message has is left out when it comes to
// nothing; what only the stored total holds is kept as it is.
export const sumUsage = (base: Json, more: Json[], faults: Faults = NONE): Obj => {
  const out: Obj = isObj(base) ? { ...base } : {}
  const tokens: readonly string[] = USAGE_KEYS
  const summed = new Set<string>()
  for (const u of more) {
    for (const [key, n] of Object.entries(isObj(u) ? u : {})) {
      if (typeof n !== 'number' || !Number.isFinite(n)) continue
      if (faults.has('mergeTokenUsageOnly') && !tokens.includes(key)) continue
      out[key] = num(out[key]) + n
      summed.add(key)
    }
  }
  for (const key of summed) {
    if (faults.has('mergeKeepsZeroCounters') || tokens.includes(key)) continue
    if (!(num(out[key]) > 0)) delete out[key]
  }
  for (const key of USAGE_KEYS) out[key] = num(out[key])
  return out
}

// ---- the ids

// Ids for messages appended after `after`'s: past the highest `msg-<n>` among them (n: up to 15
// decimal digits; none: start at 0), so none collide.
const nextIds = (after: Json[], count: number, faults: Faults): string[] => {
  let top = -1
  for (const m of after) {
    const hit = /^msg-([0-9]{1,15})$/.exec(str(field(m, 'id')))
    if (hit) top = Math.max(top, Number(hit[1]))
  }
  if (faults.has('renumberFromCount')) top = after.length - 1
  return Array.from({ length: count }, (_, i) => `msg-${top + 1 + i}`)
}

// ---- the place of a turn

// When a message's turn began, if it says (`startedAt`, a number).
const turnAt = (m: Json): number | undefined => {
  const at = field(m, 'startedAt')
  return typeof at === 'number' && Number.isFinite(at) ? at : undefined
}

// The stored messages with the own ones (in their order) among them, each where its turn
// belongs: after every stored message, except a stored turn that began LATER - another window's,
// run once this window's had given the session back and saved first - which it goes before. Only
// what the times tell: a stored message without one is never passed (a chat saved before turns
// had times merges as it always did: the own after it), nor is one of the same time, and an own
// message without one goes after all that is stored. It only inserts: nothing is dropped, doubled
// or moved among the stored ones.
const placeByTurn = <T>(
  stored: { json: Json; item: T }[],
  own: { json: Json; item: T }[],
  faults: Faults,
): T[] => {
  if (faults.has('mergeAppendOnly')) return [...stored, ...own].map((x) => x.item)
  const passable = faults.has('mergeUntimedPassed')
  // The stored messages that may be passed: those after the last one without a time.
  let i = stored.length
  if (!passable) while (i > 0 && turnAt(stored[i - 1]!.json) !== undefined) i -= 1
  else i = 0
  const out = stored.slice(0, i).map((x) => x.item)
  for (const m of own) {
    const at = turnAt(m.json)
    // Every stored message up to the first whose turn began after this one's (all of them when
    // this one has no time).
    while (i < stored.length) {
      const theirs = turnAt(stored[i]!.json)
      const pass =
        at === undefined
          ? true
          : theirs === undefined
            ? passable
            : faults.has('mergeEqualTimePassed')
              ? theirs < at
              : theirs <= at
      if (!pass) break
      out.push(stored[i]!.item)
      i += 1
    }
    out.push(m.item)
  }
  return [...out, ...stored.slice(i).map((x) => x.item)]
}

// ---- the merge

const isRemote = (m: Json): boolean => field(m, 'remote') === true

// The record to save. A turn this window only followed from another (`remote`) is never saved from
// here. When another window saved the chat after this one last read or wrote it (the stored
// `changeSeq` is greater than the base's) or saved a chat this one never read (no base) THAT record
// is the truth for everything that is not this window's own: the own new messages - those not in
// `base.known` - go after it, renumbered past its ids, each before a stored turn that began after
// its own. Otherwise (nobody saved since, or there is nothing stored) the view is saved as it is,
// minus the remote messages. Either way the `contentAt` of the result is the greater of the stored
// one and the view's: a window with a slow clock does not move it back.
export const mergeChat = (input: IMergeInput, faults: Faults = NONE): IMergeOutput => {
  const { view, stored, base, texts } = input
  const viewIdx = view.messages
    .map((_, i) => i)
    .filter((i) => faults.has('mergeKeepsRemote') || !isRemote(view.messages[i]!))
  const savedSince =
    stored !== null &&
    (base === null ||
      (faults.has('mergeSavedByTime')
        ? stored.contentAt > base.contentAt
        : faults.has('mergeEqualIsNewer')
          ? stored.changeSeq >= base.changeSeq
          : stored.changeSeq > base.changeSeq))
  const contentAt =
    stored === null || faults.has('mergeContentAtMovesBack')
      ? view.contentAt
      : Math.max(stored.contentAt, view.contentAt)
  if (stored === null || !savedSince) {
    return {
      merged: false,
      record: { ...view, contentAt, messages: viewIdx.map((i) => view.messages[i]!) },
      placed: viewIdx.map((index) => ({ source: 'view', index })),
    }
  }
  const known = new Set(base?.known ?? [])
  const ownIdx = faults.has('mergeKnownByCount')
    ? viewIdx.slice(base?.known.length ?? 0)
    : viewIdx.filter((i) => !known.has(i))
  const ids = faults.has('mergeNoRenumber')
    ? ownIdx.map((i) => str(field(view.messages[i], 'id')))
    : nextIds(stored.messages, ownIdx.length, faults)
  const own = ownIdx.map((index, n) => {
    const m = view.messages[index]!
    return {
      json: (isObj(m) ? { ...m, id: ids[n]! } : { id: ids[n]! }) as Json,
      item: { source: 'view', index } as Placed,
    }
  })
  const items = stored.messages.map((json, index) => ({
    json,
    item: { source: 'stored', index } as Placed,
  }))
  const placed = placeByTurn(items, own, faults)
  const byPlace = new Map<string, Json>()
  own.forEach((o) => byPlace.set(`view/${o.item.index}`, o.json))
  const messages = placed.map((p) =>
    p.source === 'stored' ? stored.messages[p.index]! : byPlace.get(`view/${p.index}`)!,
  )
  return {
    merged: true,
    record: {
      ...view,
      contentAt,
      createdAt: faults.has('mergeViewCreatedAt') ? view.createdAt : stored.createdAt,
      title: faults.has('mergeViewTitle') ? view.title : chatTitle(messages, texts, faults),
      messages,
      usage: faults.has('mergeNoUsageSum')
        ? view.usage
        : sumUsage(
            stored.usage,
            ownIdx.map((i) => {
              const m = view.messages[i]
              return field(m, 'role') === 'assistant' ? (field(m, 'usage') ?? null) : null
            }),
            faults,
          ),
    },
    placed,
  }
}

// ---- the positions

// A position (`ord`) for each message of the result, in order. `have[i]` is the position the
// message has now (a stored one that stays) or null (a new one). The ones that stay keep theirs
// when they are in strictly increasing order; each run of new ones takes positions after the last
// kept one (+1, +2, ...), before the next (-k ... -1), evenly between the two
// (`p + ((q - p) * j) / (k + 1)`, j = 1..k), or 1..k when there is no kept one; when the result is
// not strictly increasing (a position that has no more precision, a clash) every message is
// numbered 1..n instead - `renumbered`.
export const placeOrds = (
  have: (number | null)[],
  faults: Faults = NONE,
): { ords: number[]; renumbered: boolean } => {
  const n = have.length
  const all = (): { ords: number[]; renumbered: boolean } => ({
    ords: Array.from({ length: n }, (_, i) => i + 1),
    renumbered: true,
  })
  if (faults.has('ordRewriteAll')) return all()
  const guard = !faults.has('ordNoGuard')
  let last = -Infinity
  for (const h of have) {
    if (h === null) continue
    if (guard && !(h > last)) return all()
    last = h
  }
  const ords: number[] = new Array<number>(n)
  let i = 0
  while (i < n) {
    const h = have[i]!
    if (h !== null) {
      ords[i] = h
      i += 1
      continue
    }
    let j = i
    while (j < n && have[j] === null) j += 1
    const k = j - i
    const p = i > 0 ? ords[i - 1]! : undefined
    const q = j < n ? have[j]! : undefined
    for (let m = 1; m <= k; m += 1) {
      ords[i + m - 1] =
        p === undefined && q === undefined
          ? m
          : q === undefined
            ? p! + m
            : p === undefined
              ? q - (k - m + 1)
              : p + ((q - p) * m) / (k + 1)
    }
    i = j
  }
  if (guard) {
    for (let m = 1; m < n; m += 1) if (!(ords[m]! > ords[m - 1]!)) return all()
  }
  return { ords, renumbered: false }
}
