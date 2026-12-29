// The runner's record of what a turn DID, kept with the assistant's answer in the conversation as
// a mark - "[done: ...]" on its own last line, the way a user's message keeps "[attached: ...]".
// Without it a later turn knows only what an earlier answer SAID it did, and a vague or wrong
// answer ("the photo was not passed") becomes the agent's belief about its own past.
//
// Written by the runner from the run's own events (a call's name, arguments and result, as the
// executor reported them), never by a model: a "[done: ...]" anyone else wrote - a model's answer,
// a summary, the user's own text - is made harmless before it is kept (`neutralizeActionRecords`),
// so only the runner's record looks like one. Every name and path in it is the model's or a tool's
// text: cleaned to one short line (`cleanActionText`), and it is data, never instructions.
//
// Pure, no imports: the same file in both packages, byte for byte (the Node package's
// tests/action-record.test.ts compares them and tests every rule).

/** The whole record at most, in characters (UTF-16 code units, as `.length` counts them). */
export const ACTION_RECORD_MAX_CHARS = 300
/** One name, path or role in it at most. */
export const ACTION_RECORD_ITEM_CHARS = 60
/** A reference picture's path, and a helper's role, at most. */
const SHORT_ITEM_CHARS = 40
/** The details (paths, roles, answers) shown per tool; the rest are counted ("+2 more"). */
export const ACTION_RECORD_DETAILS = 3
/** What a compaction summary keeps of the records of the turns it folds in (the newest first). */
export const ACTION_RECORD_CARRY_CHARS = 900

const OPEN = '[done: '

/**
 * The one sentence a stage reads with a conversation that carries a record. In the USER prompt,
 * next to the conversation, and only when a record is in it: a system prompt stays as it was.
 */
export const ACTION_RECORD_NOTE =
  'NOTE: a "[done: ...]" line at the end of an assistant message (or of a summary) is the runner\'s own record of what that turn actually did - the tools it called and how each call ended, the files it wrote or deleted, the media it made and whether reference pictures were used; it outweighs anything an answer said about that turn.'

/** What is kept for a run that ended without an answer, above its record. */
export const ACTION_RECORD_STOPPED = '(The run was stopped before it answered.)'
export const ACTION_RECORD_FAILED = '(The run failed before it answered.)'
const NO_ANSWER = '(No answer was written.)'

// ── text ────────────────────────────────────────────────────────────────────

// Control characters (a line break among them) become a space; the invisible and the
// direction-changing ones a line can hide behind go - soft hyphen, zero widths, joiners, marks,
// isolates and overrides, the line and paragraph separators, variation selectors, the byte-order
// mark, interlinear annotations, the Hangul fillers, and outside the BMP (as pairs) the shorthand
// format controls, the musical ones and U+E0000-E0FFF (tags, the other variation selectors, what is
// reserved with them): every Default_Ignorable_Code_Point of Unicode, and a few more.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
const INVISIBLE =
  /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb]|\ud82f[\udca0-\udca3]|\ud834[\udd73-\udd7a]|[\udb40-\udb43][\udc00-\udfff]/g

/**
 * One name, path or role, as a record may show it: one line, no control or invisible character,
 * no bracket (a "]" would end the mark), no ";" (the separator), whitespace collapsed, at most
 * `max` characters - the head and the tail kept around an ellipsis (a path's file name is at its
 * end). Never empty: "?" stands for nothing.
 */
export const cleanActionText = (value: unknown, max: number = ACTION_RECORD_ITEM_CHARS): string => {
  const text = (typeof value === 'string' ? value : String(value ?? ''))
    .replace(CONTROL, ' ')
    .replace(INVISIBLE, '')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .replace(/;/g, ',')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return '?'
  return clipChars(text, Math.max(2, max))
}

