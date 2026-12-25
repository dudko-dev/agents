// The agent's git tools, over VS Code's built-in git extension (`vscode-git.ts`; a git CLI double
// in the tests). Read-only ones run without asking (`markReadOnly`): `git_status`, `git_diff`,
// `git_log`, `git_blame`. The others change the repository and are asked in the chat:
// `git_stage`, `git_commit`, `git_branch`, `git_stash`. `git_push` is asked EVERY time (a rule
// 'ask' - no "always allow" answers it, whatever a settings file says: `conventions.ts`) and then
// confirmed once more by the person in a modal dialog of VS Code, per call; it never forces.
//
// What git says about a file outside the workspace folder or on the deny list never reaches the
// model: status entries and diff sections of such files are left out (`filterPatch`), and a path
// the model gives goes through the read guard (`paths.ts`).
import { markReadOnly, withApprovalSummary } from '@dudko.dev/agent'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import nodePath from 'node:path'
import {
  PathRefusedError,
  createDenyList,
  displayPath,
  isInside,
  resolveWorkspacePath,
  type WorkspaceFolder,
} from './paths.ts'
import { DATA_NOTE, type WorkspaceHost } from './workspace-tools.ts'

export const GIT_LIMITS = {
  /** Characters of a diff / blame result. */
  outputChars: 100_000,
  /** Status entries returned. */
  statusEntries: 500,
  /** Commits `git_log` returns (default / most). */
  logDefault: 20,
  logMax: 100,
  /** Characters of a commit message (written or shown). */
  messageChars: 5000,
  shownMessageChars: 500,
  /** Paths staged in one call. */
  stagePaths: 200,
} as const

export interface GitStatusEntry {
  /** Repository-relative, `/`-separated. */
  path: string
  /** `modified`, `added`, `deleted`, `renamed`, `untracked`, `conflict`, … */
  status: string
  staged: boolean
}

export interface GitCommitInfo {
  hash: string
  author: string
  date?: string
  message: string
}

/** One repository, as the editor's git gives it. Paths are repository-relative. */
export interface GitRepo {
  /** Absolute path of the repository's root. */
  root: string
  status(): Promise<{
    branch?: string
    upstream?: string
    ahead?: number
    behind?: number
    entries: GitStatusEntry[]
  }>
  /** The whole repository's diff (`git diff`, `--cached` when staged); the tool narrows it. */
  diff(opts: { staged: boolean }): Promise<string>
  /** The branch's changes since it left `base` (`git diff base...HEAD`); `base` checked (`checkRef`). */
  diffBase(base: string): Promise<string>
  /** The branch the current one most likely started from (origin/HEAD, main, master), if any. */
  defaultBase(): Promise<string | undefined>
  log(opts: { max: number; path?: string }): Promise<GitCommitInfo[]>
  blame(path: string): Promise<string>
  stage(paths: string[]): Promise<void>
  commit(message: string): Promise<void>
  createBranch(name: string, checkout: boolean): Promise<void>
  stash(opts: { message?: string; includeUntracked: boolean }): Promise<void>
  push(): Promise<void>
}

export interface GitHost {
  /** The repository whose root is `folder` or inside it, holding `absolute` (the folder's by default). */
  repoFor(folder: WorkspaceFolder, absolute?: string): Promise<GitRepo | undefined>
  /** The person's own yes to one push, asked by the editor (a modal dialog). */
  confirmPush(info: { repo: string; branch?: string; upstream?: string }): Promise<boolean>
}

const toPosix = (p: string): string => p.replace(/\\/g, '/')

/**
 * Which repository serves a workspace folder (and a path in it): of the repositories' roots, the
 * deepest that holds the path - a repository inside the folder, or the one the folder is part of
 * (a folder below a repository's root: its paths are then filtered to the folder, `gitPathFilter`).
 * Without a path: the deepest one holding the folder, else the shallowest inside it.
 */
export const pickRepository = (
  roots: readonly string[],
  folder: string,
  absolute?: string,
): string | undefined => {
  const target = absolute ?? folder
  const holding = roots.filter((r) => isInside(r, target)).sort((a, b) => b.length - a.length)
  if (holding[0] !== undefined) return holding[0]
  if (absolute) return undefined
  return roots.filter((r) => isInside(folder, r)).sort((a, b) => a.length - b.length)[0]
}

