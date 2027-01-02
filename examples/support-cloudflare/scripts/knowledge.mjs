// The support bot's knowledge: the project's own READMEs and docs, cut into sections and bounded
// in size, written to src/knowledge.generated.json - the files of the `library-usage` skill - and
// the sponsorship links of .github/FUNDING.yml and the site's /support page (apps/site's DONATE),
// and the site's own pages - the `site` skill's, and the ONLY paths `open_site_page` may open:
// apps/site's pages (src/pages/*.astro, their <Base title description>), its docs (the overview and
// scripts/sync-docs.mjs's PAGES, with their titles and descriptions), the builds it mounts (`APPS`
// in src/data/site.ts, their index.html's <title> and description), and the terms of use in short
// (each section's heading and first paragraph of src/pages/terms.astro).
//
//   node scripts/knowledge.mjs   write it (only when it changed; `pnpm nx knowledge support-cloudflare`)
//
// The file is NOT committed: it is generated before every task that needs it (the nx target
// `knowledge`, which typecheck, build, test and test:e2e depend on - also Cloudflare's Workers
// Builds command, `pnpm nx build support-cloudflare`), so a README changed in one pull request
// never makes another one stale.
//
// Bounded: a section is at most SECTION_MAX characters - less in a long document, so that every
// section of it fits (DOC_MAX shared out, never below SECTION_MIN) - cut at a paragraph, the rest
// named by its link; a document at most DOC_MAX (sections past it are listed, not included); the
// whole at most TOTAL_MAX - over it the script fails rather than ship a bigger Worker.
import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PAGES as DOCS_PAGES } from '../../../apps/site/scripts/sync-docs.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const ROOT = join(here, '..')
export const REPO = join(ROOT, '..', '..')
export const OUT = join(ROOT, 'src', 'knowledge.generated.json')

export const SECTION_MAX = 4000
export const SECTION_MIN = 1200
export const DOC_MAX = 64_000
export const TOTAL_MAX = 1_100_000
const GITHUB = 'https://github.com/dudko-dev/agents/blob/main/'

