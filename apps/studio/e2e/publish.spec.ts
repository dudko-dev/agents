// Publishing from the Deploy card to GitHub and GitLab (src/publish.ts, src/DeployCard.tsx): the
// APIs are scripted with `page.route`, the tokens fake. The card shows the repository, the branch
// and the files BEFORE anything is sent; nothing goes to an API until Approve; the token goes to
// the API's host only and is kept in the vault, never in localStorage.
import type { Page, Request } from '@playwright/test'
import { expect, test } from './test.ts'
import { PROBE_SITE, runToDeploy } from './publish-site.ts'
import { recordViolations } from './policy.ts'

const GH_TOKEN = 'github_pat_E2E_FAKE_not_a_real_token'
const GL_TOKEN = 'glpat-E2E-FAKE-not-a-real-token'

/** Every request the page made that carries `token` anywhere (URL, headers, body). */
const carriers = (page: Page, token: string) => {
  const seen: string[] = []
  page.context().on('request', (r: Request) => {
    const text = `${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`
    if (text.includes(token)) seen.push(new URL(r.url()).host)
  })
  return seen
}

const github = async (page: Page) => {
  const calls: { method: string; path: string; auth?: string; body?: any }[] = []
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, content-type, accept, x-github-api-version',
    'access-control-allow-methods': 'GET, POST, PATCH, PUT',
  }
  await page.route('https://api.github.com/**', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const path = new URL(req.url()).pathname
    calls.push({
      method: req.method(),
      path,
      auth: req.headers().authorization,
      body: req.postData() ? JSON.parse(req.postData()!) : undefined,
    })
    const json = (status: number, body: unknown) =>
      route.fulfill({
        status,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    const key = `${req.method()} ${path}`
    if (key === 'GET /repos/acme/site')
      return json(200, { default_branch: 'main', html_url: 'https://github.com/acme/site' })
    if (key === 'GET /repos/acme/site/git/ref/heads/main')
      return json(200, { object: { sha: 'base' } })
    if (key.startsWith('GET /repos/acme/site/git/ref/heads/'))
      return json(404, { message: 'Not Found' })
    if (key === 'GET /repos/acme/site/git/commits/base') return json(200, { tree: { sha: 't0' } })
    if (key === 'POST /repos/acme/site/git/blobs') return json(201, { sha: `b${calls.length}` })
    if (key === 'POST /repos/acme/site/git/trees') return json(201, { sha: 't1' })
    if (key === 'POST /repos/acme/site/git/commits') return json(201, { sha: 'c0ffee1' })
    if (key === 'POST /repos/acme/site/git/refs') return json(201, {})
    if (key === 'POST /repos/acme/site/pulls')
      return json(201, { html_url: 'https://github.com/acme/site/pull/12' })
    if (key === 'POST /repos/acme/site/pages')
      return json(201, { html_url: 'https://acme.github.io/site/' })
    return json(404, { message: 'Not Found' })
  })
  return calls
}

test('GitHub: the card shows where and what, nothing is sent before Approve, then ONE commit, a PR, Pages', async ({
  page,
}) => {
  const violations = await recordViolations(page)
  const calls = await github(page)
  const tokenTo = carriers(page, GH_TOKEN)
  const card = await runToDeploy(page, PROBE_SITE)
  await card.getByRole('button', { name: 'GitHub', exact: true }).click()
  const form = card.getByTestId('publish-form')
  await form.getByLabel('Repository', { exact: true }).fill('acme/site')
  const branch = form.getByLabel('Branch', { exact: true })
  await expect(branch).toHaveValue(/^site\/[A-Za-z0-9-]+$/)
  await branch.fill('site/launch')
  await form.getByLabel('Commit message', { exact: true }).fill('Launch the site')
  await form.getByLabel('GitHub token', { exact: true }).fill(GH_TOKEN)
  await form.getByLabel('Open a pull request into the default branch').check()
  await form.getByLabel('Enable GitHub Pages for this branch').check()
  // Before anything is sent: the repository, the branch and every file.
  const summary = card.getByTestId('publish-summary')
  await expect(summary).toContainText('acme/site')
  await expect(summary).toContainText('site/launch')
  await expect(summary).toContainText('api.github.com')
  await expect(summary.getByRole('list', { name: 'Files to publish' }).locator('li')).toHaveText([
    'components/probe-card.js',
    'css/site.css',
    'index.html',
  ])
  // Guard: the form filled in, nothing has gone to GitHub yet.
  await page.waitForTimeout(500)
  expect(calls).toEqual([])
  expect(tokenTo).toEqual([])

  await card.getByRole('button', { name: 'Approve and publish to GitHub' }).click()
  await expect(page.locator('.awr-presults__status')).toHaveText('Finished', { timeout: 60_000 })
  const published = page.getByTestId('published')
  await expect(published).toContainText('acme/site')
  await expect(published).toContainText('site/launch')
  await expect(published.getByRole('link', { name: 'the commit' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/commit/c0ffee1',
  )
  await expect(published.getByRole('link', { name: 'the pull request' })).toHaveAttribute(
    'href',
    'https://github.com/acme/site/pull/12',
  )
  await expect(published.getByRole('link', { name: 'GitHub Pages' })).toHaveAttribute(
    'href',
    'https://acme.github.io/site/',
  )
  const writes = calls.filter((c) => c.method !== 'GET')
  expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual([
    'POST /repos/acme/site/git/blobs',
    'POST /repos/acme/site/git/blobs',
    'POST /repos/acme/site/git/blobs',
    'POST /repos/acme/site/git/trees',
    'POST /repos/acme/site/git/commits',
    'POST /repos/acme/site/git/refs',
    'POST /repos/acme/site/pulls',
    'POST /repos/acme/site/pages',
  ])
  expect(writes[4]!.body.message).toBe('Launch the site')
  expect(writes[5]!.body.ref).toBe('refs/heads/site/launch')
  for (const c of calls) expect(c.auth).toBe(`Bearer ${GH_TOKEN}`)
  // Guard: the token went to api.github.com and nowhere else - and is not in localStorage.
  expect([...new Set(tokenTo)]).toEqual(['api.github.com'])
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }))
  expect(stored).not.toContain(GH_TOKEN)
  expect(stored).toContain('acme/site')
  expect(await violations()).toEqual([])
})