/**
 * Whether a repository-relative path may be shown: inside the workspace folder (a repository whose
 * root is above the folder lists files outside it) and not on the deny list.
 */
export const gitPathFilter = (
  folder: WorkspaceFolder,
  repoRoot: string,
  denyPatterns: readonly string[],
): ((repoRelative: string) => boolean) => {
  const deny = createDenyList(denyPatterns)
  const root = toPosix(repoRoot).replace(/(?<!\/)\/+$/, '')
  const base = toPosix(folder.path).replace(/(?<!\/)\/+$/, '')
  return (repoRelative) => {
    const abs = `${root}/${toPosix(repoRelative).replace(/^\/+/, '')}`
    if (abs !== base && !abs.startsWith(`${base}/`)) return false
    const rel = abs.slice(base.length + 1)
    if (!rel || rel.split('/').some((s) => s === '..')) return false
    return !deny.denies(rel)
  }
}

/**
 * `git diff`'s arguments for `of` (`--cached`, a range): the format `filterPatch` reads, whatever
 * the person's git config says (prefixes, quoting of names, a diff program of their own).
 */
export const gitDiffArgs = (...of: string[]): string[] => [
  '-c',
  'core.quotepath=false',
  '-c',
  'diff.noprefix=false',
  '-c',
  'diff.mnemonicPrefix=false',
  'diff',
  '--no-ext-diff',
  '--no-textconv',
  '--no-color',
  '--submodule=short',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  ...of,
  '--',
]

const ESCAPES: Record<string, number> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  '\\': 92,
}

/** A name as git writes it: plain, or C-quoted (`"a\tb"`, octal bytes). Undefined: unreadable. */
const unquote = (token: string): string | undefined => {
  if (!token.startsWith('"')) return token
  if (token.length < 2 || !token.endsWith('"')) return undefined
  const bytes: number[] = []
  const encoder = new TextEncoder()
  for (const [part, octal, letter] of token
    .slice(1, -1)
    .matchAll(/\\([0-3][0-7]{2})|\\([abtnvfr"\\])|[^"\\]+|[\s\S]/g)) {
    if (octal) bytes.push(parseInt(octal, 8))
    else if (letter) bytes.push(ESCAPES[letter]!)
    else if (part === '"' || part === '\\') return undefined
    else bytes.push(...encoder.encode(part))
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes))
  } catch {
    return undefined
  }
}

/** A name with its side's prefix (`a/`, `b/`), without it. */
const sidePath = (token: string, prefix: 'a/' | 'b/'): string | undefined => {
  const name = unquote(token)
  return name?.startsWith(prefix) ? name.slice(prefix.length) : undefined
}

/** The two names of a `diff --git` line; null when the line alone does not tell them apart. */
const headerPaths = (rest: string): (string | undefined)[] | null => {
  const quoted = /^("(?:[^"\\]|\\.)*") (.+)$/.exec(rest) ?? /^(.+?) ("(?:[^"\\]|\\.)*")$/.exec(rest)
  if (quoted) return [sidePath(quoted[1]!, 'a/'), sidePath(quoted[2]!, 'b/')]
  // Plain names may hold spaces: the line is read when both are the same.
  const name = rest.slice(2, (rest.length - 5) / 2 + 2)
  return name && rest === `a/${name} b/${name}` ? [name, name] : null
}

/** Every file a section of a diff names, or undefined when one of them cannot be read. */
const pathsOfSection = (section: string): string[] | undefined => {
  const [first = '', ...rest] = section.split('\n')
  const unmerged = '* Unmerged path '
  // git writes this name as it is: one line, or it cannot be told.
  if (first.startsWith(unmerged)) {
    return rest.some(Boolean) ? undefined : [first.slice(unmerged.length)]
  }
  const hunks = rest.findIndex((l) => l.startsWith('@@'))
  const found: (string | undefined)[] = []
  let moved = false
  for (const line of hunks < 0 ? rest : rest.slice(0, hunks)) {
    const side = /^(---|\+\+\+) (.*?)\t?$/.exec(line)
    if (side && side[2] !== '/dev/null') {
      found.push(sidePath(side[2]!, side[1] === '---' ? 'a/' : 'b/'))
    }
    const from = /^(?:rename|copy) (?:from|to) (.*)$/.exec(line)
    if (from) {
      moved = true
      found.push(unquote(from[1]!))
    }
  }
  const plain = 'diff --git '
  if (first.startsWith(plain)) {
    const both = headerPaths(first.slice(plain.length))
    if (both) found.push(...both)
    else if (!moved) return undefined
  } else {
    found.push(unquote(first.replace(/^diff --(?:cc|combined) /, '')))
  }
  // U+FFFD: bytes of a name that are not UTF-8.
  const readable = (p: string | undefined): p is string => !!p && !p.includes('\ufffd')
  return found.length > 0 && found.every(readable) ? found : undefined
}

