/**
 * What ci.yml runs, decided in one place (tested: ci-scope.test.mjs). Two levels:
 *
 *  - `light`: an ordinary pull request. What is most likely to catch its mistakes: Checks on one
 *    Node version, for the projects the change affects, and the browser or language suites of the
 *    folders it touches (LIGHT below).
 *  - `full`:  everything that can see the change. A pull request of a `batch/**` branch or with the
 *    label `full-ci`, and the merge queue (`merge_group`): the jobs are picked by the changed files.
 *    A push to main and a run by hand: every job, whatever changed.
 *
 * `plan` (files on stdin, one per line; EVENT, HEAD_REF, LABELS in the environment) prints
 * `key=value` lines for $GITHUB_OUTPUT:
 *  - `level`;
 *  - `jobs`:    the ids of the jobs of ci.yml that run, as JSON ("changes" and "result" always do);
 *  - `checks`:  what "Checks" runs: `all`, `affected` (nx affected), `docs` (the site only);
 *  - `flutter`: the parts of the "Flutter" job, as JSON: `all`, or `package` and / or `app`.
 *
 * `result` (NEEDS: the `needs` context of the "CI result" job, as JSON) fails when a job did not
 * succeed, unless it was skipped on purpose: not in the plan.
 */
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * The light level as the workflows write it, where a job cannot ask this script (a matrix or an
 * `if` of a job that must not wait for another). The test holds every use to these words.
 */
export const FULL_PR =
  "startsWith(github.head_ref, 'batch/') || contains(github.event.pull_request.labels.*.name, 'full-ci')"

export const RUST = 'packages/agent-rust/'

export const NOT_WEB = [
  RUST,
  'packages/agent/',
  'packages/agent-dart/',
  'packages/agent-dart-quickjs/',
  'packages/agent-dart-sqlite/',
  'packages/agent-flutter/',
  'packages/agent-flutter-llamadart/',
  'packages/agent-store-dart/',
  'packages/agent-store-indexeddb-dart/',
  'packages/agent-store-sqlite-dart/',
  'apps/app-flutter/',
]

/** The jobs of ci.yml that run the browser packages' and apps' suites in Chromium. */
const WEB_JOBS = [
  'e2e',
  'e2e-element',
  'e2e-chrome',
  'e2e-studio',
  'e2e-angular',
  'e2e-svelte',
  'e2e-app',
  'e2e-app-switch',
  'e2e-site',
  'store-web',
]

/** Full level, by the changed files: what runs when the group is true (see `scopeOf`). */
export const FULL = {
  code: ['rust', 'e2e-site-widget'],
  others: ['e2e-vscode', 'dart', 'dart-store', 'dart-store-web', 'flutter'],
  web: WEB_JOBS,
  // What the move of the old data depends on, in the other two engines.
  move: ['e2e-move-engines'],
}

const SHARED = ['pnpm-lock.yaml', 'pnpm-workspace.yaml']
const example = (name, ...also) => [
  `examples/${name}/**`,
  'examples/swarm-shared/**',
  ...also,
  'packages/agent/**',
  ...SHARED,
  `.github/workflows/${name}.yml`,
]

/**
 * The workflows ci.yml calls at the full level, each with what it depends on: its own `push` paths
 * (the test compares them). On a pull request they also start by themselves, for their own files.
 */
export const CALLED = {
  swarm: example('swarm'),
  'swarm-aws': example('swarm-aws', 'packages/test-servers/**'),
  'swarm-gcp': example('swarm-gcp', 'packages/test-servers/**'),
  'swarm-cloudflare': example('swarm-cloudflare', 'packages/test-servers/**'),
  pipelines: [
    'examples/pipelines/**',
    'examples/swarm-cloudflare/**',
    'examples/swarm-shared/**',
    'packages/agent/**',
    'packages/agent-web-ui/src/pipeline-format/**',
    'packages/agent-web-ui/src/pipeline-format.ts',
    'packages/agent-web-ui/tests/fixtures/**',
    ...SHARED,
    '.github/workflows/pipelines.yml',
  ],
  'support-cloudflare': [
    'examples/support-cloudflare/**',
    'examples/swarm-cloudflare/**',
    'examples/swarm-shared/**',
    'packages/agent/**',
    'packages/agent-web/**',
    'packages/agent-web-ui/**',
    'packages/agent-web-react/**',
    'packages/agent-web-element/**',
    ...SHARED,
    '.github/workflows/support-cloudflare.yml',
  ],
}