// [source in the repo, folder in the skill, what it is]
export const SOURCES = [
  ['packages/agent/README.md', 'agent', '@dudko.dev/agent: the Node / server agent'],
  [
    'packages/agent/docs/capabilities.md',
    'agent-capabilities',
    '@dudko.dev/agent: capabilities (planning, resume, consent, MCP, subagents, media, pipelines)',
  ],
  [
    'packages/agent/docs/cli.md',
    'agent-cli',
    '@dudko.dev/agent: the dd-agent CLI and its env vars',
  ],
  ['packages/agent-web/README.md', 'agent-web', '@dudko.dev/agent-web: the in-browser agent'],
  [
    'packages/agent-web/docs/capabilities.md',
    'agent-web-capabilities',
    '@dudko.dev/agent-web: capabilities (thinking, limits, skills, consent, subagents, events)',
  ],
  [
    'packages/agent-web/docs/providers.md',
    'agent-web-providers',
    '@dudko.dev/agent-web: model providers in the browser',
  ],
  [
    'packages/agent-store-indexeddb/README.md',
    'agent-store-indexeddb',
    '@dudko.dev/agent-store-indexeddb: the agent’s storage in IndexedDB, in the browser',
  ],
  [
    'packages/agent-protocol/README.md',
    'agent-protocol',
    '@dudko.dev/agent-protocol: the HTTP + SSE API of an agent backend, with conformance runners',
  ],
  [
    'packages/agent-audio-native/README.md',
    'agent-audio-native',
    '@dudko.dev/agent-audio-native: microphone, playback and echo cancellation for Node and Electron',
  ],
  [
    'packages/agent-web-ui/README.md',
    'agent-web-ui',
    '@dudko.dev/agent-web-ui: framework-free UI logic, the remote controller',
  ],
  [
    'packages/agent-web-react/README.md',
    'agent-web-react',
    '@dudko.dev/agent-web-react: React bindings',
  ],
  [
    'packages/agent-web-react/docs/chat.md',
    'agent-web-react-chat',
    '@dudko.dev/agent-web-react: the AgentChat component, options and labels',
  ],
  [
    'packages/agent-web-react/docs/pipeline.md',
    'agent-web-react-pipeline',
    '@dudko.dev/agent-web-react: the pipeline editor',
  ],
  [
    'packages/agent-web-element/README.md',
    'agent-web-element',
    '@dudko.dev/agent-web-element: <dd-agent-chat>, the chat as a web component',
  ],
  ['packages/agent-web-vue/README.md', 'agent-web-vue', '@dudko.dev/agent-web-vue: Vue 3 bindings'],
  [
    'packages/agent-web-angular/README.md',
    'agent-web-angular',
    '@dudko.dev/agent-web-angular: Angular bindings',
  ],
  [
    'packages/agent-web-svelte/README.md',
    'agent-web-svelte',
    '@dudko.dev/agent-web-svelte: Svelte bindings',
  ],
  [
    'packages/agent-dart/README.md',
    'agent-dart',
    'dudko_agent (pub.dev): the agent in Dart, for the Dart VM and Flutter',
  ],
  [
    'packages/agent-flutter/README.md',
    'agent-flutter',
    'dudko_agent_flutter (pub.dev): the chat for Flutter, an agent on the device or a server',
  ],
  [
    'packages/agent-store-dart/README.md',
    'agent-store-dart',
    'dudko_agent_store (pub.dev): the storage contract of the Dart agent',
  ],
  [
    'packages/agent-store-sqlite-dart/README.md',
    'agent-store-sqlite-dart',
    'dudko_agent_store_sqlite (pub.dev): Dart storage in a SQLite file on a device',
  ],
  [
    'packages/agent-store-indexeddb-dart/README.md',
    'agent-store-indexeddb-dart',
    'dudko_agent_store_indexeddb (pub.dev): Dart storage in IndexedDB on the web',
  ],
  [
    'packages/agent-dart-sqlite/README.md',
    'agent-dart-sqlite',
    'dudko_agent_sqlite (pub.dev): SQL tools for the Dart agent',
  ],
  [
    'packages/agent-dart-quickjs/README.md',
    'agent-dart-quickjs',
    'dudko_agent_quickjs (pub.dev): the run_js JavaScript sandbox on the Dart VM',
  ],
  [
    'packages/agent-flutter-llamadart/README.md',
    'agent-flutter-llamadart',
    'dudko_agent_flutter_llamadart (pub.dev): a model on the device through llama.cpp',
  ],
  [
    'packages/agent-rust/README.md',
    'agent-rust',
    'dudko-agent (crates.io): the agent in Rust, with an HTTP + SSE gateway',
  ],
  ['examples/README.md', 'examples', 'The examples: deploying the agent as a swarm'],
  ['examples/swarm/README.md', 'swarm', 'The swarm on Temporal + Postgres (Docker, Helm)'],
  ['examples/swarm-cloudflare/README.md', 'swarm-cloudflare', 'The swarm on Cloudflare'],
  ['examples/swarm-gcp/README.md', 'swarm-gcp', 'The swarm on Google Cloud'],
  ['examples/swarm-aws/README.md', 'swarm-aws', 'The swarm on AWS'],
  [
    'examples/pipelines/README.md',
    'pipelines',
    "The pipelines executor (Pipeline Studio's server)",
  ],
  [
    'apps/app/README.md',
    'app',
    'The app at agent.dudko.dev/app/: the everyday AI assistant in the browser (keys, models, features)',
  ],
  [
    'apps/app-flutter/README.md',
    'app-flutter',
    'The Flutter app "AI Agent by dudko.dev": agent.dudko.dev/app-flutter/ and Google Play',
  ],
  [
    'apps/studio/README.md',
    'studio',
    'Pipeline Studio at agent.dudko.dev/studio/: drawing and running pipelines of agents',
  ],
  [
    'apps/chrome/README.md',
    'chrome-extension',
    "The Chrome extension: the app in Chrome's side panel, with tools for tabs and pages",
  ],
  [
    'apps/vscode/README.md',
    'vscode-extension',
    'The VS Code extension: an agent that works on your project inside VS Code',
  ],
]

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[`*_[\]()<>]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'section'

// GitHub's anchor of a heading (close enough: lower case, punctuation dropped, spaces to dashes).
const anchor = (title) =>
  title
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-')

// A document's sections: what comes before the first `## ` heading ("Overview"), then one per `## `
// heading - never inside a fenced code block.
export const sectionsOf = (text) => {
  const out = [{ title: 'Overview', lines: [] }]
  let fence = false
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    if (!fence && /^## /.test(line)) {
      out.push({ title: line.slice(3).trim(), lines: [line] })
    } else {
      out.at(-1).lines.push(line)
    }
  }
  return out
    .map((s) => ({ title: s.title, text: s.lines.join('\n').trim() }))
    .filter((s) => s.text.length > 0)
}

