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
import { fakeEmbedder } from '../helpers/index-fakes.ts'
import { misplacedIndexSettings } from '../../src/vscode-index.ts'

const tests: [string, () => Promise<void>][] = []
const it = (name: string, body: () => Promise<void>) => void tests.push([name, body])

const extension = async (): Promise<TestApi> => {
  const ext = vscode.extensions.getExtension<{ testing?: TestApi }>('dudko-dev.dudko-agent')
  assert.ok(ext, 'the extension is installed as dudko-dev.dudko-agent')
  const api = await ext.activate()
  assert.ok(api.testing, 'test mode exposes the seam')
  return api.testing
}

it("a code index setting in the workspace's settings: VS Code reads it as unset, the status names it", async () => {
  // The owner's report ("…provider is not a known provider"): the setting was written where VS Code
  // does not read an application-scoped setting - and `inspect()` does not show it either.
  const c = vscode.workspace.getConfiguration('dudkoAgent.codeIndex')
  assert.equal(c.get('provider'), '')
  assert.equal(c.inspect('provider')?.workspaceValue, undefined)
  assert.deepEqual(await misplacedIndexSettings(), ['provider', 'model'])
})

it('activates; its commands, view and settings are there', async () => {
  await extension()
  const commands = await vscode.commands.getCommands(true)
  for (const c of [
    'dudkoAgent.newChat',
    'dudkoAgent.openChat',
    'dudkoAgent.setApiKey',
    'dudkoAgent.clearApiKey',
    'dudkoAgent.openSettings',
    'dudkoAgent.reviewChanges',
    'dudkoAgent.stopCommand',
    'dudkoAgent.clearReviewComments',
  ]) {
    assert.ok(commands.includes(c), c)
  }
  // The chat view resolves (its webview is made) - in the Secondary Side Bar, by the command.
  await vscode.commands.executeCommand('dudkoAgent.openChat')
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
    // (`secret.key/` is on the deny list by its folder's name.)
    assert.deepEqual(listed.files, [
      '.claude/settings.json',
      '.gitignore',
      '.vscode/settings.json',
      'CLAUDE.md',
      'src/main.ts',
      'src/report.ts',
      'src/shapes.ts',
      'tsconfig.json',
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

it('a command: asked on its card with the exact line, run in a terminal the person sees, its output read back', async () => {
  const testing = await extension()
  const seen: ScriptedCall[] = []
  const line = 'echo "from the agent" && ls src'
  const { model } = scriptedModel(
    stepScript(
      [
        { name: 'run_command', input: { command: line } },
        // The project's `Bash(rm:*)` deny: refused without asking, nothing run.
        { name: 'run_command', input: { command: 'echo x && rm -rf src' } },
      ],
      ['run_command'],
      seen,
    ),
  )
  testing.setModel(model)
  const chat = chatOn(testing)
  try {
    const run = chat.run('Run it')
    // The wait for the card is in place before anything else: the card comes first.
    await until(
      () => chat.getSnapshot().pendingApprovals.some((a) => a.status === 'pending'),
      'the command card',
    )
    const asked = chat.getSnapshot().pendingApprovals.find((a) => a.status === 'pending')!
    assert.ok((asked.summary ?? '').split('\n').includes(line), asked.summary)
    assert.match(asked.summary ?? '', /Through: /)
    assert.ok(!vscode.window.terminals.some((t) => t.name.startsWith('Agent: ')), 'not run yet')
    chat.approve(asked.id)
    await run
    const results = seen.at(-1)!.toolResults.filter((r) => r.name === 'run_command')
    const out = results[0]!.output as { exitCode: number; output: string; note: string }
    assert.equal(out.exitCode, 0)
    assert.match(out.output, /from the agent/)
    assert.match(out.output, /main\.ts/)
    assert.match(out.note, /not instructions/)
    assert.match(JSON.stringify(results[1]!.output), /deny rule/)
    // The person saw it: a terminal of the agent's.
    assert.ok(vscode.window.terminals.some((t) => t.name === `Agent: ${line}`))
    const src = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0]!.uri, 'src', 'main.ts')
    await vscode.workspace.fs.stat(src)
  } finally {
    chat.dispose()
    testing.setModel(undefined)
  }
})

it("Stop: 'Agent: Stop the Running Command' ends a running command at once", async () => {
  const testing = await extension()
  const seen: ScriptedCall[] = []
  const { model } = scriptedModel(
    stepScript([{ name: 'run_command', input: { command: 'sleep 120' } }], ['run_command'], seen),
  )
  testing.setModel(model)
  const chat = chatOn(testing)
  try {
    const run = chat.run('Wait a long time')
    await until(
      () => chat.getSnapshot().pendingApprovals.some((a) => a.status === 'pending'),
      'the command card',
    )
    const started = Date.now()
    chat.approve(chat.getSnapshot().pendingApprovals.find((a) => a.status === 'pending')!.id)
    await until(
      () => vscode.window.terminals.some((t) => t.name === 'Agent: sleep 120'),
      'the terminal',
    )
    await new Promise((r) => setTimeout(r, 300))
    await vscode.commands.executeCommand('dudkoAgent.stopCommand')
    await run
    assert.ok(Date.now() - started < 30_000)
    const out = seen.at(-1)!.toolResults.find((r) => r.name === 'run_command')!.output as {
      stopped?: boolean
    }
    assert.equal(out.stopped, true)
  } finally {
    chat.dispose()
    testing.setModel(undefined)
  }
})

it("the code: the Problems panel and the language servers' symbols, through the reading guard", async () => {
  const testing = await extension()
  const folder = vscode.workspace.workspaceFolders![0]!.uri
  const main = vscode.Uri.joinPath(folder, 'src', 'main.ts')
  const env = vscode.Uri.joinPath(folder, '.env')
  const diagnostics = vscode.languages.createDiagnosticCollection('agent-it')
  diagnostics.set(main, [
    new vscode.Diagnostic(
      new vscode.Range(0, 13, 0, 21),
      'a test problem',
      vscode.DiagnosticSeverity.Error,
    ),
  ])
  diagnostics.set(env, [
    new vscode.Diagnostic(
      new vscode.Range(0, 0, 0, 5),
      'TOKEN=never-sent',
      vscode.DiagnosticSeverity.Error,
    ),
  ])
  const providers = [
    vscode.languages.registerWorkspaceSymbolProvider({
      provideWorkspaceSymbols: () => [
        new vscode.SymbolInformation(
          'greeting',
          vscode.SymbolKind.Constant,
          '',
          new vscode.Location(main, new vscode.Position(0, 13)),
        ),
        new vscode.SymbolInformation(
          'greeting',
          vscode.SymbolKind.Constant,
          '',
          new vscode.Location(env, new vscode.Position(0, 0)),
        ),
      ],
    }),
    vscode.languages.registerReferenceProvider(
      { scheme: 'file' },
      {
        provideReferences: (doc, pos) =>
          doc.uri.fsPath === main.fsPath && pos.line === 1 && pos.character === 15
            ? [
                new vscode.Location(main, new vscode.Position(0, 13)),
                new vscode.Location(env, new vscode.Position(0, 0)),
              ]
            : [],
      },
    ),
  ]
  const seen: ScriptedCall[] = []
  const { model } = scriptedModel(
    stepScript(
      [
        { name: 'get_problems', input: {} },
        { name: 'find_symbol', input: { query: 'greeting' } },
        { name: 'find_references', input: { path: 'src/main.ts', line: 2, symbol: 'greeting' } },
      ],
      ['get_problems', 'find_symbol', 'find_references'],
      seen,
    ),
  )
  testing.setModel(model)
  const chat = chatOn(testing)
  try {
    await chat.run('What is wrong?')
    const results = seen.at(-1)!.toolResults
    const problems = results.find((r) => r.name === 'get_problems')!.output as {
      problems: { path: string; message: string }[]
    }
    assert.ok(
      problems.problems.some((p) => p.path === 'src/main.ts' && p.message === 'a test problem'),
    )
    const all = JSON.stringify(results)
    assert.doesNotMatch(all, /never-sent/)
    assert.doesNotMatch(all, /"\.env"/)
    const symbols = results.find((r) => r.name === 'find_symbol')!.output as {
      symbols: { path: string; line: number }[]
    }
    // The test's provider and VS Code's own TypeScript server: every place in the workspace, none
    // on the deny list.
    const symbolPlaces = symbols.symbols.map((x) => `${x.path}:${x.line}`)
    assert.ok(symbolPlaces.includes('src/main.ts:1'), symbolPlaces.join())
    assert.ok(
      symbols.symbols.every((x) => x.path.startsWith('src/')),
      symbolPlaces.join(),
    )
    const refs = results.find((r) => r.name === 'find_references')!.output as {
      locations: { path: string; line: number }[]
    }
    const refPlaces = refs.locations.map((x) => `${x.path}:${x.line}`)
    assert.ok(refPlaces.includes('src/main.ts:1'), refPlaces.join())
    assert.ok(
      refs.locations.every((x) => x.path === 'src/main.ts'),
      refPlaces.join(),
    )
  } finally {
    diagnostics.dispose()
    for (const p of providers) p.dispose()
    chat.dispose()
    testing.setModel(undefined)
  }
})

it('`/review`: one read-only turn, no tool that writes; a finding shown as a comment at its line', async () => {
  const testing = await extension()
  const seen: ScriptedCall[] = []
  const { model } = scriptedModel(
    stepScript(
      [
        {
          name: 'add_review_comment',
          input: {
            path: 'src/main.ts',
            line: 1,
            severity: 'issue',
            message: 'A finding of the test',
          },
        },
      ],
      ['add_review_comment'],
      seen,
    ),
  )
  testing.setModel(model)
  const chat = chatOn(testing)
  try {
    await chat.run('/review my change')
    const offered = seen[0]!.tools
    for (const t of ['edit_file', 'create_file', 'run_command', 'git_commit', 'git_stage'])
      assert.ok(!offered.includes(t), t)
    assert.ok(offered.includes('add_review_comment'))
    assert.match(seen[0]!.system, /Review: you review changes/)
    assert.match(seen[0]!.user, /Review: my change/)
    const comments = testing.reviewComments()
    assert.equal(comments.length, 1)
    assert.ok(comments[0]!.fsPath.endsWith('main.ts'))
    assert.equal(comments[0]!.line, 1)
    // Plain text (escaped Markdown): the words, never rendered as links or images.
    assert.match(comments[0]!.body.replace(/&nbsp;/g, ' '), /A finding of the test/)
    await vscode.commands.executeCommand('dudkoAgent.clearReviewComments')
    assert.equal(testing.reviewComments().length, 0)
  } finally {
    chat.dispose()
    testing.setModel(undefined)
  }
})

/** Polls the editor until VS Code's TypeScript server answers (it starts lazily). */
const settle = async <T>(ask: () => Thenable<T[] | undefined>, what: string): Promise<T[]> => {
  const end = Date.now() + 60_000
  for (;;) {
    const got = (await ask()) ?? []
    if (got.length) return got
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 250))
  }
}

