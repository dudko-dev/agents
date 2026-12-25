// Publishing to GitHub / GitLab from the page (src/publish.ts) and the deploy tool's use of it
// (src/deploy.ts): the APIs are stand-ins, the tokens fake. Two guards, each with a mutation check:
// the token goes to the API's host only, and nothing is sent before the person approved.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import 'fake-indexeddb/auto'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import {
  apiClient,
  branchProblem,
  defaultBranch,
  publish,
  PublishGate,
  repoProblem,
  type PublishTarget,
} from '../src/publish.ts'
import { createDeployTools, type Deployment } from '../src/deploy.ts'

const TOKEN = 'github_pat_FAKE_not_a_real_token'

interface Seen {
  url: string
  method: string
  headers: Record<string, string>
  body?: any
  init: RequestInit
}

/** A scripted API: answers by `METHOD path` (path after the base), records every request. */
const fakeApi = (routes: Record<string, (body: any) => [number, unknown]>) => {
  const seen: Seen[] = []
  const fetchImpl = async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    seen.push({ url, method: init.method ?? 'GET', headers, body, init })
    const u = new URL(url)
    const key = `${init.method ?? 'GET'} ${u.pathname.replace(/^\/api\/v4/, '')}${u.search}`
    const route =
      routes[key] ?? routes[`${init.method ?? 'GET'} ${u.pathname.replace(/^\/api\/v4/, '')}`]
    const [status, json] = route ? route(body) : [404, { message: 'Not Found' }]
    return new Response(json === undefined ? '' : JSON.stringify(json), { status })
  }
  return { seen, fetchImpl }
}

const target = (over: Partial<PublishTarget> = {}): PublishTarget => ({
  provider: 'github',
  repo: 'acme/site',
  branch: 'site/run-1',
  message: 'Publish',
  openPr: false,
  enablePages: false,
  ...over,
})
const files = [
  { path: 'index.html', data: new TextEncoder().encode('<h1>Hi</h1>') },
  { path: 'img/hero.png', data: new Uint8Array([137, 80, 78, 71]) },
]

test('guard: the token goes to the API host only - anything else is refused before it is sent', async () => {
  const { seen, fetchImpl } = fakeApi({ 'GET /user': () => [200, {}] })
  const api = apiClient('github', TOKEN, fetchImpl)
  await api('/user')
  assert.equal(seen.length, 1)
  assert.equal(seen[0]!.url, 'https://api.github.com/user')
  assert.equal(seen[0]!.headers.Authorization, `Bearer ${TOKEN}`)
  assert.equal(seen[0]!.init.credentials, 'omit')
  assert.equal(seen[0]!.init.redirect, 'error')
  assert.equal(seen[0]!.init.referrerPolicy, 'no-referrer')
  for (const path of [
    'https://evil.example/x',
    '//evil.example/x',
    '/../../evil',
    '/repos/a/b/../../x',
    'user',
    '@evil.example/x',
    '/x@evil.example',
    '/x\\y',
  ]) {
    await assert.rejects(api(path), /refused/, path)
  }
  assert.equal(seen.length, 1, 'nothing else was sent')
  // GitLab: under /api/v4 of gitlab.com, nowhere else on it either.
  const gl = fakeApi({ 'GET /projects/1': () => [200, {}] })
  const gapi = apiClient('gitlab', TOKEN, gl.fetchImpl)
  await gapi('/projects/1')
  assert.equal(gl.seen[0]!.url, 'https://gitlab.com/api/v4/projects/1')
  await assert.rejects(gapi('/../../users/sign_in'), /refused/)
  // Encoded dots the URL parser resolves: caught by the check of the URL as it will be sent.
  await assert.rejects(gapi('/%2e%2e/%2e%2e/users/sign_in'), /refused/)
  assert.equal(gl.seen.length, 1)
})

test('the form: repositories and branches the APIs take', () => {
  assert.equal(repoProblem('github', 'acme/site'), undefined)
  assert.equal(repoProblem('github', 'acme/my.site_v2'), undefined)
  for (const bad of ['acme', 'acme/site/x', '/site', 'acme/..', '-x/y', 'a b/c', 'acme/'])
    assert.ok(repoProblem('github', bad), bad)
  assert.equal(repoProblem('gitlab', 'group/sub/project'), undefined)
  for (const bad of ['project', 'g/../p', 'g/.p', 'g/p?x'])
    assert.ok(repoProblem('gitlab', bad), bad)
  assert.equal(branchProblem('site/run-1'), undefined)
  for (const bad of ['', '/x', 'x/', 'a..b', 'a//b', 'x.lock', 'a b', 'a/.b', '-x', 'x.'])
    assert.ok(branchProblem(bad), bad)
  assert.equal(defaultBranch('3f2a_c9!-e403-4798'), 'site/3f2ac9-e')
  assert.equal(defaultBranch('5c73694f-e403-4798-a1bb-1fd21b387212'), 'site/5c73694f')
  assert.match(defaultBranch(undefined), /^site\/[a-z0-9]+$/)
})

