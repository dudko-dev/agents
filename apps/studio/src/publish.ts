// Publishing a deployed site to the person's own repository, straight from the page - no backend:
// GitHub (the Git Data API: blobs, a tree, ONE commit, the branch; a pull request and GitHub Pages
// on request) or GitLab (the commits API: every file in ONE request). The token is theirs, a
// fine-grained one limited to one repository (GitHub: Contents read and write, Pages if they want
// Pages; GitLab: a project access token with `api`), kept in the core's encrypted vault
// (`publish:github` / `publish:gitlab`, database `agent-studio`).
//
// Two guards (security boundaries, tests/publish.test.ts, each with a mutation check):
// - the token goes to the API's host ONLY: every request is built by `apiClient`, which refuses a
//   URL that is not under the API's base before anything is sent, follows no redirect and sends
//   no cookie or referrer;
// - nothing is sent before the person approves: the Deploy card only collects the target; the
//   deploy tool publishes what `PublishGate.take()` hands it - a target approved on the card for
//   that call, once (deploy.ts).

export type PublishProvider = 'github' | 'gitlab'

export const GITHUB_API = 'https://api.github.com'
export const GITLAB_API = 'https://gitlab.com/api/v4'
export const API_BASE: Record<PublishProvider, string> = { github: GITHUB_API, gitlab: GITLAB_API }

/** Where a provider's token is kept in the vault. */
export const tokenRef = (provider: PublishProvider) => `publish:${provider}`

export interface PublishFile {
  /** Relative to the site's folder: the path in the repository. */
  path: string
  data: Uint8Array
}

export interface PublishTarget {
  provider: PublishProvider
  /** GitHub: `owner/name`; GitLab: `group/.../name`. */
  repo: string
  branch: string
  message: string
  /** Open a pull request (GitHub) / merge request (GitLab) into the default branch. */
  openPr: boolean
  /** GitHub only: turn GitHub Pages on for the branch's root. */
  enablePages: boolean
}

export interface PublishResult {
  provider: PublishProvider
  repo: string
  branch: string
  commit: string
  commitUrl: string
  pullRequestUrl?: string
  pagesUrl?: string
  files: number
}

// ── What the form accepts ────────────────────────────────────────────────────────────────

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const NAME = /^[A-Za-z0-9._-]{1,100}$/

/** A repository the form accepts (`owner/name`; GitLab: groups too), or undefined. */
export const repoProblem = (provider: PublishProvider, repo: string): string | undefined => {
  const parts = repo.split('/')
  if (provider === 'github') {
    if (parts.length !== 2 || !OWNER.test(parts[0]!) || !NAME.test(parts[1]!))
      return 'owner/name, e.g. acme/website'
    if (parts[1] === '.' || parts[1] === '..') return 'owner/name, e.g. acme/website'
    return undefined
  }
  if (parts.length < 2 || parts.length > 20) return 'group/project, e.g. acme/website'
  if (parts.some((p) => !NAME.test(p) || p === '.' || p === '..' || p.startsWith('.')))
    return 'group/project, e.g. acme/website'
  return undefined
}

/** A branch name git and both APIs take (a strict subset of git's rules), or a problem. */
export const branchProblem = (branch: string): string | undefined => {
  if (!branch || branch.length > 200) return 'a branch name'
  if (!/^[A-Za-z0-9._/-]+$/.test(branch)) return 'letters, digits, . _ - and /'
  if (
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.endsWith('.') ||
    branch.startsWith('-')
  )
    return 'no / or - at the start, no / or . at the end'
  if (branch.includes('//') || branch.includes('..') || branch.endsWith('.lock'))
    return 'no // or .., not .lock'
  if (branch.split('/').some((p) => p.startsWith('.'))) return 'no part starting with .'
  return undefined
}

/** The branch a run publishes to unless the person says otherwise: `site/<run id>` (its first 8). */
export const defaultBranch = (runId: string | undefined): string => {
  const id = (runId ?? '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 8)
  return `site/${id || Date.now().toString(36)}`
}

// ── The one way a request is made ────────────────────────────────────────────────────────

export class PublishError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'PublishError'
    this.status = status
  }
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>

/**
 * A client of ONE API: `call(path, init)` sends `base + path` with the token - and refuses, before
 * anything is sent, a path that would leave the API (another host, `..`, a scheme, `//`).
 */
