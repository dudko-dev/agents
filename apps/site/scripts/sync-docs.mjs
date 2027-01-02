// The documentation pages are generated from the Markdown that ships with the packages (their
// READMEs and docs/) and with the examples (their READMEs: the Deploy section), so there is one
// text to maintain and the site cannot drift from npm or from the repository.
// Output: src/content/docs/docs/<section>/*.md (git-ignored). Run by `dev`, `build`, `typecheck`.
// The pictures those files show (a README's screenshots) are copied into public/docs-media/ (also
// git-ignored), so a page shows them from the site itself - before a merge too, and without
// reaching GitHub.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { placeConfigurator } from './chat-configurator.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../../..')
const out = resolve(here, '../src/content/docs/docs')
const media = resolve(here, '../public/docs-media')
/** Where the copied pictures are served: `/docs-media/<their path in the repository>`. */
export const MEDIA_PREFIX = '/docs-media/'
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg)$/i
const GITHUB = 'https://github.com/dudko-dev/agents'

/** source file (repo-relative) -> page. `route` is the URL under /docs/. */
export const PAGES = [
  [
    'packages/agent/README.md',
    'node/index',
    'Node agent',
    'A tool-using planning agent for Node: plan, execute, replan and answer over MCP servers, with a REPL CLI, persistence, OpenTelemetry and subagents.',
  ],
  [
    'packages/agent/docs/capabilities.md',
    'node/capabilities',
    'Node agent capabilities',
    'What the Node agent does beyond a run: planning, resume and scale-out, parking, memory, consent, MCP, subagents, steering, media, sandbox and pipelines.',
  ],
  [
    'packages/agent/docs/cli.md',
    'node/cli',
    'The dd-agent CLI',
    "The Node agent's REPL: run dd-agent with an .env file, its slash commands, answering approvals and questions at the prompt, and every environment variable.",
  ],
  [
    'packages/agent-audio-native/README.md',
    'audio-native/index',
    'Audio for Node and Electron',
    '@dudko.dev/agent-audio-native: microphone frames, PCM playback and echo cancellation for a Node or Electron host, as a native Node-API addon.',
  ],
  [
    'packages/agent-web/README.md',
    'browser/index',
    'Browser agent',
    'The same planning loop fully in the browser: your own key for cloud providers or a local WebGPU model, an encrypted key vault and MCP over HTTP.',
  ],
  [
    'packages/agent-web/docs/capabilities.md',
    'browser/capabilities',
    'Capabilities',
    'Thinking, token limits, compaction, prompt caching, skills, tool consent, MCP catalogues, subagents, steering, learning, egress and every event.',
  ],
  [
    'packages/agent-web/docs/providers.md',
    'browser/providers',
    'Providers',
    'Every model provider the browser agent supports, which ones a page may call directly with the visitor’s key, and when to put a proxy in between.',
  ],
  [
    'packages/agent-web/docs/security.md',
    'browser/security',
    'Security',
    'The threat model of the browser agent’s key vault, of the web_fetch egress tool and of the learning notebook: what is protected and what is not.',
  ],
  [
    'packages/agent-web/docs/design.md',
    'browser/design',
    'Design',
    'The architecture of the in-browser agent and the reasoning behind each decision: one model seam, two tool modes, a vault and optional peers.',
  ],
  [
    'packages/agent-store-indexeddb/README.md',
    'store-indexeddb/index',
    'Storage on IndexedDB',
    '@dudko.dev/agent-store-indexeddb: chats, runs, files, settings and the search index in one IndexedDB database, and a chat two tabs save is merged.',
  ],
  [
    'packages/agent-protocol/README.md',
    'protocol/index',
    'Agent protocol',
    '@dudko.dev/agent-protocol: the HTTP + SSE API between an agent backend and its chat UIs and the storage contract, with conformance runners for yours.',
  ],
  [
    'packages/agent-dart/README.md',
    'dart/index',
    'Dart agent',
    'The planning agent in pure Dart for the Dart VM and Flutter: your own key over HTTP, MCP over HTTP, files, consent, persistence and the same events.',
  ],
  [
    'packages/agent-flutter/README.md',
    'flutter/index',
    'Flutter chat',
    'The agent’s chat for Flutter on Android, iOS, desktop and the web: an agent on the device or on a server, keys at rest, saved chats and MCP servers.',
  ],
  [
    'packages/agent-store-dart/README.md',
    'dart/store',
    'Dart storage contract',
    'dudko_agent_store: the ports every storage backend of the Dart agent implements, the merge of a chat two windows save, and the one key rule. Pure Dart.',
  ],
  [
    'packages/agent-store-sqlite-dart/README.md',
    'dart/store-sqlite',
    'Dart storage on SQLite',
    'dudko_agent_store_sqlite: chats, runs, files, blobs, settings and the search index over one SQLite file, for Dart on Android, iOS, macOS, Linux and Windows.',
  ],
  [
    'packages/agent-store-indexeddb-dart/README.md',
    'dart/store-indexeddb',
    'Dart storage on IndexedDB',
    'dudko_agent_store_indexeddb: chats, runs, files, blobs, settings and the search index over one IndexedDB database, for Dart on the web, shared by several tabs.',
  ],
  [
    'packages/agent-dart-sqlite/README.md',
    'dart/sqlite',
    'SQL tools for the Dart agent',
    'dudko_agent_sqlite: run_sql, sql_tables and sql_load_file for the Dart agent, over an in-memory SQLite database that lasts one run, with limits and guards.',
  ],
  [
    'packages/agent-dart-quickjs/README.md',
    'dart/quickjs',
    'JavaScript sandbox for Dart',
    'dudko_agent_quickjs: the run_js sandbox of the Dart agent on the Dart VM. QuickJS compiled from source, a fresh isolate per run, with time and memory limits.',
  ],
  [
    'packages/agent-flutter-llamadart/README.md',
    'flutter/llamadart',
    'On-device models with llama.cpp',
    'dudko_agent_flutter_llamadart: a GGUF model on the device through llama.cpp for the Dart agent and the Flutter chat, with a guarded download. No key, no server.',
  ],
  [
    'packages/agent-rust/README.md',
    'rust/index',
    'Rust agent',
    'The planning agent as a Rust crate on tokio: providers over HTTP, MCP, consent, persistence, the call journal and an HTTP + SSE gateway for your UI.',
  ],
  [
    'packages/agent-web-react/README.md',
    'react/index',
    'React bindings',
    'React bindings for the in-browser agent: the useAgent hook, a context provider and a drop-in chat panel with consent, steering and saved chats.',
  ],
  [
    'packages/agent-web-react/docs/chat.md',
    'react/chat',
    'Chat components',
    'The AgentChat panel and its parts: transcript, composer, steering, the notebook, attachments, saved chats, the workspace and every label.',
  ],
  [
    'packages/agent-web-ui/docs/styling.md',
    'styling/index',
    'Styling the chat',
    'Make the chat look like your product: theme tokens, light and dark palettes, type, skins, motion, parts and words - in React, the web component or your own UI.',
  ],
  [
    'packages/agent-web-react/docs/pipeline.md',
    'react/pipeline',
    'Pipeline editor',
    'A canvas editor for graphs of agents: the PipelineEditor component, the usePipeline hook and its reducer, the editing helpers and every label.',
  ],
  [
    'packages/agent-web-ui/README.md',
    'ui/index',
    'Framework-free UI logic',
    'The framework-free half of the chat: the reducer from agent events to UI state, every label, pure helpers, voice, saved chats and the stylesheets.',
  ],
  [
    'packages/agent-web-angular/README.md',
    'angular/index',
    'Angular bindings',
    'injectAgent for Angular: the in-browser agent’s chat state as signals with run, stop, steer and consent, tied to the injector. Headless and SSR-safe.',
  ],
  [
    'packages/agent-web-element/README.md',
    'element/index',
    'Web component',
    'The chat as one standard web component, dd-agent-chat, for Vue, Angular, Svelte, Solid, Astro or plain HTML: attributes, events, slots and styles.',
  ],
  [
    'packages/agent-web-vue/README.md',
    'vue/index',
    'Vue 3 bindings',
    'useAgent for Vue 3: the in-browser agent as reactive state (transcript, status, consent, questions) with its methods, tied to the component scope.',
  ],
  [
    'packages/agent-web-svelte/README.md',
    'svelte/index',
    'Svelte bindings',
    'The in-browser agent as a Svelte store for Svelte 4 and 5: createAgent, $agent, derived stores, the methods, the lifecycle and server rendering.',
  ],
  [
    'examples/README.md',
    'deploy/index',
    'Deploy the Node agent',
    'Which deployment of the Node agent to pick: one process, or a swarm on Temporal and Postgres, Cloudflare, Google Cloud or AWS, with one HTTP API.',
  ],
  [
    'examples/swarm/README.md',
    'deploy/temporal',
    'Swarm on Temporal + Postgres',
    'The Node agent as a horizontally scaled swarm on self-hosted Temporal and Postgres: architecture, HTTP API, Docker Compose and a Helm chart.',
  ],
  [
    'examples/swarm-cloudflare/README.md',
    'deploy/cloudflare',
    'Swarm on Cloudflare',
    'The agent swarm on Cloudflare: a Durable Object per session and a Workflow per turn, the same HTTP API, its limits, configuration and deploy steps.',
  ],
  [
    'examples/swarm-gcp/README.md',
    'deploy/gcp',
    'Swarm on Google Cloud',
    'The agent swarm on Google Cloud: Firestore for sessions, Cloud Tasks per turn, Cloud Run or Firebase Functions, and Terraform to deploy it.',
  ],
  [
    'examples/swarm-aws/README.md',
    'deploy/aws',
    'Swarm on AWS',
    'The agent swarm on AWS: DynamoDB for sessions, an SQS message per turn, Lambda or ECS Fargate to run it, and Terraform to deploy it.',
  ],
  [
    'examples/pipelines/README.md',
    'deploy/pipelines',
    'Pipelines executor',
    'Run pipelines drawn in Pipeline Studio on a server of your own: versions, runs with live node states, retry and cancel, on Cloudflare Workflows.',
  ],
  [
    'examples/support-cloudflare/README.md',
    'deploy/support',
    'A public chat on your site',
    'Put an AI chat any visitor may use on your own site: one Cloudflare Worker, Turnstile, a classifier, daily budgets, safe links and e-mail, and the widget.',
  ],
  [
    'apps/vscode/README.md',
    'vscode/index',
    'VS Code extension',
    'An agent in VS Code with your own key: reads, edits and searches your project, runs commands and tests, every change asked first. Settings, guards, privacy.',
  ],
  [
    'apps/chrome/README.md',
    'chrome/index',
    'Chrome extension',
    'The app in Chrome’s side panel, with tools for tabs, windows and the pages you allow: read, click, type, canvas apps, sites’ own WebMCP tools - each asked.',
  ],
  [
    'apps/app/README.md',
    'app/index',
    'Agent App',
    'The everyday assistant in your browser: your own keys or models, files, images, voice, memory, web search, skills and MCP servers - nothing to install.',
  ],
  [
    'apps/app-flutter/docs/desktop-and-mobile.md',
    'desktop-and-mobile/index',
    'Desktop and Android app',
    'AI Agent by dudko.dev for macOS, Windows, Linux and Android: where to get it, the first start, what it can do, updates, your data and backups.',
  ],
  [
    'apps/studio/README.md',
    'studio/index',
    'Pipeline Studio',
    'Draw pipelines of AI agents on a canvas and run them in your browser or on your own executor: examples, triggers, a human step, live runs and files.',
  ],
].map(([source, route, title, description]) => ({ source, route, title, description }))

