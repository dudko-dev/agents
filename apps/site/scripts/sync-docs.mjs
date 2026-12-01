// The documentation pages are generated from the Markdown that ships with the packages (their
// READMEs and docs/) and with the examples (their READMEs: the Deploy section), so there is one
// text to maintain and the site cannot drift from npm or from the repository.
// Output: src/content/docs/docs/<section>/*.md (git-ignored). Run by `dev`, `build`, `typecheck`.
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../../..')
const out = resolve(here, '../src/content/docs/docs')
const GITHUB = 'https://github.com/dudko-dev/agents'

/** source file (repo-relative) -> page. `route` is the URL under /docs/. */
export const PAGES = [
  [
    'packages/agent/README.md',
    'node/index',
    'Node agent',
    'A tool-using planning agent for Node: plan, execute, replan and synthesize over MCP servers, with a REPL CLI, persistence and OpenTelemetry.',
  ],
  [
    'packages/agent-web/README.md',
    'browser/index',
    'Browser agent',
    'The same planning loop running fully in the browser: bring-your-own-key cloud providers or local WebGPU models, an encrypted key vault and HTTP MCP.',
  ],
  [
    'packages/agent-web/docs/capabilities.md',
    'browser/capabilities',
    'Capabilities',
    'Thinking, token limits, compaction, prompt caching, skills, tool consent, large MCP catalogues, subagents, steering, learning, egress and the event reference.',
  ],
  [
    'packages/agent-web/docs/providers.md',
    'browser/providers',
    'Providers',
    'Every model provider the browser agent supports, which ones allow direct calls from a page, and when to use a proxy.',
  ],
  [
    'packages/agent-web/docs/security.md',
    'browser/security',
    'Security',
    'The threat model of the browser key vault, of the web_fetch egress tool and of the learning notebook: what is protected and what is not.',
  ],
  [
    'packages/agent-web/docs/design.md',
    'browser/design',
    'Design',
    'The architecture of the browser agent and the reasoning behind each decision.',
  ],
  [
    'packages/agent-web-react/README.md',
    'react/index',
    'React bindings',
    'The useAgent hook, a context provider and a drop-in chat for the browser agent.',
  ],
  [
    'packages/agent-web-react/docs/chat.md',
    'react/chat',
    'Chat components',
    'The AgentChat panel and its parts: transcript, composer, steering, the notebook, attachments, saved chats, the workspace and every label.',
  ],
  [
    'packages/agent-web-react/docs/pipeline.md',
    'react/pipeline',
    'Pipeline editor',
    'A canvas editor for graphs of agents: the PipelineEditor component, the usePipeline hook and its pure reducer, the canvas, the editing helpers and every label.',
  ],
  [
    'packages/agent-web-ui/README.md',
    'ui/index',
    'Framework-free UI logic',
    'The part of the React bindings that needs no React: the headless reducer from agent events to UI state, every UI string, the pure helpers, voice, saved chats, the sandboxed frame and MCP Apps security cores, the sandbox page for a server and the stylesheets - for any front end.',
  ],
  [
    'packages/agent-web-angular/README.md',
    'angular/index',
    'Angular bindings',
    'injectAgent for Angular: the in-browser agent’s chat state as signals plus its methods - run, stop, steer, consent, questions - tied to the component’s life. Headless, zone-less friendly, safe for server rendering.',
  ],
  [
    'packages/agent-web-element/README.md',
    'element/index',
    'Web component',
    'The chat as a standard web component: one <dd-agent-chat> tag for a page on Vue, Angular, Svelte, Solid, Astro or plain HTML - properties, attributes, slots, events, styles and what is inside.',
  ],
  [
    'packages/agent-web-vue/README.md',
    'vue/index',
    'Vue 3 bindings',
    'useAgent for Vue 3: the in-browser agent as reactive state - the transcript, status, consent requests and questions - with run, stop, approve and deny, its lifecycle tied to the component; provideAgent / injectAgent, Markdown and the 33 languages.',
  ],
  [
    'packages/agent-web-svelte/README.md',
    'svelte/index',
    'Svelte bindings',
    'The browser agent as a Svelte store for Svelte 4 and 5: createAgent, $agent, the derived stores, the methods, the lifecycle and server rendering - headless, on the shared controller.',
  ],
  [
    'examples/README.md',
    'deploy/index',
    'Deploy the Node agent',
    'Which deployment of the Node agent to pick: one process, or a swarm on self-hosted Temporal and Postgres, on Cloudflare Durable Objects and Workflows, on Google Cloud Firestore, Cloud Tasks and Cloud Run, or on AWS DynamoDB, SQS and Lambda, the HTTP API the four swarms share, and a public support chat built on one.',
  ],
  [
    'examples/swarm/README.md',
    'deploy/temporal',
    'Swarm on Temporal + Postgres',
    'A reference deployment of the Node agent as a horizontally scaled swarm on self-hosted Temporal and Postgres: the architecture, the HTTP API, parking, Docker Compose, the Helm chart and every variable.',
  ],
  [
    'examples/swarm-cloudflare/README.md',
    'deploy/cloudflare',
    'Swarm on Cloudflare',
    'The same swarm on Cloudflare: a Durable Object per session and a Workflow instance per turn, with the same HTTP API, its limits, its configuration and how to deploy it.',
  ],
  [
    'examples/swarm-gcp/README.md',
    'deploy/gcp',
    'Swarm on Google Cloud',
    'The same swarm on Google Cloud: Firestore for a session, a Cloud Task per attempt of a turn, Cloud Run or Firebase Functions to run it, with the same HTTP API, its limits, its configuration, Terraform to deploy it and what was only tested on emulators.',
  ],
  [
    'examples/swarm-aws/README.md',
    'deploy/aws',
    'Swarm on AWS',
    'The same swarm on AWS: DynamoDB for a session, an SQS message per attempt of a turn, Lambda or ECS Fargate to run it, with the same HTTP API, the limits of DynamoDB, SQS and Lambda, its configuration, Terraform to deploy it and what was only tested on stand-ins.',
  ],
  [
    'examples/pipelines/README.md',
    'deploy/pipelines',
    'Pipelines executor',
    'Pipelines drawn in Pipeline Studio and executed by a server of your own: the definition format, versions, runs with live node states, retry of a failed node and cancel, on Cloudflare Durable Objects and Workflows - its HTTP API, its configuration and how to deploy it.',
  ],
  [
    'examples/support-cloudflare/README.md',
    'deploy/support',
    'Support chat on Cloudflare',
    'A public support chat built on the Cloudflare swarm without forking it: an agent of its own with three skills and one tool, the swarm gateway’s visitor auth, Turnstile, a classifier, exact budgets, the guards of a public endpoint, the site’s widget and the owner’s deploy steps.',
  ],
].map(([source, route, title, description]) => ({ source, route, title, description }))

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