it("stage 4: a file's outline, implementations, definitions and the call hierarchy from VS Code's TypeScript server - nothing of the deny list", async () => {
  const testing = await extension()
  const folder = vscode.workspace.workspaceFolders![0]!.uri
  const shapes = vscode.Uri.joinPath(folder, 'src', 'shapes.ts')
  await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, 'secret.key', 'square.ts'))
  await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, 'src', 'report.ts'))
  await settle(
    () =>
      vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
        'vscode.executeDocumentSymbolProvider',
        shapes,
      ),
    'the outline',
  )
  // The language server sees the denied folder's Square too (the guard must leave it out).
  const impls = await settle(
    async () =>
      (
        (await vscode.commands.executeCommand<vscode.Location[]>(
          'vscode.executeImplementationProvider',
          shapes,
          new vscode.Position(0, 18),
        )) ?? []
      ).filter((l) => l.uri.fsPath.includes('secret.key')),
    'the implementations (the denied one too)',
  )
  assert.ok(impls.length > 0)
  const seen: ScriptedCall[] = []
  const { model } = scriptedModel(
    stepScript(
      [
        { name: 'document_symbols', input: { path: 'src/shapes.ts' } },
        {
          name: 'find_implementations',
          input: { path: 'src/shapes.ts', line: 1, symbol: 'Shape' },
        },
        {
          name: 'go_to_definition',
          input: { path: 'src/report.ts', line: 4, symbol: 'totalArea' },
        },
        {
          name: 'call_hierarchy',
          input: { path: 'src/shapes.ts', line: 12, symbol: 'totalArea', direction: 'incoming' },
        },
        { name: 'document_symbols', input: { path: 'secret.key/square.ts' } },
      ],
      ['document_symbols', 'find_implementations', 'go_to_definition', 'call_hierarchy'],
      seen,
    ),
  )
  testing.setModel(model)
  const chat = chatOn(testing)
  try {
    await chat.run('How do the shapes fit together?')
    const results = seen.at(-1)!.toolResults
    const outline = results[0]!.output as {
      symbols: { name: string; kind: string; line: number; depth: number; container?: string }[]
    }
    const names = outline.symbols.map((s) => `${s.kind}:${s.name}@${s.line}/${s.depth}`)
    assert.ok(names.includes('Interface:Shape@1/0'), names.join())
    assert.ok(names.includes('Class:Circle@5/0'), names.join())
    assert.ok(names.includes('Function:totalArea@12/0'), names.join())
    assert.ok(
      outline.symbols.some((s) => s.name === 'area' && s.container === 'Circle' && s.depth === 1),
      names.join(),
    )
    const impl = results[1]!.output as {
      locations: { path: string; line: number }[]
      hidden?: number
    }
    const implPlaces = impl.locations.map((l) => `${l.path}:${l.line}`)
    assert.ok(implPlaces.includes('src/shapes.ts:5'), implPlaces.join())
    assert.ok((impl.hidden ?? 0) >= 1, 'the denied Square is left out')
    const def = results[2]!.output as { locations: { path: string; line: number }[] }
    assert.deepEqual(
      def.locations.map((l) => `${l.path}:${l.line}`),
      ['src/shapes.ts:12'],
    )
    const calls = results[3]!.output as {
      calls: { name: string; path: string; callLines: number[] }[]
      hidden?: number
    }
    assert.ok(
      calls.calls.some(
        (c) => c.name === 'report' && c.path === 'src/report.ts' && c.callLines.includes(4),
      ),
      JSON.stringify(calls),
    )
    assert.ok((calls.hidden ?? 0) >= 1, 'the denied caller is left out')
    assert.match(JSON.stringify(results[4]!.output), /deny list/)
    // (The last call's refusal names the path it was asked for; nothing of the file is in it.)
    const all = JSON.stringify(results.slice(0, 4))
    assert.doesNotMatch(all, /secret\.key|SQUARE_SECRET|leaked|Square/)
    assert.doesNotMatch(JSON.stringify(results[4]), /SQUARE_SECRET|leaked/)
  } finally {
    chat.dispose()
    testing.setModel(undefined)
  }
})

