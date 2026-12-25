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
  ADDED_ENV,
  runProcess,
  shellOf,
  spawnArgsOf,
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

test('guard: the output has no invisible or bidirectional characters (the shared list)', () => {
  // Read right to left, "safe" would show where something else is written.
  assert.equal(cleanOutput('a\u202esafe\u202c b'), 'asafe b')
  assert.equal(cleanOutput('zero\u200bwidth\u2060join\ufeffbom'), 'zerowidthjoinbom')
  assert.equal(cleanOutput('iso\u2066late\u2069 tag\u{E0041}'), 'isolate tag')
  assert.equal(cleanOutput('héllo — 世界'), 'héllo — 世界')
})

// What cmd.exe runs, from the command line `spawn` builds verbatim: `/s` strips the first and the
// last quote of what follows `/c` when it starts with one.
const cmdRuns = (args: string[]): string => {
  const rest = args.slice(args.indexOf('/c') + 1).join(' ')
  if (!rest.startsWith('"')) return rest
  const last = rest.lastIndexOf('"')
  return rest.slice(1, last) + rest.slice(last + 1)
}

test('guard: cmd.exe gets the line the card shows - wrapped as Node wraps it for /s', () => {
  const cmd = shellOf('', 'win32')
  for (const line of [
    'npm test',
    '"C:\\Program Files\\nodejs\\node.exe" --version',
    'echo "a b" && echo "c"',
    'dir "x y"',
  ]) {
    const spec = spawnArgsOf(cmd, line)
    assert.equal(spec.file, 'cmd.exe')
    assert.equal(spec.verbatim, true)
    assert.equal(cmdRuns(spec.args), line, line)
  }
  const chosen = spawnArgsOf(shellOf('C:\\Windows\\System32\\cmd.exe'), '"a" b')
  assert.equal(chosen.verbatim, true)
  assert.equal(cmdRuns(chosen.args), '"a" b')
  // Every other shell takes the line as one argument, as it is (Node quotes it if needed).
  const bash = spawnArgsOf(shellOf('/bin/bash'), '"a" b')
  assert.deepEqual(bash, { file: '/bin/bash', args: ['-c', '"a" b'], verbatim: false })
  const pwsh = spawnArgsOf(shellOf('pwsh'), '"a" b')
  assert.equal(pwsh.verbatim, false)
  assert.equal(pwsh.args.at(-1), '"a" b')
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

test(
  'guard: what a command leaves running is stopped when it ends, and the result says so',
  { skip: POSIX },
  async () => {
    let child: number | undefined
    const started = Date.now()
    const r = await runProcess({
      shell: sh,
      // Its output elsewhere: the shell ends at once, the child would run on.
      commandLine: 'sleep 60 > /dev/null 2>&1 & echo "child $!"',
      cwd: await tempDir(),
      timeoutMs: 30_000,
      onData: (d) => {
        const m = /child (\d+)/.exec(d)
        if (m) child = Number(m[1])
      },
    })
    assert.ok(child, 'the background child was started')
    assert.equal(r.exitCode, 0)
    assert.equal(r.backgroundStopped, true)
    assert.equal(r.timedOut, undefined)
    assert.ok(Date.now() - started < 10_000)
    await until(() => !alive(child!), 'the background child to end')
    // Holding the output: the run does not wait for the timeout either.
    const held = await runProcess({
      shell: sh,
      commandLine: 'sleep 60 & echo started',
      cwd: await tempDir(),
      timeoutMs: 30_000,
    })
    assert.equal(held.backgroundStopped, true)
    assert.equal(held.timedOut, undefined)
    // Nothing left behind: nothing said.
    const plain = await runProcess({
      shell: sh,
      commandLine: 'echo x',
      cwd: await tempDir(),
      timeoutMs: 5000,
    })
    assert.equal(plain.backgroundStopped, undefined)
  },
)

test('the environment the card lists is the one a command gets', () => {
  const env = commandEnv({ PATH: '/bin', VSCODE_PID: '1', ELECTRON_RUN_AS_NODE: '1' })
  for (const [k, v] of Object.entries(ADDED_ENV)) assert.equal(env[k], v, k)
  assert.deepEqual(Object.keys(env).sort(), ['PATH', ...Object.keys(ADDED_ENV)].sort())
})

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

test(
  'a character that arrives in two pieces is put together, each stream on its own',
  { skip: POSIX },
  async () => {
    const chunks: string[] = []
    // U+4E16 is e4 b8 96: cut after two bytes, with stderr writing in between.
    const result = await runProcess({
      shell: sh,
      commandLine: "printf '\\344\\270'; sleep 0.3; printf x >&2; sleep 0.3; printf '\\226\\n'",
      cwd: await tempDir(),
      timeoutMs: 10_000,
      onData: (t) => chunks.push(t),
    })
    assert.equal(result.output, 'x世\n')
    assert.equal(chunks.join(''), 'x世\n')
  },
)
