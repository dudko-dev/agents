import { useSyncExternalStore } from 'react'
import {
  VfsSkillStore,
  VirtualFileSystem,
  normalizeSkillName,
  type Skill,
  type SkillStore,
} from '@dudko.dev/agent-web'
import { isFrozen } from '../state/other-tabs.ts'
import { portSide } from '../state/side.ts'
import { STORAGE, onOtherTabChange, tellStoreChange } from '../storage.ts'
import { LESSON_LIMITS, checkLesson, newestLessonsFirst, type LessonProblem } from './lessons.ts'

/**
 * Where the assistant's lessons are kept: the core's `VfsSkillStore` (`/lessons/<name>/SKILL.md`
 * and its `.origin.json`, the agentskills.io shape) on a `VirtualFileSystem` of its OWN database
 * (`STORAGE.lessons`) - not the workspace: there the model's `fs_write` / `fs_delete` could
 * change a lesson past `save_skill`'s guards, and the Files panel, the search index, "Download
 * all", the backup's files and "Delete all files" would all take lessons for the person's files.
 * The core's store posts its `skills` notice on that database, which the React package's
 * `useAgent` already follows (the agent reads its lessons again) and so does this store
 * (`onOtherTabChange('lessons')`): no channel of the app's own.
 *
 * What the app adds around it (`SkillStore` is the core's seam for that):
 * - every lesson read back is checked again (`checkLesson`): what is in the database is somebody's
 *   bytes by then - one that does not fit is not a lesson;
 * - what is written is checked the same way (the core's `save_skill` checked it already: this is
 *   the same rule once more, and a full notebook - another tab may have filled it - refuses);
 * - the version before each lesson's last change or removal, under `/undo/<name>.json`, so the
 *   chat's card can take a change back (its Undo) - one step, as the notes' cards;
 * - a snapshot for React (`useLessons`), newest first;
 * - a tab that is going away (`isFrozen`) writes nothing; without IndexedDB (some private modes)
 *   the lessons live in this page's memory.
 */

const DIR = '/lessons'
const UNDO = '/undo'
const undoPath = (name: string) => `${UNDO}/${name}.json`

export interface LessonsSnapshot {
  /** Newest first. */
  lessons: Skill[]
  /** By name: what a lesson was before its last change or its removal (the cards' Undo). */
  before: Record<string, Skill>
  loaded: boolean
  /** Changes with every read after the first that found something different. */
  rev: number
}

/** What an Undo or a restore did: put back, or why not. */
export type PutBackResult = { ok: true } | { ok: false; problem: LessonProblem }

export class LessonsStore implements SkillStore {
  private files: VirtualFileSystem
  private inner: VfsSkillStore
  private lessons: Skill[] = []
  private before: Record<string, Skill> = {}
  private loaded = false
  private loading: Promise<void> | undefined
  private rev = 0
  private snapshot: LessonsSnapshot = { lessons: [], before: {}, loaded: false, rev: 0 }
  private readonly listeners = new Set<() => void>()
  private readonly wipe: (() => Promise<void>) | undefined

  /** `wipe`: also called by `clear`, for a store that can hold what reads as no file. */
  constructor(files: VirtualFileSystem, wipe?: () => Promise<void>) {
    this.wipe = wipe
    this.files = files
    this.inner = new VfsSkillStore(files, DIR)
  }

  /** The database the core's `skills` notices go out on (undefined in page memory). */
  get dbName(): string | undefined {
    return this.inner.dbName
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): LessonsSnapshot => this.snapshot

  private publish(lessons: Skill[], before: Record<string, Skill>): void {
    const same =
      this.loaded &&
      JSON.stringify([lessons, before]) === JSON.stringify([this.lessons, this.before])
    this.lessons = lessons
    this.before = before
    if (same) return
    if (this.loaded) this.rev += 1
    this.loaded = true
    this.snapshot = { lessons: newestLessonsFirst(lessons), before, loaded: true, rev: this.rev }
    for (const listener of [...this.listeners]) listener()
  }

  /** No database to be had here (a private mode): from now on the lessons are this page's. */
  private toPageMemory(): void {
    this.files = new VirtualFileSystem({ memory: true })
    this.inner = new VfsSkillStore(this.files, DIR)
  }

  /** The stored lessons, each checked; at most the cap (the oldest kept), each name once. */
  private async readLessons(): Promise<Skill[]> {
    const seen = new Set<string>()
    const out: Skill[] = []
    for (const stored of await this.inner.list()) {
      const checked = checkLesson(stored)
      if (!checked.ok || seen.has(checked.lesson.name)) continue
      seen.add(checked.lesson.name)
      out.push(checked.lesson)
    }
    return out
      .sort((a, b) => (a.origin?.at ?? 0) - (b.origin?.at ?? 0))
      .slice(0, LESSON_LIMITS.maxLessons)
  }

  private async readBefore(): Promise<Record<string, Skill>> {
    const out: Record<string, Skill> = {}
    for (const info of await this.files.list(UNDO)) {
      const file = await this.files.read(info.path)
      if (!file || file.encoding !== 'utf8') continue
      try {
        const checked = checkLesson(JSON.parse(file.content))
        if (checked.ok && info.path === undoPath(checked.lesson.name))
          out[checked.lesson.name] = checked.lesson
      } catch {
        /* not one of ours: no Undo from it */
      }
    }
    return out
  }