const githubRoutes = (branchExists = false) => {
  const routes: Record<string, (body: any) => [number, unknown]> = {
    'GET /repos/acme/site': () => [
      200,
      { default_branch: 'main', html_url: 'https://github.com/acme/site' },
    ],
    'GET /repos/acme/site/git/ref/heads/main': () => [200, { object: { sha: 'base' } }],
    'GET /repos/acme/site/git/ref/heads/site/run-1': () =>
      branchExists ? [200, { object: { sha: 'tip' } }] : [404, { message: 'Not Found' }],
    'GET /repos/acme/site/git/commits/base': () => [200, { tree: { sha: 'tree0' } }],
    'GET /repos/acme/site/git/commits/tip': () => [200, { tree: { sha: 'tree1' } }],
    'POST /repos/acme/site/git/blobs': (b) => [201, { sha: `blob-${b.content.length}` }],
    'POST /repos/acme/site/git/trees': () => [201, { sha: 'tree2' }],
    'POST /repos/acme/site/git/commits': () => [201, { sha: 'c0ffee' }],
    'POST /repos/acme/site/git/refs': () => [201, {}],
    'PATCH /repos/acme/site/git/refs/heads/site/run-1': () => [200, {}],
    'POST /repos/acme/site/pulls': () => [201, { html_url: 'https://github.com/acme/site/pull/7' }],
    'POST /repos/acme/site/pages': () => [201, { html_url: 'https://acme.github.io/site/' }],
  }
  return routes
}

test('GitHub: blobs, one tree, ONE commit on a new branch from the default one, a PR, Pages', async () => {
  const { seen, fetchImpl } = fakeApi(githubRoutes())
  const out = await publish(target({ openPr: true, enablePages: true }), TOKEN, files, fetchImpl)
  assert.deepEqual(out, {
    provider: 'github',
    repo: 'acme/site',
    branch: 'site/run-1',
    commit: 'c0ffee',
    commitUrl: 'https://github.com/acme/site/commit/c0ffee',
    pullRequestUrl: 'https://github.com/acme/site/pull/7',
    pagesUrl: 'https://acme.github.io/site/',
    files: 2,
  })
  const posts = seen.filter((s) => s.method !== 'GET')
  assert.deepEqual(
    posts.map((s) => `${s.method} ${new URL(s.url).pathname}`),
    [
      'POST /repos/acme/site/git/blobs',
      'POST /repos/acme/site/git/blobs',
      'POST /repos/acme/site/git/trees',
      'POST /repos/acme/site/git/commits',
      'POST /repos/acme/site/git/refs',
      'POST /repos/acme/site/pulls',
      'POST /repos/acme/site/pages',
    ],
  )
  assert.equal(posts[0]!.body.encoding, 'base64')
  assert.equal(atob(posts[0]!.body.content), '<h1>Hi</h1>')
  assert.deepEqual(
    posts[2]!.body.tree.map((t: { path: string }) => t.path),
    ['index.html', 'img/hero.png'],
  )
  assert.equal(posts[2]!.body.base_tree, 'tree0')
  assert.deepEqual(posts[3]!.body.parents, ['base'])
  assert.deepEqual(posts[4]!.body, { ref: 'refs/heads/site/run-1', sha: 'c0ffee' })
  assert.deepEqual(posts[5]!.body.head, 'site/run-1')
  assert.deepEqual(posts[6]!.body.source, { branch: 'site/run-1', path: '/' })
  for (const s of seen) {
    assert.equal(new URL(s.url).origin, 'https://api.github.com')
    assert.equal(s.headers.Authorization, `Bearer ${TOKEN}`)
  }
})

test('GitHub: an existing branch moves forward (no force); a refusal is said', async () => {
  const { seen, fetchImpl } = fakeApi(githubRoutes(true))
  await publish(target(), TOKEN, files, fetchImpl)
  const commit = seen.find((s) => s.url.endsWith('/git/commits') && s.method === 'POST')!
  assert.deepEqual(commit.body.parents, ['tip'])
  const patch = seen.find((s) => s.method === 'PATCH')!
  assert.deepEqual(patch.body, { sha: 'c0ffee', force: false })
  const denied = fakeApi({
    'GET /repos/acme/site': () => [403, { message: 'Resource not accessible' }],
  })
  await assert.rejects(
    publish(target(), TOKEN, files, denied.fetchImpl),
    /api\.github\.com answered 403: Resource not accessible/,
  )
})

