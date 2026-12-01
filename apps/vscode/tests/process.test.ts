// The process a command runs as (`src/tools/process.ts`): its output cleaned and capped, its
// environment, and - a guard - a stop or a timeout ends the WHOLE process tree, children it
// started in the background included.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PROCESS_LIMITS,
  capOutput,
  cleanOutput,
  commandEnv,
  runProcess,
  shellOf,
} from '../src/tools/process.ts'
import { tempDir } from './helpers/fs-host.ts'

const POSIX = process.platform === 'win32' ? 'POSIX shells only' : false
const sh = shellOf('')

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const until = async (cond: () => boolean, what: string, ms = 5000) => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

test('guard: the output is plain text - ANSI escapes and control characters out', () => {
  assert.equal(cleanOutput('\x1b[31mred\x1b[0m ok'), 'red ok')
  assert.equal(cleanOutput('\x1b]0;title\x07after'), 'after')
  assert.equal(cleanOutput('\x1b]8;;https://x.invalid\x1b\\link\x1b]8;;\x1b\\'), 'link')
  assert.equal(cleanOutput('a\r\nb\r\n'), 'a\nb\n')
  // A progress line redrawn with \r: what was drawn last.
  assert.equal(cleanOutput('10%\r50%\r100%\ndone'), '100%\ndone')
  assert.equal(cleanOutput('bell\x07 nul\x00 c1\x9b'), 'bell nul c1')
  assert.equal(cleanOutput('tab\tkept'), 'tab\tkept')
})

test('guard: the output is capped - its start and its end kept, the cut said', () => {
  const long = `${'a'.repeat(10_000)}${'b'.repeat(50_000)}END`
  const c = capOutput(long)
  assert.equal(c.truncated, true)
  assert.ok(c.text.length <= PROCESS_LIMITS.outputChars + 100)
  assert.ok(c.text.startsWith('a'.repeat(PROCESS_LIMITS.headChars)))
  assert.ok(c.text.endsWith('END'))
  assert.match(c.text, /characters left out/)
  assert.deepEqual(capOutput('short'), { text: 'short' })
})

test('the shell: the default per platform, the person’s choice with its own way of taking a line', () => {
  assert.deepEqual(shellOf('', 'linux'), { path: '/bin/sh', args: ['-c'], label: '/bin/sh -c' })
  assert.deepEqual(shellOf(undefined, 'win32').args, ['/d', '/s', '/c'])
  assert.deepEqual(shellOf('/bin/bash').args, ['-c'])
  assert.deepEqual(shellOf('C:\\Program Files\\PowerShell\\7\\pwsh.exe').args.at(-1), '-Command')
  assert.deepEqual(shellOf('cmd.exe').args, ['/d', '/s', '/c'])
})

test("the environment: VS Code's own variables out, no colours, no pager, no prompt", () => {
  const env = commandEnv({
    PATH: '/usr/bin',
    ELECTRON_RUN_AS_NODE: '1',
    VSCODE_IPC_HOOK: '/tmp/x.sock',
    HOME: '/home/x',
  })
  assert.equal(env.PATH, '/usr/bin')
  assert.equal(env.HOME, '/home/x')
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined)
  assert.equal(env.VSCODE_IPC_HOOK, undefined)
  assert.equal(env.GIT_TERMINAL_PROMPT, '0')
  assert.equal(env.PAGER, 'cat')
  assert.equal(env.NO_COLOR, '1')
})

test(
  'a command: its exit code, stdout and stderr together, the folder it ran in',
  { skip: POSIX },
  async () => {
    const cwd = await tempDir()
    const seen: string[] = []
    const r = await runProcess({
      shell: sh,
      commandLine: 'echo out; echo err 1>&2; pwd; printf "\\033[32mgreen\\033[0m"; exit 3',
      cwd,
      timeoutMs: 10_000,
      onData: (d) => seen.push(d),
    })
    assert.equal(r.exitCode, 3)
    assert.match(r.output, /out/)
    assert.match(r.output, /err/)
    assert.match(r.output, new RegExp(cwd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    assert.match(r.output, /green/)
    assert.doesNotMatch(r.output, /\x1b/)
    // The terminal gets the raw output as it comes.
    assert.match(seen.join(''), /\x1b\[32m/)
    assert.equal(r.timedOut, undefined)
  },
)

test(
  'guard: stdin is closed - a program that reads it does not wait',
  { skip: POSIX },
  async () => {
    const r = await runProcess({
      shell: sh,
      commandLine: 'cat; read x; echo after',
      cwd: await tempDir(),
      timeoutMs: 5000,
    })
    assert.equal(r.exitCode, 0)
    assert.match(r.output, /after/)
  },
)

test(
  'guard: the timeout ends the whole tree - a child started in the background too',
  { skip: POSIX },
  async () => {
    const started = Date.now()
    let child: number | undefined
    const r = await runProcess({
      shell: sh,
      commandLine: 'sleep 60 & echo "child $!"; wait',
      cwd: await tempDir(),
      timeoutMs: 500,
      onData: (d) => {
        const m = /child (\d+)/.exec(d)
        if (m) child = Number(m[1])
      },
    })
    assert.equal(r.timedOut, true)
    assert.ok(Date.now() - started < 10_000)
    assert.ok(child, 'the background child was started')
    await until(() => !alive(child!), 'the background child to end')
  },
)

test(
  'guard: Stop ends the whole tree - the shell and what it started',
  { skip: POSIX },
  async () => {
    const stop = new AbortController()
    let child: number | undefined
    const run = runProcess({
      shell: sh,
      commandLine: 'sleep 60 & echo "child $!"; sleep 60',
      cwd: await tempDir(),
      timeoutMs: 60_000,
      signal: stop.signal,
      onData: (d) => {
        const m = /child (\d+)/.exec(d)
        if (m) child = Number(m[1])
      },
    })
    await until(() => child !== undefined, 'the child')
    stop.abort()
    const r = await run
    assert.equal(r.stopped, true)
    await until(() => !alive(child!), 'the background child to end')
  },
)

test('a shell that does not exist: an error, not a throw', async () => {
  const r = await runProcess({
    shell: { path: '/nonexistent/shell', args: ['-c'], label: 'x' },
    commandLine: 'echo x',
    cwd: await tempDir(),
    timeoutMs: 5000,
  })
  assert.equal(r.exitCode, null)
  assert.match(r.error ?? '', /could not start/)
})
