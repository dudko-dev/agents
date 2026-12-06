// Commands through the whole chain - the chat, the bridge, the gateway's `answers`, the core's
// gate, the runner's approval handler, the tool, a real process. Each guard with a mutation check
// (MAINTAINERS.md's "Guards"): every command asked on a card with its exact line, nothing run while it
// waits, a rejected one never run, a deny rule refused without asking, no allow rule from any file
// lets one run unasked, only the person's own EXACT list does (and a project's ask still asks),
// not mounted untrusted or read-only, Stop ends the process tree.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import {
  agentConfig,
  type AgentRunnerOptions,
  type ProjectConventions,
} from '../src/agent-runner.ts'
import type { CommandHost, CommandPlan, CommandSettings } from '../src/tools/command-tools.ts'
import { runProcess, shellOf } from '../src/tools/process.ts'
import { chain, pending, script, settings, toolOutputs, until } from './helpers/chain.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import { scriptedModel } from './helpers/scripted-model.ts'

const POSIX = process.platform === 'win32' ? 'POSIX shells only' : false

const project = async () => {
  const base = await tempDir()
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const a = 1\n')
  return { root, host: fsHost([{ name: 'project', path: root }]) }
}

const terminal = () => {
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

const commandSettings =
  (allowed: string[] = []) =>
  (): CommandSettings => ({ shell: shellOf(''), timeoutSeconds: 30, allowed })

const conventions = (
  perms: Partial<ProjectConventions['permissions']> = {},
): ProjectConventions => ({
  instructions: '',
  facts: '',
  skills: [],
  permissions: {
    rules: {},
    readDeny: [],
    writeDeny: [],
    commandDeny: [],
    commandAsk: [],
    ignored: [],
    ...perms,
  },
  switches: { claudeMd: true, agentsMd: true, copilot: true, cursor: true, gemini: true },
})

const base = (
  host: AgentRunnerOptions['host'],
  model: NonNullable<ReturnType<NonNullable<AgentRunnerOptions['modelOverride']>>>,
  commands: CommandHost,
  over: Partial<AgentRunnerOptions> = {},
): AgentRunnerOptions => ({
  settings,
  key: async () => undefined,
  host,
  modelOverride: () => model,
  trusted: () => true,
  approvalMode: () => 'ask-writes',
  commands,
  commandSettings: commandSettings(),
  ...over,
})

test(
  'a command is asked on a card with its exact line; nothing runs until it is allowed',
  { skip: POSIX },
  async () => {
    const { root, host } = await project()
    const t = terminal()
    const line = 'echo made > made.txt && echo "$((1+1))"'
    const { model, calls } = scriptedModel(
      script([{ name: 'run_command', input: { command: line } }], ['run_command']),
    )
    const { chat, close } = chain(base(host, model, t.host))
    const run = chat.run('Run it')
    await until(() => pending(chat).length === 1, 'the card')
    const card = pending(chat)[0]!
    // The exact line, on a line of its own; where and through what.
    assert.ok((card.summary ?? '').split('\n').includes(line), card.summary)
    assert.match(card.summary ?? '', /Through: \/bin\/sh -c/)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(t.ran.length, 0, 'nothing runs while the person decides')
    await assert.rejects(readFile(path.join(root, 'made.txt')))
    chat.approve(card.id)
    await run
    assert.equal(t.ran.length, 1)
    assert.equal(await readFile(path.join(root, 'made.txt'), 'utf8'), 'made\n')
    const out = toolOutputs(calls, 'run_command')[0]!.output as Record<string, unknown>
    assert.equal(out.exitCode, 0)
    assert.match(String(out.output), /^2$/m)
    await close()
  },
)

test('guard: a rejected command never runs', async () => {
  const { host } = await project()
  const t = terminal()
  const { model, calls } = scriptedModel(
    script([{ name: 'run_command', input: { command: 'touch x' } }], ['run_command']),
  )
  const { chat, close } = chain(base(host, model, t.host))
  const run = chat.run('Run it')
  await until(() => pending(chat).length === 1, 'the card')
  chat.deny(pending(chat)[0]!.id, 'not now')
  await run
  assert.equal(t.ran.length, 0)
  assert.match(JSON.stringify(toolOutputs(calls, 'run_command')), /denied|not now/i)
  await close()
})

test("guard: a deny rule's command, a push, a hidden character - refused without asking, never run", async () => {
  const { host } = await project()
  const t = terminal()
  const { model, calls } = scriptedModel(
    script(
      [
        { name: 'run_command', input: { command: "npm test && bash -c 'rm -rf src'" } },
        { name: 'run_command', input: { command: 'git -C . push --force' } },
        { name: 'run_tests', input: { command: 'npm test‮' } },
      ],
      ['run_command', 'run_tests'],
    ),
  )
  const { chat, close } = chain(
    base(host, model, t.host, {
      conventions: async () => conventions({ commandDeny: ['rm:*'] }),
    }),
  )
  // Nobody answers: each is refused by the handler before it waits.
  await chat.run('Clean up')
  assert.equal(t.ran.length, 0)
  const outs = JSON.stringify([
    ...toolOutputs(calls, 'run_command'),
    ...toolOutputs(calls, 'run_tests'),
  ])
  assert.match(outs, /deny rule/)
  assert.match(outs, /git_push/)
  assert.match(outs, /one plain line/)
  await close()
})

test('guard: an allow rule from a settings file never lets a command run unasked', async () => {
  const { host } = await project()
  const t = terminal()
  const { model } = scriptedModel(
    script([{ name: 'run_command', input: { command: 'true' } }], ['run_command']),
  )
  const { chat, close } = chain(
    base(host, model, t.host, {
      conventions: async () =>
        conventions({ rules: { run_command: 'allow' as never, run_tests: 'allow' as never } }),
    }),
  )
  const run = chat.run('Run it')
  await until(() => pending(chat).length === 1, 'the card')
  assert.equal(t.ran.length, 0)
  chat.deny(pending(chat)[0]!.id)
  await run
  // And the config passes the forced ask on, never the allow.
  const config = agentConfig(
    { executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never },
    2,
    {
      host,
      trusted: true,
      mode: 'ask-writes',
      commands: t.host,
      commandSettings: commandSettings(),
      conventions: conventions({ rules: { run_command: 'allow' as never } }),
    },
  )
  assert.equal(config.toolApproval?.rules?.run_command, 'ask')
  assert.equal(config.toolApproval?.rules?.run_tests, 'ask')
  await close()
})

test(
  "guard: only the person's own exact list runs unasked - and a project's ask still asks",
  { skip: POSIX },
  async () => {
    const { host } = await project()
    const t = terminal()
    const { model } = scriptedModel(
      script(
        [
          { name: 'run_command', input: { command: 'echo listed' } },
          { name: 'run_command', input: { command: 'echo listed && echo more' } },
        ],
        ['run_command'],
      ),
    )
    const { chat, close } = chain(
      base(host, model, t.host, { commandSettings: commandSettings(['echo listed']) }),
    )
    const run = chat.run('Run them')
    // The exact one ran without an answer; the longer one waits on its card.
    await until(() => pending(chat).length === 1, 'the second card')
    assert.deepEqual(
      t.ran.map((p) => p.commandLine),
      ['echo listed'],
    )
    assert.ok((pending(chat)[0]!.summary ?? '').includes('echo listed && echo more'))
    chat.deny(pending(chat)[0]!.id)
    await run
    assert.equal(t.ran.length, 1)
    await close()

    // A project's `Bash(echo:*)` ask: the person's list does not skip it.
    const t2 = terminal()
    const { model: m2 } = scriptedModel(
      script([{ name: 'run_command', input: { command: 'echo listed' } }], ['run_command']),
    )
    const c2 = chain(
      base(host, m2, t2.host, {
        commandSettings: commandSettings(['echo listed']),
        conventions: async () => conventions({ commandAsk: ['echo:*'] }),
      }),
    )
    const run2 = c2.chat.run('Run it')
    await until(() => pending(c2.chat).length === 1, 'the card')
    assert.equal(t2.ran.length, 0)
    c2.chat.approve(pending(c2.chat)[0]!.id)
    await run2
    assert.equal(t2.ran.length, 1)
    await c2.close()
  },
)

test('guard: no command tool untrusted, in read-only, or without a terminal', async () => {
  const { host } = await project()
  const t = terminal()
  const names = (o: Partial<Parameters<typeof agentConfig>[2]>) =>
    Object.keys(
      agentConfig({ executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never }, 2, {
        host,
        commands: t.host,
        commandSettings: commandSettings(),
        ...o,
      }).tools!,
    )
  assert.ok(names({ trusted: true, mode: 'ask-writes' }).includes('run_command'))
  assert.ok(names({ trusted: true, mode: 'ask-writes' }).includes('run_tests'))
  for (const o of [
    { trusted: false, mode: 'ask-writes' as const },
    { trusted: true, mode: 'read-only' as const },
  ]) {
    const n = names(o)
    assert.ok(!n.includes('run_command') && !n.includes('run_tests'), JSON.stringify(o))
  }
  const noTerminal = Object.keys(
    agentConfig({ executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never }, 2, {
      host,
      trusted: true,
      mode: 'ask-writes',
    }).tools!,
  )
  assert.ok(!noTerminal.includes('run_command'))
})

test(
  'guard: Stop in the chat ends the running command and everything it started',
  { skip: POSIX },
  async () => {
    const { host } = await project()
    let child: number | undefined
    let result: Awaited<ReturnType<typeof runProcess>> | undefined
    const commands: CommandHost = {
      run: async (plan, signal) => {
        result = await runProcess({
          shell: plan.shell,
          commandLine: plan.commandLine,
          cwd: plan.cwd,
          timeoutMs: plan.timeoutMs,
          ...(signal ? { signal } : {}),
          onData: (d) => {
            const m = /child (\d+)/.exec(d)
            if (m) child = Number(m[1])
          },
        })
        return result
      },
    }
    const { model } = scriptedModel(
      script(
        [{ name: 'run_command', input: { command: 'sleep 60 & echo "child $!"; sleep 60' } }],
        ['run_command'],
      ),
    )
    const { chat, close } = chain(base(host, model, commands))
    const run = chat.run('Run the long one')
    await until(() => pending(chat).length === 1, 'the card')
    chat.approve(pending(chat)[0]!.id)
    await until(() => child !== undefined, 'the command to start', 10_000)
    chat.stop()
    await run.catch(() => {})
    await until(() => result !== undefined, 'the command to end', 10_000)
    assert.equal(result!.stopped, true)
    const alive = () => {
      try {
        process.kill(child!, 0)
        return true
      } catch {
        return false
      }
    }
    await until(() => !alive(), 'the background child to end', 10_000)
    await close()
  },
)
