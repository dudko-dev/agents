// What a crawler, a link preview and an assistant find in the BUILT site (apps/site/dist: nx builds
// it before `test`): every public page - the landing page, the docs, the app, the demo, the
// Flutter app and Pipeline Studio - is indexable under one address, carries its head (title, description,
// canonical, Open Graph with a card of its own part, Twitter, JSON-LD that parses, one h1, lang)
// and is in the sitemap; robots.txt names the sitemap; llms.txt's links resolve; the 404 page is
// the one page kept out. A public page that gets `noindex` or loses its canonical fails here.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SITE = 'https://agent.dudko.dev'
const dist = fileURLToPath(new URL('../dist', import.meta.url))
if (!existsSync(join(dist, 'index.html'))) {
  throw new Error(`the site is not built (${dist}): run \`pnpm nx build site\` first`)
}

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
    .replace(/&amp;/g, '&')

/** The attributes of one tag (`<meta a="b" c>`): a bare attribute is an empty string. */
const attrsOf = (tag: string) => {
  const out: Record<string, string> = {}
  const body = tag.replace(/^<\w+/, '').replace(/\/?>$/, '')
  for (const m of body.matchAll(/([\w:-]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    out[m[1]!.toLowerCase()] = decode(m[3] ?? m[4] ?? m[5] ?? '')
  }
  return out
}

interface Page {
  /** The URL path the page answers at (`/docs/node/`). */
  path: string
  html: string
  head: string
  lang?: string
  title?: string
  meta: (key: string) => string | undefined
  canonical?: string
  noindex: boolean
  h1: number
  jsonLd: string[]
}

const parse = (file: string): Page => {
  const rel = relative(dist, file).split('\\').join('/')
  const path = `/${rel}`.replace(/index\.html$/, '')
  // Expressive Code's copy buttons carry the code in an attribute (`data-code="<script ..."`):
  // markup in an attribute value, not in the page.
  const html = readFileSync(file, 'utf8').replace(/\sdata-code="[^"]*"/g, '')
  const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? ''
  const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => attrsOf(m[0]))
  const links = [...head.matchAll(/<link\b[^>]*>/gi)].map((m) => attrsOf(m[0]))
  return {
    path,
    html,
    head,
    lang: attrsOf(/<html\b[^>]*>/i.exec(html)?.[0] ?? '<html>').lang,
    title: (() => {
      const t = /<title[^>]*>([^<]*)<\/title>/i.exec(head)?.[1]
      return t === undefined ? undefined : decode(t).trim()
    })(),
    meta: (key) => metas.find((m) => m.name === key || m.property === key)?.content,
    canonical: links.find((l) => l.rel === 'canonical')?.href,
    noindex: metas.some((m) => m.name === 'robots' && /noindex/i.test(m.content ?? '')),
    h1: [...html.matchAll(/<h1[\s>]/gi)].length,
    jsonLd: [
      ...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi),
    ].map((m) => m[1]!),
  }
}

const pages = walk(dist)
  .filter((f) => f.endsWith('.html'))
  .map(parse)
const notFound = pages.find((p) => p.path === '/404.html')
// Not pages to find: the Flutter app's OAuth redirects (the MCP sign-in comes back to them) - the
// web build's page and the phones' app link.
const OAUTH_REDIRECT = '/app-flutter/auth.html'
const APP_LINK = '/app-flutter/oauth-native.html'
const oauthRedirect = pages.find((p) => p.path === OAUTH_REDIRECT)
const appLink = pages.find((p) => p.path === APP_LINK)
const indexable = pages.filter((p) => p !== notFound && p !== oauthRedirect && p !== appLink)

/** The parts of the site, each with its own link-preview card. */
const PARTS: [prefix: string, card: string][] = [
  ['/app/', '/og/app.png'],
  ['/demo/', '/og/demo.png'],
  ['/app-flutter/', '/og/app-flutter.png'],
  ['/studio/', '/og/studio.png'],
  ['/docs/', '/og/docs.png'],
  ['/support/', '/og/support.png'],
  ['/terms/', '/og/terms.png'],
  ['/license/', '/og/license.png'],
  ['/', '/og.png'],
]
const cardOf = (path: string) => PARTS.find(([prefix]) => path.startsWith(prefix))![1]

/** Width and height of a PNG, from its IHDR chunk. */
const pngSize = (file: string) => {
  const b = readFileSync(file)
  assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', `${file} is not a PNG`)
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length }
}

