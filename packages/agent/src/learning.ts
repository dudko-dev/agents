import {
  createTurns,
  type ToolUndo,
  type UndoableChange,
  type UndoMade,
  type UndoRoom,
  withUndo,
} from './task-undo-shared.ts'
import { toolUndoOf } from './tool-wrap.ts'
import { tool, type ToolSet } from 'ai'
import { mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { runContext } from './context.ts'
import { SKILL_NAME_PATTERN, defineSkill, loadSkillsFromDir } from './skills.ts'
import type { EventHandler, ILearningConfig, ISkill, ISkillStore } from './types.ts'

// The agent keeps a notebook that outlives a task.
//
// When it hits a problem and finds the way around it - a tool error it resolved, a wrong
// assumption it corrected, a procedure it had to look up - it writes the lesson down as a SKILL
// (the same agentskills.io shape as the operator's own), and from then on that skill is in the
// SKILLS index of the planner and the executor, loadable with load_skill, for the rest of the
// open session (and across sessions if the store persists).
//
// What it may change is knowledge, never policy. A lesson is text the model reads later: it
// cannot alter the approval mode, the egress policy, the tool set or any limit, and every tool it
// is advised to call still goes through the same gates. And because a lesson may have been
// written after reading a web page, it is treated as what it is - a hint from experience, not an
// instruction from the user:
//
//  - saving goes through the approval gate like any write (ask-writes asks the human);
//  - nothing that looks like a credential is stored; size and count are capped;
//  - an operator's skill is never overwritten; only the agent's own can be updated or forgotten;
//  - each lesson records where it came from: the run, the sources the model named, and - not
//    chosen by the model - every page web_fetch read during that run;
//  - when loaded, a lesson is introduced as a note of the agent's own, subordinate to the user.

export const SAVE_SKILL_TOOL = 'save_skill'
export const FORGET_SKILL_TOOL = 'forget_skill'
export const DEFAULT_MAX_LEARNED_SKILLS = 50
export const DEFAULT_MAX_SKILL_CHARS = 6_000
const MAX_DESCRIPTION_CHARS = 300
const MIN_INSTRUCTIONS_CHARS = 20

// Credentials are the one thing a notebook must never keep: it is read back into prompts, shown
// in UIs and (with a persistent store) written to disk.
const SECRET_PATTERNS: [string, RegExp][] = [
  ['an API key (sk-...)', /\bsk-[A-Za-z0-9_-]{16,}/],
  ['a Google API key', /\bAIza[0-9A-Za-z_-]{30,}/],
  ['a GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ['an AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['a Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['a bearer token', /\bBearer\s+[A-Za-z0-9._~+/=-]{24,}/],
  ['a JSON web token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  [
    'a password or secret assignment',
    /\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["']?[^\s"']{8,}/i,
  ],
]

// What a credential looks like, or undefined.
export const findSecret = (text: string): string | undefined =>
  SECRET_PATTERNS.find(([, re]) => re.test(text))?.[0]

// "My Trick_1" -> "my-trick-1"; undefined when nothing usable is left.
export const normalizeSkillName = (raw: string): string | undefined => {
  const name = raw
    .trim()
    .toLowerCase()
    .replace(/[\s_.]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)
    .replace(/-$/, '')
  return SKILL_NAME_PATTERN.test(name) ? name : undefined
}

// A URL kept as origin + path: a query string can carry a secret.
const plainUrl = (raw: string): string => {
  try {
    const u = new URL(raw)
    return `${u.origin}${u.pathname}`
  } catch {
    return raw.slice(0, 120)
  }
}

// ── stores ───────────────────────────────────────────────────────────────────

// Lives as long as the agent: the "open session".
export class MemorySkillStore implements ISkillStore {
  private readonly skills = new Map<string, ISkill>()

  list(): ISkill[] {
    return [...this.skills.values()]
  }

  save(skill: ISkill): void {
    this.skills.set(skill.name, skill)
  }

  remove(name: string): boolean {
    return this.skills.delete(name)
  }
}

const ORIGIN_FILE = '.origin.json'

const markdownOf = (skill: ISkill): string =>
  `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.content.trim()}\n`

/**
 * A store of folders, as undo needs it: a person can put into a lesson's folder more than the
 * fields of a skill show, and none of that may be lost.
 */
interface IExactLessons {
  // The folder it writes in.
  place: () => string
  // SKILL.md word for word (undefined: none) and the names of whatever else is in the folder.
  look: (name: string) => Promise<{ text?: string; others: string[] }>
  // Take back only what `save` wrote; the folder goes only when that leaves it empty.
  unsave: (name: string) => Promise<void>
}

/**
 * A lesson's changes and undos take turns (`createTurns`), so an undo writes over no save it did not
 * see: by its name in the folder a shipped file store writes in, else in the store object. Lessons
 * of two places never wait for each other.
 */
const inLessonTurn = createTurns()
const plainStores = new WeakMap<ISkillStore, number>()
let plainCount = 0
const placeOf = (store: ISkillStore): string => {
  const folder = exactStores.get(store)?.place()
  if (folder !== undefined) return folder
  let own = plainStores.get(store)
  if (own === undefined) plainStores.set(store, (own = ++plainCount))
  return String(own)
}

const exactStores = new WeakMap<ISkillStore, IExactLessons>()

const missing = (err: unknown): undefined => {
  if ((err as { code?: string }).code === 'ENOENT') return undefined
  throw err
}

// <dir>/<name>/SKILL.md (the operator can read, edit, delete or commit them like their own
// skills) plus a dotfile with where each came from. Written atomically.
export class DirSkillStore implements ISkillStore {
  private readonly dir: string

  constructor(dir: string) {
    this.dir = dir
    exactStores.set(this, {
      place: () => path.resolve(this.dir),
      look: async (name) => {
        const folder = path.join(this.dir, name)
        const entries = (await readdir(folder).catch(missing)) ?? []
        const text = await readFile(path.join(folder, 'SKILL.md'), 'utf8').catch(missing)
        return {
          ...(text === undefined ? {} : { text }),
          others: entries.filter((e) => e !== 'SKILL.md' && e !== ORIGIN_FILE),
        }
      },
      unsave: async (name) => {
        const folder = path.join(this.dir, name)
        await rm(path.join(folder, 'SKILL.md'), { force: true })
        await rm(path.join(folder, ORIGIN_FILE), { force: true })
        // Fails when something else is in it: that stays.
        await rmdir(folder).catch(() => {})
      },
    })
  }

  async list(): Promise<ISkill[]> {
    let skills: ISkill[]
    try {
      skills = await loadSkillsFromDir(this.dir)
    } catch (err) {
      if ((err as { code?: string }).code === 'ENOENT') {
        return []
      }
      throw err
    }
    return Promise.all(
      skills.map(async (s) => {
        try {
          const origin = JSON.parse(
            await readFile(path.join(this.dir, s.name, ORIGIN_FILE), 'utf8'),
          )
          return { ...s, origin }
        } catch {
          // Someone dropped a skill in by hand: it is theirs, not learned.
          return s
        }
      }),
    )
  }

  async save(skill: ISkill): Promise<void> {
    if (!SKILL_NAME_PATTERN.test(skill.name)) {
      throw new Error(`invalid skill name "${skill.name}"`)
    }
    const folder = path.join(this.dir, skill.name)
    await mkdir(folder, { recursive: true })
    const markdown = markdownOf(skill)
    const tmp = path.join(folder, `.SKILL.md.${process.pid}.tmp`)
    await writeFile(tmp, markdown, 'utf8')
    await rename(tmp, path.join(folder, 'SKILL.md'))
    if (skill.origin) {
      await writeFile(path.join(folder, ORIGIN_FILE), JSON.stringify(skill.origin, null, 2), 'utf8')
    }
  }

  async remove(name: string): Promise<boolean> {
    if (!SKILL_NAME_PATTERN.test(name)) {
      return false
    }
    const folder = path.join(this.dir, name)
    const present = (await readdir(this.dir).catch(() => [] as string[])).includes(name)
    if (present) {
      await rm(folder, { recursive: true, force: true })
    }
    return present
  }
}

// ── learning ─────────────────────────────────────────────────────────────────

export interface ILearning {
  // The tools the model learns with (normal tools: gated, counted).
  tools: ToolSet
  // The agent's own skills (not the operator's).
  learned: () => ISkill[]
  // Forget one of them. false when there is no such learned skill.
  forget: (name: string) => Promise<boolean>
}

export interface ISaveSkillInput {
  name: string
  description: string
  instructions: string
  sources?: string[]
}

// Wires learning to the agent's LIVE skill list (`skills` is mutated in place, so every prompt
// that renders the index sees a new lesson at once).
export const createLearning = async (
  cfg: ILearningConfig,
  skills: ISkill[],
  emit: EventHandler,
  warn: (message: string) => void,
): Promise<ILearning> => {
  const store: ISkillStore = cfg.store ?? new MemorySkillStore()
  const maxSkills = Math.max(1, cfg.maxSkills ?? DEFAULT_MAX_LEARNED_SKILLS)
  const maxChars = Math.max(MIN_INSTRUCTIONS_CHARS, cfg.maxSkillChars ?? DEFAULT_MAX_SKILL_CHARS)

  // A stored lesson as the agent holds it (one without a record of its origin is a lesson).
  const lessonOf = (stored: ISkill): ISkill =>
    defineSkill({ ...stored, origin: stored.origin ?? { kind: 'learned', at: 0, revision: 1 } })

  // What an earlier session wrote. The operator's own skills win a name clash.
  for (const stored of await store.list()) {
    try {
      const skill = lessonOf(stored)
      if (skills.some((s) => s.name === skill.name)) {
        warn(
          `[learning] a stored lesson named "${skill.name}" clashes with a configured skill; skipped`,
        )
        continue
      }
      skills.push(skill)
    } catch (err) {
      warn(`[learning] a stored lesson was skipped: ${(err as Error).message}`)
    }
  }

  /** Is the stored lesson that one? A store that keeps no origin is judged by what it does keep. */
  const same = (stored: ISkill | undefined, b: ISkill | undefined): boolean => {
    if (!stored || !b) return stored === b
    const a = lessonOf(stored)
    return (
      a.description === b.description &&
      a.content.trim() === b.content.trim() &&
      // Of a folder store the other files are looked at in the folder itself.
      (exactStores.has(store) || JSON.stringify(a.files ?? []) === JSON.stringify(b.files ?? [])) &&
      (!stored.origin ||
        (a.origin?.at === b.origin?.at &&
          a.origin?.revision === b.origin?.revision &&
          a.origin?.runId === b.origin?.runId))
    )
  }
  const inTurn = <T>(
    name: string,
    fn: () => Promise<T>,
    journaled: boolean,
    signal?: AbortSignal,
  ): Promise<T> => inLessonTurn(`${placeOf(store)}\n${name}`, fn, journaled, signal)
  const storedAs = async (name: string): Promise<ISkill | undefined> =>
    (await store.list()).find((s) => s.name === name)
  /** Is this what the task's change left? A store may keep a lesson's files through a save, or not. */
  const left = (
    now: ISkill | undefined,
    before: ISkill | undefined,
    after: ISkill | undefined,
  ): boolean =>
    same(now, after) || (!!after && !!before?.files && same(now, { ...after, files: before.files }))

  /**
   * The folder of a lesson about to be changed, when what is there can be put back word for word:
   * undefined when it cannot (a person's own lines in SKILL.md; for a removal, their own files).
   * Of a store that shows only a skill's fields, those are all there is.
   */
  const restorable = async (
    name: string,
    before: ISkill | undefined,
    forgetting: boolean,
  ): Promise<{ others: string[] } | undefined> => {
    const exact = exactStores.get(store)
    if (!exact) {
      // A new lesson goes back by `remove`, a forgotten one by `save`: what another's `remove`
      // takes with it cannot be known.
      const whole =
        (before && !forgetting) ||
        store.removesOnlyWhatItSaved === true ||
        store.constructor === MemorySkillStore
      return whole ? { others: [] } : undefined
    }
    try {
      const now = await exact.look(name)
      const whole = before
        ? now.text === markdownOf(before) && !(forgetting && now.others.length)
        : now.text === undefined
      return whole ? { others: now.others } : undefined
    } catch {
      return undefined
    }
  }

  /** The way back of a lesson about to be written (`after`) or forgotten. */
  const wayBack = (
    before: ISkill | undefined,
    after: ISkill | undefined,
    seen: { others: string[] },
  ): UndoableChange => {
    const { name, content } = (after ?? before) as ISkill
    return {
      kind: 'lesson',
      name,
      size: content.length + (after && before ? before.content.length : 0),
      // A new lesson is forgotten again; another is saved as it was.
      inverse: before ? SAVE_SKILL_TOOL : FORGET_SKILL_TOOL,
      undo: (gaveUp) =>
        inTurn(
          name,
          async () => {
            const now = await storedAs(name)
            if (!left(now, before, after)) return same(now, before) ? 'already' : 'changed'
            const exact = exactStores.get(store)
            if (exact) {
              const folder = await exact.look(name)
              if (folder.text !== (after ? markdownOf(after) : undefined)) return 'changed'
              // A file put into a new lesson's folder since makes it the person's lesson too.
              if (!before && folder.others.some((other) => !seen.others.includes(other))) {
                return 'changed'
              }
            }
            if (before) await store.save(before)
            else if (exact) await exact.unsave(name)
            else await store.remove(name)
            // Looked up after the write: the list may have changed while the store worked.
            const at = skills.findIndex((s) => s.name === name && s.origin?.kind === 'learned')
            if (at >= 0) skills.splice(at, 1, ...(before ? [before] : []))
            else if (before) skills.push(before)
            return 'undone'
          },
          true,
          gaveUp,
        ),
    }
  }

  /**
   * Tell the undo journal of a lesson about to be written (`after`) or forgotten. The version before
   * is read from the store now: another tab or agent may have written it since this one last read.
   * Returns what to call once the store has answered: it did the change, it says it did not, or it
   * failed.
   */
  const tellUndo = async (
    undo: ToolUndo | undefined,
    name: string,
    after: ISkill | undefined,
  ): Promise<(how: 'done' | 'not-done' | 'failed') => Promise<void>> => {
    const nothing = async (): Promise<void> => {}
    if (!undo) return nothing
    let before: ISkill | undefined
    let seen: { others: string[] } | undefined
    try {
      const stored = await storedAs(name)
      before = stored && lessonOf(stored)
      if (!before && !after) return nothing
      seen = await restorable(name, before, !after)
    } catch {
      // No version to go back to.
    }
    const record = undo.record(seen ? wayBack(before, after, seen) : { kind: 'lesson', name })
    return async (how) => {
      if (how !== 'failed') return record.settle(how === 'done' ? 'made' : 'not-made')
      if (!seen) return record.settle('unknown')
      // By what the store holds now: what it held, the change, else not known.
      // A removal that failed is never taken as made: a lesson that is gone is not brought back.
      const came = await storedAs(name).then(
        (now): UndoMade =>
          same(now, before) ? 'not-made' : after && left(now, before, after) ? 'made' : 'unknown',
        (): UndoMade => 'unknown',
      )
      record.settle(came)
    }
  }

  const learned = (): ISkill[] => skills.filter((s) => s.origin?.kind === 'learned')

  const save = async (
    input: ISaveSkillInput,
    undo?: ToolUndo,
    signal?: AbortSignal,
  ): Promise<{ saved: true; name: string; update: boolean }> => {
    const name = normalizeSkillName(input.name)
    if (!name) {
      throw new Error(
        `"${input.name}" is not a usable skill name - use a few lower-case words with dashes, like "retry-on-429"`,
      )
    }
    const description = input.description.replace(/\s+/g, ' ').trim()
    if (!description) {
      throw new Error(
        'say in `description` WHEN this lesson applies - it is what you will search by later',
      )
    }
    if (description.length > MAX_DESCRIPTION_CHARS) {
      throw new Error(`keep \`description\` under ${MAX_DESCRIPTION_CHARS} characters`)
    }
    const content = input.instructions.trim()
    if (content.length < MIN_INSTRUCTIONS_CHARS) {
      throw new Error('write the steps that worked in `instructions` - a line is not a lesson')
    }
    if (content.length > maxChars) {
      throw new Error(
        `\`instructions\` is ${content.length} characters; keep it under ${maxChars} - distil it`,
      )
    }
    const sources = (input.sources ?? []).slice(0, 5).map((s) => plainUrl(s))
    // Scanned as given, before the query strings are cut off: a key in one is worth refusing.
    const secret = findSecret([name, description, content, ...(input.sources ?? [])].join('\n'))
    if (secret) {
      throw new Error(
        `refused: this looks like it contains ${secret}. Save the procedure, never the secret - describe where to find it instead`,
      )
    }
    const existing = skills.find((s) => s.name === name)
    if (existing && existing.origin?.kind !== 'learned') {
      throw new Error(
        `"${name}" is a skill the operator configured and cannot be changed - pick another name`,
      )
    }
    if (!existing && learned().length >= maxSkills) {
      throw new Error(
        `the notebook is full (${maxSkills} lessons) - update one of your own or forget_skill an outdated one first`,
      )
    }
    const run = runContext.getStore()
    const fetched = [...new Set(run?.state?.fetched ?? [])].slice(0, 10)
    const skill = defineSkill({
      name,
      description,
      content,
      origin: {
        kind: 'learned',
        at: Date.now(),
        revision: (existing?.origin?.revision ?? 0) + 1,
        ...(run?.runId ? { runId: run.runId } : {}),
        ...(sources.length ? { sources } : {}),
        ...(fetched.length ? { fetched } : {}),
      },
    })
    // What was there before is read, and the lesson written, in its turn.
    const write = async (): Promise<void> => {
      const came = await tellUndo(undo, name, skill)
      try {
        await store.save(skill)
      } catch (err) {
        await came('failed')
        throw err
      }
      await came('done')
      const at = skills.findIndex((s) => s.name === name)
      if (at >= 0) {
        skills[at] = skill
      } else {
        skills.push(skill)
      }
    }
    await inTurn(name, write, !!undo, signal)
    ;(run?.emit ?? emit)({
      type: 'skill.learned',
      name,
      description,
      update: Boolean(existing),
      chars: content.length,
      sources: [...sources, ...fetched],
    })
    return { saved: true, name, update: Boolean(existing) }
  }

  const forget = async (
    rawName: string,
    undo?: ToolUndo,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    const find = (): number =>
      skills.findIndex((s) => s.name === rawName && s.origin?.kind === 'learned')
    const found = find()
    if (found < 0) {
      return false
    }
    const remove = async (): Promise<void> => {
      const came = await tellUndo(undo, rawName, undefined)
      try {
        // `false`: it was not there to remove - whoever removed it, that is not this change.
        await came((await store.remove(rawName)) === false ? 'not-done' : 'done')
      } catch (err) {
        await came('failed')
        throw err
      }
      // Looked up again: the list may have changed while the store worked.
      const at = find()
      if (at >= 0) {
        skills.splice(at, 1)
      }
    }
    await inTurn(rawName, remove, !!undo, signal)
    ;(runContext.getStore()?.emit ?? emit)({ type: 'skill.forgotten', name: rawName })
    return true
  }

  const tools: ToolSet = {
    [SAVE_SKILL_TOOL]: tool({
      description:
        'Write down a lesson so you can reuse it later in this session: what you did when you got stuck and what worked. ' +
        'Call it once you have SOLVED a problem that was not obvious - a tool error you worked around, an assumption you had wrong, a procedure you had to look up. ' +
        'Write it for your future self at the START of the same kind of task: begin with what to do from the very first call so the problem never happens, and mention the approach that failed only as what to avoid. Do not retell what happened. ' +
        'It becomes a skill in the SKILLS list; load_skill reads it back. Never put secrets, keys or personal data in it. ' +
        'Saving the same name again updates your earlier lesson.',
      inputSchema: z.object({
        name: z.string().describe('A few lower-case words with dashes, e.g. "retry-on-429"'),
        description: z
          .string()
          .describe(
            `WHEN to use this lesson, in one sentence (under ${MAX_DESCRIPTION_CHARS} characters)`,
          ),
        instructions: z
          .string()
          .describe(
            'What to do NEXT TIME, in order, starting from the approach that works (e.g. `Pass format "jpg"`). The approach that failed goes last, as what to avoid. Short markdown, not a story of what happened.',
          ),
        sources: z
          .array(z.string())
          .max(5)
          .optional()
          .describe('Where the solution came from (URLs, doc names), if you looked it up'),
      }),
      execute: async (input, options) => save(input, toolUndoOf(options), options.abortSignal),
    }),
    [FORGET_SKILL_TOOL]: tool({
      description:
        'Delete a lesson YOU wrote earlier that turned out wrong or outdated. Skills the operator configured cannot be deleted.',
      inputSchema: z.object({ name: z.string().describe('The name of your own skill') }),
      execute: async ({ name }, options) => {
        if (!(await forget(name, toolUndoOf(options), options.abortSignal))) {
          throw new Error(
            `there is no lesson of yours named "${name}" (yours: ${
              learned()
                .map((s) => s.name)
                .join(', ') || 'none'
            })`,
          )
        }
        return { forgotten: true, name }
      },
    }),
  }

  /** Could a change of the lesson of that name be undone as things are? */
  const takesUndo = async (name: string, forgetting: boolean, room: UndoRoom): Promise<boolean> => {
    let before: ISkill | undefined
    try {
      const stored = await storedAs(name)
      before = stored && lessonOf(stored)
    } catch {
      return false
    }
    if (!(await restorable(name, before, forgetting))) return false
    const inverse = before ? SAVE_SKILL_TOOL : FORGET_SKILL_TOOL
    // A lesson is capped (`maxSkillChars`): room for two of them is room for the change.
    return room.fits(2 * maxChars, { kind: 'lesson', name, inverse })
  }
  withUndo(tools[SAVE_SKILL_TOOL], (input, room) =>
    takesUndo(
      normalizeSkillName((input as Partial<ISaveSkillInput>).name ?? '') ?? '',
      false,
      room,
    ),
  )
  withUndo(tools[FORGET_SKILL_TOOL], (input, room) =>
    takesUndo(String((input as { name?: unknown }).name ?? ''), true, room),
  )

  return { tools, learned, forget: (name) => forget(name) }
}
