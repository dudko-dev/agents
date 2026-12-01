// The support bot's knowledge: the project's own READMEs and docs, cut into sections and bounded
// in size, written to src/knowledge.generated.json - the files of the `library-usage` skill - and
// the sponsorship links of .github/FUNDING.yml and the site's /support page (apps/site's DONATE).
//
//   node scripts/knowledge.mjs           write it
//   node scripts/knowledge.mjs --check   fail when the committed file is not what the sources give
//                                        today (`build` runs this: a stale file fails the build)
//
// Bounded: a section is at most SECTION_MAX characters - less in a long document, so that every
// section of it fits (DOC_MAX shared out, never below SECTION_MIN) - cut at a paragraph, the rest
// named by its link; a document at most DOC_MAX (sections past it are listed, not included); the
// whole at most TOTAL_MAX - over it the script fails rather than ship a bigger Worker.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const ROOT = join(here, '..')
export const REPO = join(ROOT, '..', '..')
export const OUT = join(ROOT, 'src', 'knowledge.generated.json')

export const SECTION_MAX = 4000
export const SECTION_MIN = 1200
export const DOC_MAX = 64_000
export const TOTAL_MAX = 700_000
const GITHUB = 'https://github.com/dudko-dev/agents/blob/main/'

// [source in the repo, folder in the skill, what it is]
export const SOURCES = [
  ['packages/agent/README.md', 'agent', '@dudko.dev/agent: the Node / server agent'],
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
  ['examples/README.md', 'examples', 'The examples: deploying the agent as a swarm'],
  ['examples/swarm/README.md', 'swarm', 'The swarm on Temporal + Postgres (Docker, Helm)'],
  ['examples/swarm-cloudflare/README.md', 'swarm-cloudflare', 'The swarm on Cloudflare'],
  ['examples/swarm-gcp/README.md', 'swarm-gcp', 'The swarm on Google Cloud'],
  ['examples/swarm-aws/README.md', 'swarm-aws', 'The swarm on AWS'],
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

export const build = (read = (p) => readFileSync(join(REPO, p), 'utf8')) => {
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
  return { docs, files, sponsorship: sponsorshipOf(read), sitePages: sitePagesOf(read), total }
}

// The site's own pages (path, title): the pages of apps/site/src/pages and the apps it mounts, and
// every docs page of apps/site/scripts/sync-docs.mjs's PAGES. What the chat's page context may name
// (`path`): a path not on this list is dropped, and a known one's title is the SITE's, never the
// one the page sent (src/page-context.ts).
const STATIC_PAGES = [
  ['/', 'Home', 'apps/site/src/pages/index.astro'],
  ['/license/', 'License', 'apps/site/src/pages/license.astro'],
  ['/support/', 'Support the project', 'apps/site/src/pages/support.astro'],
  ['/terms/', 'Terms of use', 'apps/site/src/pages/terms.astro'],
  ['/demo/', 'Demo', 'apps/demo/index.html'],
  ['/pipeline/', 'Pipeline editor', 'apps/demo/pipeline/index.html'],
  ['/app/', 'App', 'apps/app/index.html'],
]
export const sitePagesOf = (read) => {
  const pages = []
  for (const [path, title, file] of STATIC_PAGES) {
    // Each must still be there: a page removed from the site must leave this list too.
    read(file)
    pages.push({ path, title })
  }
  const sync = read('apps/site/scripts/sync-docs.mjs')
  const block = /export const PAGES = \[([\s\S]*?)\]\.map\(/.exec(sync)?.[1]
  if (!block) throw new Error('knowledge: PAGES not found in apps/site/scripts/sync-docs.mjs')
  let docs = 0
  for (const m of block.matchAll(/\[\s*'([^']+)',\s*'([^']+)',\s*'([^']+)',/g)) {
    const route = m[2].replace(/\/?index$/, '')
    pages.push({ path: `/docs/${route}/`.replace(/\/+$/, '/'), title: m[3] })
    docs += 1
  }
  if (docs === 0) throw new Error('knowledge: no docs page parsed from sync-docs.mjs')
  return pages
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

export const serialize = (k) =>
  `${JSON.stringify({ docs: k.docs, sponsorship: k.sponsorship, sitePages: k.sitePages, files: k.files }, null, 1)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = serialize(build())
  if (process.argv.includes('--check')) {
    let current = ''
    try {
      current = readFileSync(OUT, 'utf8')
    } catch {
      // missing: stale
    }
    if (current !== text) {
      console.error(
        'knowledge: src/knowledge.generated.json is stale - run `pnpm --filter support-cloudflare knowledge` and commit it',
      )
      process.exit(1)
    }
    console.log('knowledge: up to date')
  } else {
    writeFileSync(OUT, text)
    console.log(`knowledge: ${OUT} (${(text.length / 1024).toFixed(0)} KiB)`)
  }
}
