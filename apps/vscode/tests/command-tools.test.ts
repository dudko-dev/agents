// `run_command` / `run_tests` (`src/tools/command-tools.ts`) on a real folder, the process run by
// `runProcess` - each guard with a mutation check: the folder through the reading guard, the card
// shows the exact line, a call runs only the plan held for it and only if it is still that plan,
// the output under its note and capped, failure places inside the workspace only.
import assert from 'node:assert/strict'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { approvalSummaryOf } from '@dudko.dev/agent'
import {
  COMMAND_NOTE,
  createCommandStore,
  createCommandTools,
  describeCommand,
  failureLocations,
  planCommand,
  type CommandHost,
  type CommandPlan,
  type CommandSettings,
} from '../src/tools/command-tools.ts'
import { runProcess, shellOf } from '../src/tools/process.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'

const POSIX = process.platform === 'win32' ? 'POSIX shells only' : false

const project = async () => {
  const base = await tempDir()
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await mkdir(path.join(root, 'secrets.key'), { recursive: true })
  await writeFile(path.join(root, 'src', 'a.test.ts'), 'one\ntwo\nthree\n')
  await writeFile(path.join(root, '.env'), 'SECRET=1\n')
  await writeFile(path.join(base, 'outside.ts'), 'x\n')
  await symlink(base, path.join(root, 'up'))
  return { base, root, host: fsHost([{ name: 'project', path: root }]) }
}

const settingsOf = (over: Partial<CommandSettings> = {}) => {
  const s: CommandSettings = { shell: shellOf(''), timeoutSeconds: 30, allowed: [], ...over }
  return () => s
}

/** A command host that runs the process, and records what it was asked. */
const runner = () => {
  const ran: CommandPlan[] = []
  const host: CommandHost = {
    run: async (plan, signal) => {
      ran.push(plan)
      return runProcess({
        shell: plan.shell,
        commandLine: plan.commandLine,
        cwd: plan.cwd,
        timeoutMs: plan.timeoutMs,
        ...(signal ? { signal } : {}),
      })
    },
  }
  return { host, ran }
}

test('guard: the folder a command runs in goes through the reading guard', async () => {
  const { root, host } = await project()
  const o = { host, settings: settingsOf(), commandDeny: () => [] }
  const plan = await planCommand(o, 'run_command', { command: 'ls', cwd: 'src' })
  assert.equal(plan.cwd, path.join(root, 'src'))
  assert.equal(plan.cwdDisplay, 'src')
  assert.equal((await planCommand(o, 'run_command', { command: 'ls' })).cwd, root)
  for (const [cwd, why] of [
    ['..', /\.\./],
    ['/tmp', /absolute|workspace/],
    ['up', /outside/],
    ['secrets.key', /deny list/],
    ['src/a.test.ts', /folder/],
    ['missing', /does not exist/],
  ] as const) {
    await assert.rejects(planCommand(o, 'run_command', { command: 'ls', cwd }), why, cwd)
  }
})

test('guard: the deny rules and the line checks are applied when planned', async () => {
  const { host } = await project()
  const o = { host, settings: settingsOf(), commandDeny: () => ['rm:*'] }
  await assert.rejects(planCommand(o, 'run_command', { command: 'ls && rm -rf src' }), /deny rule/)
  await assert.rejects(planCommand(o, 'run_command', { command: 'git push' }), /git_push/)
  await assert.rejects(planCommand(o, 'run_command', { command: 'ls\nrm x' }), /one plain line/)
  await assert.rejects(
    planCommand(o, 'run_command', { command: 'ls', timeoutSeconds: 99_999 }),
    /invalid|Too big|less than/i,
  )
})

test('guard: the card shows the exact line, the folder, the shell, the timeout; a deny-list name warned', async () => {
  const { host } = await project()
  const o = { host, settings: settingsOf(), commandDeny: () => [] }
  const line = `grep -rn "TODO" src | head -5 && echo $HOME`
  const card = describeCommand(await planCommand(o, 'run_command', { command: line, cwd: 'src' }))
  assert.ok(card.split('\n').includes(line), card)
  assert.match(card, /^In: src$/m)
  assert.match(card, /Through: \/bin\/sh -c/)
  assert.match(card, /Stopped after 30 s/)
  // The environment the extension adds, said; what it leaves running is stopped.
  assert.match(
    card,
    /^Environment: yours, with NO_COLOR=1 FORCE_COLOR=0 TERM=dumb PAGER=cat GIT_PAGER=cat GIT_TERMINAL_PROMPT=0 and without VS Code's own variables\.$/m,
  )
  assert.match(card, /anything it leaves running is stopped when it ends/)
  assert.doesNotMatch(card, /Warning/)
  const warned = describeCommand(await planCommand(o, 'run_command', { command: 'cat .env' }))
  assert.match(warned, /Warning: it names \.env - on your deny list/)
  // The summary on the tool says the same; a refused one says it will not run.
  const tools = createCommandTools({ ...o, commands: runner().host, store: createCommandStore() })
  const summary = approvalSummaryOf(tools.run_command)!
  assert.equal(await summary({ command: line, cwd: 'src' }), card)
  assert.match((await summary({ command: 'git push' })) ?? '', /^Refused - it will not run/)
})

