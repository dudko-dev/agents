import { z } from 'zod'
import {
  createTurns,
  type ToolUndo,
  type UndoableChange,
  type UndoMade,
  type UndoRoom,
  withUndo,
} from './agent/task-undo-shared.js'
import { workspaceOf, type VirtualFileSystem } from './files/vfs.js'
import { findSecret } from './secrets/scan.js'
import { postStorageChangeFrom } from './sync/notices.js'
import { currentTab, type Tab } from './sync/tab.js'
import {
  defineSkill,
  parseSkillMarkdown,
  SKILL_NAME_RE,
  type Skill,
  type SkillOrigin,
} from './skills.js'
import { defineTool } from './tools/define.js'
import type { AgentToolSet } from './tools/types.js'
import { toolRunContextOf, toolUndoOf } from './tools/wrap.js'

// The agent keeps a notebook that outlives a task. The browser sibling of `learning.ts` in
// @dudko.dev/agent - same names, same guards.
//
// When it hits a problem and finds the way around it - a tool error it resolved, a wrong
// assumption it corrected, a procedure it had to look up - it writes the lesson down as a SKILL
// (the same agentskills.io shape as the host's own), and from then on that skill is in the SKILLS
// index of the planner and the executor, loadable with load_skill, for the rest of the open
// session (and across sessions if the store persists).
//
// What it may change is knowledge, never policy. A lesson is text the model reads later: it
// cannot alter the approval mode, the egress policy, the tool set or any limit, and every tool it
// is advised to call still goes through the same gates. And because a lesson may have been
// written after reading a web page, it is treated as what it is - a hint from experience, not an
// instruction from the user:
//
//  - saving goes through the approval gate like any write (ask-writes asks the human);
//  - nothing that looks like a credential is stored; size and count are capped;
//  - a host's skill is never overwritten; only the agent's own can be updated or forgotten;
//  - each lesson records where it came from: the run, the sources the model named, and - not
//    chosen by the model - every page web_fetch read during that run;
//  - when loaded, a lesson is introduced as a note of the agent's own, subordinate to the user.

export const SAVE_SKILL_TOOL = 'save_skill'
export const FORGET_SKILL_TOOL = 'forget_skill'
export const DEFAULT_MAX_LEARNED_SKILLS = 50
export const DEFAULT_MAX_SKILL_CHARS = 6_000
const MAX_DESCRIPTION_CHARS = 300
const MIN_INSTRUCTIONS_CHARS = 20

export { findSecret }

/** Where learned skills are kept. {@link MemorySkillStore} and {@link VfsSkillStore} are provided. */
export interface SkillStore {
  list(): Skill[] | Promise<Skill[]>
  save(skill: Skill): void | Promise<void>
  /** false when there was nothing to remove. */
  remove(name: string): boolean | Promise<boolean>
  /**
   * Set when the origin's tabs share the store (`VfsSkillStore` on an IndexedDB file system): the
   * database its `skills` notices go out under, so another tab knows to re-read its lessons
   * (`agent.reloadLearnedSkills()`). Absent: the store is this tab's alone.
   */
  readonly dbName?: string
  /**
   * `remove` takes away only what `save` wrote, and `save` brings a removed lesson back whole. Only
   * then can the undo of a task take back a lesson that was new in it, or one it forgot (the built-in
   * stores need not say it). A store whose `remove` takes a whole folder must not.
   */
  readonly removesOnlyWhatItSaved?: boolean
}

export interface LearningConfig {
  /** Where lessons are kept. Default: in memory, for the life of the agent (the open session). */
  store?: SkillStore
  /** At most this many lessons (default 50). */
  maxSkills?: number
  /** At most this many characters of instructions per lesson (default 6000). */
  maxSkillChars?: number
  /** false keeps the tools but drops the executor guidance to write lessons down (default true). */
  nudge?: boolean
}

/** "My Trick_1" -> "my-trick-1"; undefined when nothing usable is left. */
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
  return SKILL_NAME_RE.test(name) ? name : undefined
}

// A URL kept as origin + path: a query string can carry a secret.
export const plainUrl = (raw: string): string => {
  try {
    const u = new URL(raw)
    return `${u.origin}${u.pathname}`
  } catch {
    return raw.slice(0, 120)
  }
}

