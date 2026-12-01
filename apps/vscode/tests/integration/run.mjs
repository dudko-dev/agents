// Runs the integration suite (`dist-test/suite.cjs`, built by `node scripts/build.mjs --tests`)
// inside a real VS Code, downloaded once by `@vscode/test-electron` into `.vscode-test/`, over a
// fresh test workspace. Headless on Linux needs a display: `xvfb-run -a pnpm --filter agent-vscode
// test:integration` (CI does that). VS Code's version: `VSCODE_VERSION` (default `stable`).
import { runTests } from '@vscode/test-electron'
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
  JSON.stringify({ 'files.exclude': { 'hidden/**': true } }, null, 2),
)

const userData = await mkdtemp(path.join(os.tmpdir(), 'vscode-agent-user-'))

try {
  await runTests({
    version: process.env.VSCODE_VERSION || 'stable',
    extensionDevelopmentPath: root,
    extensionTestsPath: path.join(root, 'dist-test', 'suite.cjs'),
    launchArgs: [
      workspace,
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