const SECTION = /^(?:diff --(?:git|cc|combined) |\* Unmerged path )/

/**
 * A unified diff with the sections of files that may not be shown left out (both sides of a rename
 * are judged; a section whose names cannot be read is left out too). `within` narrows it first:
 * what is outside is not asked for, and not counted as hidden. Returns the kept text, how many
 * files were left out, how many of those for their names, and the names of the others.
 */
export const filterPatch = (
  patch: string,
  accept: (repoRelative: string) => boolean,
  within: (repoRelative: string) => boolean = () => true,
): { text: string; hidden: number; unreadable: number; refused: string[][] } => {
  const sections: string[] = []
  let current: string[] = []
  const flush = () => {
    if (current.length) sections.push(current.join('\n'))
    current = []
  }
  for (const line of patch.split('\n')) {
    if (SECTION.test(line)) flush()
    current.push(line)
  }
  flush()
  let unreadable = 0
  const refused: string[][] = []
  const kept: string[] = []
  for (const section of sections) {
    // Text before the first section (none in git's output): never shown.
    if (!SECTION.test(section) && !section.trim()) continue
    const paths = SECTION.test(section) ? pathsOfSection(section) : undefined
    if (!paths) unreadable += 1
    else if (!paths.every(within)) continue
    else if (paths.every(accept)) kept.push(section)
    else refused.push(paths)
  }
  return { text: kept.join('\n'), hidden: unreadable + refused.length, unreadable, refused }
}

const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[A-Za-z0-9._/-]{1,100}(?<![./])$/

/** A branch name a model may create: plain characters, none of git's special forms. */
export const checkBranchName = (name: string): string => {
  const n = name.trim()
  if (!BRANCH.test(n) || n.endsWith('.lock')) {
    throw new PathRefusedError(`"${name.slice(0, 100)}" is not a branch name this tool creates`)
  }
  return n
}

const REF = /^(?![-.])(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._/~^-]{1,100}$/

/** A ref a model may name for a diff base (`main`, `origin/main`, `HEAD~3`): no option, no range. */
export const checkRef = (ref: string): string => {
  const r = ref.trim()
  if (!REF.test(r) || r.endsWith('.lock')) {
    throw new PathRefusedError(`"${ref.slice(0, 100)}" is not a branch or commit this tool takes`)
  }
  return r
}

const clip = (text: string, max: number): { text: string; truncated?: true } =>
  text.length > max ? { text: text.slice(0, max), truncated: true } : { text }

