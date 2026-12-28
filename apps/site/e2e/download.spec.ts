import { expect, test, type Page } from './test.ts'

// The desktop downloads' page (src/pages/download.astro + src/scripts/download.ts) on the BUILT
// site. The Worker's GET /api/version (apps/worker/src/downloads.ts, not served by e2e/serve.mjs)
// is a route here; what the Worker itself answers is its own tests' business.

const VERSION = '1.2.3'
const FILES = {
  macos: `ai-agent-${VERSION}-macos.zip`,
  windows: `ai-agent-${VERSION}-windows.zip`,
  linux: `ai-agent-${VERSION}-linux.tar.gz`,
}
const MANIFEST = {
  version: VERSION,
  released: '2026-12-28T10:00:00.000Z',
  artifacts: Object.values(FILES).map((name, i) => ({
    name,
    url: `/builds/${VERSION}/${name}`,
    sha256: String(i + 1).repeat(64),
    bytes: 50_000_000 + i * 1_000_000,
  })),
}

/** Opens the page with /api/version answering `answer` (null: the connection fails). */
const open = async (page: Page, answer: { status: number; body: string } | null) => {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => {
    // A 404 or a refused connection is the browser's own line, not the page's.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
      problems.push(message.text())
  })
  await page.route('**/api/version', (route) =>
    answer
      ? route.fulfill({ ...answer, contentType: 'application/json' })
      : route.abort('connectionrefused'),
  )
  await page.goto('/download/')
  return problems
}

test('a published release: version, size, SHA-256 and a link for every platform', async ({
  page,
}) => {
  const problems = await open(page, { status: 200, body: JSON.stringify(MANIFEST) })
  await expect(page.getByRole('status')).toHaveText('Version 1.2.3, released 2026-12-28.')
  for (const [platform, name] of Object.entries(FILES)) {
    const card = page.locator(`[data-platform="${platform}"]`)
    await expect(card.getByRole('link')).toHaveAttribute('href', `/builds/${VERSION}/${name}`)
    await expect(card.locator('[data-meta]')).toHaveText(/^1\.2\.3 · 5\d MB$/)
    await expect(card.locator('[data-sha-value]')).toHaveText(/^[123]{64}$/)
  }
  expect(problems).toEqual([])
})

for (const [name, answer, said] of [
  [
    'nothing published',
    { status: 404, body: '{"error":"no release published yet"}' },
    'Not published yet: the desktop builds appear here with the first release.',
  ],
  [
    'the site without the route',
    { status: 404, body: '<!doctype html>' },
    'Not published yet: the desktop builds appear here with the first release.',
  ],
  ['no connection', null, 'The list of downloads could not be read. Reload the page to try again.'],
  [
    'a list pointing elsewhere',
    {
      status: 200,
      body: JSON.stringify(MANIFEST).replaceAll('"/builds/', '"https://elsewhere.example/'),
    },
    'The list of downloads could not be read. Reload the page to try again.',
  ],
] as const) {
  test(`${name}: said in words, no file offered, no script error`, async ({ page }) => {
    const problems = await open(page, answer)
    await expect(page.getByRole('status')).toHaveText(said)
    for (const platform of Object.keys(FILES)) {
      const card = page.locator(`[data-platform="${platform}"]`)
      await expect(card.locator('[data-link]')).toBeHidden()
      await expect(card.locator('[data-sha]')).toBeHidden()
      await expect(card).toBeVisible()
    }
    expect(problems).toEqual([])
  })
}

test('a phone: nothing wider than the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, { status: 200, body: JSON.stringify(MANIFEST) })
  await expect(page.getByRole('status')).toContainText('Version 1.2.3')
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0)
})
