import { findSecret, normalizeSkillName, type Skill, type SkillOrigin } from '@dudko.dev/agent-web'
import { cleanFact } from './facts.ts'

/**
 * The assistant's lessons: its notebook, the core's `learning` (`save_skill` / `forget_skill`).
 * A lesson is what the assistant worked out about HOW to do a kind of task here - a tool's quirk,
 * a procedure that worked after a problem - written down by itself as a skill (a name, when it
 * applies, the steps). The core lists every lesson's name and "when" with each request and reads
 * a lesson's steps only when it picks it (`load_skill`), introduced as the assistant's own
 * experience, subordinate to the person and the rules (`learnedPreamble`): knowledge, never
 * policy. The notes (`facts.ts`) are what it keeps about the person and their work, always in the
 * instruction. Both are the assistant's own memory on this device: one switch turns both on or
 * off (`settings.memory`), Settings → Memory shows both, a backup carries both as data.
 *
 * Pure: the caps (the core's, passed to it - `use-app-agent.ts`), and `checkLesson` - what is
 * kept of a stored or a backed-up lesson. The store is `lesson-store.ts`, the chat's cards
 * `cards.ts`.
 */

/**
 * The caps: at most 150 lessons (the core's default is 50) of at most 6,000 characters (the
 * core's default), both given to it as `maxSkills` / `maxSkillChars` so the app counts the same;
 * "when it applies" one line of at most 300; at most 5 sources it named and 10 pages it read, as
 * the core keeps them.
 */
export const LESSON_LIMITS = {
  maxLessons: 150,
  maxChars: 6_000,
  minChars: 20,
  maxDescription: 300,
  maxSources: 5,
  maxFetched: 10,
} as const

/** Why a lesson is not kept as given. */
export type LessonProblem =
  /** Not a name the core takes (a few lower-case words with dashes). */
  | 'name'
  /** No "when it applies", or longer than `maxDescription`. */
  | 'description'
  /** Steps shorter than `minChars` or longer than `maxChars`. */
  | 'content'
  /** Looks like a credential (the core's `findSecret`). */
  | 'secret'
  /** `maxLessons` lessons are kept. */
  | 'full'

export type LessonCheck = { ok: true; lesson: Skill } | { ok: false; problem: LessonProblem }

// A run's id as the core makes one; a source or a page as the core keeps it (origin + path).
const RUN_ID = /^[A-Za-z0-9._:-]{1,128}$/
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

const urlsOf = (value: unknown, max: number): string[] =>
  Array.isArray(value)
    ? value
        .filter(
          (s): s is string =>
            typeof s === 'string' && s.length > 0 && s.length <= 300 && !CONTROL.test(s),
        )
        .slice(0, max)
    : []

/**
 * Where a lesson came from, as the app keeps it: `learned` always, a time that `Date` holds, a
 * revision of 1 or more, the run's id when it has the core's shape, the sources and pages as
 * short single lines, at most as many as the core keeps. Anything else is dropped.
 */
export const originOf = (value: unknown): SkillOrigin => {
  const o = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const at =
    typeof o.at === 'number' && Number.isFinite(o.at) && o.at >= 0 && o.at <= 8.64e15 ? o.at : 0
  const revision =
    typeof o.revision === 'number' && Number.isInteger(o.revision) && o.revision >= 1
      ? Math.min(o.revision, 1_000_000)
      : 1
  const sources = urlsOf(o.sources, LESSON_LIMITS.maxSources)
  const fetched = urlsOf(o.fetched, LESSON_LIMITS.maxFetched)
  return {
    kind: 'learned',
    at,
    revision,
    ...(typeof o.runId === 'string' && RUN_ID.test(o.runId) ? { runId: o.runId } : {}),
    ...(sources.length ? { sources } : {}),
    ...(fetched.length ? { fetched } : {}),
  }
}

/**
 * A lesson as the app keeps it, or why not - for what the store reads back (somebody's bytes by
 * then), what a backup brings and what is saved: a name the core takes as it is
 * (`normalizeSkillName` gives it back unchanged), "when it applies" as one clean line (`cleanFact`:
 * no control, zero-width or text-direction character) of at most `maxDescription`, steps of
 * `minChars` to `maxChars` (trimmed, as the core keeps them), no credential anywhere in it
 * (the core's `findSecret`, as the core's `save_skill` scans), and its origin (`originOf`). No
 * files: a lesson has none.
 */
export const checkLesson = (value: unknown): LessonCheck => {
  if (!value || typeof value !== 'object') return { ok: false, problem: 'name' }
  const { name, description, content, origin } = value as Record<string, unknown>
  if (typeof name !== 'string' || normalizeSkillName(name) !== name)
    return { ok: false, problem: 'name' }
  const when = typeof description === 'string' ? cleanFact(description) : ''
  if (!when || [...when].length > LESSON_LIMITS.maxDescription)
    return { ok: false, problem: 'description' }
  const steps = typeof content === 'string' ? content.trim() : ''
  if (steps.length < LESSON_LIMITS.minChars || steps.length > LESSON_LIMITS.maxChars)
    return { ok: false, problem: 'content' }
  const kept = originOf(origin)
  if (findSecret([name, String(description), steps, ...(kept.sources ?? [])].join('\n')))
    return { ok: false, problem: 'secret' }
  return { ok: true, lesson: { name, description: when, content: steps, origin: kept } }
}

/** The lessons as the person sees them: the one written last first (then by name). */
export const newestLessonsFirst = (lessons: readonly Skill[]): Skill[] =>
  [...lessons].sort(
    (a, b) => (b.origin?.at ?? 0) - (a.origin?.at ?? 0) || a.name.localeCompare(b.name),
  )

/** Where a lesson came from, for Settings: the sources it named, then the pages it read. */
export const lessonSources = (lesson: Skill): string[] => [
  ...(lesson.origin?.sources ?? []),
  ...(lesson.origin?.fetched ?? []),
]
