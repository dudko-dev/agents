// The git tools' `GitHost` over VS Code's built-in git extension (`vscode.git`, its API v1): the
// repositories it found, status from its state, log / blame / add / commit / branch / push through
// its methods (no shell). Diffs (their format must not follow the person's git config) and stash
// (no API method) are run with the git the extension uses (`api.git.path`), arguments as an array,
// no shell. A push is confirmed by the person in a modal dialog every time.
import { execFile } from 'node:child_process'
import path from 'node:path'
import * as vscode from 'vscode'
import { isInside, type WorkspaceFolder } from './tools/paths.ts'
import {
  gitDiffArgs,
  pickRepository,
  type GitHost,
  type GitRepo,
  type GitStatusEntry,
} from './tools/git-tools.ts'

// The parts of the git extension's API (extensions/git/src/api/git.d.ts) this file uses.
interface ApiChange {
  uri: vscode.Uri
  renameUri?: vscode.Uri
  status: number
}
interface ApiRepository {
  rootUri: vscode.Uri
  state: {
    HEAD?: {
      name?: string
      upstream?: { remote: string; name: string }
      ahead?: number
      behind?: number
    }
    workingTreeChanges: ApiChange[]
    indexChanges: ApiChange[]
    mergeChanges: ApiChange[]
    untrackedChanges?: ApiChange[]
  }
  /** Refresh `state` from disk (the extension updates it on its own, later). */
  status?(): Promise<void>
  log(options?: {
    maxEntries?: number
    path?: string
  }): Promise<{ hash: string; message: string; authorName?: string; authorDate?: Date }[]>
  blame?(path: string): Promise<string>
  add(paths: string[]): Promise<void>
  commit(message: string, opts?: Record<string, unknown>): Promise<void>
  createBranch(name: string, checkout: boolean, ref?: string): Promise<void>
  push(remoteName?: string, branchName?: string, setUpstream?: boolean): Promise<void>
}
interface GitApi {
  repositories: ApiRepository[]
  git: { path: string }
  openRepository?(root: vscode.Uri): Promise<ApiRepository | null>
}

const STATUS = [
  'modified',
  'added',
  'deleted',
  'renamed',
  'copied',
  'modified',
  'deleted',
  'untracked',
  'ignored',
  'intent-to-add',
  'intent-to-rename',
  'type-changed',
  'conflict',
  'conflict',
  'conflict',
  'conflict',
  'conflict',
  'conflict',
  'conflict',
]

/** A diff is read whole (every section judged) and cut for the model after. */
const DIFF_BYTES = 64 * 1024 * 1024

const run = (
  git: string,
  args: string[],
  cwd: string,
  maxBuffer = 8 * 1024 * 1024,
): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(git, args, { cwd, maxBuffer, timeout: 60_000 }, (err, stdout, stderr) =>
      err ? reject(new Error(String(stderr || err.message).slice(0, 500))) : resolve(stdout),
    )
  })

const repoOf = (api: GitApi, r: ApiRepository): GitRepo => {
  const root = r.rootUri.fsPath
  const rel = (uri: vscode.Uri) => path.relative(root, uri.fsPath).split(path.sep).join('/')
  return {
    root,
    status: async () => {
      // The state as git sees it now, not as the extension last saw it.
      await r.status?.()
      const s = r.state
      const entries: GitStatusEntry[] = []
      const add = (list: ApiChange[] | undefined, staged: boolean) => {
        for (const c of list ?? []) {
          entries.push({ path: rel(c.uri), status: STATUS[c.status] ?? 'changed', staged })
        }
      }
      add(s.indexChanges, true)
      add(s.workingTreeChanges, false)
      add(s.mergeChanges, false)
      add(s.untrackedChanges, false)
      return {
        ...(s.HEAD?.name ? { branch: s.HEAD.name } : {}),
        ...(s.HEAD?.upstream
          ? { upstream: `${s.HEAD.upstream.remote}/${s.HEAD.upstream.name}` }
          : {}),
        ...(s.HEAD?.ahead !== undefined ? { ahead: s.HEAD.ahead } : {}),
        ...(s.HEAD?.behind !== undefined ? { behind: s.HEAD.behind } : {}),
        entries,
      }
    },
    // The whole diff; the tool keeps the sections of the path asked for (and filters the rest).
    diff: ({ staged }) =>
      run(api.git.path, gitDiffArgs(...(staged ? ['--cached'] : [])), root, DIFF_BYTES),
    // `base` is checked by the tool (`checkRef`: no option, no range) before it gets here.
    diffBase: (base) => run(api.git.path, gitDiffArgs(`${base}...HEAD`), root, DIFF_BYTES),
    defaultBase: async () => {
      for (const ref of ['origin/HEAD', 'origin/main', 'main', 'origin/master', 'master']) {
        const ok = await run(
          api.git.path,
          ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`],
          root,
        )
          .then(() => true)
          .catch(() => false)
        if (ok) return ref
      }
      return undefined
    },
    log: async ({ max, path: p }) =>
      (await r.log({ maxEntries: max, ...(p ? { path: path.join(root, p) } : {}) })).map((c) => ({
        hash: c.hash,
        author: c.authorName ?? '',
        ...(c.authorDate ? { date: new Date(c.authorDate).toISOString() } : {}),
        message: c.message,
      })),
    blame: (p) =>
      r.blame ? r.blame(path.join(root, p)) : run(api.git.path, ['blame', '--', p], root),
    stage: (paths) => r.add(paths),
    commit: (message) => r.commit(message, {}),
    createBranch: (name, checkout) => r.createBranch(name, checkout),
    stash: async ({ message, includeUntracked }) => {
      await run(
        api.git.path,
        [
          'stash',
          'push',
          ...(includeUntracked ? ['--include-untracked'] : []),
          ...(message ? ['-m', message] : []),
        ],
        root,
      )
    },
    // Never forced: the API's push with no arguments pushes the branch to its upstream.
    push: () => r.push(),
  }
}

export const createVscodeGitHost = (): GitHost => {
  let api: Promise<GitApi | undefined> | undefined
  const getApi = () =>
    (api ??= (async () => {
      const ext = vscode.extensions.getExtension<{ enabled: boolean; getAPI(v: 1): GitApi }>(
        'vscode.git',
      )
      if (!ext) return undefined
      const exports = ext.isActive ? ext.exports : await ext.activate()
      return exports.enabled ? exports.getAPI(1) : undefined
    })().catch(() => undefined))

  return {
    repoFor: async (folder: WorkspaceFolder, absolute?: string) => {
      const a = await getApi()
      if (!a) return undefined
      // A repository inside the folder, or the one the folder is part of (a folder below its root).
      const related = () =>
        a.repositories.filter(
          (r) => isInside(folder.path, r.rootUri.fsPath) || isInside(r.rootUri.fsPath, folder.path),
        )
      let repos = related()
      if (repos.length === 0 && a.openRepository) {
        await a.openRepository(vscode.Uri.file(folder.path)).catch(() => null)
        repos = related()
      }
      const root = pickRepository(
        repos.map((r) => r.rootUri.fsPath),
        folder.path,
        absolute,
      )
      const r = repos.find((x) => x.rootUri.fsPath === root)
      return r ? repoOf(a, r) : undefined
    },
    confirmPush: async ({ repo, branch, upstream }) => {
      const choice = await vscode.window.showWarningMessage(
        `The agent wants to push ${branch ?? 'the current branch'}${upstream ? ` to ${upstream}` : ''} (${repo}).`,
        { modal: true, detail: 'Commits leave this machine. Push now?' },
        'Push',
      )
      return choice === 'Push'
    },
  }
}