  /** Read the stored lessons (once; `reload` reads them again). */
  load(): Promise<void> {
    return (this.loading ??= this.reload())
  }

  async reload(): Promise<void> {
    try {
      const lessons = await this.readLessons()
      this.publish(lessons, await this.readBefore())
    } catch {
      this.toPageMemory()
      this.publish(this.lessons, this.before)
    }
  }

  /** `SkillStore.list`: what the core reads when the agent is built, and again on a notice. */
  async list(): Promise<Skill[]> {
    await this.reload()
    return this.lessons.map((s) => ({ ...s }))
  }

  private guard(): void {
    if (isFrozen()) throw new Error('frozen')
  }

  /** Keep what a lesson was, for an Undo (or nothing: there was none). */
  private async keepBefore(name: string, lesson: Skill | undefined): Promise<void> {
    if (lesson) {
      const { name: n, description, content, origin } = lesson
      await this.files.write(
        undoPath(name),
        JSON.stringify({ name: n, description, content, origin }),
        { mimeType: 'application/json' },
      )
    } else await this.files.delete(undoPath(name))
  }

  /**
   * `SkillStore.save` - the core's `save_skill`, an Undo, a restore. Checked like any lesson read
   * back; refused when the notebook is full and this is a new one. What it replaces is kept for
   * the card's Undo.
   */
  async save(skill: Skill): Promise<void> {
    this.guard()
    const checked = checkLesson(skill)
    if (!checked.ok) throw new Error(`refused: ${checked.problem}`)
    const stored = await this.readLessons()
    if (!this.roomFor(checked.lesson.name, stored))
      throw new Error(`the notebook is full (${LESSON_LIMITS.maxLessons} lessons)`)
    await this.write(checked.lesson, stored)
  }

  private roomFor(name: string, stored: readonly Skill[]): boolean {
    return stored.length < LESSON_LIMITS.maxLessons || stored.some((s) => s.name === name)
  }

  /** Write a checked lesson over what is `stored` (read just now: one read serves both). */
  private async write(lesson: Skill, stored: readonly Skill[]): Promise<void> {
    await this.keepBefore(
      lesson.name,
      stored.find((s) => s.name === lesson.name),
    )
    await this.inner.save(lesson)
    await this.reload()
  }

  /** `SkillStore.remove` - the core's `forget_skill`, Settings' Delete, an Undo. Kept for an Undo. */
  async remove(name: string): Promise<boolean> {
    this.guard()
    if (normalizeSkillName(name) !== name) return false
    const current = (await this.readLessons()).find((s) => s.name === name)
    if (current) await this.keepBefore(name, current)
    const had = await this.inner.remove(name)
    await this.reload()
    return had
  }

  /**
   * Put a lesson back (an Undo of a change or a removal, a backup's lesson): checked as any, and
   * a full notebook says so. Its revision and time are kept as they were.
   */
  async putBack(lesson: Skill): Promise<PutBackResult> {
    this.guard()
    const checked = checkLesson(lesson)
    if (!checked.ok) return checked
    const stored = await this.readLessons()
    if (!this.roomFor(checked.lesson.name, stored)) return { ok: false, problem: 'full' }
    await this.write(checked.lesson, stored)
    return { ok: true }
  }

  /** What a lesson was before its last change or removal, as stored now (read again). */
  async beforeOf(name: string): Promise<Skill | undefined> {
    await this.reload()
    return this.before[name]
  }

  /**
   * "Forget everything": every lesson, and what Undo could bring back. Returns how many. Where it
   * fails part way, what is left is read again, here and in the other tabs.
   */
  async clear(): Promise<number> {
    this.guard()
    const stored = await this.inner.list()
    try {
      // Through the core's store first (its `skills` notice: the other tabs' agents drop them),
      // then whatever else is left in the two folders.
      for (const lesson of stored) await this.inner.remove(lesson.name)
      await this.wipe?.()
      for (const dir of [DIR, UNDO])
        for (const info of await this.files.list(dir)) await this.files.delete(info.path)
    } finally {
      // `wipe` deletes with no notice of its own.
      tellStoreChange(this.dbName, { kind: 'skills', op: 'delete', namespace: DIR })
      await this.reload()
    }
    return stored.length
  }
}

let store: LessonsStore | undefined

/**
 * The app's one lesson store (IndexedDB is opened at the first read). Another tab's change - the
 * core's `skills` notice, or its file system's `files` notice, on `STORAGE.lessons` - is read
 * again here, so every tab's Settings and cards have the same lessons; the agent of each tab
 * follows by itself (the React package's `useAgent` hears the same notice).
 */
export const getLessonsStore = (): LessonsStore => {
  if (store) return store
  const ports = portSide()
  const created = ports
    ? // `clear` of the ports: it also removes what no listing of files names.
      new LessonsStore(new VirtualFileSystem({ store: ports.lessons }), () => ports.lessons.clear())
    : new LessonsStore(new VirtualFileSystem({ dbName: STORAGE.lessons }))
  store = created
  onOtherTabChange('lessons', () => {
    if (!isFrozen()) void created.reload()
  })
  return created
}

/** The lessons as React state: newest first, and whether they were read yet. */
export const useLessons = (lessons: LessonsStore): LessonsSnapshot =>
  useSyncExternalStore(lessons.subscribe, lessons.getSnapshot, lessons.getSnapshot)