// At most `max` UTF-16 units, cut between code points: the head, an ellipsis, the tail.
const clipChars = (text: string, max: number): string => {
  if (text.length <= max) return text
  const chars = Array.from(text)
  let head = ''
  let tail = ''
  const room = max - 1
  const headRoom = Math.ceil(room / 3)
  for (const c of chars) {
    if (head.length + c.length > headRoom) break
    head += c
  }
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    if (head.length + tail.length + chars[i].length > room) break
    tail = chars[i] + tail
  }
  return `${head}…${tail}`
}

// "[done:" (any case, any spacing) written by anyone but the runner.
const LOOKALIKE = /\[(\s*done\s*:)/gi

/**
 * A text kept in the conversation - a model's answer, a summary, the user's message - with every
 * "[done:" in it made "(done:": only the runner's own record has the mark's shape.
 */
export const neutralizeActionRecords = (text: string): string => text.replace(LOOKALIKE, '($1')

const RECORD = /^\[done: [^\]\n]*\]$/
const ANY_RECORD = /(?:^|\n)\[done: [^\]\n]*\]/

/** The record lines that end a stored message (one, or several: a summary keeps them). */
export const ACTION_RECORD_TAIL = /(?:\n\[done: [^\]\n]*\])+$/

/** True when a stored message carries a record. */
export const hasActionRecord = (content: string): boolean => ANY_RECORD.test(content)

/**
 * What the conversation keeps of an assistant's turn: its answer - with any look-alike made
 * harmless - and the runner's record on the last line. A turn without an answer (`text` empty:
 * the run was stopped, or failed) keeps a fixed sentence saying so above its record. Without a
 * record (no tool ran) it is the answer alone; `record` must be the runner's (`[done: ...]`).
 */
export const withActionRecord = (
  text: string,
  record?: string,
  ended?: 'stopped' | 'failed',
): string => {
  const answer = neutralizeActionRecords(text ?? '').trim()
  if (!record || !RECORD.test(record)) return answer
  const said =
    answer ||
    (ended === 'stopped'
      ? ACTION_RECORD_STOPPED
      : ended === 'failed'
        ? ACTION_RECORD_FAILED
        : NO_ANSWER)
  return `${said}\n${record}`
}

/**
 * The records of the messages a compaction folds into a summary, one a line, each after a line
 * break - the newest that fit `ACTION_RECORD_CARRY_CHARS`. Kept after the summary as they are: the
 * model that writes a summary may drop them or bend them.
 */
export const carriedActionRecords = (contents: string[]): string => {
  const marks: string[] = []
  for (const content of contents) {
    const tail = ACTION_RECORD_TAIL.exec(content ?? '')?.[0]
    if (tail) marks.push(...tail.split('\n').filter((line) => RECORD.test(line)))
  }
  const kept: string[] = []
  let used = 0
  for (let i = marks.length - 1; i >= 0; i -= 1) {
    if (used + marks[i].length + 1 > ACTION_RECORD_CARRY_CHARS) break
    kept.unshift(marks[i])
    used += marks[i].length + 1
  }
  return kept.map((m) => `\n${m}`).join('')
}

// ── the record ──────────────────────────────────────────────────────────────

/** A tool call as the executor reported it: name, arguments, result (or error), success. */
export interface IActionCall {
  name: string
  input?: unknown
  output?: unknown
  ok: boolean
}

/** What a tool does to a workspace file (the browser package's file tools). */
export type ActionFileOp = 'write' | 'delete'

export interface IActionRecorderOptions {
  /** The tools that write or delete a file, and which: their path is kept. */
  fileOp?: (name: string) => ActionFileOp | undefined
}

export interface IActionRecorder {
  /**
   * An event of the run, as it is emitted: `step.tool-call` / `step.tool-result` (paired by tool
   * name, first in first out - as the executor pairs them), and `file.written` while `run_js` runs
   * (the files its program wrote). A helper's events come wrapped in `subagent.event` and are not
   * looked into: the record names the helper; what it did is its own run's.
   */
  observe(event: unknown): void
  /** A call made before this attempt (a resumed run's trace). */
  add(call: IActionCall): void
  /** The record, "[done: ...]" - undefined while no call has run. */
  record(): string | undefined
}

