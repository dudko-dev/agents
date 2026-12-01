import { parseSkillMarkdown } from '@dudko.dev/agent-web'
import { UnzipError, readZip, type UnzipOptions } from '../files/unzip.ts'

/**
 * A skill a person brings, read into a draft they confirm: a single Markdown file (a `SKILL.md`
 * with `name` / `description` frontmatter, or plain Markdown - then the name comes from the
 * file's name and the description from its first heading or paragraph, both shown for editing),
 * or an archive - `.zip`, or Anthropic's `.skill`, which is a ZIP of the skill's folder
 * (`<name>/SKILL.md`, `<name>/scripts/…`; `package_skill.py` of github.com/anthropics/skills) -
 * with one or several skill folders. The format is agentskills.io's.
 *
 * Everything of a skill is TEXT here. A script in it is a file the model may read; the app runs
 * nothing from a skill. What is not text (a picture, a nested archive) is left out and counted.
 */
export const SKILL_LIMITS = {
  /** agentskills.io: 1-64 characters. */
  maxNameChars: 64,
  /** agentskills.io: 1-1024 characters. */
  maxDescriptionChars: 1024,
  /** SKILL.md's body. */
  maxContentChars: 100_000,
  /** The bundled files of one skill. */
  maxFiles: 64,
  /** One bundled file. */
  maxFileChars: 200_000,
  /** One skill, everything together. */
  maxSkillChars: 1_000_000,
  /** Skills in one archive. */
  maxPerArchive: 20,
  /** The person's skills in all. */
  maxSkills: 50,
  /** A single Markdown file brought as a skill, in bytes. */
  maxMarkdownBytes: 400_000,
} as const

/** Why a skill (or the file it came in) was not taken: a code the UI says in words. */
export type SkillProblemCode =
  | 'type'
  | 'archive'
  | 'big'
  | 'entry-name'
  | 'link'
  | 'twice'
  | 'encrypted'
  | 'method'
  | 'no-skill'
  | 'frontmatter'
  | 'name'
  | 'description'
  | 'size'
  | 'not-text'

export class SkillImportError extends Error {
  override readonly name = 'SkillImportError'
  readonly code: SkillProblemCode
  /** A name to show with it (an archive's entry, a skill). */
  readonly subject?: string
  constructor(code: SkillProblemCode, subject?: string) {
    super(subject ? `${code}: ${subject}` : code)
    this.code = code
    if (subject !== undefined) this.subject = subject
  }
}

export interface SkillDraft {
  name: string
  description: string
  /** SKILL.md's body (plain Markdown: the whole file). */
  content: string
  files: { path: string; content: string }[]
  /** Files of the skill that were left out: not text. */
  skipped: string[]
  /** The name and description were guessed (no frontmatter): the person confirms them. */
  guessed: boolean
}

/** Lowercase letters, digits and single hyphens, not at either end (agentskills.io). */
export const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** A draft's problem, or undefined when it can be kept. */
export const checkSkill = (
  draft: Pick<SkillDraft, 'name' | 'description' | 'content' | 'files'>,
): SkillProblemCode | undefined => {
  if (
    typeof draft.name !== 'string' ||
    draft.name.length > SKILL_LIMITS.maxNameChars ||
    !SKILL_NAME.test(draft.name)
  )
    return 'name'
  const description = typeof draft.description === 'string' ? draft.description.trim() : ''
  if (!description || description.length > SKILL_LIMITS.maxDescriptionChars) return 'description'
  if (draft.content.length > SKILL_LIMITS.maxContentChars) return 'size'
  if (draft.files.length > SKILL_LIMITS.maxFiles) return 'size'
  let total = draft.content.length
  for (const file of draft.files) {
    if (file.content.length > SKILL_LIMITS.maxFileChars) return 'size'
    total += file.content.length
  }
  if (total > SKILL_LIMITS.maxSkillChars) return 'size'
  return undefined
}