/**
 * The published pages are for the people who USE what they describe: a library's user, an app's
 * user, someone who deploys an example. Maintainer-only material - publishing and release steps,
 * CI and workflow files, the owner's chores, store uploads, version bumps, how the tests or the
 * pictures are made, and building from the monorepo - lives in each project's MAINTAINERS.md and
 * CLAUDE.md, which the site does not publish (nor npm: `files`, nor the .vsix: `.vscodeignore`).
 * `main` refuses a page that carries any of it; `tests/no-maintainer-docs.test.ts` holds the
 * sources and the built HTML to it.
 */
export const MAINTAINER_HEADINGS = [
  'Publishing',
  'Releasing',
  'Release',
  'Tests',
  'Browser tests',
  'Development and tests',
  'Build & test',
  'Build and test',
  'How it is built',
  'Build, run, install',
  'Build and load it',
  'Demo & deployment',
  'Testing against a real model',
  'Our instance',
  'Our deployment',
  'Deploy runbook',
  'Runbook',
]
/** Text no published page may carry, wherever it is (prose, a table, a code block). */
export const MAINTAINER_TEXT = [
  /\.github\/workflows/,
  /\.github\/scripts/,
  /\bthe owner's\b/i,
  /by hand: bump/i,
  /\bbump `?version\b/i,
  /pack:store/,
  /src\/edition\.ts/,
  /scripts\/store-check\.mjs/,
  /release-plan\.mjs/,
  /\bvsce (?:publish|package)\b/,
  /\b(?:CHROME_RENDERS|CHROME_SCREENSHOTS|ELEMENT_RENDERS|RENDERS=1)\b/,
  // OUR OWN instance and infrastructure, as configuration (agent.dudko.dev, the product's address,
  // is fine): the support Worker's host, the AI Gateway's custom domain, its name and key alias, an
  // address on our mail zone (not a package name, `@dudko.dev/...`), a real (non-test) Turnstile
  // site key, Workers Builds wired to our repository. A recipe uses placeholders
  // (`your-site.example`); ours goes in the project's MAINTAINERS.md.
  /\bsupport\.agent\.dudko\.dev\b/i,
  /\bai\.dudko\.dev\b/i,
  /\bai-dudko-dev\b/i,
  /\b[a-z0-9._%+-]+@dudko\.dev\b(?!\/)/i,
  /\b0x4AAAA[\w-]{8,}/,
  /\bconnect(?:ed)?\s+(?:it\s+)?to\s+`?dudko-dev\/agents\b/i,
  // Notes addressed to us rather than to a user: a pointer into the maintainers' files, monorepo
  // jargon, where we measured something, an internal decision's date, a PR number as narrative.
  /\bsee\s+(?:the\s+)?(?:CLAUDE|MAINTAINERS)\.md\b/i,
  /\]\((?:[^)\s]*\/)?(?:CLAUDE|MAINTAINERS)\.md(?:#[^)]*)?\)/,
  /\bprivate\s+in\s+the\s+workspace\b/i,
  /\b(?:this\s+project's|our)\s+(?:sandbox|dev\s+box|CI)\b/i,
  /\(decided\s+\d{4}-\d{2}-\d{2}/i,
  /\b(?:PR|pull\s+request)\s+#\d+/i,
]
/**
 * Building from the monorepo: a maintainer's command. Only the self-hosting pages (the Deploy
 * section: you build the example from a checkout and deploy it) may show it.
 */
export const BUILD_COMMANDS = [
  /\bpnpm (?:nx|--filter|install|run-many)\b/,
  /\bnx run(?:-many)?\b/,
  /\bpnpm (?:dev|build)\b/,
]
/** The sources whose pages may show building from the monorepo (self-hosting: the Deploy section). */
export const BUILD_ALLOWED = new Set([
  'examples/README.md',
  'examples/swarm/README.md',
  'examples/swarm-cloudflare/README.md',
  'examples/swarm-gcp/README.md',
  'examples/swarm-aws/README.md',
  'examples/pipelines/README.md',
  'examples/support-cloudflare/README.md',
])

/** What of `text` (a page's Markdown, or its text) is maintainer-only; empty when nothing. */
export const maintainerOnly = (text, source) => {
  const found = []
  for (const line of text.split('\n')) {
    const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading && MAINTAINER_HEADINGS.includes(heading[1])) found.push(`heading "${heading[1]}"`)
  }
  for (const re of MAINTAINER_TEXT) if (re.test(text)) found.push(`text ${re}`)
  if (!BUILD_ALLOWED.has(source))
    for (const re of BUILD_COMMANDS) if (re.test(text)) found.push(`build command ${re}`)
  return found
}

/**
 * A page carries no licence section: our own licence is the site's /license/ page (every footer
 * links it), and what a package says about others' licences stays with the package (npm, pub.dev,
 * crates.io, GitHub) - the repository's "Licences on screen" rule.
 */
const LICENCE_HEADING = /^#{1,2}\s+Licen[cs]es?\s*$/

const routeOf = new Map(
  PAGES.map((p) => [p.source, `/docs/${p.route.replace(/\/?index$/, '')}/`.replace(/\/+$/, '/')]),
)

/** Whether a repository path is a directory; one that is not there is judged by its name. */
const isDirectory = (path) =>
  statSync(join(repo, path), { throwIfNoEntry: false })?.isDirectory() ??
  !/\.[a-z0-9]+$/i.test(path)

/** The page a path of a relative link is, if any. A directory stands for its README, as on GitHub. */
const pageOf = (path) => {
  const clean = path.replace(/\/+$/, '')
  return routeOf.get(clean) ?? routeOf.get(`${clean}/README.md`)
}

/**
 * The repository path of a picture a page shows, if it is a file of this repository: a path
 * relative to the source, or an absolute address of it on GitHub at `main` (the VS Code
 * Marketplace README must use one: `raw.githubusercontent.com/dudko-dev/agents/main/<path>`, or
 * `github.com/dudko-dev/agents/raw/main/<path>`). Only an image file that exists, inside the
 * repository; anything else is not copied.
 */
export const repoImage = (target, source) => {
  const [bare] = target.split(/[?#]/)
  const absolute =
    /^https:\/\/raw\.githubusercontent\.com\/dudko-dev\/agents\/(?:main|HEAD)\/(.+)$/.exec(bare) ??
    /^https:\/\/github\.com\/dudko-dev\/agents\/(?:raw|blob)\/(?:main|HEAD)\/(.+)$/.exec(bare)
  let path
  if (absolute) path = posix.normalize(decodeURIComponent(absolute[1]))
  else if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(bare)) return undefined
  else path = posix.normalize(posix.join(posix.dirname(source), bare))
  if (path.startsWith('..') || path.startsWith('/') || !IMAGE.test(path)) return undefined
  return statSync(join(repo, path), { throwIfNoEntry: false })?.isFile() ? path : undefined
}

/** Rewrite one Markdown link target that appears in `source` (`image`: the target of `![]()`). */
export const rewriteLink = (target, source, image = false) => {
  // An absolute GitHub link to a file that is a page here (the React docs point at the core's
  // docs that way, for npm readers) becomes a link within the site. One to a directory stays: it
  // was written to show the source.
  const own = /^https:\/\/github\.com\/dudko-dev\/agents\/blob\/main\/([^#]+)(#.*)?$/.exec(target)
  if (own && routeOf.has(own[1])) return routeOf.get(own[1]) + (own[2] ?? '')
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target)) return target // absolute, mailto:, in-page
  const [path, hash = ''] = target.split('#')
  const resolved = posix.normalize(posix.join(posix.dirname(source), path)).replace(/\/+$/, '')
  const anchor = hash ? `#${hash}` : ''
  if (pageOf(resolved)) return pageOf(resolved) + anchor
  if (resolved.startsWith('..')) return target
  // A picture in the repository (a README's screenshot): its raw file - a blob URL is a page.
  if (image) return `https://raw.githubusercontent.com/dudko-dev/agents/main/${resolved}`
  // Anything else in the repository (source files, examples, LICENSE): link to GitHub - a
  // directory as a tree, a file as a blob.
  const kind = isDirectory(resolved) ? 'tree' : 'blob'
  return `${GITHUB}/${kind}/main/${resolved}${anchor}`
}

/**
 * README/docs Markdown -> a Starlight page body. The pictures of the repository it shows (`![]()`
 * and `<img src>`) point at `MEDIA_PREFIX` and are added to `pictures` (repository paths), for
 * `main` to copy.
 */
export const transform = (markdown, source, pictures = new Set()) => {
  const picture = (target) => {
    const path = repoImage(target, source)
    if (!path) return undefined
    pictures.add(path)
    return MEDIA_PREFIX + path
  }
  const lines = markdown.split('\n')
  const body = []
  let inFence = false
  let inLicence = false
  let droppedTitle = false
  for (const line of lines) {
    if (/^(```|~~~)/.test(line)) inFence = !inFence
    if (!inFence && /^#{1,2} /.test(line)) inLicence = LICENCE_HEADING.test(line)
    if (inLicence) continue
    if (!inFence) {
      if (!droppedTitle && /^# /.test(line)) {
        droppedTitle = true // the page title comes from the frontmatter
        continue
      }
      // A file with a second top-level heading: the page has one h1, the rest are sections.
      if (/^# /.test(line)) {
        body.push(`#${line}`)
        continue
      }
      // Badge rows and the "site · demo · source" line are for npm and GitHub, not for the site.
      if (/img\.shields\.io|badge\.svg/.test(line)) continue
      if (/^\*\*\[agent\.dudko\.dev\]/.test(line)) continue
    }
    body.push(line)
  }
  let text = body.join('\n')
  // Links and images outside code fences. Inline code is left alone by matching `](`.
  const parts = text.split(/(^(?:```|~~~)[\s\S]*?^(?:```|~~~).*$)/m)
  text = parts
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(
              /(!?\[[^\]]*\]\()([^)\s]+)(\s+"[^"]*")?\)/g,
              (_m, open, target, title = '') =>
                `${open}${(open.startsWith('!') && picture(target)) || rewriteLink(target, source, open.startsWith('!'))}${title})`,
            )
            // A picture as HTML (a README sets its width so: GitHub and the Marketplace show it at
            // that size, and so does the site).
            .replace(
              /(<img\b[^>]*?\ssrc=")([^"]+)(")/g,
              (_m, open, target, close) => `${open}${picture(target) ?? target}${close}`,
            ),
    )
    .join('')
  return text.replace(/^\n+/, '')
}