// At most `max` characters, cut at the last blank line (or line) before it - never inside a code
// fence left open: a fence the cut leaves open is closed.
export const clip = (text, max, more) => {
  if (text.length <= max) return text
  const room = max - more.length - 8
  let cut = text.lastIndexOf('\n\n', room)
  if (cut < room / 2) cut = text.lastIndexOf('\n', room)
  if (cut < room / 2) cut = room
  let head = text.slice(0, cut).trimEnd()
  const fences = (head.match(/^\s*(```|~~~)/gm) ?? []).length
  if (fences % 2 === 1) head += '\n```'
  return `${head}\n\n${more}`
}

const readRepo = (p) => readFileSync(join(REPO, p), 'utf8')
const listRepo = (p) => readdirSync(join(REPO, p))

export const build = (read = readRepo, list = listRepo) => {
  const files = []
  const docs = []
  let total = 0
  for (const [source, folder, about] of SOURCES) {
    const url = GITHUB + source
    const sections = sectionsOf(read(source))
    const index = [`# ${about}`, '', `Source: ${url}`, '', 'Sections (read one by its path):', '']
    let docBytes = 0
    const sectionMax = Math.max(
      SECTION_MIN,
      Math.min(SECTION_MAX, Math.floor(DOC_MAX / sections.length)),
    )
    sections.forEach((s, i) => {
      const n = String(i + 1).padStart(2, '0')
      const path = `${folder}/${n}-${slug(s.title)}.md`
      const link = `${url}#${anchor(s.title)}`
      const body = clip(s.text, sectionMax, `[The rest of this section: ${link}]`)
      if (docBytes + body.length > DOC_MAX) {
        index.push(`- (not included here) ${s.title}: ${link}`)
        return
      }
      docBytes += body.length
      files.push({ path, content: `${body}\n` })
      index.push(`- ${path}: ${s.title}`)
    })
    const indexText = `${index.join('\n')}\n`
    files.push({ path: `${folder}/INDEX.md`, content: indexText })
    total += docBytes + indexText.length
    docs.push({ folder, about, source: url })
  }
  if (total > TOTAL_MAX) {
    throw new Error(`knowledge: ${total} characters, over TOTAL_MAX ${TOTAL_MAX}`)
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { docs, files, sponsorship: sponsorshipOf(read), site: siteOf(read, list), total }
}

// The ways to support the project: the site's DONATE list (label, address, note) and FUNDING.yml
// (every address there must be one of them - the two lists are kept the same by hand).
export const sponsorshipOf = (read) => {
  const site = read('apps/site/src/data/site.ts')
  const block = /export const DONATE = \[([\s\S]*?)\] as const/.exec(site)?.[1]
  if (!block) throw new Error('knowledge: DONATE not found in apps/site/src/data/site.ts')
  const links = []
  for (const m of block.matchAll(
    /label:\s*'([^']+)',\s*href:\s*'([^']+)',\s*note:\s*(?:'([^']*)'|"([^"]*)")/g,
  )) {
    links.push({ label: m[1], href: m[2], note: m[3] ?? m[4] })
  }
  if (links.length === 0) throw new Error('knowledge: no DONATE entry parsed')
  const funding = read('.github/FUNDING.yml')
  const custom = [...funding.matchAll(/"(https:\/\/[^"]+)"/g)].map((m) => m[1])
  const patreon = /^patreon:\s*(\S+)/m.exec(funding)?.[1]
  const want = [...custom, ...(patreon ? [`https://patreon.com/${patreon}`] : [])]
  for (const href of want) {
    if (!links.some((l) => l.href === href)) {
      throw new Error(`knowledge: ${href} of FUNDING.yml is not in the site's DONATE list`)
    }
  }
  return {
    links,
    page: 'https://agent.dudko.dev/support/',
    repo: 'https://github.com/dudko-dev/agents',
  }
}

// ── the site ──

export const SITE_ORIGIN = 'https://agent.dudko.dev'
// A page's path: `/`, or lower-case segments each ending in `/` (trailingSlash: 'always').
export const PAGE_PATH = /^\/(?:[a-z0-9][a-z0-9-]*\/)*$/
const ABOUT_MAX = 400

// Entities decoded, whitespace collapsed (a title or a description: text, `<dd-agent-chat>` kept).
const clean = (text) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
// Astro's expressions (`{...}`, balanced) out of a paragraph: what they draw is not in the source.
const withoutExpressions = (text) => {
  let out = ''
  let depth = 0
  for (const c of text) {
    if (c === '{') depth += 1
    else if (c === '}' && depth > 0) depth -= 1
    else if (depth === 0) out += c
  }
  return out
}
// A paragraph of a page: Astro's `{' '}` a space, other expressions and the markup out, as text.
const plain = (html) =>
  clean(withoutExpressions(html.replace(/\{' '\}/g, ' ').replace(/<[^>]+>/g, '')))
    .replace(/\s+([.,;])/g, '$1')
    .replace(/:\./g, '.')
const short = (text) => (text.length > ABOUT_MAX ? `${text.slice(0, ABOUT_MAX - 1)}…` : text)

// The string constants of src/data/site.ts (`export const X = '...'`), for the pages' titles.
const constantsOf = (siteTs) => {
  const out = new Map()
  for (const m of siteTs.matchAll(/export const ([A-Z_]+) =\s*'([^']*)'/g)) out.set(m[1], m[2])
  return out
}

// `<Base ... name="text">`, `name={`${X} text`}` or `name={X}`, with site.ts's constants put in.
const baseAttr = (page, name, constants) => {
  const base = /<Base\b([\s\S]*?)>/.exec(page)?.[1] ?? ''
  const sub = (t) => t.replace(/\$\{([A-Z_]+)\}/g, (_m, k) => constants.get(k) ?? '')
  const quoted = new RegExp(`\\b${name}="([^"]*)"`).exec(base)
  if (quoted) return quoted[1]
  const template = new RegExp(`\\b${name}=\\{\`([^\`]*)\`\\}`).exec(base)
  if (template) return sub(template[1])
  const ident = new RegExp(`\\b${name}=\\{([A-Z_]+)\\}`).exec(base)
  if (ident) return constants.get(ident[1]) ?? ''
  return ''
}

// The site's pages, the terms in short. Every path is checked against PAGE_PATH and given once.
export const siteOf = (read, list = listRepo) => {
  const siteTs = read('apps/site/src/data/site.ts')
  const constants = constantsOf(siteTs)
  const pages = []
  const add = (path, title, about) => {
    if (!PAGE_PATH.test(path)) throw new Error(`knowledge: not a page path: ${path}`)
    if (pages.some((p) => p.path === path)) throw new Error(`knowledge: ${path} twice`)
    if (!title) throw new Error(`knowledge: ${path} has no title`)
    pages.push({ path, title: clean(title), about: short(clean(about)) })
  }
  // The site's own pages.
  // 404.astro is the not-found page, not a page at an address.
  const astro = list('apps/site/src/pages')
    .filter((f) => f.endsWith('.astro') && f !== '404.astro')
    .sort()
  for (const file of astro) {
    const name = file.slice(0, -'.astro'.length)
    const page = read(`apps/site/src/pages/${file}`)
    add(
      name === 'index' ? '/' : `/${name}/`,
      baseAttr(page, 'title', constants),
      baseAttr(page, 'description', constants),
    )
  }
  // The builds mounted under it.
  const apps = /export const APPS = \[([\s\S]*?)\] as const/.exec(siteTs)?.[1]
  if (!apps) throw new Error('knowledge: APPS not found in apps/site/src/data/site.ts')
  for (const m of apps.matchAll(/path:\s*'([^']+)',\s*html:\s*'([^']+)'/g)) {
    const html = read(m[2])
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? ''
    const about = /name="description"\s+content="([^"]*)"/.exec(html)?.[1] ?? ''
    add(m[1], title, about)
  }
  // The docs: the overview, then the generated pages in the sidebar's order of sync-docs.
  const overview = read('apps/site/src/content/docs/docs/index.md')
  const front = (key) => new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(overview)?.[1]?.trim() ?? ''
  add('/docs/', `Docs: ${front('title')}`, front('description'))
  for (const p of DOCS_PAGES) {
    add(`/docs/${p.route.replace(/\/?index$/, '')}/`, `Docs: ${p.title}`, p.description)
  }
  // The terms of use in short: each section's heading and its first paragraph.
  const terms = read('apps/site/src/pages/terms.astro')
  const sections = []
  for (const m of terms.matchAll(/<h2([^>]*)>([\s\S]*?)<\/h2>\s*<p[^>]*>([\s\S]*?)<\/p>/g)) {
    const id = /id="([^"]+)"/.exec(m[1])?.[1]
    sections.push({ title: plain(m[2]), ...(id ? { anchor: id } : {}), text: short(plain(m[3])) })
  }
  if (sections.length === 0) throw new Error('knowledge: no section parsed from terms.astro')
  return {
    origin: SITE_ORIGIN,
    pages,
    terms: { path: '/terms/', updated: constants.get('TERMS_UPDATED') ?? '', sections },
  }
}

export const serialize = (k) =>
  `${JSON.stringify({ docs: k.docs, sponsorship: k.sponsorship, site: k.site, files: k.files }, null, 1)}\n`

// Writes the file when what the sources give differs from it: to a temporary file first, then
// renamed over it, so a reader never sees half a file. Not committed (.gitignore): the nx target
// `knowledge` runs this before typecheck, build, test and test:e2e (package.json's `nx` block).
export const writeKnowledge = (out = OUT) => {
  const text = serialize(build())
  let current = null
  try {
    current = readFileSync(out, 'utf8')
  } catch {
    // missing: write it
  }
  if (current === text) return { text, written: false }
  const tmp = `${out}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, out)
  return { text, written: true }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { text, written } = writeKnowledge()
  console.log(
    `knowledge: ${OUT} (${(text.length / 1024).toFixed(0)} KiB${written ? '' : ', unchanged'})`,
  )
}
