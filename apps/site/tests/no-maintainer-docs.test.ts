// The published docs are for the people who use what they describe, never for its maintainers:
// no publishing or release steps, CI or workflow files, the owner's chores, store uploads, version
// bumps, notes on how the tests or the pictures are made, nor building from the monorepo outside
// the self-hosting (Deploy) pages. That material lives in each project's MAINTAINERS.md /
// CLAUDE.md, which neither the site nor npm (`files`) nor the .vsix (`.vscodeignore`) carries.
// Checked three ways: every source as the generator turns it into a page, the BUILT pages (their
// HTML and llms*.txt), and what npm and the .vsix ship.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  BUILD_ALLOWED,
  BUILD_COMMANDS,
  MAINTAINER_HEADINGS,
  MAINTAINER_TEXT,
  PAGES,
  maintainerOnly,
  transform,
} from '../scripts/sync-docs.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const dist = fileURLToPath(new URL('../dist', import.meta.url))
const read = (path: string) => readFileSync(join(repo, path), 'utf8')
type Page = { source: string; route: string }

test('the guard catches what the Chrome page once carried (the owner’s complaint)', () => {
  const page = [
    '## Publishing',
    '',
    "The owner's, by hand: bump `version` in `manifest.json`, merge, run the **Package Chrome",
    'extension** workflow (`.github/workflows/package-chrome.yml`) from `main`. Locally:',
    '`pnpm nx build chrome && pnpm --filter chrome pack:store` (`src/edition.ts`,',
    '`scripts/store-check.mjs`).',
  ].join('\n')
  const found = maintainerOnly(page, 'apps/chrome/README.md')
  for (const what of [
    'heading "Publishing"',
    'workflows',
    "owner's",
    'by hand: bump',
    'pack:store',
    'edition',
    'store-check',
    'pnpm (?:nx',
  ])
    assert.ok(
      found.some((f: string) => f.includes(what)),
      `${what}: ${found.join('; ')}`,
    )
  // The same words in a self-hosting page: the build is allowed there, nothing else is.
  const deploy = maintainerOnly(page, 'examples/swarm/README.md')
  assert.ok(!deploy.some((f: string) => f.startsWith('build command')))
  assert.ok(deploy.some((f: string) => f.includes('workflows')))
  // A user's install line and an ordinary heading are not maintainer material.
  assert.deepEqual(
    maintainerOnly('## Install it\n\n```bash\nnpm install @dudko.dev/agent\n```', 'x/README.md'),
    [],
  )
})

/** The rule of MAINTAINER_TEXT that `text` trips, by its source (one rule per sample). */
const rulesHit = (text: string) =>
  (MAINTAINER_TEXT as RegExp[]).filter((re) => re.test(text)).map((re) => re.source)

// Each sample names the ONE rule it is for: if that rule is taken out (a mutation), the sample is
// caught by nothing, and this test fails - so every rule below is pinned by its own case.
const OWN_INSTANCE: [string, string][] = [
  ['backend="https://support.agent.dudko.dev"', 'support\\.agent'],
  ['SUPPORT_AGENT_AI_GATEWAY_URL:https://ai.dudko.dev', '\\bai\\.dudko'],
  ['a gateway (e.g. `ai-dudko-dev`) and its key alias `ai-dudko-dev-ant`', 'ai-dudko-dev'],
  ['the sender `support@dudko.dev`', '@dudko\\.dev'],
  ['| `SUPPORT_AGENT_TURNSTILE_SITE_KEY` | `0x4AAAAAAGaApN5OvxgjFhEi` |', '0x4AAAA'],
  ['Workers Builds: Settings → Build, connected to `dudko-dev/agents`, branch `main`', 'connect'],
  ['on another host - see CLAUDE.md, "Voice: which providers".', 'see\\s+(?:the'],
  ["the rules are in [the maintainers' notes](../MAINTAINERS.md#guards).", '\\]\\('],
  ['It is an **example**, private in the workspace, never published.', 'private\\s+in'],
  ["Measured in this project's sandbox (4 CPU cores).", "this\\s+project's"],
  ['- **Your consent is what you do** (decided 2026-12-06): your recording', 'decided'],
  ['not a refusal (decided\n  2026-11-29: a refusal leaves nothing)', 'decided'],
  ["until the core's fix lands (`@dudko.dev/agent`, PR #90)", '(?:PR|pull\\s+request)'],
]

test('the guard refuses our own instance and notes addressed to us, one rule per case', () => {
  for (const [sample, rule] of OWN_INSTANCE) {
    const hit = rulesHit(sample)
    assert.equal(hit.length, 1, `${sample}: exactly one rule, got ${hit.join(' | ')}`)
    assert.ok(hit[0]!.includes(rule), `${sample}: ${hit[0]} is not ${rule}`)
    assert.ok(maintainerOnly(sample, 'examples/support-cloudflare/README.md').length > 0, sample)
  }
  // A section about our own deployment, whatever it says.
  for (const h of ['Our instance', 'Our deployment', 'Deploy runbook', 'Runbook'])
    assert.deepEqual(maintainerOnly(`## ${h}\n\nText.`, 'examples/README.md'), [`heading "${h}"`])
})