/**
 * Light level: a job runs when a changed file (not Markdown) starts with one of its prefixes.
 * No Firefox or WebKit, no second Node version, and the five shards under the site's headers only
 * for a change of the headers themselves or of what serves them to the suite.
 */
export const LIGHT = {
  e2e: ['packages/agent-web/', 'packages/agent-web-ui/', 'packages/agent-web-react/', 'apps/demo/'],
  'e2e-element': ['packages/agent-web-element/', 'packages/agent-web-vue/'],
  'e2e-angular': ['packages/agent-web-angular/'],
  'e2e-svelte': ['packages/agent-web-svelte/'],
  'e2e-app': ['apps/app/', 'apps/app-sandbox/'],
  'e2e-app-switch': [
    'apps/app/e2e-switch/',
    'apps/app/playwright.switch.config.ts',
    'apps/app/src/switch/',
    'apps/app/src/storage',
    'apps/app/src/main.ts',
    'packages/agent-store-indexeddb/src/',
  ],
  'e2e-site': [
    'apps/site/public/_headers',
    'apps/site/scripts/assemble.mjs',
    'apps/app/e2e/serve-site.mjs',
    'apps/app/playwright.site.config.ts',
  ],
  'e2e-chrome': ['apps/chrome/'],
  'e2e-studio': [
    'apps/studio/',
    'apps/app-sandbox/',
    'examples/pipelines/',
    'packages/agent-web-ui/src/pipeline',
  ],
  'e2e-site-widget': ['apps/site/', 'apps/worker/'],
  'e2e-vscode': ['apps/vscode/'],
  'store-web': ['packages/agent-store-indexeddb/', 'packages/agent-protocol/storage/'],
  dart: ['packages/agent-dart/', 'packages/agent-protocol/conformance/'],
  'dart-store': [
    'packages/agent-store-dart/',
    'packages/agent-store-sqlite-dart/',
    'packages/agent-protocol/storage/',
    'packages/agent-protocol/spec/',
    // One database file in the Node agent's backend and the Dart one.
    'packages/agent/src/store-sqlite',
  ],
  'dart-store-web': ['packages/agent-store-indexeddb-dart/'],
  rust: [RUST, 'packages/agent-protocol/'],
}

const FLUTTER = { package: 'packages/agent-flutter/', app: 'apps/app-flutter/' }

/** What the move of the old data depends on: the new store, what writes the old data, the app's
 * side of the switch, and ci.yml. */
const MOVE = new RegExp(
  '^(packages/agent-store-indexeddb/|apps/app/(e2e-switch/|playwright|vite\\.config\\.ts' +
    '|src/(switch|storage|state|knowledge|memory|voice-clone|models|backup|pwa)/|src/(storage|main)\\.tsx?$)' +
    '|packages/agent-web/src/(storage|files|memory|secrets)/|packages/agent-web-ui/src/chat-history' +
    '|\\.github/workflows/ci\\.yml|pnpm-lock\\.yaml)',
)

const isDoc = (file) => file.endsWith('.md')

/** @param {string[]} files */
export const scopeOf = (files) => {
  const code = files.filter((file) => !isDoc(file))
  // An empty list says nothing about the change: everything runs.
  if (files.length === 0) return { code: true, others: true, web: true, move: true }
  return {
    code: code.length > 0,
    others: code.some((file) => !file.startsWith(RUST)),
    web: code.some((file) => !NOT_WEB.some((dir) => file.startsWith(dir))),
    move: files.some((file) => MOVE.test(file)),
  }
}

export const matches = (pattern, file) =>
  pattern.endsWith('/**') ? file.startsWith(pattern.slice(0, -2)) : file === pattern