/** A page with the chat configurator drops its table of contents: the block takes that width. */
export const frontmatter = (p, { configurator = false } = {}) =>
  `---\ntitle: ${JSON.stringify(p.title)}\ndescription: ${JSON.stringify(p.description)}\neditUrl: ${JSON.stringify(`${GITHUB}/edit/main/${p.source}`)}\n${configurator ? 'tableOfContents: false\n' : ''}---\n\n`

/**
 * A page's Markdown from its source: the README's text for the site (`transform`), with the chat
 * configurator placed where its marker is (`<!-- chat-configurator: vue -->`,
 * scripts/chat-configurator.mjs).
 */
export const pageMarkdown = (source, page, pictures = new Set()) => {
  const { text, placed } = placeConfigurator(transform(source, page.source, pictures))
  return { body: text, configurator: placed }
}

const main = () => {
  // Only the generated sections: docs/index.md (the overview) is written by hand and lives here too.
  for (const section of new Set(PAGES.map((p) => p.route.split('/')[0]))) {
    rmSync(join(out, section), { recursive: true, force: true })
  }
  rmSync(media, { recursive: true, force: true })
  const pictures = new Set()
  for (const page of PAGES) {
    const file = join(out, `${page.route}.md`)
    mkdirSync(dirname(file), { recursive: true })
    const source = readFileSync(join(repo, page.source), 'utf8')
    const { body, configurator } = pageMarkdown(source, page, pictures)
    const found = maintainerOnly(body, page.source)
    if (found.length)
      throw new Error(
        `${page.source} carries maintainer-only material (${found.join(', ')}): move it to ` +
          `${posix.dirname(page.source)}/MAINTAINERS.md or CLAUDE.md, which the site does not publish`,
      )
    writeFileSync(file, frontmatter(page, { configurator }) + body)
  }
  for (const path of pictures) {
    mkdirSync(dirname(join(media, path)), { recursive: true })
    copyFileSync(join(repo, path), join(media, path))
  }
  console.log(
    `synced ${PAGES.length} documentation pages into ${relative(repo, out)}` +
      (pictures.size ? ` and ${pictures.size} pictures into ${relative(repo, media)}` : ''),
  )
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) main()
