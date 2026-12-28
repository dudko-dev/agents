// Runs the integration suite (`dist-test/suite.cjs`, built by `node scripts/build.mjs --tests`)
// inside a real VS Code, downloaded once by `@vscode/test-electron` into `.vscode-test/`, over a
// fresh test workspace. Headless on Linux needs a display: `xvfb-run -a pnpm --filter dudko-agent
// test:integration` (CI does that). VS Code's version: `VSCODE_VERSION` (default `stable`).
import { downloadAndUnzipVSCode, runTests } from '@vscode/test-electron'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const workspace = await mkdtemp(path.join(os.tmpdir(), 'vscode-agent-it-'))
const file = async (rel, text) => {
  await mkdir(path.dirname(path.join(workspace, rel)), { recursive: true })
  await writeFile(path.join(workspace, rel), text)
}
await file(
  'src/main.ts',
  'export const greeting = "hello from the test workspace"\nexport default greeting\n',
)
await file('build/out.js', 'ignored by .gitignore\n')
await file('hidden/secret.ts', 'excluded by files.exclude\n')
await file('.gitignore', 'build/\n')
await file('.env', 'TOKEN=never-sent\n')
await file(
  '.vscode/settings.json',
  JSON.stringify(
    {
      'files.exclude': { 'hidden/**': true },
      // The owner's report: the code index's settings in a WORKSPACE's settings (VS Code ignores
      // them there - they are User settings only); the status names them.
      'dudkoAgent.codeIndex.provider': 'openai-compatible',
      'dudkoAgent.codeIndex.model': 'bge-m3',
    },
    null,
    2,
  ),
)

// Stage 4: a small TypeScript project for the language server's symbols (VS Code's own TypeScript
// extension), and a folder on the deny list (`*.key` matches the folder's name) that implements and
// calls into it - never shown, never indexed.
await file(
  'tsconfig.json',
  JSON.stringify(
    { compilerOptions: { strict: true, target: 'ES2022', module: 'ESNext' } },
    null,
    2,
  ),
)
await file(
  'src/shapes.ts',
  [
    'export interface Shape {',
    '  area(): number',
    '}',
    '',
    'export class Circle implements Shape {',
    '  constructor(private readonly radius: number) {}',
    '  area(): number {',
    '    return Math.PI * this.radius * this.radius',
    '  }',
    '}',
    '',
    'export function totalArea(shapes: Shape[]): number {',
    '  return shapes.reduce((sum, s) => sum + s.area(), 0)',
    '}',
    '',
  ].join('\n'),
)
await file(
  'src/report.ts',
  [
    "import { Circle, totalArea } from './shapes'",
    '',
    'export function report(): string {',
    '  return `total ${totalArea([new Circle(1)])}`',
    '}',
    '',
  ].join('\n'),
)
await file(
  'secret.key/square.ts',
  [
    "import { totalArea, type Shape } from '../src/shapes'",
    '',
    'const SQUARE_SECRET = 4',
    'export class Square implements Shape {',
    '  area(): number {',
    '    return SQUARE_SECRET',
    '  }',
    '}',
    'export const leaked = () => totalArea([new Square()])',
    '',
  ].join('\n'),
)

// Stage 2: the project's conventions (a trusted workspace: `--disable-workspace-trust`), and git.
await file('CLAUDE.md', 'Project rule from CLAUDE.md: name things in English.\n')
await file(
  '.claude/settings.json',
  JSON.stringify(
    {
      // Stage 3: a command the project denies is refused as a command line too.
      permissions: { deny: ['Bash(git push:*)', 'Bash(rm:*)'] },
      // Never run: the suite checks that this file is never made.
      hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'touch HOOK_RAN' }] }] },
      env: { SOME_VAR: '1' },
    },
    null,
    2,
  ),
)
const git = (...args) =>
  execFileSync('git', args, {
    cwd: workspace,
    stdio: 'ignore',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  })
try {
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'first')
} catch (err) {
  console.error(
    'git is needed for the integration suite:',
    err instanceof Error ? err.message : err,
  )
  process.exit(1)
}

// The download is not what is tested: a lost connection is tried again before anything runs.
const download = async () => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await downloadAndUnzipVSCode(process.env.VSCODE_VERSION || 'stable')
    } catch (err) {
      console.error(`Downloading VS Code failed (attempt ${attempt} of 4):`, err)
      if (attempt === 4) process.exit(1)
      await new Promise((done) => setTimeout(done, attempt * 10_000))
    }
  }
}
const vscodeExecutablePath = await download()

const userData = await mkdtemp(path.join(os.tmpdir(), 'vscode-agent-user-'))

try {
  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: root,
    extensionTestsPath: path.join(root, 'dist-test', 'suite.cjs'),
    launchArgs: [
      workspace,
      // Only the built-in extensions run (git among them); no other installed one.
      '--disable-extensions',
      '--disable-workspace-trust',
      '--disable-gpu',
      '--no-sandbox',
      '--skip-welcome',
      '--skip-release-notes',
      `--user-data-dir=${userData}`,
    ],
  })
} catch (err) {
  console.error('The integration tests failed:', err instanceof Error ? err.message : err)
  process.exit(1)
}