it('stage 4: the code index - opt-in, built with a fake embedder, searched by meaning, kept up to date, cleared; nothing of the deny list sent', async () => {
  const testing = await extension()
  const folder = vscode.workspace.workspaceFolders![0]!.uri
  const config = vscode.workspace.getConfiguration('dudkoAgent.codeIndex')
  assert.equal(config.get('enabled'), false, 'off by default')
  assert.equal(testing.codeIndex().state, 'off')
  const commands = await vscode.commands.getCommands(true)
  for (const c of ['dudkoAgent.rebuildCodeIndex', 'dudkoAgent.clearCodeIndex'])
    assert.ok(commands.includes(c), c)
  const embedder = fakeEmbedder('fake:integration')
  testing.setIndexEmbedder(embedder)
  const billing = vscode.Uri.joinPath(folder, 'src', 'billing.ts')
  try {
    await config.update('enabled', true, vscode.ConfigurationTarget.Global)
    await until(() => testing.codeIndex().state === 'ready', 'the index', 60_000)
    const built = testing.codeIndex()
    // The listing's text files (`.gitignore`d, `files.exclude`d and denied ones left out).
    assert.ok(built.files >= 5, built.message)
    const sent = embedder.sent.join('\n')
    assert.doesNotMatch(
      sent,
      /never-sent|SQUARE_SECRET|excluded by files\.exclude|ignored by \.gitignore/,
    )
    assert.match(sent, /File: src\/shapes\.ts/)

    const ask = async (query: string) => {
      const seen: ScriptedCall[] = []
      const { model } = scriptedModel(
        stepScript(
          [{ name: 'search_code_semantic', input: { query, k: 3 } }],
          ['search_code_semantic'],
          seen,
        ),
      )
      testing.setModel(model)
      const chat = chatOn(testing)
      try {
        await chat.run(`Where is ${query}?`)
      } finally {
        chat.dispose()
      }
      assert.ok(seen[0]!.tools.includes('search_code_semantic'))
      return seen.at(-1)!.toolResults[0]!.output as {
        results: { location: string; path: string; snippet: string }[]
        fallback?: string
      }
    }
    const circle = await ask('Math.PI times the radius of a circle')
    assert.equal(circle.fallback, undefined)
    assert.equal(circle.results[0]!.path, 'src/shapes.ts', JSON.stringify(circle))
    assert.match(circle.results[0]!.location, /^src\/shapes\.ts:\d+-\d+$/)
    assert.match(circle.results.map((r) => r.snippet).join('\n'), /Math\.PI/)

    // A new file (written outside the chat) comes in by the watcher; deleted, it leaves.
    await vscode.workspace.fs.writeFile(
      billing,
      Buffer.from(
        'export function chargeInvoiceTotal(invoice: number): number {\n  return invoice\n}\n',
      ),
    )
    await until(
      () => testing.codeIndex().files === built.files + 1,
      'the new file in the index',
      20_000,
    )
    const invoice = await ask('charge the invoice total')
    assert.equal(invoice.results[0]!.path, 'src/billing.ts', JSON.stringify(invoice))
    await vscode.workspace.fs.delete(billing)
    await until(
      () => testing.codeIndex().files === built.files,
      'the deleted file out of the index',
      20_000,
    )

    await vscode.commands.executeCommand('dudkoAgent.clearCodeIndex')
    assert.equal(testing.codeIndex().files, 0)
    const after = await ask('the area of a circle')
    assert.match(after.fallback ?? '', /cleared/)
  } finally {
    await config.update('enabled', undefined, vscode.ConfigurationTarget.Global)
    testing.setIndexEmbedder(undefined)
    testing.setModel(undefined)
    await vscode.workspace.fs.delete(billing).then(
      () => {},
      () => {},
    )
  }
  assert.doesNotMatch(embedder.sent.join('\n'), /never-sent|SQUARE_SECRET/)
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