test('guard: a call runs only the plan held for it - none held, nothing runs', async () => {
  const { host } = await project()
  const r = runner()
  const store = createCommandStore()
  const tools = createCommandTools({
    host,
    settings: settingsOf(),
    commandDeny: () => [],
    commands: r.host,
    store,
  })
  const out = await tools.run_command!.execute!({ command: 'echo hi' }, {
    toolCallId: 'c1',
    messages: [],
  } as never)
  assert.match(JSON.stringify(out), /not shown to the person: nothing was run/)
  assert.equal(r.ran.length, 0)
})

test('guard: a call runs only if it is still what the person was shown', async () => {
  const { host } = await project()
  const r = runner()
  const store = createCommandStore()
  let shell = shellOf('')
  const settings = () => ({ shell, timeoutSeconds: 30, allowed: [] })
  const o = { host, settings, commandDeny: () => [] as string[] }
  const tools = createCommandTools({ ...o, commands: r.host, store })
  const opts = (id: string) => ({ toolCallId: id, messages: [] }) as never
  // Another line than the one shown.
  store.hold('c1', await planCommand(o, 'run_command', { command: 'echo shown' }))
  assert.match(
    JSON.stringify(await tools.run_command!.execute!({ command: 'echo other' }, opts('c1'))),
    /not what the person was shown/,
  )
  // The shell changed after the card.
  store.hold('c2', await planCommand(o, 'run_command', { command: 'echo x' }))
  shell = shellOf('/bin/bash')
  assert.match(
    JSON.stringify(await tools.run_command!.execute!({ command: 'echo x' }, opts('c2'))),
    /not what the person was shown/,
  )
  // A plan is taken once: the same call id does not run twice.
  shell = shellOf('')
  store.hold('c3', await planCommand(o, 'run_command', { command: 'echo x' }))
  await tools.run_command!.execute!({ command: 'echo x' }, opts('c3'))
  assert.match(
    JSON.stringify(await tools.run_command!.execute!({ command: 'echo x' }, opts('c3'))),
    /not shown/,
  )
  assert.equal(r.ran.length, 1)
})

test(
  'a command that was shown runs: its output under the data note, its exit code',
  { skip: POSIX },
  async () => {
    const { host } = await project()
    const r = runner()
    const store = createCommandStore()
    const o = { host, settings: settingsOf(), commandDeny: () => [] as string[] }
    const tools = createCommandTools({ ...o, commands: r.host, store })
    store.hold('c1', await planCommand(o, 'run_command', { command: 'ls; exit 2', cwd: 'src' }))
    const out = (await tools.run_command!.execute!({ command: 'ls; exit 2', cwd: 'src' }, {
      toolCallId: 'c1',
      messages: [],
    } as never)) as Record<string, unknown>
    assert.equal(out.note, COMMAND_NOTE)
    assert.equal(out.exitCode, 2)
    assert.equal(out.cwd, 'src')
    assert.match(String(out.output), /a\.test\.ts/)
  },
)

test(
  'run_tests: passed or not, and the failures’ places - inside the workspace, never denied',
  { skip: POSIX },
  async () => {
    const { base, root, host } = await project()
    const output = [
      'FAIL src/a.test.ts:2:5 expected one',
      `  at ${path.join(root, 'src', 'a.test.ts')}:3`,
      `  at ${path.join(base, 'outside.ts')}:1`,
      '  at .env:1',
      '  at up/outside.ts:1',
      '  at node_modules/x/missing.js:10',
      'src/a.test.ts:2 again',
    ].join('\n')
    assert.deepEqual(await failureLocations(host, host.folders()[0]!, root, output), [
      { path: 'src/a.test.ts', line: 2 },
      { path: 'src/a.test.ts', line: 3 },
    ])
    const r = runner()
    const store = createCommandStore()
    const o = { host, settings: settingsOf(), commandDeny: () => [] as string[] }
    const tools = createCommandTools({ ...o, commands: r.host, store })
    const line = "echo 'FAIL src/a.test.ts:2:1'; echo 'Tests  1 failed | 4 passed (5)'; exit 1"
    store.hold('t1', await planCommand(o, 'run_tests', { command: line }))
    const out = (await tools.run_tests!.execute!({ command: line }, {
      toolCallId: 't1',
      messages: [],
    } as never)) as Record<string, unknown>
    assert.equal(out.passed, false)
    assert.deepEqual(out.failures, [{ path: 'src/a.test.ts', line: 2 }])
    // The counts the runner printed (the chat shows them under the answer).
    assert.deepEqual(out.counts, { passed: 4, failed: 1 })
    // A plan for run_command is not a plan for run_tests.
    store.hold('t2', await planCommand(o, 'run_command', { command: 'true' }))
    assert.match(
      JSON.stringify(
        await tools.run_tests!.execute!({ command: 'true' }, {
          toolCallId: 't2',
          messages: [],
        } as never),
      ),
      /not what the person was shown/,
    )
  },
)
