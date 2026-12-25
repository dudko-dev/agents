// The links of the BUILT landing page and docs: every address of the site is a page of the build,
// every #anchor an id on it (the sidebar and the landing page link sections of long pages, so a
// renamed heading breaks them silently), and every "Edit page" link names a file of the repository.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SITE = 'https://agent.dudko.dev'
const EDIT = 'https://github.com/dudko-dev/agents/edit/main/'
const repo = fileURLToPath(new URL('../../..', import.meta.url))
const dist = fileURLToPath(new URL('../dist', import.meta.url))
if (!existsSync(join(dist, 'index.html'))) {
  throw new Error(`the site is not built (${dist}): run \`pnpm nx build site\` first`)
}

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

/** The page's markup without what only looks like it: scripts, a code block's copy of its text. */
const markup = (file: string) =>
  readFileSync(file, 'utf8')
    .replace(/\sdata-code="[^"]*"/g, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')

const decode = (s: string) => s.replace(/&#x26;|&#38;|&amp;/g, '&')

/** The landing page and the docs (the apps beside them route by their own hash). */
const pages = walk(dist).filter((file) => {
  const path = relative(dist, file).split(sep).join('/')
  return path === 'index.html' || (path.startsWith('docs/') && path.endsWith('.html'))
})

/** The addresses public/_redirects answers. */
const redirected = new Set(
  readFileSync(join(dist, '_redirects'), 'utf8')
    .split('\n')
    .map((line) => line.trim().split(/\s+/)[0]!)
    .filter((from) => from.startsWith('/')),
)

test('every link of the landing page and the docs leads to a page, every #anchor to an id', () => {
  const ids = new Map<string, Set<string>>()
  const idsOf = (file: string) => {
    if (!ids.has(file))
      ids.set(file, new Set([...markup(file).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!)))
    return ids.get(file)!
  }
  const broken: string[] = []
  let anchors = 0
  for (const page of pages) {
    const from =
      '/' +
      relative(dist, page)
        .split(sep)
        .join('/')
        .replace(/index\.html$/, '')
    for (const m of markup(page).matchAll(/<a\b[^>]*?\shref="([^"]*)"/gi)) {
      let href = decode(m[1]!)
      if (href.startsWith(`${SITE}/`)) href = href.slice(SITE.length)
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue
      const url = new URL(href, SITE + from)
      const path = decodeURIComponent(url.pathname)
      const file = join(dist, path.endsWith('/') ? `${path}index.html` : path)
      if (!existsSync(file) || statSync(file).isDirectory()) {
        if (!redirected.has(path)) broken.push(`${from}: ${href} (no such page)`)
        continue
      }
      const anchor = decodeURIComponent(url.hash.slice(1))
      if (!anchor || anchor === '_top' || !/^\/(docs\/.*)?$/.test(path)) continue
      anchors++
      if (!idsOf(file).has(anchor)) broken.push(`${from}: ${href} (no such anchor)`)
    }
  }
  assert.ok(anchors > 100, 'the pages were read: their anchor links were found')
  assert.deepEqual([...new Set(broken)], [])
})

test('every "Edit page" link of the docs names a file of the repository', () => {
  const links = pages.flatMap((page) =>
    [...markup(page).matchAll(/href="([^"]*)"/g)]
      .map((m) => m[1]!)
      .filter((href) => href.startsWith(EDIT))
      .map((href) => ({ page: relative(dist, page), source: href.slice(EDIT.length) })),
  )
  assert.ok(links.length > 30, 'the pages were read: their edit links were found')
  assert.deepEqual(
    links.filter(({ source }) => !existsSync(join(repo, source))),
    [],
  )
})