/** README/docs Markdown -> a Starlight page body. */
export const transform = (markdown, source) => {
  const lines = markdown.split('\n')
  const body = []
  let inFence = false
  let droppedTitle = false
  for (const line of lines) {
    if (/^(```|~~~)/.test(line)) inFence = !inFence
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
        : part.replace(
            /(!?\[[^\]]*\]\()([^)\s]+)(\s+"[^"]*")?\)/g,
            (_m, open, target, title = '') =>
              `${open}${rewriteLink(target, source, open.startsWith('!'))}${title})`,
          ),
    )
    .join('')
  return text.replace(/^\n+/, '')
}

const frontmatter = (p) =>
  `---\ntitle: ${JSON.stringify(p.title)}\ndescription: ${JSON.stringify(p.description)}\neditUrl: ${JSON.stringify(`${GITHUB}/edit/main/${p.source}`)}\n---\n\n`

const main = () => {
  // Only the generated sections: docs/index.md (the overview) is written by hand and lives here too.
  for (const section of new Set(PAGES.map((p) => p.route.split('/')[0]))) {
    rmSync(join(out, section), { recursive: true, force: true })
  }
  for (const page of PAGES) {
    const file = join(out, `${page.route}.md`)
    mkdirSync(dirname(file), { recursive: true })
    const source = readFileSync(join(repo, page.source), 'utf8')
    writeFileSync(file, frontmatter(page) + transform(source, page.source))
  }
  console.log(`synced ${PAGES.length} documentation pages into ${relative(repo, out)}`)
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) main()