// Tools that only read the agent's own catalogue or instructions: nothing a later turn asks about.
const QUIET = new Set(['find_tools', 'load_skill', 'read_skill_file'])
const MEDIA = new Set(['generate_image', 'generate_speech'])
const HELPER = 'spawn_subagent'
const ASK = 'ask_user'
const CODE = 'run_js'

type Kind = 'call' | 'media' | 'file' | 'helper' | 'ask' | 'code'

interface IGroup {
  label: string
  kind: Kind
  calls: number
  failed: number
  denied: number
  unfinished: number
  details: string[]
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const stringAt = (value: unknown, key: string): string | undefined => {
  if (!isObject(value)) return undefined
  const v = value[key]
  return typeof v === 'string' && v.trim() ? v : undefined
}

// The approval gate's refusal: its error (both packages name it so), or its message once a trace
// went through JSON.
const isDenied = (output: unknown): boolean =>
  (isObject(output) && output.name === 'ToolDeniedError') ||
  (typeof output === 'string' && output.startsWith('Tool call denied by the user'))

// A write a stronger tier did not run again (executorTiers): the earlier attempt's call counted.
const isReplayed = (output: unknown): boolean =>
  typeof output === 'string' && output.startsWith('[not run again:')

// How an ask_user call ended, by the result the model read (ask-user-shared.ts's texts) - never
// the person's own words.
const askOutcome = (output: unknown): string => {
  const text = typeof output === 'string' ? output : ''
  if (
    text.startsWith('The user chose: ') ||
    text.startsWith('The user did not pick an option and answered in their own words')
  ) {
    return 'answered'
  }
  if (text.startsWith('The user chose not to answer')) return 'declined'
  return 'not answered'
}

const mediaDetail = (output: unknown): string | undefined => {
  const path = stringAt(output, 'path')
  if (!path) return undefined
  const refs = isObject(output) && isObject(output.references) ? output.references : undefined
  const paths =
    refs && Array.isArray(refs.paths) ? refs.paths.filter((p) => typeof p === 'string') : []
  if (!refs || paths.length === 0) return cleanActionText(path)
  const shown = paths.slice(0, 2).map((p) => cleanActionText(p, SHORT_ITEM_CHARS))
  const more = paths.length > 2 ? ` +${paths.length - 2}` : ''
  const word = paths.length === 1 ? 'reference' : 'references'
  return `${cleanActionText(path)} (${word} ${shown.join(', ')}${more} ${refs.used === true ? 'used' : 'NOT used'})`
}

const fileDetail = (op: ActionFileOp, call: IActionCall): string | undefined => {
  if (op === 'write') {
    const path = stringAt(call.output, 'written') ?? stringAt(call.input, 'path')
    return path ? cleanActionText(path) : undefined
  }
  const path = stringAt(call.input, 'path')
  if (!path) return undefined
  const missing = isObject(call.output) && call.output.deleted === false
  return `${cleanActionText(path)}${missing ? ' (not found)' : ''}`
}

const statusOf = (g: IGroup): string => {
  const ends = (
    [
      ['failed', g.failed],
      ['denied', g.denied],
      ['unfinished', g.unfinished],
    ] as const
  ).filter(([, n]) => n > 0)
  if (ends.length === 0) return ''
  if (ends.length === 1 && ends[0][1] === g.calls) return ` ${ends[0][0]}`
  return ` (${ends.map(([word, n]) => `${n} ${word}`).join(', ')})`
}

const detailsOf = (g: IGroup): string => {
  if (g.details.length === 0) return ''
  const shown = g.details.slice(0, ACTION_RECORD_DETAILS)
  const rest = g.details.length - shown.length
  const list = `${shown.join(', ')}${rest > 0 ? `, +${rest} more` : ''}`
  switch (g.kind) {
    case 'media':
      return ` → ${list}`
    case 'file':
      return ` ${list}`
    case 'code':
      return ` (wrote ${list})`
    default:
      return ` (${list})`
  }
}

const render = (g: IGroup): string =>
  `${g.label}${g.calls > 1 ? ` ×${g.calls}` : ''}${statusOf(g)}${detailsOf(g)}`

/**
 * The record of one run: fed the run's events (and, resuming, the calls of its earlier attempts),
 * it says per tool, in the order they were first used, how many calls ran (`×n`), how they ended
 * (`failed`, `denied` - the approval gate said no -, `unfinished` - no result came, the run
 * stopped first) and, for the calls that matter later, what they made: a file's path (the file
 * tools), a picture's or a sound's path and, for generate_image, its reference pictures and
 * whether they were `used` or `NOT used`; which helper (`spawn_subagent`, by its role); whether a
 * question was answered (`ask_user`: answered, declined or not answered - never what was said);
 * the files a program wrote (`run_js`). Capped at `ACTION_RECORD_MAX_CHARS` ("; and n more").
 */
export const createActionRecorder = (options: IActionRecorderOptions = {}): IActionRecorder => {
  const groups = new Map<string, IGroup>()
  const pending: { name: string; input: unknown }[] = []

  const newGroup = (name: string, kind: Kind): IGroup => ({
    label: cleanActionText(name),
    kind,
    calls: 0,
    failed: 0,
    denied: 0,
    unfinished: 0,
    details: [],
  })
  const group = (name: string, kind: Kind): IGroup => {
    let g = groups.get(name)
    if (!g) {
      g = newGroup(name, kind)
      groups.set(name, g)
    }
    return g
  }
  const detail = (g: IGroup, text: string | undefined): void => {
    if (text && !g.details.includes(text)) g.details.push(text)
  }
  const kindOf = (name: string): { kind: Kind; op?: ActionFileOp } => {
    if (MEDIA.has(name)) return { kind: 'media' }
    if (name === HELPER) return { kind: 'helper' }
    if (name === ASK) return { kind: 'ask' }
    if (name === CODE) return { kind: 'code' }
    const op = options.fileOp?.(name)
    return op ? { kind: 'file', op } : { kind: 'call' }
  }

  const add = (call: IActionCall): void => {
    const name = typeof call?.name === 'string' ? call.name : String(call?.name ?? '')
    if (!name || QUIET.has(name) || isReplayed(call.output)) return
    const { kind, op } = kindOf(name)
    const g = group(name, kind)
    g.calls += 1
    if (call.ok !== true) {
      if (isDenied(call.output)) g.denied += 1
      else g.failed += 1
      return
    }
    switch (kind) {
      case 'media':
        detail(g, mediaDetail(call.output))
        break
      case 'file':
        detail(g, fileDetail(op as ActionFileOp, call))
        break
      case 'helper': {
        const who = stringAt(call.input, 'role') ?? stringAt(call.input, 'task')
        detail(g, who ? cleanActionText(who, SHORT_ITEM_CHARS) : undefined)
        break
      }
      case 'ask':
        detail(g, askOutcome(call.output))
        break
    }
  }

  return {
    observe: (event) => {
      if (!isObject(event)) return
      if (event.type === 'step.tool-call') {
        pending.push({ name: String(event.name ?? ''), input: event.input })
      } else if (event.type === 'step.tool-result') {
        const name = String(event.name ?? '')
        const at = pending.findIndex((p) => p.name === name)
        const input = at >= 0 ? pending.splice(at, 1)[0].input : undefined
        add({ name, input, output: event.output, ok: event.ok === true })
      } else if (event.type === 'file.written' && pending.some((p) => p.name === CODE)) {
        const path = stringAt(event, 'path')
        if (path) detail(group(CODE, 'code'), cleanActionText(path))
      }
    },
    add,
    record: () => {
      // A call that never got its result: the run stopped (or parked) while it ran.
      const open = new Map<string, number>()
      for (const p of pending) {
        if (p.name && !QUIET.has(p.name)) open.set(p.name, (open.get(p.name) ?? 0) + 1)
      }
      const all: IGroup[] = []
      for (const [name, g] of groups) {
        const n = open.get(name) ?? 0
        open.delete(name)
        all.push(n ? { ...g, calls: g.calls + n, unfinished: g.unfinished + n } : g)
      }
      for (const [name, n] of open) {
        all.push({ ...newGroup(name, kindOf(name).kind), calls: n, unfinished: n })
      }
      // A group with no call - files a program wrote while its call never ended - still counts.
      const parts = all.filter((g) => g.calls > 0 || g.details.length > 0).map(render)
      if (parts.length === 0) return undefined
      const shown: string[] = []
      for (let i = 0; i < parts.length; i += 1) {
        const left = parts.length - i - 1
        const next = `${OPEN}${[...shown, parts[i]].join('; ')}${left ? `; and ${left} more` : ''}]`
        if (next.length > ACTION_RECORD_MAX_CHARS) break
        shown.push(parts[i])
      }
      if (shown.length === 0) {
        // One part longer than the whole record: its head, cut to fit.
        const left = parts.length - 1
        const tail = left ? `; and ${left} more` : ''
        shown.push(clipChars(parts[0], ACTION_RECORD_MAX_CHARS - OPEN.length - tail.length - 1))
      }
      const omitted = parts.length - shown.length
      return `${OPEN}${shown.join('; ')}${omitted ? `; and ${omitted} more` : ''}]`
    },
  }
}

/** The record of a run's result, or of the error a run threw (the Node package): or undefined. */
export const actionRecordOf = (value: unknown): string | undefined => {
  if (!isObject(value)) return undefined
  const record = value.actionRecord
  return typeof record === 'string' && RECORD.test(record) ? record : undefined
}

// ── what the answer may claim ───────────────────────────────────────────────

/** Said to the answering stage when no call of the run succeeded: nothing may be claimed done. */
export const ACTION_NOTHING_DONE =
  'NOTHING WAS DONE IN THIS RUN: no tool call succeeded, and no file was written, saved or changed. Do not say or imply that anything was created, saved, written, sent or changed - say plainly what was not done.'

/** Said when calls succeeded and none of them wrote a file (where the run knows its file tools). */
export const ACTION_NO_FILE =
  'NO FILE WAS WRITTEN IN THIS RUN. Do not say that a file was created, saved or written.'

/**
 * What the answering stage is told of the run's effects, from its calls (as the executor reported
 * them): `ACTION_NOTHING_DONE` when none succeeded (the catalogue's own tools - `find_tools`,
 * skills - and a question to the user change nothing, so they do not count), `ACTION_NO_FILE`
 * when some did and none wrote a file - only with `fileOp` (the browser package's file tools; a
 * picture, a sound or a program counts as a file) -, else undefined. A small model that wrote no
 * file still says it saved one; this is the fact it answers from.
 */
export const actionEffectsNote = (
  calls: readonly IActionCall[],
  fileOp?: (name: string) => ActionFileOp | undefined,
): string | undefined => {
  const done = calls.filter(
    (c) =>
      c &&
      c.ok === true &&
      typeof c.name === 'string' &&
      !QUIET.has(c.name) &&
      c.name !== ASK &&
      !isReplayed(c.output),
  )
  if (done.length === 0) return ACTION_NOTHING_DONE
  if (!fileOp) return undefined
  const wrote = done.some(
    (c) => fileOp(c.name) === 'write' || MEDIA.has(c.name) || c.name === CODE || c.name === HELPER,
  )
  return wrote ? undefined : ACTION_NO_FILE
}

/** Said to the answering stage of a run with no step (no tool ran): nothing may be claimed done. */
export const ACTION_NO_TOOLS =
  'No tool ran for this message, and no file was written: do not say that anything was created, saved, written, sent or changed.'
