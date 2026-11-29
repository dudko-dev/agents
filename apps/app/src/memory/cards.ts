import {
  FORGET_SKILL_TOOL,
  SAVE_SKILL_TOOL,
  normalizeSkillName,
  type Skill,
} from '@dudko.dev/agent-web'
import { FACT_ID, FORGET_TOOL, REMEMBER_TOOL, cleanFact, factKey, type Fact } from './facts.ts'
import type { LessonsSnapshot, LessonsStore, PutBackResult } from './lesson-store.ts'
import { LESSON_LIMITS } from './lessons.ts'
import type { FactResult, FactsStore } from './store.ts'

/**
 * What a memory tool call did, as the chat's card shows it (`MemoryCard` of the React package):
 * read back from the call's result - which a saved chat keeps, and a backup carries. That result
 * is somebody's bytes by then: read here field by field, and the text is drawn as text; an Undo
 * puts nothing back that does not pass the store's checks.
 */
export type MemoryEvent =
  | { kind: 'saved'; id: string; text: string }
  | { kind: 'updated'; id: string; text: string; before: string }
  | { kind: 'forgotten'; id: string; text: string; at: number }

/** The part of a tool call this reads (the React package's `ToolCallView`). */
export interface CallLike {
  name: string
  /** What the model passed (a lesson's card reads its "when" and its steps from it). */
  input?: unknown
  output?: unknown
  ok?: boolean
  status: 'calling' | 'done'
}

const textOf = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const text = cleanFact(value)
  return text && text.length <= 2_000 ? text : undefined
}

/** A finished memory call's event; undefined for any other call, a failed one, or a fact seen before. */
export const memoryEventOf = (call: CallLike): MemoryEvent | undefined => {
  if (call.status !== 'done' || call.ok === false) return undefined
  if (call.name !== REMEMBER_TOOL && call.name !== FORGET_TOOL) return undefined
  const out = call.output
  if (!out || typeof out !== 'object' || Array.isArray(out)) return undefined
  const o = out as Record<string, unknown>
  const id = typeof o.id === 'string' && FACT_ID.test(o.id) ? o.id : undefined
  const text = textOf(o.fact)
  if (!id || !text) return undefined
  if (call.name === REMEMBER_TOOL && o.remembered === true) return { kind: 'saved', id, text }
  if (call.name === REMEMBER_TOOL && o.updated === true) {
    const before = textOf(o.before)
    return before ? { kind: 'updated', id, text, before } : undefined
  }
  if (call.name === FORGET_TOOL && o.forgotten === true) {
    const at = typeof o.at === 'number' && Number.isFinite(o.at) && o.at >= 0 ? o.at : 0
    return { kind: 'forgotten', id, text, at }
  }
  return undefined
}

/**
 * Where a card stands, by the facts as stored now - so it holds after a reload and in another tab:
 * `can` - Undo would take it back; `undone` - it was taken back (the fact saved is gone, the one
 * changed says what it said before, the one forgotten is there again); `gone` - neither (the fact
 * was changed or deleted since, in Settings): no button.
 */
export const undoStateOf = (
  event: MemoryEvent,
  facts: readonly Fact[],
): 'can' | 'undone' | 'gone' => {
  const fact = facts.find((f) => f.id === event.id)
  switch (event.kind) {
    case 'saved':
      return fact ? (factKey(fact.text) === factKey(event.text) ? 'can' : 'gone') : 'undone'
    case 'updated':
      if (!fact) return 'gone'
      if (factKey(fact.text) === factKey(event.text)) return 'can'
      return factKey(fact.text) === factKey(event.before) ? 'undone' : 'gone'
    case 'forgotten':
      return fact || facts.some((f) => factKey(f.text) === factKey(event.text)) ? 'undone' : 'can'
  }
}

/**
 * Take it back: delete the fact saved, put back what the fact changed said, or put back the fact
 * forgotten (its id and time, checked as a new one: a full memory says so). `ok: false` with the
 * reason when it could not be.
 */
export const undoMemory = async (
  event: MemoryEvent,
  store: FactsStore,
): Promise<{ ok: true } | Exclude<FactResult, { ok: true }>> => {
  switch (event.kind) {
    case 'saved':
      await store.remove(event.id)
      return { ok: true }
    case 'updated': {
      const result = await store.update(event.id, event.before)
      return result.ok ? { ok: true } : result
    }
    case 'forgotten': {
      const result = await store.putBack({ id: event.id, text: event.text, at: event.at })
      return result.ok ? { ok: true } : result
    }
  }
}