// ── stores ───────────────────────────────────────────────────────────────────

/** Lives as long as the agent: the "open session". */
export class MemorySkillStore implements SkillStore {
  private readonly skills = new Map<string, Skill>()

  list(): Skill[] {
    return [...this.skills.values()]
  }

  save(skill: Skill): void {
    this.skills.set(skill.name, skill)
  }

  remove(name: string): boolean {
    return this.skills.delete(name)
  }
}

const ORIGIN_FILE = '.origin.json'

/**
 * `<dir>/<name>/SKILL.md` in the agent's virtual file system (IndexedDB, or memory): the user can
 * see and edit lessons in the files panel like any file. A sidecar `.origin.json` says where each
 * came from. Default dir `/skills`.
 */
/**
 * A store of files, as undo needs it: a person can put into a lesson's file more than the fields of a
 * skill show, and none of that may be lost.
 */
interface ExactLessons {
  /** Which folder of which workspace it writes in. */
  place: () => string
  /** SKILL.md word for word; undefined: none. */
  look: (name: string) => Promise<string | undefined>
}

/**
 * A lesson's changes and undos take turns (`createTurns`), so an undo writes over no save it did not
 * see: by its name in the folder a shipped file store writes in, else in the store object. Lessons
 * of two places never wait for each other.
 */
const inLessonTurn = createTurns()
const plainStores = new WeakMap<SkillStore, number>()
let plainCount = 0
const placeOf = (store: SkillStore): string => {
  const folder = exactStores.get(store)?.place()
  if (folder !== undefined) return folder
  let own = plainStores.get(store)
  if (own === undefined) plainStores.set(store, (own = ++plainCount))
  return String(own)
}

const exactStores = new WeakMap<SkillStore, ExactLessons>()

const markdownOf = (skill: Skill): string =>
  `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.content.trim()}\n`

export class VfsSkillStore implements SkillStore {
  private readonly vfs: VirtualFileSystem
  private readonly dir: string
  private readonly tab: Tab

  constructor(vfs: VirtualFileSystem, dir = '/skills') {
    this.vfs = vfs
    this.dir = dir.replace(/(?<!\/)\/+$/, '') || '/skills'
    this.tab = currentTab()
    exactStores.set(this, {
      place: () => JSON.stringify([workspaceOf(this.vfs).id, this.dir]),
      look: async (name) => (await this.vfs.read(`${this.dir}/${name}/SKILL.md`))?.content,
    })
  }

  /** The file system's database (undefined in memory): where its `skills` notices go out. */
  get dbName(): string | undefined {
    return this.vfs.dbName
  }

  /** The other tabs hear which lesson, in which folder - never its text. */
  private announce(op: 'put' | 'delete', name: string): void {
    postStorageChangeFrom(this.tab, this.vfs.dbName, {
      kind: 'skills',
      op,
      key: name,
      namespace: this.dir,
    })
  }

  async list(): Promise<Skill[]> {
    const out: Skill[] = []
    for (const info of await this.vfs.list(this.dir)) {
      const m = /^(.+)\/([^/]+)\/SKILL\.md$/.exec(info.path)
      if (!m || m[1] !== this.dir) continue
      const file = await this.vfs.read(info.path)
      if (!file) continue
      try {
        const skill = parseSkillMarkdown(file.content)
        const side = await this.vfs.read(`${this.dir}/${m[2]}/${ORIGIN_FILE}`)
        out.push(side ? { ...skill, origin: JSON.parse(side.content) as SkillOrigin } : skill)
      } catch {
        /* a file that is not a skill is not ours to judge */
      }
    }
    return out
  }

  async save(skill: Skill): Promise<void> {
    if (!SKILL_NAME_RE.test(skill.name)) throw new Error(`invalid skill name "${skill.name}"`)
    const folder = `${this.dir}/${skill.name}`
    const markdown = markdownOf(skill)
    await this.vfs.write(`${folder}/SKILL.md`, markdown, { mimeType: 'text/markdown' })
    if (skill.origin) {
      await this.vfs.write(`${folder}/${ORIGIN_FILE}`, JSON.stringify(skill.origin, null, 2), {
        mimeType: 'application/json',
      })
    }
    this.announce('put', skill.name)
  }

