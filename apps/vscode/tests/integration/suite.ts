// The integration suite, run INSIDE VS Code by `@vscode/test-electron` (`run.mjs`): the built
// extension activated in a real window over a test workspace. The model is scripted (the
// extension's test-mode seam, `activate().testing.setModel` - only in `ExtensionMode.Test`), so
// no key and no network; everything else is the shipped code: the commands and the view, VS
// Code's own ripgrep with the workspace's `files.exclude`, the editor opening a file at a line, the
// local gateway driven by the same controller the chat runs.
import assert from 'node:assert/strict'
import * as vscode from 'vscode'
import { createRemoteAgentController } from '@dudko.dev/agent-web-ui/controller'
import type { TestApi } from '../../src/extension.ts'
import { BRIDGE_BASE_URL } from '../../src/protocol.ts'
import { planJson, scriptedModel, type ScriptedCall } from '../helpers/scripted-model.ts'

const tests: [string, () => Promise<void>][] = []
const it = (name: string, body: () => Promise<void>) => void tests.push([name, body])

const extension = async (): Promise<TestApi> => {
  const ext = vscode.extensions.getExtension<{ testing?: TestApi }>('dudko-dev.agent')
  assert.ok(ext, 'the extension is installed as dudko-dev.agent')
  const api = await ext.activate()
  assert.ok(api.testing, 'test mode exposes the seam')
  return api.testing
}

it('activates; its commands, view and settings are there', async () => {
  await extension()
  const commands = await vscode.commands.getCommands(true)
  for (const c of [
    'dudkoAgent.newChat',
    'dudkoAgent.setApiKey',
    'dudkoAgent.clearApiKey',
    'dudkoAgent.openSettings',
  ]) {
    assert.ok(commands.includes(c), c)
  }
  // The chat view resolves (its webview is made).
  await vscode.commands.executeCommand('dudkoAgent.chat.focus')
  const deny = vscode.workspace.getConfiguration('dudkoAgent').get<string[]>('files.deny')
  assert.deepEqual(deny, ['.env*', '*.pem', '*.key', 'id_*'])
})

it('a turn on a scripted model lists, reads and opens a file of the workspace', async () => {
  const testing = await extension()
  const executorSteps: ScriptedCall[] = []
  const { model, calls } = scriptedModel((call) => {
    if (call.stage === 'planner') {
      return {
        text: planJson([
          {
            id: 's1',
            description: 'Find and read main.ts',
            tools: ['list_files', 'read_file', 'open_file'],
          },
        ]),
      }
    }
    if (call.stage === 'replanner')
      return { text: JSON.stringify({ mode: 'finish', reason: 'done' }) }
    if (call.stage === 'synthesizer') return { text: 'main.ts exports a greeting.' }
    executorSteps.push(call)
    const done = new Set(call.toolResults.map((r) => r.name))
    if (!done.has('list_files')) return { toolCalls: [{ name: 'list_files', input: {} }] }
    if (!done.has('read_file'))
      return { toolCalls: [{ name: 'read_file', input: { path: 'src/main.ts' } }] }
    if (!done.has('open_file'))
      return { toolCalls: [{ name: 'open_file', input: { path: 'src/main.ts', line: 2 } }] }
    return { text: 'Read and opened.' }
  })
  testing.setModel(model)
  const chat = createRemoteAgentController({
    baseUrl: BRIDGE_BASE_URL,
    fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
      testing.handle(new Request(input, init))) as typeof fetch,
  })
  try {
    const result = await chat.run('What does main.ts say?')
    assert.equal(result?.final, 'main.ts exports a greeting.')
    const results = calls.flatMap((c) => c.toolResults)
    const listed = results.find((r) => r.name === 'list_files')!.output as { files: string[] }
    // VS Code's ripgrep: .gitignore'd `build/` and `files.exclude`'d `hidden/` are left out, and
    // so is the deny list's `.env`.
    assert.deepEqual(listed.files, ['.gitignore', '.vscode/settings.json', 'src/main.ts'])
    const read = results.find((r) => r.name === 'read_file')!.output as { content: string }
    assert.match(read.content, /hello from the test workspace/)
    const editor = vscode.window.activeTextEditor
    assert.ok(editor, 'a file is open')
    assert.ok(editor.document.uri.fsPath.endsWith('main.ts'))
    assert.equal(editor.selection.active.line, 1)
  } finally {
    chat.dispose()
    testing.setModel(undefined)
  }
})

it('the read-only mode holds: nothing in the workspace changed', async () => {
  const folder = vscode.workspace.workspaceFolders![0]!.uri
  const env = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder, '.env'))
  assert.equal(Buffer.from(env).toString('utf8'), 'TOKEN=never-sent\n')
})

/** Called by VS Code's test runner. */
export const run = async (): Promise<void> => {
  const failures: string[] = []
  for (const [name, body] of tests) {
    try {
      await body()
      console.log(`  ok - ${name}`)
    } catch (err) {
      console.error(`  FAILED - ${name}\n${err instanceof Error ? err.stack : String(err)}`)
      failures.push(name)
    }
  }
  console.log(`${tests.length - failures.length} passed, ${failures.length} failed`)
  if (failures.length) throw new Error(`${failures.length} integration test(s) failed`)
}