export const apiClient = (
  provider: PublishProvider,
  token: string,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) => {
  const base = new URL(API_BASE[provider])
  const prefix = base.pathname.replace(/\/$/, '')
  const call = async <T>(path: string, init: { method?: string; body?: unknown } = {}) => {
    if (!path.startsWith('/') || path.startsWith('//') || /\.\.|\\|@|[\u0000-\u001f]/.test(path))
      throw new PublishError(0, `refused: ${path} is not a path of ${base.host}`)
    const url = new URL(`${base.origin}${prefix}${path}`)
    if (url.origin !== base.origin || !url.pathname.startsWith(`${prefix}/`))
      throw new PublishError(0, `refused: the token goes to ${base.host} only`)
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
    if (provider === 'github') {
      headers.Accept = 'application/vnd.github+json'
      headers['X-GitHub-Api-Version'] = '2022-11-28'
    }
    if (init.body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetchImpl(url.href, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    })
    const text = await res.text()
    let json: unknown
    try {
      json = text ? JSON.parse(text) : undefined
    } catch {
      json = undefined
    }
    if (!res.ok) {
      const said = (json as { message?: unknown } | undefined)?.message
      throw new PublishError(
        res.status,
        `${base.host} answered ${res.status}${typeof said === 'string' ? `: ${said.slice(0, 200)}` : ''}`,
      )
    }
    return json as T
  }
  return call
}

const b64 = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

const enc = (s: string) => s.split('/').map(encodeURIComponent).join('/')

// ── GitHub ───────────────────────────────────────────────────────────────────────────────

export const publishToGitHub = async (
  target: PublishTarget,
  token: string,
  files: PublishFile[],
  fetchImpl?: Fetch,
): Promise<PublishResult> => {
  const api = apiClient('github', token, fetchImpl)
  const repo = `/repos/${enc(target.repo)}`
  const info = await api<{ default_branch: string; html_url: string }>(repo)
  const headOf = async (branch: string) => {
    try {
      return (await api<{ object: { sha: string } }>(`${repo}/git/ref/heads/${enc(branch)}`)).object
        .sha
    } catch (err) {
      if (err instanceof PublishError && err.status === 404) return undefined
      if (err instanceof PublishError && err.status === 409)
        throw new PublishError(
          409,
          `${target.repo} is empty: add a first commit (a README) and publish again`,
        )
      throw err
    }
  }
  const existing = await headOf(target.branch)
  const parent = existing ?? (await headOf(info.default_branch))
  if (!parent) throw new PublishError(404, `${target.repo} has no branch ${info.default_branch}`)
  const baseTree = (await api<{ tree: { sha: string } }>(`${repo}/git/commits/${parent}`)).tree.sha
  const tree: { path: string; mode: '100644'; type: 'blob'; sha: string }[] = []
  for (const f of files) {
    const blob = await api<{ sha: string }>(`${repo}/git/blobs`, {
      method: 'POST',
      body: { content: b64(f.data), encoding: 'base64' },
    })
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha })
  }
  const newTree = await api<{ sha: string }>(`${repo}/git/trees`, {
    method: 'POST',
    body: { base_tree: baseTree, tree },
  })
  const commit = await api<{ sha: string; html_url?: string }>(`${repo}/git/commits`, {
    method: 'POST',
    body: { message: target.message, tree: newTree.sha, parents: [parent] },
  })
  if (existing) {
    await api(`${repo}/git/refs/heads/${enc(target.branch)}`, {
      method: 'PATCH',
      body: { sha: commit.sha, force: false },
    })
  } else {
    await api(`${repo}/git/refs`, {
      method: 'POST',
      body: { ref: `refs/heads/${target.branch}`, sha: commit.sha },
    })
  }
  const result: PublishResult = {
    provider: 'github',
    repo: target.repo,
    branch: target.branch,
    commit: commit.sha,
    commitUrl: `${info.html_url}/commit/${commit.sha}`,
    files: files.length,
  }
  if (target.openPr && target.branch !== info.default_branch) {
    const pr = await api<{ html_url: string }>(`${repo}/pulls`, {
      method: 'POST',
      body: {
        title: target.message,
        head: target.branch,
        base: info.default_branch,
        body: 'Published from Pipeline Studio (https://agent.dudko.dev/studio/).',
      },
    })
    result.pullRequestUrl = pr.html_url
  }
  if (target.enablePages) {
    const source = { branch: target.branch, path: '/' }
    try {
      const pages = await api<{ html_url?: string }>(`${repo}/pages`, {
        method: 'POST',
        body: { build_type: 'legacy', source },
      })
      result.pagesUrl = pages?.html_url
    } catch (err) {
      // Already on: point it at this branch.
      if (!(err instanceof PublishError && err.status === 409)) throw err
      await api(`${repo}/pages`, { method: 'PUT', body: { build_type: 'legacy', source } })
      result.pagesUrl = (await api<{ html_url?: string }>(`${repo}/pages`))?.html_url
    }
  }
  return result
}