test('the guard stays precise: the product’s address, package names and placeholders pass', () => {
  for (const ok of [
    'The app is at https://agent.dudko.dev/app/ and the docs at agent.dudko.dev/docs/.',
    'npm install @dudko.dev/agent @dudko.dev/agent-web-element',
    '`import { createAgent } from "@dudko.dev/agent"`',
    'backend="https://chat.your-site.example", the sender `support@your-site.example`',
    'SUPPORT_AGENT_AI_GATEWAY_URL:https://ai.your-site.example',
    "Turnstile's test site key `1x00000000000000000000AA` always passes.",
    'The sandbox page is https://agent-demo-apps.dudko.workers.dev/sandbox/v1/.',
    'The project reads CLAUDE.md, AGENTS.md and GEMINI.md from your workspace.',
    'Connect your repository and branch; fork `dudko-dev/agents` first.',
    'A trigger fires #3 of 5; the pull request you open is yours.',
  ])
    assert.deepEqual(maintainerOnly(ok, 'apps/app/README.md'), [], ok)
})

test('only the self-hosting (Deploy) pages may show building from the monorepo', () => {
  for (const source of BUILD_ALLOWED) {
    const page = (PAGES as Page[]).find((p) => p.source === source)
    assert.ok(page, `${source} is a page`)
    assert.match(page!.route, /^deploy\//, `${source} is in the Deploy section`)
  }
})

test('no source of a published page carries maintainer-only material', () => {
  for (const page of PAGES as Page[]) {
    const found = maintainerOnly(transform(read(page.source), page.source), page.source)
    assert.deepEqual(found, [], `${page.source}: move it to MAINTAINERS.md or CLAUDE.md`)
  }
})

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')

/** The page's own content: Starlight's main column, without the sidebar, header or footer. */
const mainOf = (html: string) => {
  const m = /<main\b[\s\S]*?<\/main>/.exec(html)
  return m ? m[0] : html
}

test('no BUILT docs page (HTML, llms.txt) carries maintainer-only material', () => {
  if (!existsSync(join(dist, 'docs', 'index.html'))) {
    throw new Error(`the site is not built (${dist}): run \`pnpm nx build site\` first`)
  }
  const routeOf = new Map((PAGES as Page[]).map((p) => [p.route.replace(/\/?index$/, ''), p]))
  const pages = walk(join(dist, 'docs')).filter((f) => f.endsWith('.html'))
  assert.ok(pages.length >= (PAGES as Page[]).length, 'every docs page is built')
  for (const file of pages) {
    const route = file
      .slice(join(dist, 'docs').length + 1)
      .replace(/\/?index\.html$/, '')
      .replace(/\.html$/, '')
    const source = routeOf.get(route)?.source ?? `apps/site/src/content/docs/docs/${route}`
    const html = mainOf(readFileSync(file, 'utf8'))
    for (const [, heading] of html.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/g)) {
      const text = decode(heading!.replace(/<[^>]+>/g, '')).trim()
      assert.ok(!MAINTAINER_HEADINGS.includes(text), `${file}: a "${text}" section`)
    }
    const text = decode(html.replace(/<[^>]+>/g, ''))
    for (const re of MAINTAINER_TEXT) assert.doesNotMatch(text, re, file)
    if (!BUILD_ALLOWED.has(source))
      for (const re of BUILD_COMMANDS) assert.doesNotMatch(text, re, file)
  }
  // llms-full.txt / llms-small.txt are the docs again, for assistants.
  for (const name of readdirSync(dist).filter((f) => /^llms.*\.txt$/.test(f))) {
    const text = readFileSync(join(dist, name), 'utf8')
    for (const re of MAINTAINER_TEXT) assert.doesNotMatch(text, re, name)
    for (const h of MAINTAINER_HEADINGS)
      assert.doesNotMatch(
        text,
        new RegExp(`^#{1,6} ${h.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&')}\\s*$`, 'm'),
        `${name}: ${h}`,
      )
  }
})

test('the maintainers’ files ship nowhere: not in an npm package, not in the .vsix', () => {
  for (const dir of readdirSync(join(repo, 'packages'))) {
    const path = join(repo, 'packages', dir, 'package.json')
    if (!existsSync(path)) continue
    const pkg = JSON.parse(readFileSync(path, 'utf8')) as { private?: boolean; files?: string[] }
    if (pkg.private) continue
    assert.ok(Array.isArray(pkg.files), `${dir}: a published package lists its files`)
    for (const entry of pkg.files!)
      assert.doesNotMatch(entry, /MAINTAINERS|CLAUDE|CONTRIBUTING|^\*|^\.\/?$|\*\*\/\*\.md/i, dir)
  }
  const ignore = read('apps/vscode/.vscodeignore')
  assert.match(ignore, /^\*\*$/m, 'the .vsix starts from nothing')
  assert.doesNotMatch(ignore, /^!.*(MAINTAINERS|CLAUDE)/m)
  for (const path of ['apps/chrome/MAINTAINERS.md', 'apps/vscode/MAINTAINERS.md'])
    assert.ok(existsSync(join(repo, path)), `${path}: the maintainers' material is kept`)
})
