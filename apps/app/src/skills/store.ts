import { useSyncExternalStore } from 'react'
import {
  VirtualFileSystem,
  onStorageChange,
  parseSkillMarkdown,
  type Skill,
} from '@dudko.dev/agent-web'
import { STORAGE } from '../storage.ts'
import {
  SKILL_LIMITS,
  checkSkill,
  skillMarkdownOf,
  type SkillDraft,
  type SkillProblemCode,
} from './import.ts'

/** Why a draft was not kept: a problem of the draft, or of where it would go. */
export type SaveProblem = SkillProblemCode | 'builtin' | 'exists' | 'limit'

export interface UserSkill extends Skill {
  files: { path: string; content: string }[]
}

export interface SkillsSnapshot {
  skills: UserSkill[]
  loaded: boolean
  /** Changes when the stored skills do. */
  rev: number
}

/**
 * The person's own skills: the core's file system in a database of its own (`STORAGE.skills`),
 * one folder per skill - `/<name>/SKILL.md` and the skill's text files beside it. The core's
 * store posts a notice to the other tabs for every write, so a skill added in one window is in
 * the others (`watch`). A skill is never written over silently: a name a built-in has is
 * refused, and a name the person already has needs `replace`.
 */
export class SkillsStore {
  private skills: UserSkill[] = []
  private loaded = false
  private loading: Promise<void> | undefined
  private readonly listeners = new Set<() => void>()
  private rev = 0
  private snapshot: SkillsSnapshot = { skills: [], loaded: false, rev: 0 }
  private readonly files: VirtualFileSystem
  private readonly builtin: ReadonlySet<string>

  constructor(files: VirtualFileSystem, builtin: Iterable<string>) {
    this.files = files
    this.builtin = new Set(builtin)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): SkillsSnapshot => this.snapshot

  private publish(): void {
    this.snapshot = { skills: this.skills, loaded: this.loaded, rev: this.rev }
    for (const listener of [...this.listeners]) listener()
  }

  /** Read the stored skills (once; `reload` reads them again). */
  load(): Promise<void> {
    return (this.loading ??= this.reload())
  }

  async reload(): Promise<void> {
    const byName = new Map<string, { path: string; content: string }[]>()
    for (const info of await this.files.list()) {
      const [, name, ...rest] = info.path.split('/')
      if (!name || rest.length === 0) continue
      const file = await this.files.read(info.path)
      if (!file || file.encoding !== 'utf8') continue
      const list = byName.get(name) ?? []
      list.push({ path: rest.join('/'), content: file.content })
      byName.set(name, list)
    }
    const skills: UserSkill[] = []
    for (const [name, files] of byName) {
      const markdown = files.find((f) => f.path === 'SKILL.md')
      if (!markdown) continue
      try {
        const rest = files.filter((f) => f.path !== 'SKILL.md')
        const skill = parseSkillMarkdown(markdown.content, rest)
        // What is stored is what the app wrote; anything else in the database is not a skill.
        if (skill.name !== name || checkSkill({ ...skill, files: rest }) || this.builtin.has(name))
          continue
        skills.push({ ...skill, files: rest })
      } catch {
        /* not a skill the core takes: left where it is, not offered */
      }
    }
    this.skills = skills.sort((a, b) => a.name.localeCompare(b.name))
    // What the agent is rebuilt on: changes with every read after the first.
    if (this.loaded) this.rev += 1
    this.loaded = true
    this.publish()
  }

  /** Why this draft cannot be kept as it is, or undefined. `exists` is lifted by `replace`. */
  problemOf(draft: SkillDraft, replace = false): SaveProblem | undefined {
    const problem = checkSkill(draft)
    if (problem) return problem
    if (this.builtin.has(draft.name)) return 'builtin'
    const exists = this.skills.some((s) => s.name === draft.name)
    if (exists && !replace) return 'exists'
    if (!exists && this.skills.length >= SKILL_LIMITS.maxSkills) return 'limit'
    return undefined
  }

  /** Keep a draft. Returns its problem instead when it has one (nothing is written then). */
  async save(
    draft: SkillDraft,
    options: { replace?: boolean } = {},
  ): Promise<SaveProblem | undefined> {
    await this.load()
    const problem = this.problemOf(draft, options.replace === true)
    if (problem) return problem
    // The files are validated as the core will read them, before anything is written.
    try {
      parseSkillMarkdown(skillMarkdownOf(draft), draft.files)
    } catch {
      return 'name'
    }
    await this.removeFiles(draft.name)
    await this.files.write(`/${draft.name}/SKILL.md`, skillMarkdownOf(draft), {
      mimeType: 'text/markdown',
    })
    for (const file of draft.files)
      await this.files.write(`/${draft.name}/${file.path}`, file.content, {
        mimeType: 'text/plain',
      })
    await this.reload()
    return undefined
  }

  private async removeFiles(name: string): Promise<void> {
    for (const info of await this.files.list(`/${name}`)) await this.files.delete(info.path)
  }

  async remove(name: string): Promise<void> {
    await this.removeFiles(name)
    await this.reload()
  }
}

let store: SkillsStore | undefined

/** The app's one store of the person's skills (IndexedDB is opened at the first read). */
export const getSkillsStore = (builtin: Iterable<string>): SkillsStore => {
  if (store) return store
  store = new SkillsStore(new VirtualFileSystem({ dbName: STORAGE.skills }), builtin)
  // Another window added or removed a skill: read them again (a burst is one read).
  let timer: ReturnType<typeof setTimeout> | undefined
  onStorageChange(STORAGE.skills, (change) => {
    if (change.kind !== 'files') return
    clearTimeout(timer)
    timer = setTimeout(() => void store?.reload().catch(() => {}), 150)
  })
  return store
}

/** The person's skills, live. */
export const useUserSkills = (skills: SkillsStore): SkillsSnapshot =>
  useSyncExternalStore(skills.subscribe, skills.getSnapshot)

/**
 * What the agent is given: the built-in skills and the person's, without the ones switched off.
 * A person's skill never has a built-in's name (`SkillsStore`), so no name is there twice.
 */
export const activeSkills = (builtin: Skill[], user: Skill[], off: readonly string[]): Skill[] => {
  const hidden = new Set(off)
  return [...builtin, ...user].filter((s) => !hidden.has(s.name))
}