// ── GitLab ───────────────────────────────────────────────────────────────────────────────

export const publishToGitLab = async (
  target: PublishTarget,
  token: string,
  files: PublishFile[],
  fetchImpl?: Fetch,
): Promise<PublishResult> => {
  const api = apiClient('gitlab', token, fetchImpl)
  const project = `/projects/${encodeURIComponent(target.repo)}`
  const info = await api<{ default_branch: string; web_url: string }>(project)
  let exists = true
  try {
    await api(`${project}/repository/branches/${encodeURIComponent(target.branch)}`)
  } catch (err) {
    if (!(err instanceof PublishError && err.status === 404)) throw err
    exists = false
  }
  const ref = exists ? target.branch : info.default_branch
  // Which files are there already (an `update`), which are new (a `create`).
  const present = new Set<string>()
  for (let page = 1; page <= 50; page++) {
    const listed = await api<{ path: string; type: string }[]>(
      `${project}/repository/tree?ref=${encodeURIComponent(ref)}&recursive=true&per_page=100&page=${page}`,
    ).catch((err: unknown) => {
      // An empty project has no tree yet.
      if (err instanceof PublishError && err.status === 404) return []
      throw err
    })
    for (const e of listed ?? []) if (e.type === 'blob') present.add(e.path)
    if (!listed || listed.length < 100) break
  }
  const commit = await api<{ id: string; web_url?: string }>(`${project}/repository/commits`, {
    method: 'POST',
    body: {
      branch: target.branch,
      ...(exists ? {} : { start_branch: info.default_branch }),
      commit_message: target.message,
      actions: files.map((f) => ({
        action: present.has(f.path) ? 'update' : 'create',
        file_path: f.path,
        content: b64(f.data),
        encoding: 'base64',
      })),
    },
  })
  const result: PublishResult = {
    provider: 'gitlab',
    repo: target.repo,
    branch: target.branch,
    commit: commit.id,
    commitUrl: commit.web_url ?? `${info.web_url}/-/commit/${commit.id}`,
    files: files.length,
  }
  if (target.openPr && target.branch !== info.default_branch) {
    const mr = await api<{ web_url: string }>(`${project}/merge_requests`, {
      method: 'POST',
      body: {
        source_branch: target.branch,
        target_branch: info.default_branch,
        title: target.message,
      },
    })
    result.pullRequestUrl = mr.web_url
  }
  return result
}

export const publish = (
  target: PublishTarget,
  token: string,
  files: PublishFile[],
  fetchImpl?: Fetch,
): Promise<PublishResult> =>
  target.provider === 'github'
    ? publishToGitHub(target, token, files, fetchImpl)
    : publishToGitLab(target, token, files, fetchImpl)

// ── The approval ─────────────────────────────────────────────────────────────────────────

/**
 * What the person approved on the Deploy card, handed to the deploy tool ONCE, for the call that
 * was asked about (`callId`: the model's tool call id - deploy nodes side by side each get their
 * own): `approve` is called by the card's answer only, `take` by the tool's `execute` (which the
 * core's approval gate runs only after that same answer). Nothing else publishes.
 */
export class PublishGate {
  private readonly approved = new Map<string, PublishTarget>()
  approve(target: PublishTarget | undefined, callId = ''): void {
    if (target) this.approved.set(callId, target)
    else this.approved.delete(callId)
  }
  clear(): void {
    this.approved.clear()
  }
  take(callId = ''): PublishTarget | undefined {
    const t = this.approved.get(callId)
    this.approved.delete(callId)
    return t
  }
}