const failure = (err: unknown): { error: string } => ({
  error:
    err instanceof PathRefusedError
      ? err.message
      : `failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500),
})

export interface GitToolsOptions {
  host: WorkspaceHost
  git: GitHost
}

/** The git tools. Read-only ones are marked so; the others are asked (and push confirmed). */
export const createGitTools = ({ host, git }: GitToolsOptions): ToolSet => {
  /** The repository for a model's path (a file in it), or the first folder's. */
  const locate = async (input?: string) => {
    const folders = host.folders()
    if (folders.length === 0) throw new PathRefusedError('no folder is open in the workspace')
    const deny = createDenyList(host.denyPatterns())
    let folder = folders[0]!
    let absolute: string | undefined
    let repoPath: string | undefined
    if (input !== undefined && input.trim() && input.trim() !== '.') {
      const resolved = await resolveWorkspacePath(folders, input, deny, { allowFolderRoot: true })
      folder = resolved.folder
      absolute = resolved.real
    }
    const repo = await git.repoFor(folder, absolute)
    if (!repo) throw new PathRefusedError("no git repository here (VS Code's git found none)")
    if (absolute) {
      const rel = toPosix(absolute).slice(toPosix(repo.root).replace(/(?<!\/)\/+$/, '').length + 1)
      repoPath = rel || undefined
    }
    const accept = gitPathFilter(folder, repo.root, host.denyPatterns())
    const show = (repoRelative: string): string => {
      const abs = `${toPosix(repo.root).replace(/(?<!\/)\/+$/, '')}/${repoRelative}`
      return displayPath(
        folders,
        folder,
        abs.slice(toPosix(folder.path).replace(/(?<!\/)\/+$/, '').length + 1),
      )
    }
    return { repo, folder, repoPath, accept, show }
  }

  const pathArg = z
    .string()
    .optional()
    .describe('A workspace-relative file or folder (default: the whole repository)')

  const gitStatus = tool({
    description:
      "The git status of the workspace's repository: the branch, its upstream and how far ahead / behind, and the changed files (staged or not, untracked). Files on the deny list are not shown.",
    inputSchema: z.object({ path: pathArg }),
    execute: async ({ path }) => {
      try {
        const { repo, accept, show } = await locate(path)
        const s = await repo.status()
        const kept = s.entries.filter((e) => accept(e.path))
        return {
          ...(s.branch ? { branch: s.branch } : {}),
          ...(s.upstream ? { upstream: s.upstream } : {}),
          ...(s.ahead !== undefined ? { ahead: s.ahead } : {}),
          ...(s.behind !== undefined ? { behind: s.behind } : {}),
          changes: kept
            .slice(0, GIT_LIMITS.statusEntries)
            .map((e) => ({ path: show(e.path), status: e.status, staged: e.staged })),
          ...(kept.length > GIT_LIMITS.statusEntries ? { truncated: true } : {}),
          ...(s.entries.length > kept.length ? { hidden: s.entries.length - kept.length } : {}),
        }
      } catch (err) {
        return failure(err)
      }
    },
  })

  const gitDiff = tool({
    description:
      "A unified diff: the changes not committed yet - of the working tree (default) or of what is staged (`staged`) -, or the current branch's changes since it left its base (`branch: true`, the base found for you, or `base`: a branch or commit, as `git diff base...HEAD`). `path` narrows it. Files on the deny list are left out. " +
      DATA_NOTE,
    inputSchema: z.object({
      path: pathArg,
      staged: z.boolean().optional(),
      branch: z.boolean().optional(),
      base: z.string().optional(),
    }),
    execute: async ({ path, staged, branch, base }) => {
      try {
        const { repo, folder, repoPath, accept } = await locate(path)
        let against: string | undefined
        if (base !== undefined && base.trim()) against = checkRef(base)
        else if (branch) {
          against = await repo.defaultBase()
          if (!against) {
            throw new PathRefusedError(
              'no base branch found (origin/HEAD, main, master): name one with `base`',
            )
          }
        }
        const raw = against
          ? await repo.diffBase(against)
          : await repo.diff({ staged: Boolean(staged) })
        const under = (p: string) => !repoPath || p === repoPath || p.startsWith(`${repoPath}/`)
        const { text, hidden, unreadable, refused } = filterPatch(raw, accept, under)
        const out = clip(text, GIT_LIMITS.outputChars)
        const inFolder = gitPathFilter(folder, repo.root, [])
        const outside = refused.filter((names) => !names.every(inFolder)).length
        const why = [
          [refused.length - outside, 'on the deny list'],
          [outside, 'outside the workspace folder'],
          [unreadable, 'with a name that could not be read'],
        ]
          .filter(([n]) => n)
          .map(([n, reason]) => `${n} ${reason}`)
          .join(', ')
        const files = hidden === 1 ? 'changed file is' : 'changed files are'
        const none = hidden
          ? `(nothing to show: ${hidden} ${files} hidden - ${why})`
          : '(no changes)'
        return {
          ...(against ? { base: against } : {}),
          diff: out.text || none,
          ...(out.truncated ? { truncated: true } : {}),
          ...(hidden ? { hidden, hiddenBecause: why } : {}),
          note: DATA_NOTE,
        }
      } catch (err) {
        return failure(err)
      }
    },
  })

  const gitLog = tool({
    description:
      'Recent commits (newest first): hash, author name, date, the message. `path` gives the commits that touched a file. ' +
      DATA_NOTE,
    inputSchema: z.object({
      path: pathArg,
      max: z.number().int().min(1).max(GIT_LIMITS.logMax).optional(),
    }),
    execute: async ({ path, max }) => {
      try {
        const { repo, repoPath } = await locate(path)
        const commits = await repo.log({
          max: max ?? GIT_LIMITS.logDefault,
          ...(repoPath ? { path: repoPath } : {}),
        })
        return {
          commits: commits.slice(0, GIT_LIMITS.logMax).map((c) => ({
            hash: c.hash.slice(0, 40),
            author: c.author.slice(0, 100),
            ...(c.date ? { date: c.date } : {}),
            message: c.message.slice(0, GIT_LIMITS.shownMessageChars),
          })),
          note: DATA_NOTE,
        }
      } catch (err) {
        return failure(err)
      }
    },
  })

  const gitBlame = tool({
    description:
      'Who last changed each line of a file (git blame), with `startLine` / `endLine` (1-based) to narrow it. ' +
      DATA_NOTE,
    inputSchema: z.object({
      path: z.string(),
      startLine: z.number().int().min(1).optional(),
      endLine: z.number().int().min(1).optional(),
    }),
    execute: async ({ path, startLine, endLine }) => {
      try {
        const { repo, repoPath } = await locate(path)
        if (!repoPath) throw new PathRefusedError('name a file')
        const lines = (await repo.blame(repoPath)).split('\n')
        const first = Math.max(1, startLine ?? 1)
        const last = Math.min(lines.length, endLine ?? lines.length)
        const out = clip(lines.slice(first - 1, last).join('\n'), GIT_LIMITS.outputChars)
        return {
          path: repoPath,
          startLine: first,
          endLine: last,
          blame: out.text,
          ...(out.truncated ? { truncated: true } : {}),
          note: DATA_NOTE,
        }
      } catch (err) {
        return failure(err)
      }
    },
  })

  /**
   * What `git_stage` stages for the paths given: each path's changed files by the repository's
   * status (a folder → every changed file under it; an unchanged or ignored file → nothing), every
   * one inside the folder and off the deny list - a path that would take in a file on the deny list
   * is refused whole (the person stages files by name then).
   */
  const planStage = async (paths: readonly string[]) => {
    if (paths.length > GIT_LIMITS.stagePaths) throw new PathRefusedError('too many paths')
    const folders = host.folders()
    const deny = createDenyList(host.denyPatterns())
    const byRepo = new Map<string, { repo: GitRepo; abs: string[]; shown: string[] }>()
    const statusOf = new Map<string, Awaited<ReturnType<GitRepo['status']>>>()
    for (const p of paths) {
      // The read guard: inside the folder (links resolved), never a file of the deny list.
      const resolved = await resolveWorkspacePath(folders, p, deny)
      const repo = await git.repoFor(resolved.folder, resolved.real)
      if (!repo) throw new PathRefusedError(`"${p}" is not in a git repository`)
      const root = toPosix(repo.root).replace(/(?<!\/)\/+$/, '')
      const rel = toPosix(resolved.real).slice(root.length + 1)
      const status = statusOf.get(root) ?? (await repo.status())
      statusOf.set(root, status)
      const under = status.entries.filter(
        (e) => !e.staged && (!rel || e.path === rel || e.path.startsWith(`${rel}/`)),
      )
      const accept = gitPathFilter(resolved.folder, repo.root, host.denyPatterns())
      // An entry git did not open up (an untracked folder): what it holds is not known.
      const hidden = under.filter((e) => e.path.endsWith('/') || !accept(e.path))
      if (hidden.length) {
        throw new PathRefusedError(
          `"${p}" holds ${hidden.length === 1 ? 'a file' : `${hidden.length} files`} the agent never touches (the deny list, or outside the workspace folder): nothing was staged - stage the files by name`,
        )
      }
      if (under.length === 0) {
        throw new PathRefusedError(
          `"${p}" has no change to stage (unchanged, already staged, or ignored by git)`,
        )
      }
      const entry = byRepo.get(root) ?? { repo, abs: [], shown: [] }
      for (const e of under) {
        const abs = nodePath.join(repo.root, ...e.path.split('/'))
        if (entry.abs.includes(abs)) continue
        entry.abs.push(abs)
        entry.shown.push(
          displayPath(
            folders,
            resolved.folder,
            toPosix(abs).slice(toPosix(resolved.folder.path).replace(/(?<!\/)\/+$/, '').length + 1),
          ),
        )
      }
      byRepo.set(root, entry)
    }
    return byRepo
  }
  /** The files each `git_stage` card listed, by its input: what runs must be the same. */
  const shownStage = new Map<string, string[]>()
  const stageKey = (paths: unknown) => JSON.stringify(paths)

  const gitStage = withApprovalSummary(
    tool({
      description:
        'Stage files (git add) for the next commit. A folder stages its changed files - refused if one is on the deny list. Asked first, with the list of files.',
      inputSchema: z.object({ paths: z.array(z.string()).min(1) }),
      execute: async ({ paths }) => {
        const shown = shownStage.get(stageKey(paths))
        shownStage.delete(stageKey(paths))
        try {
          const byRepo = await planStage(paths)
          const files = [...byRepo.values()].flatMap((e) => e.shown)
          // Exactly what the card listed: a file that appeared or went since is not staged.
          if (!shown || shown.join('\0') !== files.join('\0')) {
            throw new PathRefusedError(
              'the files to stage are not the ones the person was shown: nothing was staged',
            )
          }
          for (const { repo, abs } of byRepo.values()) await repo.stage(abs)
          return { staged: files }
        } catch (err) {
          return failure(err)
        }
      },
    }),
    async (input) => {
      const paths = (input as { paths?: unknown })?.paths
      if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string')) return undefined
      try {
        const files = [...(await planStage(paths)).values()].flatMap((e) => e.shown)
        shownStage.set(stageKey(paths), files)
        const list = files.slice(0, 50).map((f) => `- ${f}`)
        if (files.length > 50) list.push(`- … and ${files.length - 50} more`)
        return `Stage ${files.length === 1 ? '1 file' : `${files.length} files`}:\n${list.join('\n')}`
      } catch (err) {
        return `Cannot be staged: ${failure(err).error}`
      }
    },
  )

  const gitCommit = tool({
    description:
      'Commit what is staged, with a message. Asked first. Stage the files with git_stage before.',
    inputSchema: z.object({ message: z.string().min(1), path: pathArg }),
    execute: async ({ message, path }) => {
      try {
        const m = message.trim()
        if (!m) throw new PathRefusedError('the message is empty')
        if (m.length > GIT_LIMITS.messageChars)
          throw new PathRefusedError('the message is too long')
        if (m.includes('\0')) throw new PathRefusedError('the message contains a NUL character')
        const { repo } = await locate(path)
        await repo.commit(m)
        return { committed: true, message: m.split('\n')[0]!.slice(0, 200) }
      } catch (err) {
        return failure(err)
      }
    },
  })

  const gitBranch = tool({
    description:
      'Create a git branch from the current commit, and switch to it unless `checkout` is false. Asked first.',
    inputSchema: z.object({ name: z.string(), checkout: z.boolean().optional(), path: pathArg }),
    execute: async ({ name, checkout, path }) => {
      try {
        const n = checkBranchName(name)
        const { repo } = await locate(path)
        await repo.createBranch(n, checkout !== false)
        return { branch: n, checkedOut: checkout !== false }
      } catch (err) {
        return failure(err)
      }
    },
  })

  const gitStash = tool({
    description:
      'Stash the uncommitted changes (git stash push), with an optional message. Asked first.',
    inputSchema: z.object({
      message: z.string().optional(),
      includeUntracked: z.boolean().optional(),
      path: pathArg,
    }),
    execute: async ({ message, includeUntracked, path }) => {
      try {
        const m = message?.trim()
        if (m && (m.length > 500 || /[\0\r\n]/.test(m))) {
          throw new PathRefusedError('the stash message must be one short line')
        }
        const { repo } = await locate(path)
        await repo.stash({
          ...(m ? { message: m } : {}),
          includeUntracked: Boolean(includeUntracked),
        })
        return { stashed: true }
      } catch (err) {
        return failure(err)
      }
    },
  })

  const gitPush = tool({
    description:
      'Push the current branch to its upstream. Asked in the chat AND confirmed by the person in VS Code every time; never forced. Only when the person asked for a push.',
    inputSchema: z.object({ path: pathArg }),
    execute: async ({ path }) => {
      try {
        const { repo, folder } = await locate(path)
        const s = await repo.status()
        const confirmed = await git.confirmPush({
          repo: folder.name,
          ...(s.branch ? { branch: s.branch } : {}),
          ...(s.upstream ? { upstream: s.upstream } : {}),
        })
        if (!confirmed) return { error: 'the person did not confirm the push: nothing was pushed' }
        await repo.push()
        return { pushed: true, ...(s.branch ? { branch: s.branch } : {}) }
      } catch (err) {
        return failure(err)
      }
    },
  })

  // The consent cards' words (`withApprovalSummary`): what each call would do, as text.
  const where = async (path: unknown) => {
    const { repo, folder } = await locate(typeof path === 'string' ? path : undefined)
    const s = await repo.status()
    return { repo, folder, s }
  }
  const commitSummary = async (input: unknown) => {
    const { message, path } = (input ?? {}) as { message?: unknown; path?: unknown }
    if (typeof message !== 'string') return undefined
    try {
      const { folder, s, repo } = await where(path)
      const accept = gitPathFilter(folder, repo.root, host.denyPatterns())
      const staged = s.entries.filter((e) => e.staged)
      const shown = staged.filter((e) => accept(e.path)).map((e) => e.path)
      const files = shown.slice(0, 30).map((f) => `- ${f}`)
      if (shown.length > 30) files.push(`- … and ${shown.length - 30} more`)
      if (staged.length > shown.length) {
        files.push(
          `- and ${staged.length - shown.length} outside the workspace folder or on the deny list`,
        )
      }
      return [
        `Commit to ${s.branch ?? 'the current branch'} (${folder.name}) with this message:`,
        '',
        message.trim().slice(0, GIT_LIMITS.messageChars),
        '',
        staged.length ? `Staged (${staged.length}):` : 'Nothing is staged.',
        ...files,
      ].join('\n')
    } catch (err) {
      return `Cannot commit: ${failure(err).error}`
    }
  }
  const branchSummary = async (input: unknown) => {
    const { name, checkout, path } = (input ?? {}) as Record<string, unknown>
    if (typeof name !== 'string') return undefined
    try {
      const n = checkBranchName(name)
      const { folder, s } = await where(path)
      return `Create the branch "${n}" from ${s.branch ?? 'the current commit'} (${folder.name})${checkout === false ? '' : ' and switch to it'}`
    } catch (err) {
      return `Cannot create the branch: ${failure(err).error}`
    }
  }
  const stashSummary = async (input: unknown) => {
    const { message, includeUntracked, path } = (input ?? {}) as Record<string, unknown>
    try {
      const { folder } = await where(path)
      return `Stash the uncommitted changes of ${folder.name}${includeUntracked === true ? ', untracked files included' : ''}${typeof message === 'string' && message.trim() ? `, as "${message.trim().slice(0, 200)}"` : ''}`
    } catch (err) {
      return `Cannot stash: ${failure(err).error}`
    }
  }
  const pushSummary = async (input: unknown) => {
    try {
      const { folder, s } = await where((input as { path?: unknown } | undefined)?.path)
      return `Push ${s.branch ?? 'the current branch'}${s.upstream ? ` to ${s.upstream}` : ''} (${folder.name})${s.ahead !== undefined ? `: ${s.ahead} commit${s.ahead === 1 ? '' : 's'}` : ''}. VS Code asks you once more before anything leaves this machine.`
    } catch (err) {
      return `Cannot push: ${failure(err).error}`
    }
  }

  return {
    git_status: markReadOnly(gitStatus),
    git_diff: markReadOnly(gitDiff),
    git_log: markReadOnly(gitLog),
    git_blame: markReadOnly(gitBlame),
    git_stage: gitStage,
    git_commit: withApprovalSummary(gitCommit, commitSummary),
    git_branch: withApprovalSummary(gitBranch, branchSummary),
    git_stash: withApprovalSummary(gitStash, stashSummary),
    git_push: withApprovalSummary(gitPush, pushSummary),
  }
}

/** The git tools that change the repository (asked), and the one confirmed twice. */
export const GIT_WRITE_TOOLS = [
  'git_stage',
  'git_commit',
  'git_branch',
  'git_stash',
  'git_push',
] as const
export const GIT_READ_TOOLS = ['git_status', 'git_diff', 'git_log', 'git_blame'] as const