  async remove(name: string): Promise<boolean> {
    if (!SKILL_NAME_RE.test(name)) return false
    const folder = `${this.dir}/${name}`
    const had = await this.vfs.delete(`${folder}/SKILL.md`)
    await this.vfs.delete(`${folder}/${ORIGIN_FILE}`)
    if (had) this.announce('delete', name)
    return had
  }
}

// ── learning ─────────────────────────────────────────────────────────────────

export interface Learning {
  /** The tools the model learns with (normal tools: gated, counted). */
  tools: AgentToolSet
  /** The agent's own skills (not the host's). */
  learned: () => Skill[]
  /** Forget one of them. false when there is no such learned skill. */
  forget: (
    name: string,
    emit?: (event: { type: 'skill.forgotten'; name: string }) => void,
  ) => Promise<boolean>
  /**
   * Read the store again (another tab wrote to it): the agent's own lessons are added, replaced
   * or dropped to match it; a host's skill is never touched. Returns the lessons.
   */
  reload: () => Promise<Skill[]>
}

export interface SaveSkillInput {
  name: string
  description: string
  instructions: string
  sources?: string[]
}

/**
 * Wires learning to the agent's LIVE skill list (`skills` is mutated in place, so every prompt
 * that renders the index sees a new lesson at once).
 */