export const levelOf = ({ event, headRef = '', labels = [] }) =>
  event === 'pull_request' && !headRef.startsWith('batch/') && !labels.includes('full-ci')
    ? 'light'
    : 'full'

/**
 * @param {{ event: string, headRef?: string, labels?: string[], files?: string[] }} run
 *   `files`: what the pull request or the merge group changes; ignored for other events.
 */
export const planOf = ({ event, headRef, labels, files = [] }) => {
  const level = levelOf({ event, headRef, labels })
  const diffed = event === 'pull_request' || event === 'merge_group'
  const changed = diffed ? files : []
  const code = changed.filter((file) => !isDoc(file))
  const jobs = ['checks']

  if (level === 'full') {
    const scope = scopeOf(changed)
    for (const [group, ids] of Object.entries(FULL)) if (scope[group]) jobs.push(...ids)
    // A push to main starts the called workflows by their own triggers: calling them here would
    // run them twice, and hold the release on them.
    if (event !== 'push') {
      for (const [id, paths] of Object.entries(CALLED)) {
        if (changed.length === 0 || changed.some((f) => paths.some((p) => matches(p, f))))
          jobs.push(id)
      }
    }
    return { level, jobs, checks: 'all', flutter: jobs.includes('flutter') ? ['all'] : [] }
  }

  for (const [id, prefixes] of Object.entries(LIGHT)) {
    if (code.some((file) => prefixes.some((prefix) => file.startsWith(prefix)))) jobs.push(id)
  }
  const flutter = Object.keys(FLUTTER).filter((part) =>
    code.some((file) => file.startsWith(FLUTTER[part])),
  )
  if (flutter.length > 0) jobs.push('flutter')

  // The CI's own files and the root's (the lockfile, nx.json, the workspace): every project.
  const everything = changed.some(
    (file) => file.startsWith('.github/') || (!file.includes('/') && !isDoc(file)),
  )
  const checks =
    changed.length === 0 || everything ? 'all' : code.length === 0 ? 'docs' : 'affected'
  return { level, jobs, checks, flutter }
}

/** The failures of the "CI result" job, from its `needs` context. Empty: the run is green. */
export const verdictOf = (needs) => {
  const changes = needs.changes
  if (changes?.result !== 'success') return [`changes: ${changes?.result ?? 'missing'}`]
  const planned = JSON.parse(changes.outputs.jobs)
  const failures = planned
    .filter((id) => !needs[id])
    .map((id) => `${id}: planned, but "CI result" does not need it`)
  for (const [id, { result }] of Object.entries(needs)) {
    const skippedOnPurpose = result === 'skipped' && !planned.includes(id)
    if (result !== 'success' && !skippedOnPurpose) failures.push(`${id}: ${result}`)
  }
  return failures
}

const readStdin = async () => {
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  return text
}

const main = async (command, env) => {
  if (command === 'plan') {
    const plan = planOf({
      event: env.EVENT,
      headRef: env.HEAD_REF,
      labels: JSON.parse(env.LABELS || '[]') ?? [],
      files: (await readStdin()).split('\n').filter(Boolean),
    })
    for (const [key, value] of Object.entries(plan)) {
      console.log(`${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    }
    return 0
  }
  if (command === 'result') {
    const needs = JSON.parse(env.NEEDS)
    const failures = verdictOf(needs)
    const level = needs.changes?.outputs?.level ?? 'unknown'
    const lines = [
      `Level: **${level}**.`,
      level === 'light'
        ? 'A light run is not the whole suite: merge through a `batch/**` pull request, the label `full-ci` or the merge queue (CONTRIBUTING.md).'
        : '',
      ...failures.map((failure) => `- ${failure}`),
      failures.length === 0 ? 'Every job that had to run succeeded.' : '',
    ].filter(Boolean)
    console.log(lines.join('\n'))
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.join('\n\n')}\n`)
    return failures.length === 0 ? 0 : 1
  }
  console.error('usage: ci-scope.mjs plan < files | ci-scope.mjs result')
  return 2
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv[2], process.env)
}