// ── the lessons (the core's `save_skill` / `forget_skill`) ────────────────────

/**
 * What a lesson call did, as the chat's card shows it: a lesson written down (`saved`), one
 * written again (`updated`), one forgotten. Read back from the call - its result (the core's
 * `{ saved, name, update }` / `{ forgotten, name }`) and, for a save, what the model passed: the
 * lesson's "when" and its steps, which is how the card knows its lesson is still the one it wrote.
 * Somebody's bytes by then (a saved chat, a backup): field by field, the text drawn as text.
 */
export type LessonEvent =
  | { kind: 'saved' | 'updated'; name: string; text: string; content: string }
  | { kind: 'forgotten'; name: string }

const nameOf = (value: unknown): string | undefined =>
  typeof value === 'string' && normalizeSkillName(value) === value ? value : undefined

/** A finished lesson call's event; undefined for any other call, a failed one, or one that does not fit. */
export const lessonEventOf = (call: CallLike): LessonEvent | undefined => {
  if (call.status !== 'done' || call.ok === false) return undefined
  if (call.name !== SAVE_SKILL_TOOL && call.name !== FORGET_SKILL_TOOL) return undefined
  const out = call.output
  if (!out || typeof out !== 'object' || Array.isArray(out)) return undefined
  const o = out as Record<string, unknown>
  const name = nameOf(o.name)
  if (!name) return undefined
  if (call.name === FORGET_SKILL_TOOL)
    return o.forgotten === true ? { kind: 'forgotten', name } : undefined
  if (o.saved !== true || typeof o.update !== 'boolean') return undefined
  const input = call.input
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const { description, instructions } = input as Record<string, unknown>
  const text = textOf(description)
  const content = typeof instructions === 'string' ? instructions.trim() : ''
  if (!text || !content || content.length > LESSON_LIMITS.maxChars) return undefined
  return { kind: o.update ? 'updated' : 'saved', name, text, content }
}

/**
 * Where a lesson's card stands, by the lessons as stored now (so it holds after a reload and in
 * another tab): `can` - Undo would take it back; `undone` - it was taken back; `gone` - neither
 * (the lesson was changed or deleted since, or what it was before is not on this device): no
 * button. A save's lesson is known by its steps - the same name written again is another lesson.
 */
export const lessonUndoStateOf = (
  event: LessonEvent,
  { lessons, before }: Pick<LessonsSnapshot, 'lessons' | 'before'>,
): 'can' | 'undone' | 'gone' => {
  const lesson = lessons.find((s) => s.name === event.name)
  const was = before[event.name]
  switch (event.kind) {
    case 'saved':
      return lesson ? (lesson.content === event.content ? 'can' : 'gone') : 'undone'
    case 'updated':
      if (lesson?.content === event.content) return was ? 'can' : 'gone'
      return lesson && was?.content === event.content ? 'undone' : 'gone'
    case 'forgotten':
      return lesson ? 'undone' : was ? 'can' : 'gone'
  }
}

/** What the card says of its lesson: its "when" - for a forgotten one, as it was. */
export const lessonTextOf = (
  event: LessonEvent,
  { lessons, before }: Pick<LessonsSnapshot, 'lessons' | 'before'>,
): string =>
  event.kind === 'forgotten'
    ? ((lessons.find((s) => s.name === event.name) ?? before[event.name])?.description ??
      event.name)
    : event.text

/** What an Undo of a lesson's card did: done, or why not (`gone`: it changed since, elsewhere). */
export type LessonUndoResult = PutBackResult | { ok: false; problem: 'gone' }

/**
 * Take it back: forget the lesson written down, put back what the lesson changed said, or put
 * back the lesson forgotten - each only while the store still has it as the card left it (read
 * again, never taken from the card: another tab may have changed it since), and what it was is
 * read from the store too; checked as any lesson (a full notebook says so).
 */
export const undoLesson = async (
  event: LessonEvent,
  store: LessonsStore,
): Promise<LessonUndoResult> => {
  const lesson = (await store.list()).find((s) => s.name === event.name)
  if (event.kind === 'saved') {
    if (lesson && lesson.content !== event.content) return { ok: false, problem: 'gone' }
    if (lesson) await store.remove(event.name)
    return { ok: true }
  }
  if (event.kind === 'updated' ? lesson?.content !== event.content : lesson)
    return { ok: false, problem: 'gone' }
  const was: Skill | undefined = await store.beforeOf(event.name)
  if (!was) return { ok: false, problem: 'gone' }
  return store.putBack(was)
}
