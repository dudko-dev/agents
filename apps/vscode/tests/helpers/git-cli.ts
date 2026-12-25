// A `GitHost` for the Node tests over the git CLI (what VS Code's git extension runs underneath):
// a real repository in a temporary folder. Arguments as arrays, no shell.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { isInside } from '../../src/tools/paths.ts'
import {
  gitDiffArgs,
  pickRepository,
  type GitHost,
  type GitRepo,
  type GitStatusEntry,
} from '../../src/tools/git-tools.ts'

export const HAS_GIT = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
export const NO_GIT = HAS_GIT ? false : 'git is not installed'

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
      GIT_CONFIG_NOSYSTEM: '1',
      HOME: cwd,
    },
  })

const CODES: Record<string, string> = {
  M: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  '?': 'untracked',
}

export const cliRepo = (root: string, log: string[] = []): GitRepo => ({
  root,
  status: async () => {
    const out = git(root, 'status', '--porcelain=v1', '-b', '-uall')
    const lines = out.split('\n').filter(Boolean)
    const head = lines.shift() ?? ''
    const branch = /^## ([^.\s]+)/.exec(head)?.[1]
    const entries: GitStatusEntry[] = []
    for (const l of lines) {
      const x = l[0]!
      const y = l[1]!
      const p = l.slice(3).split(' -> ').at(-1)!
      if (x === '?') entries.push({ path: p, status: 'untracked', staged: false })
      else {
        if (x !== ' ') entries.push({ path: p, status: CODES[x] ?? 'changed', staged: true })
        if (y !== ' ') entries.push({ path: p, status: CODES[y] ?? 'changed', staged: false })
      }
    }
    return { ...(branch ? { branch } : {}), entries }
  },
  diff: async ({ staged }) => git(root, ...gitDiffArgs(...(staged ? ['--cached'] : []))),
  diffBase: async (base) => git(root, ...gitDiffArgs(`${base}...HEAD`)),
  defaultBase: async () => {
    for (const ref of ['origin/HEAD', 'origin/main', 'main', 'origin/master', 'master']) {
      try {
        git(root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)
        return ref
      } catch {
        // Not there.
      }
    }
    return undefined
  },
  log: async ({ max, path: p }) =>
    git(root, 'log', `-n${max}`, '--format=%H%x1f%an%x1f%aI%x1f%s', ...(p ? ['--', p] : []))
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [hash, author, date, message] = l.split('\x1f')
        return { hash: hash!, author: author!, date: date!, message: message! }
      }),
  blame: async (p) => git(root, 'blame', '--', p),
  stage: async (paths) => void git(root, 'add', '--', ...paths),
  commit: async (m) => void git(root, 'commit', '-m', m),
  createBranch: async (name, checkout) =>
    void (checkout ? git(root, 'checkout', '-b', name) : git(root, 'branch', name)),
  stash: async ({ message, includeUntracked }) =>
    void git(
      root,
      'stash',
      'push',
      ...(includeUntracked ? ['-u'] : []),
      ...(message ? ['-m', message] : []),
    ),
  push: async () => void log.push('push'),
})

export const cliGitHost = (
  roots: string[],
  confirm: () => boolean = () => true,
  log: string[] = [],
): GitHost & { log: string[] } => ({
  log,
  repoFor: async (folder, absolute) => {
    // The repositories the folder has (inside it, or the one it is part of), as VS Code's.
    const related = roots.filter((r) => isInside(folder.path, r) || isInside(r, folder.path))
    const root = pickRepository(related, folder.path, absolute)
    return root ? cliRepo(path.resolve(root), log) : undefined
  },
  confirmPush: async () => {
    log.push('confirm')
    return confirm()
  },
})
