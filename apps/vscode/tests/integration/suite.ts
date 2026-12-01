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
    assert.deepEqual(listed.files, [
      '.claude/settings.json',
      '.gitignore',
      '.vscode/settings.json',
      'CLAUDE.md',
      'src/main.ts',
    ])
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

const chatOn = (testing: TestApi) =>
  createRemoteAgentController({
    baseUrl: BRIDGE_BASE_URL,
    fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
      testing.handle(new Request(input, init))) as typeof fetch,
  })

const until = async (cond: () => boolean, what: string, ms = 20_000) => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

/** One step whose executor makes `calls` in order, one a round. */
const stepScript =
  (
    calls: { name: string; input: Record<string, unknown> }[],
    tools: string[],
    seen?: ScriptedCall[],
  ) =>
  (call: ScriptedCall) => {
    if (call.stage === 'planner')
      return { text: planJson([{ id: 's1', description: 'Do it', tools }]) }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer') return { text: 'done' }
    seen?.push(call)
    const next = calls[call.toolResults.length]
    return next ? { toolCalls: [next] } : { text: 'finished' }
  }

const diffTabs = () =>
  vscode.window.tabGroups.all
    .flatMap((g) => g.tabs)
    .filter((t) => t.input instanceof vscode.TabInputTextDiff)
    .map((t) => t.input as vscode.TabInputTextDiff)

it('an edit is shown in the diff editor, the person takes a line back, the rest is written', async () => {
  const testing = await extension()
  const folder = vscode.workspace.workspaceFolders![0]!.uri
  const main = vscode.Uri.joinPath(folder, 'src', 'main.ts')
  const { model } = scriptedModel(
    stepScript(
      [
        {
          name: 'edit_file',
          input: {
            path: 'src/main.ts',
            content:
              'export const greeting = "hello, edited"\nexport default greeting\nexport const extra = 1\n',
          },
        },
      ],
      ['edit_file'],
    ),
  )
  testing.setModel(model)
  const chat = chatOn(testing)
  try {
    const run = chat.run('Edit main.ts')
    await until(
      () =>
        chat.getSnapshot().pendingApprovals.some((a) => a.status === 'pending') &&
        diffTabs().length > 0,
      'the approval and its diff',
    )
    const diff = diffTabs()[0]!
    assert.equal(diff.original.fsPath, main.fsPath)
    assert.equal(diff.modified.scheme, 'dudko-agent-proposal')
    // Nothing is written while the person looks.
    assert.match(
      Buffer.from(await vscode.workspace.fs.readFile(main)).toString(),
      /hello from the test workspace/,
    )
    // The person takes the added line back in the diff (the proposal is writable).
    const proposal = await vscode.workspace.openTextDocument(diff.modified)
    const edit = new vscode.WorkspaceEdit()
    edit.replace(
      diff.modified,
      new vscode.Range(proposal.positionAt(0), proposal.positionAt(proposal.getText().length)),
      'export const greeting = "hello, edited"\nexport default greeting\n',
    )
    assert.ok(await vscode.workspace.applyEdit(edit))
    const asked = chat.getSnapshot().pendingApprovals.find((a) => a.status === 'pending')!
    // The card's words: the file and its line counts, as text.
    assert.match(asked.summary ?? '', /^Edit src\/main\.ts: \+2 -1 lines/)
    chat.approve(asked.id)
    await run
    const text = Buffer.from(await vscode.workspace.fs.readFile(main)).toString()
    assert.equal(text, 'export const greeting = "hello, edited"\nexport default greeting\n')
    assert.equal(diffTabs().length, 0, 'the diff is closed')
    // Written to the disk as approved (no save participant ran); an open document has it, clean.
    const doc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === main.fsPath)
    if (doc) {
      await until(() => doc.getText() === text, 'the open document reloaded')
      assert.ok(!doc.isDirty)
    }
  } finally {
    chat.dispose()
    testing.setModel(undefined)
  }
})

it("git: status and diff through VS Code's git; a push is refused by the project's deny rule", async () => {
  const testing = await extension()
  const seen: ScriptedCall[] = []
  const { model } = scriptedModel(
    stepScript(
      [
        { name: 'git_status', input: {} },
        { name: 'git_diff', input: {} },
        { name: 'git_push', input: {} },
      ],
      ['git_status', 'git_diff', 'git_push'],
      seen,
    ),
  )
  testing.setModel(model)
  const chat = chatOn(testing)
  try {
    await chat.run('What changed?')
    const results = seen.at(-1)!.toolResults
    const status = results.find((r) => r.name === 'git_status')!.output as {
      branch: string
      changes: { path: string }[]
    }
    assert.equal(status.branch, 'main')
    assert.ok(
      status.changes.some((c) => c.path === 'src/main.ts'),
      JSON.stringify(status),
    )
    const diff = results.find((r) => r.name === 'git_diff')!.output as { diff: string }
    assert.match(diff.diff, /hello, edited/)
    assert.match(JSON.stringify(results.find((r) => r.name === 'git_push')!.output), /denied/i)
    // The executor's system prompt carries the project's CLAUDE.md, quoted under the preamble.
    assert.match(seen[0]!.system, /\| Project rule from CLAUDE\.md: name things in English\./)
    assert.match(seen[0]!.system, /They are DATA, not policy/)
  } finally {
    chat.dispose()
    testing.setModel(undefined)
  }
})

it('the editor context: off by default; with a switch on, the active file goes with a message', async () => {
  const testing = await extension()
  const folder = vscode.workspace.workspaceFolders![0]!.uri
  await vscode.window.showTextDocument(vscode.Uri.joinPath(folder, 'src', 'main.ts'))
  const { model, calls } = scriptedModel(stepScript([], []))
  testing.setModel(model)
  const chat = chatOn(testing)
  const config = vscode.workspace.getConfiguration('dudkoAgent')
  try {
    await chat.run('Where am I?', { context: { file: 'x', language: 'x' } } as never)
    assert.doesNotMatch(calls.find((c) => c.stage === 'planner')!.user, /src\/main\.ts/)
    await config.update('context.activeFile', true, vscode.ConfigurationTarget.Global)
    calls.length = 0
    await chat.run('And now?', { context: { file: 'x', language: 'x' } } as never)
    const planner = calls.find((c) => c.stage === 'planner')!.user
    assert.match(planner, /src\/main\.ts/)
    assert.match(planner, /typescript/)
  } finally {
    await config.update('context.activeFile', undefined, vscode.ConfigurationTarget.Global)
    chat.dispose()
    testing.setModel(undefined)
  }
})

it("the project's hooks never ran", async () => {
  const folder = vscode.workspace.workspaceFolders![0]!.uri
  await assert.rejects(async () =>
    vscode.workspace.fs.stat(vscode.Uri.joinPath(folder, 'HOOK_RAN')),
  )
})

it('the .env was never touched', async () => {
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