const locs = [
  ...readFileSync(join(dist, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g),
].map((m) => m[1]!)

test('the public parts are all there: the landing page, the docs, the app, the demos, the Studio', () => {
  for (const path of [
    '/',
    '/docs/',
    '/app/',
    '/demo/',
    '/app-flutter/',
    '/studio/',
    '/support/',
    '/terms/',
    '/privacy/',
    '/contact/',
  ])
    assert.ok(
      indexable.some((p) => p.path === path),
      `${path} is not built`,
    )
  assert.ok(notFound, '404.html is not built')
})

test('guard: no public page is noindex, and each is its own canonical, absolute', () => {
  for (const p of indexable) {
    assert.equal(p.noindex, false, `${p.path} is noindex`)
    assert.doesNotMatch(p.meta('robots') ?? '', /noindex|none/i, p.path)
    assert.equal(p.canonical, `${SITE}${p.path}`, `${p.path}: canonical`)
  }
})

test('every public page has lang, a title of up to 60 characters and a description of 120-160', () => {
  for (const p of indexable) {
    assert.equal(p.lang, 'en', `${p.path}: lang`)
    assert.ok(p.title, `${p.path}: no title`)
    assert.ok(p.title.length <= 60, `${p.path}: title is ${p.title.length} characters`)
    const d = p.meta('description') ?? ''
    assert.ok(
      d.length >= 120 && d.length <= 160,
      `${p.path}: description is ${d.length} characters`,
    )
    assert.match(p.head, /<meta charset="utf-8"\s*\/?>/i, `${p.path}: charset`)
    assert.match(p.meta('viewport') ?? '', /width=device-width/, `${p.path}: viewport`)
  }
})

test('titles and descriptions are unique across the site', () => {
  for (const key of ['title', 'description'] as const) {
    const seen = new Map<string, string>()
    for (const p of indexable) {
      const v = key === 'title' ? p.title! : p.meta('description')!
      assert.equal(seen.get(v), undefined, `${p.path} and ${seen.get(v)} share the ${key} "${v}"`)
      seen.set(v, p.path)
    }
  }
})

test('every public page has one h1 in its HTML (the app, the demo and the Studio too)', () => {
  for (const p of indexable) assert.equal(p.h1, 1, `${p.path}: ${p.h1} <h1>`)
})

test('every JSON-LD block parses, and every public page has one', () => {
  for (const p of indexable) {
    assert.ok(p.jsonLd.length > 0, `${p.path}: no JSON-LD`)
    for (const block of p.jsonLd) {
      const data = JSON.parse(block)
      assert.equal(data['@context'], 'https://schema.org', p.path)
      // Never a rating nobody gave.
      assert.doesNotMatch(block, /aggregateRating|"review"/, p.path)
    }
  }
})

test('the link preview: Open Graph and Twitter on every public page', () => {
  for (const p of indexable) {
    const og = (k: string) => p.meta(`og:${k}`)
    assert.ok(og('title'), `${p.path}: og:title`)
    assert.ok(og('description'), `${p.path}: og:description`)
    assert.equal(og('url'), p.canonical, `${p.path}: og:url is not the canonical`)
    assert.equal(og('site_name'), 'dudko.dev agents', `${p.path}: og:site_name`)
    assert.equal(og('locale'), 'en_US', `${p.path}: og:locale`)
    assert.ok(og('type'), `${p.path}: og:type`)
    assert.equal(p.meta('twitter:card'), 'summary_large_image', `${p.path}: twitter:card`)
  }
})

test('guard: every og:image is its part’s own card - a 1200×630 PNG in the build', () => {
  for (const p of indexable) {
    const image = p.meta('og:image') ?? ''
    assert.ok(image.startsWith(`${SITE}/`), `${p.path}: og:image ${image} is not on ${SITE}`)
    const path = image.slice(SITE.length)
    assert.equal(path, cardOf(p.path), `${p.path}: og:image is ${path}`)
    const file = join(dist, path)
    assert.ok(existsSync(file), `${p.path}: ${path} is not in the build`)
    const { width, height, bytes } = pngSize(file)
    assert.deepEqual({ width, height }, { width: 1200, height: 630 }, path)
    assert.ok(bytes < 1024 * 1024, `${path} is ${bytes} bytes: keep a card light`)
    assert.equal(p.meta('og:image:width'), '1200', `${p.path}: og:image:width`)
    assert.equal(p.meta('og:image:height'), '630', `${p.path}: og:image:height`)
    assert.equal(p.meta('og:image:type'), 'image/png', `${p.path}: og:image:type`)
    assert.ok(p.meta('og:image:alt'), `${p.path}: og:image:alt`)
  }
  // A card per part, not one picture everywhere.
  const cards = new Set(indexable.map((p) => p.meta('og:image')))
  assert.equal(cards.size, PARTS.length)
})

test('guard: the sitemap lists exactly the public pages, and robots.txt names it', () => {
  assert.deepEqual(
    [...locs].sort(),
    indexable.map((p) => `${SITE}${p.path}`).sort(),
    'sitemap.xml and the public pages differ',
  )
  assert.equal(new Set(locs).size, locs.length, 'a URL is listed twice')
  for (const path of ['/app/', '/demo/', '/app-flutter/', '/studio/'])
    assert.ok(locs.includes(`${SITE}${path}`))
  const robots = readFileSync(join(dist, 'robots.txt'), 'utf8')
  assert.match(robots, /^Sitemap: https:\/\/agent\.dudko\.dev\/sitemap\.xml$/m)
  assert.match(robots, /^User-agent: \*$/m)
  assert.doesNotMatch(robots, /^Disallow:\s*\S/m, 'robots.txt disallows a path')
  // Astro's own sitemap (it may be submitted already) lists the same pages.
  const astro = readFileSync(join(dist, 'sitemap-0.xml'), 'utf8')
  for (const loc of locs) assert.ok(astro.includes(`<loc>${loc}</loc>`), loc)
})

test('the 404 page stays out of search: noindex, no canonical', () => {
  assert.equal(notFound!.noindex, true)
  assert.equal(notFound!.canonical, undefined)
  assert.ok(!locs.some((l) => l.includes('404')))
})

test('guard: the other pages kept out are the Flutter app’s OAuth redirects: noindex, unlisted', () => {
  assert.ok(oauthRedirect, `${OAUTH_REDIRECT} is not built`)
  assert.ok(appLink, `${APP_LINK} is not built`)
  for (const page of [oauthRedirect, appLink]) {
    assert.equal(page.noindex, true, page.path)
    assert.equal(page.canonical, undefined, page.path)
  }
  assert.ok(!locs.some((l) => l.includes('auth') || l.includes('oauth-native')))
  // Nothing else is exempt: every other .html file of the build is a public page checked above.
  assert.equal(pages.length, indexable.length + 3)
})

test('llms.txt names the parts, and every link of the site in it resolves to the build', () => {
  const llms = readFileSync(join(dist, 'llms.txt'), 'utf8')
  assert.match(llms, /^# dudko\.dev agents\n\n> /)
  for (const path of ['/app/', '/demo/', '/app-flutter/', '/studio/', '/docs/']) {
    assert.ok(llms.includes(`](${SITE}${path})`), `llms.txt does not link ${path}`)
  }
  for (const [, url] of llms.matchAll(/\]\((https:\/\/agent\.dudko\.dev[^)\s]*)\)/g)) {
    const path = url!.slice(SITE.length)
    const file = join(dist, path.endsWith('/') ? `${path}index.html` : path)
    assert.ok(existsSync(file), `llms.txt links ${url}, which is not in the build`)
  }
})