/** A file's name as a skill's name: `My Notes (v2).md` → `my-notes-v2`. */
export const skillNameOf = (fileName: string): string => {
  const stem = (fileName.split(/[\\/]/).pop() ?? '').replace(/\.[^.]*$/, '')
  const name = stem
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|(?<!-)-+$/g, '')
    .slice(0, SKILL_LIMITS.maxNameChars)
    .replace(/-+$/, '')
  return name || 'skill'
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** What a plain Markdown file is about: its first heading, else the start of its first paragraph. */
export const describeMarkdown = (markdown: string): string => {
  const lines = markdown.split(/\r?\n/)
  const heading = lines.find((l) => /^#{1,6}\s+\S/.test(l))
  if (heading) return oneLine(heading.replace(/^#+\s+/, '').replace(/\s+#+\s*$/, '')).slice(0, 200)
  const first = lines.find((l) => l.trim() && !/^(```|---|===)/.test(l.trim()))
  return oneLine(first ?? '').slice(0, 200)
}

const hasFrontmatter = (markdown: string): boolean => /^﻿?---\r?\n/.test(markdown)

/** Bytes as text, or undefined when they are not text (not UTF-8, or with a NUL byte). */
export const textOf = (bytes: Uint8Array): string | undefined => {
  if (bytes.includes(0)) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

/** An archive is never opened from inside a skill, and never kept as one of its files. */
const ARCHIVE = /\.(zip|skill|tar|tgz|gz|bz2|xz|7z|rar|jar|war|apk|dmg|iso)$/i
/** What a packer leaves behind (macOS's resource forks, editors' folders). */
const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|\._|Thumbs\.db$|__pycache__\/|node_modules\/|\.git\/)/

/** One Markdown file as a draft: with frontmatter it is a SKILL.md; without, it is guessed. */
export const skillFromMarkdown = (fileName: string, markdown: string): SkillDraft => {
  if (hasFrontmatter(markdown)) return fromSkillMd(markdown, [], [])
  const text = markdown.replace(/^﻿/, '')
  if (!text.trim()) throw new SkillImportError('frontmatter')
  return {
    name: skillNameOf(fileName),
    description: describeMarkdown(text),
    content: text.trim(),
    files: [],
    skipped: [],
    guessed: true,
  }
}

const fromSkillMd = (
  markdown: string,
  files: { path: string; content: string }[],
  skipped: string[],
): SkillDraft => {
  let parsed: { name: string; description: string; content: string }
  try {
    parsed = parseSkillMarkdown(markdown)
  } catch (err) {
    // The core says which: no frontmatter block, a name it refuses, no description.
    const said = err instanceof Error ? err.message : ''
    throw new SkillImportError(
      /frontmatter/.test(said) ? 'frontmatter' : /description/.test(said) ? 'description' : 'name',
    )
  }
  return {
    name: parsed.name,
    description: oneLine(parsed.description),
    content: parsed.content,
    files,
    skipped,
    guessed: false,
  }
}

const UNZIP_PROBLEM: Record<UnzipError['code'], SkillProblemCode> = {
  'not-zip': 'archive',
  corrupt: 'archive',
  'too-many': 'big',
  'too-large': 'big',
  ratio: 'big',
  'bad-name': 'entry-name',
  link: 'link',
  encrypted: 'encrypted',
  method: 'method',
  duplicate: 'twice',
}

/**
 * The skills of an archive: every folder that has a `SKILL.md` directly in it is a skill (the
 * archive's root too), and a folder inside a skill belongs to that skill. Files outside any
 * skill are ignored. The archive is read by `files/unzip.ts` - its guards are the ones that hold.
 */
export const skillsFromArchive = async (
  archive: Uint8Array,
  options: UnzipOptions = {},
): Promise<SkillDraft[]> => {
  let entries: { name: string; bytes: Uint8Array }[]
  try {
    entries = await readZip(archive, {
      ...options,
      // Nested archives and a packer's leftovers are not even unpacked.
      accept: (name) => !JUNK.test(name),
    })
  } catch (err) {
    if (err instanceof UnzipError) throw new SkillImportError(UNZIP_PROBLEM[err.code], err.entry)
    throw err
  }
  // The skills' folders ('' is the archive's root), in the archive's order; a folder inside
  // another skill's is that skill's.
  const folders = entries
    .filter((e) => e.name === 'SKILL.md' || e.name.endsWith('/SKILL.md'))
    .map((e) => e.name.slice(0, -'SKILL.md'.length))
  const roots = folders.filter(
    (root) => !folders.some((outer) => outer !== root && root.startsWith(outer)),
  )
  if (roots.length === 0) throw new SkillImportError('no-skill')
  if (roots.length > SKILL_LIMITS.maxPerArchive) throw new SkillImportError('big')

  const drafts = roots.map((root) => {
    const files: { path: string; content: string }[] = []
    const skipped: string[] = []
    let markdown: string | undefined
    for (const entry of entries) {
      if (!entry.name.startsWith(root)) continue
      const path = entry.name.slice(root.length)
      const text = ARCHIVE.test(path) ? undefined : textOf(entry.bytes)
      if (path === 'SKILL.md') {
        if (text === undefined) throw new SkillImportError('not-text', entry.name)
        markdown = text
      } else if (text === undefined || path.includes('..')) skipped.push(path)
      else files.push({ path, content: text })
    }
    return fromSkillMd(markdown ?? '', files, skipped)
  })
  // Two skills of one archive under one name: neither is taken (which would the second replace?).
  const names = new Set<string>()
  for (const draft of drafts) {
    if (names.has(draft.name)) throw new SkillImportError('twice', draft.name)
    names.add(draft.name)
  }
  return drafts
}

/** What kind of file a person chose, by its name. */
export const skillFileKind = (fileName: string): 'markdown' | 'archive' | undefined =>
  /\.(md|markdown)$/i.test(fileName)
    ? 'markdown'
    : /\.(zip|skill)$/i.test(fileName)
      ? 'archive'
      : undefined

/** The drafts of a chosen file. Throws `SkillImportError`. */
export const readSkillFile = async (fileName: string, bytes: Uint8Array): Promise<SkillDraft[]> => {
  const kind = skillFileKind(fileName)
  if (!kind) throw new SkillImportError('type')
  if (kind === 'archive') return skillsFromArchive(bytes)
  if (bytes.length > SKILL_LIMITS.maxMarkdownBytes) throw new SkillImportError('size')
  const text = textOf(bytes)
  if (text === undefined) throw new SkillImportError('not-text', fileName)
  return [skillFromMarkdown(fileName, text)]
}

/** A draft as the SKILL.md the store keeps: the frontmatter written by the app, then the body. */
export const skillMarkdownOf = (draft: Pick<SkillDraft, 'name' | 'description' | 'content'>) =>
  `---\nname: ${draft.name}\ndescription: ${JSON.stringify(oneLine(draft.description))}\n---\n\n${draft.content}\n`