test('GitLab: every file in ONE commits request, create or update, then a merge request', async () => {
  const { seen, fetchImpl } = fakeApi({
    'GET /projects/acme%2Fsite': () => [
      200,
      { default_branch: 'main', web_url: 'https://gitlab.com/acme/site' },
    ],
    'GET /projects/acme%2Fsite/repository/branches/site%2Frun-1': () => [404, {}],
    'GET /projects/acme%2Fsite/repository/tree': () => [
      200,
      [{ path: 'index.html', type: 'blob' }],
    ],
    'POST /projects/acme%2Fsite/repository/commits': () => [
      201,
      { id: 'abc123', web_url: 'https://gitlab.com/acme/site/-/commit/abc123' },
    ],
    'POST /projects/acme%2Fsite/merge_requests': () => [
      201,
      { web_url: 'https://gitlab.com/acme/site/-/merge_requests/3' },
    ],
  })
  const out = await publish(target({ provider: 'gitlab', openPr: true }), TOKEN, files, fetchImpl)
  assert.equal(out.commit, 'abc123')
  assert.equal(out.pullRequestUrl, 'https://gitlab.com/acme/site/-/merge_requests/3')
  const commits = seen.filter((s) => s.url.includes('/repository/commits'))
  assert.equal(commits.length, 1)
  assert.equal(commits[0]!.body.branch, 'site/run-1')
  assert.equal(commits[0]!.body.start_branch, 'main')
  assert.deepEqual(
    commits[0]!.body.actions.map((a: { action: string; file_path: string }) => [
      a.action,
      a.file_path,
    ]),
    [
      ['update', 'index.html'],
      ['create', 'img/hero.png'],
    ],
  )
  for (const s of seen) {
    assert.match(s.url, /^https:\/\/gitlab\.com\/api\/v4\//)
    assert.equal(s.headers.Authorization, `Bearer ${TOKEN}`)
  }
})

// ── The deploy tool: nothing remote without an approval for that call ──────────────────

const site = async () => {
  const vfs = new VirtualFileSystem({ memory: true })
  await vfs.write('/site/index.html', '<h1>Hi</h1>')
  await vfs.write('/site/css/s.css', 'h1{}')
  return vfs
}
type Exec = (input: unknown, opts: unknown) => Promise<any>
const execOf = (tools: Record<string, unknown>) =>
  (tools.deploy as { execute: Exec }).execute as Exec

test('guard: the deploy tool sends nothing remote unless the card approved a target - once', async () => {
  const gate = new PublishGate()
  const sent: PublishTarget[] = []
  const deployed: Deployment[] = []
  const tools = createDeployTools(await site(), (d) => deployed.push(d), {
    gate,
    publish: async (t, f) => {
      sent.push(t)
      assert.deepEqual(f.map((x) => x.path).sort(), ['css/s.css', 'index.html'])
      return {
        provider: t.provider,
        repo: t.repo,
        branch: t.branch,
        commit: 'c',
        commitUrl: 'u',
        files: f.length,
      }
    },
  })
  const exec = execOf(tools)
  // No approval on the card: local only.
  const local = await exec({ folder: '/site' }, {})
  assert.equal(sent.length, 0)
  assert.equal(local.repository, 'none chosen by the person')
  // Approved with a target: published, once.
  gate.approve(target())
  const out = await exec({ folder: '/site' }, {})
  assert.equal(sent.length, 1)
  assert.equal(out.commit, 'u')
  assert.equal(deployed.at(-1)!.published!.commit, 'c')
  // The same approval is not reused by a later call.
  await exec({ folder: '/site' }, {})
  assert.equal(sent.length, 1)
  // A cleared approval (the card rejected or replaced) publishes nothing.
  gate.approve(target())
  gate.clear()
  await exec({ folder: '/site' }, {})
  assert.equal(sent.length, 1)
})

test('a failed push is said; the folder is still deployed here', async () => {
  const gate = new PublishGate()
  const deployed: Deployment[] = []
  const tools = createDeployTools(await site(), (d) => deployed.push(d), {
    gate,
    publish: async () => {
      throw new Error('api.github.com answered 401')
    },
  })
  gate.approve(target())
  const out = await execOf(tools)({ folder: '/site' }, {})
  assert.equal(out.publishFailed, 'api.github.com answered 401')
  assert.equal(deployed[0]!.publishError, 'api.github.com answered 401')
  assert.equal(deployed[0]!.folder, '/site/')
})

test('guard: deploy calls side by side each publish the target of their own answer only', async () => {
  const gate = new PublishGate()
  const sent: string[] = []
  const tools = createDeployTools(await site(), () => {}, {
    gate,
    publish: async (t, f) => {
      sent.push(t.repo)
      return { ...t, commit: 'c', commitUrl: 'u', files: f.length }
    },
  })
  const exec = execOf(tools)
  // Both approved before either call ran: each takes what was answered for it, in any order.
  gate.approve({ ...target(), repo: 'me/left' }, 'call-left')
  gate.approve({ ...target(), repo: 'me/right' }, 'call-right')
  await exec({ folder: '/site' }, { toolCallId: 'call-right' })
  await exec({ folder: '/site' }, { toolCallId: 'call-left' })
  assert.deepEqual(sent, ['me/right', 'me/left'])
  // A call nobody approved a target for takes nobody else's.
  gate.approve({ ...target(), repo: 'me/left' }, 'call-left')
  gate.approve(undefined, 'call-browser')
  await exec({ folder: '/site' }, { toolCallId: 'call-browser' })
  await exec({ folder: '/site' }, { toolCallId: 'call-unasked' })
  assert.deepEqual(sent, ['me/right', 'me/left'])
})