test('files for machines are never linked from a page', () => {
  for (const p of pages) {
    for (const m of p.html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/gi)) {
      assert.doesNotMatch(
        m[1]!,
        /(^|\/)(llms(-full|-small)?\.txt|robots\.txt|sitemap[^/]*\.xml|manifest\.webmanifest)$/,
        `${p.path} links ${m[1]}`,
      )
    }
  }
})

test('/favicon.ico is a real ICO, not a page', () => {
  const ico = readFileSync(join(dist, 'favicon.ico'))
  assert.deepEqual([...ico.subarray(0, 4)], [0, 0, 1, 0])
})

// The cards' words survive the centre-square crop (Telegram, WhatsApp): scripts/og-cards.mjs
// measures each card it draws with this function and refuses one that fails.
test('guard: a card is refused when its words leave the centre square or the title wraps thrice', async () => {
  const { SAFE, safeAreaProblems } = await import('../scripts/og-safe.mjs')
  assert.deepEqual(SAFE, { left: 285, right: 915, top: 0, bottom: 630 })
  const box = (name: string, x: number, width: number, y = 200, height = 80) => ({
    name,
    x,
    y,
    width,
    height,
  })
  const centred = [box('mark', 552, 96), box('title', 325, 550), box('line', 340, 520)]
  assert.deepEqual(safeAreaProblems(centred, 2), [])
  // A title placed to one side, as the first cards had it: cut in the square crop.
  assert.equal(safeAreaProblems([box('title', 96, 600)], 1).length, 1)
  assert.equal(safeAreaProblems([box('title', 600, 400)], 1).length, 1)
  assert.equal(safeAreaProblems([box('url', 400, 300, 600, 40)], 1).length, 1)
  assert.equal(safeAreaProblems([box('title', 0, 0)], 1).length, 1, 'an empty box')
  assert.match(safeAreaProblems(centred, 3).join(), /3 lines/)
})
