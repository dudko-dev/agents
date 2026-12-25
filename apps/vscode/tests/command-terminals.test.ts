// The terminals of the agent's commands (`createVscodeCommandHost`): kept for the person to read,
// and never at the cost of a command that still runs (closing its terminal stops it).
import assert from 'node:assert/strict'
import test from 'node:test'
import type { CommandPlan } from '../src/tools/command-tools.ts'
import { shellOf } from '../src/tools/process.ts'
import { stubVscode } from './helpers/vscode-stub.ts'

const opened: { name: string; closed: boolean }[] = []
stubVscode({
  EventEmitter: class {
    event = () => ({ dispose: () => {} })
    fire = () => {}
  },
  ThemeIcon: class {},
  window: {
    // As VS Code does: disposing a terminal closes its pseudoterminal, which stops the command.
    createTerminal: (options: { name: string; pty: { open(): void; close(): void } }) => {
      const kept = { name: options.name, closed: false }
      opened.push(kept)
      queueMicrotask(() => options.pty.open())
      return {
        show: () => {},
        dispose: () => {
          kept.closed = true
          options.pty.close()
        },
      }
    },
  },
})

const plan = (commandLine: string, background = false): CommandPlan => ({
  tool: 'run_command',
  commandLine,
  cwd: process.cwd(),
  cwdDisplay: '.',
  folder: { name: 'p', path: process.cwd() },
  shell: shellOf(undefined),
  timeoutMs: 30_000,
  background,
  waitMs: 0,
  denied: [],
})

test('a command still running keeps its terminal; only ended ones are closed', async () => {
  const { createVscodeCommandHost } = await import('../src/vscode-host.ts')
  const host = createVscodeCommandHost()
  const server = host.start!(plan('sleep 30', true))
  try {
    for (let i = 1; i <= 7; i++) await host.run(plan(`echo ${i}`), undefined)
    assert.equal(opened[0]!.closed, false, 'the background command goes on')
    assert.equal(server.running(), true)
    // The ended ones beyond the ones kept are closed, oldest first.
    assert.deepEqual(
      opened.map((t) => t.closed),
      [false, true, true, true, false, false, false, false],
    )
  } finally {
    host.dispose()
    await server.done
  }
})