export const createLearning = async (
  cfg: LearningConfig,
  skills: Skill[],
  warn: (message: string) => void,
): Promise<Learning> => {
  const store: SkillStore = cfg.store ?? new MemorySkillStore()
  const maxSkills = Math.max(1, cfg.maxSkills ?? DEFAULT_MAX_LEARNED_SKILLS)
  const maxChars = Math.max(MIN_INSTRUCTIONS_CHARS, cfg.maxSkillChars ?? DEFAULT_MAX_SKILL_CHARS)

  // A stored lesson as the agent holds it (one without a record of its origin is a lesson).
  const lessonOf = (stored: Skill): Skill =>
    defineSkill({ ...stored, origin: stored.origin ?? { kind: 'learned', at: 0, revision: 1 } })

  // What an earlier session wrote. The host's own skills win a name clash.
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
  const same = (stored: Skill | undefined, b: Skill | undefined): boolean => {
    if (!stored || !b) return stored === b
    const a = lessonOf(stored)
    return (
      a.description === b.description &&
      a.content.trim() === b.content.trim() &&
      // Of a folder store SKILL.md is looked at itself; the other files stay where they are.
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
  const storedAs = async (name: string): Promise<Skill | undefined> =>
    (await store.list()).find((s) => s.name === name)
  /** Is this what the task's change left? A store may keep a lesson's files through a save, or not. */
  const left = (
    now: Skill | undefined,
    before: Skill | undefined,
    after: Skill | undefined,
  ): boolean =>
    same(now, after) || (!!after && !!before?.files && same(now, { ...after, files: before.files }))

  /**
   * Whether what is there can be put back word for word: not when a person added their own lines to
   * the lesson's file. Of a store that shows only a skill's fields, those are all there is.
   */
  const restorable = async (
    name: string,
    before: Skill | undefined,
    forgetting: boolean,
  ): Promise<boolean> => {
    const exact = exactStores.get(store)
    if (!exact) {
      // A new lesson goes back by `remove`, a forgotten one by `save`: what another's `remove`
      // takes with it cannot be known.
      return (
        (!!before && !forgetting) ||
        store.removesOnlyWhatItSaved === true ||
        store.constructor === MemorySkillStore
      )
    }
    try {
      return (await exact.look(name)) === (before ? markdownOf(before) : undefined)
    } catch {
      return false
    }
  }

  /** The way back of a lesson about to be written (`after`) or forgotten. */
  const wayBack = (before: Skill | undefined, after: Skill | undefined): UndoableChange => {
    const { name, content } = (after ?? before) as Skill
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
            if (exact && (await exact.look(name)) !== (after ? markdownOf(after) : undefined)) {
              return 'changed'
            }
            if (before) await store.save(before)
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
    after: Skill | undefined,
  ): Promise<(how: 'done' | 'not-done' | 'failed') => Promise<void>> => {
    const nothing = async (): Promise<void> => {}
    if (!undo) return nothing
    let before: Skill | undefined
    let exactly = false
    try {
      const stored = await storedAs(name)
      before = stored && lessonOf(stored)
      if (!before && !after) return nothing
      exactly = await restorable(name, before, !after)
    } catch {
      // No version to go back to.
    }
    const record = undo.record(exactly ? wayBack(before, after) : { kind: 'lesson', name })
    return async (how) => {
      if (how !== 'failed') return record.settle(how === 'done' ? 'made' : 'not-made')
      if (!exactly) return record.settle('unknown')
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

  const learned = (): Skill[] => skills.filter((s) => s.origin?.kind === 'learned')

  const reload = async (): Promise<Skill[]> => {
    const fresh = new Map<string, Skill>()
    for (const stored of await store.list()) {
      try {
        const skill = lessonOf(stored)
        // The host's skill of that name stays what the host configured.
        if (skills.some((s) => s.name === skill.name && s.origin?.kind !== 'learned')) continue
        fresh.set(skill.name, skill)
      } catch {
        /* skipped, as at load */
      }
    }
    for (let i = skills.length - 1; i >= 0; i -= 1) {
      const s = skills[i]
      if (s.origin?.kind === 'learned' && !fresh.has(s.name)) skills.splice(i, 1)
    }
    for (const [name, skill] of fresh) {
      const at = skills.findIndex((s) => s.name === name)
      if (at >= 0) skills[at] = skill
      else skills.push(skill)
    }
    return learned()
  }

  const save = async (
    input: SaveSkillInput,
    options: unknown,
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
        `"${name}" is a skill the host configured and cannot be changed - pick another name`,
      )
    }
    if (!existing && learned().length >= maxSkills) {
      throw new Error(
        `the notebook is full (${maxSkills} lessons) - update one of your own or forget_skill an outdated one first`,
      )
    }
    const run = toolRunContextOf(options)
    const fetched = [...new Set(run?.fetched ?? [])].slice(0, 10)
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
    const undo = toolUndoOf(options)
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
      if (at >= 0) skills[at] = skill
      else skills.push(skill)
    }
    const signal = (options as { abortSignal?: AbortSignal } | undefined)?.abortSignal
    await inTurn(name, write, !!undo, signal)
    run?.emit({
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
    emit?: (event: { type: 'skill.forgotten'; name: string }) => void,
    undo?: ToolUndo,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    const at = skills.findIndex((s) => s.name === rawName && s.origin?.kind === 'learned')
    if (at < 0) return false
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
      const now = skills.findIndex((s) => s.name === rawName && s.origin?.kind === 'learned')
      if (now >= 0) skills.splice(now, 1)
    }
    await inTurn(rawName, remove, !!undo, signal)
    emit?.({ type: 'skill.forgotten', name: rawName })
    return true
  }

  const tools: AgentToolSet = {
    [SAVE_SKILL_TOOL]: defineTool({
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
      promptHint: '{ name: string, description: string, instructions: string, sources?: string[] }',
      execute: async (input: SaveSkillInput, options: unknown) => save(input, options),
    }),
    [FORGET_SKILL_TOOL]: defineTool({
      description:
        'Delete a lesson YOU wrote earlier that turned out wrong or outdated. Skills the host configured cannot be deleted.',
      inputSchema: z.object({ name: z.string().describe('The name of your own skill') }),
      promptHint: '{ name: string }',
      execute: async ({ name }: { name: string }, options: unknown) => {
        const { abortSignal } = (options ?? {}) as { abortSignal?: AbortSignal }
        const emit = toolRunContextOf(options)?.emit
        if (!(await forget(name, emit, toolUndoOf(options), abortSignal))) {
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
    let before: Skill | undefined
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
    takesUndo(normalizeSkillName((input as Partial<SaveSkillInput>).name ?? '') ?? '', false, room),
  )
  withUndo(tools[FORGET_SKILL_TOOL], (input, room) =>
    takesUndo(String((input as { name?: unknown }).name ?? ''), true, room),
  )

  return { tools, learned, forget: (name, emit) => forget(name, emit), reload }
}