test('GitLab: one commits request with every file, a merge request; a saved token is reused', async ({
  page,
}) => {
  const calls: { method: string; path: string; auth?: string; body?: any }[] = []
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-methods': 'GET, POST',
  }
  await page.route('https://gitlab.com/api/v4/**', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const url = new URL(req.url())
    calls.push({
      method: req.method(),
      path: url.pathname,
      auth: req.headers().authorization,
      body: req.postData() ? JSON.parse(req.postData()!) : undefined,
    })
    const json = (status: number, body: unknown) =>
      route.fulfill({
        status,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    const p = url.pathname.replace('/api/v4', '')
    if (p === '/projects/acme%2Fsite')
      return json(200, { default_branch: 'main', web_url: 'https://gitlab.com/acme/site' })
    if (p.startsWith('/projects/acme%2Fsite/repository/branches/')) return json(404, {})
    if (p === '/projects/acme%2Fsite/repository/tree')
      return json(200, [{ path: 'index.html', type: 'blob' }])
    if (p === '/projects/acme%2Fsite/repository/commits')
      return json(201, { id: 'abc', web_url: 'https://gitlab.com/acme/site/-/commit/abc' })
    if (p === '/projects/acme%2Fsite/merge_requests')
      return json(201, { web_url: 'https://gitlab.com/acme/site/-/merge_requests/4' })
    return json(404, {})
  })
  const tokenTo = carriers(page, GL_TOKEN)
  let card = await runToDeploy(page, PROBE_SITE)
  await card.getByRole('button', { name: 'GitLab', exact: true }).click()
  let form = card.getByTestId('publish-form')
  await form.getByLabel('Repository', { exact: true }).fill('acme/site')
  await form.getByLabel('GitLab token', { exact: true }).fill(GL_TOKEN)
  await form.getByLabel('Open a merge request into the default branch').check()
  await expect(form.getByLabel('Enable GitHub Pages for this branch')).toHaveCount(0)
  expect(calls).toEqual([])
  await card.getByRole('button', { name: 'Approve and publish to GitLab' }).click()
  await expect(page.getByTestId('published')).toContainText('acme/site', { timeout: 60_000 })
  const commits = calls.filter((c) => c.path.endsWith('/repository/commits'))
  expect(commits).toHaveLength(1)
  expect(
    commits[0]!.body.actions
      .map((a: { action: string; file_path: string }) => `${a.action} ${a.file_path}`)
      .sort(),
  ).toEqual(['create components/probe-card.js', 'create css/site.css', 'update index.html'])
  await expect(
    page.getByTestId('published').getByRole('link', { name: 'the merge request' }),
  ).toHaveAttribute('href', 'https://gitlab.com/acme/site/-/merge_requests/4')
  expect([...new Set(tokenTo)]).toEqual(['gitlab.com'])

  // Next time: the form remembers the choice and the repository; the token is in the vault.
  const before = calls.length
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  card = page.getByTestId('approval')
  await expect(card).toBeVisible({ timeout: 60_000 })
  form = card.getByTestId('publish-form')
  await expect(form.getByLabel('Repository', { exact: true })).toHaveValue('acme/site')
  await expect(form.getByTestId('publish-token-saved')).toContainText('sent to gitlab.com only')
  await expect(form.getByLabel('GitLab token', { exact: true })).toHaveCount(0)
  expect(calls.length).toBe(before)
  await card.getByRole('button', { name: 'Reject' }).click()
  await expect(page.locator('.st-error')).toContainText('Deploy was not approved')
  // Rejected: nothing was sent.
  expect(calls.length).toBe(before)
})

test('publish form on the card at 390 and 320: everything reachable, no sideways scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const card = await runToDeploy(page, PROBE_SITE)
  await card.getByRole('button', { name: 'GitHub', exact: true }).click()
  await card
    .getByLabel('Repository', { exact: true })
    .fill('a-long-organisation-name/a-long-repository-name')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 760 })
    const { scroll, inner } = await page.evaluate(() => ({
      scroll: document.scrollingElement!.scrollWidth,
      inner: window.innerWidth,
    }))
    expect(scroll, `at ${width}`).toBeLessThanOrEqual(inner)
    await expect(card.getByRole('button', { name: 'Approve and publish to GitHub' })).toBeVisible()
  }
})
