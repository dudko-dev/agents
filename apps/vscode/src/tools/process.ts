// One command line run as a child process: through the shell the person chose (one argument, as
// written - the shell expands it exactly as the card showed), in its own process group, stdin
// closed, with a timeout and a stop that end the WHOLE tree (the group on POSIX, `taskkill /T` on
// Windows). Its output is taken as text, ANSI escapes and other control characters removed,
// invisible / bidirectional characters out (`invisible.ts`), capped (the first and the last part kept). No `vscode` here: tested in Node
// (`tests/process.test.ts`); `vscode-host.ts` mirrors the output into a terminal the person sees.
import { spawn, execFile } from 'node:child_process'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { stripInvisible } from './invisible.ts'

export const PROCESS_LIMITS = {
  /** Characters of output kept for the model (head + tail). */
  outputChars: 30_000,
  headChars: 6_000,
  /** Characters buffered at most while it runs (the tail is what matters). */
  bufferChars: 2_000_000,
  /** Grace between the polite stop and the hard kill (ms). */
  killGraceMs: 2_000,
} as const

/** The shell a command line runs through, and how it takes a command string. */
export interface ShellSpec {
  /** The executable (an absolute path, or a name found on PATH). */
  path: string
  /** Arguments before the command line. */
  args: string[]
  /** What the card says (`bash -c`). */
  label: string
}

/** The shell for a setting's value ('' = the platform's default: `/bin/sh -c`, `cmd.exe /d /s /c`). */
export const shellOf = (setting: string | undefined, platform = process.platform): ShellSpec => {
  const chosen = (setting ?? '').trim()
  if (!chosen) {
    return platform === 'win32'
      ? { path: 'cmd.exe', args: ['/d', '/s', '/c'], label: 'cmd.exe /d /s /c' }
      : { path: '/bin/sh', args: ['-c'], label: '/bin/sh -c' }
  }
  const base = path
    .basename(chosen.replace(/\\/g, '/'))
    .toLowerCase()
    .replace(/\.exe$/, '')
  if (base === 'cmd') return { path: chosen, args: ['/d', '/s', '/c'], label: `${chosen} /d /s /c` }
  if (base === 'pwsh' || base === 'powershell') {
    const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']
    return { path: chosen, args, label: `${chosen} ${args.join(' ')}` }
  }
  // sh, bash, zsh, dash, ksh, fish: `-c` takes the command string.
  return { path: chosen, args: ['-c'], label: `${chosen} -c` }
}

// CSI (`ESC [ … final`), OSC (`ESC ] … BEL | ESC \`), other two-character escapes, then any
// remaining C0 / C1 control character except the newline and the tab.
const ANSI =
  // eslint-disable-next-line no-control-regex
  /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[PX^_][^\u001b]*\u001b\\|\u001b[@-Z\\-_]|\u009b[0-?]*[ -/]*[@-~]/g
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g
// The start of an escape sequence at the very end of a read.
// eslint-disable-next-line no-control-regex
const PARTIAL_ESCAPE = /\u001b(?:\[[0-?]*[ -/]*|\][^\u0007\u001b]*)?$/

/** Terminal output → plain text: escapes out, `\r\n` → `\n`, a line redrawn by `\r` kept last. */
export const cleanOutput = (raw: string): string =>
  stripInvisible(
    raw
      .replace(ANSI, '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => {
        const parts = line.split('\r')
        // A progress line redrawn with `\r`: what was drawn last (ignoring a trailing `\r`).
        for (let i = parts.length - 1; i >= 0; i--) if (parts[i]) return parts[i]!
        return ''
      })
      .join('\n')
      .replace(CONTROL, ''),
  )

/** Output capped for a model: the start and the end kept, what was left out said. */
export const capOutput = (
  text: string,
  max: number = PROCESS_LIMITS.outputChars,
  head: number = PROCESS_LIMITS.headChars,
): { text: string; truncated?: true } => {
  if (text.length <= max) return { text }
  const tail = max - head
  const cut = text.length - head - tail
  return {
    text: `${text.slice(0, head)}\n… ${cut} characters left out …\n${text.slice(text.length - tail)}`,
    truncated: true,
  }
}

/** What the extension adds to a command's environment (the card lists it). */
export const ADDED_ENV: Readonly<Record<string, string>> = {
  NO_COLOR: '1',
  FORCE_COLOR: '0',
  TERM: 'dumb',
  PAGER: 'cat',
  GIT_PAGER: 'cat',
  GIT_TERMINAL_PROMPT: '0',
}

/** The environment a command gets: the extension host's, without what is VS Code's own. */
export const commandEnv = (base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(base)) {
    // The extension host runs Electron as Node: a child would too. VS Code's IPC handles and its
    // own variables are not the command's.
    if (k === 'ELECTRON_RUN_AS_NODE' || k.startsWith('VSCODE_') || k.startsWith('ELECTRON_'))
      continue
    env[k] = v
  }
  // No colours, no pager, no prompt that would wait on a closed stdin.
  return { ...env, ...ADDED_ENV }
}

const isCmd = (file: string): boolean =>
  path
    .basename(file.replace(/\\/g, '/'))
    .toLowerCase()
    .replace(/\.exe$/, '') === 'cmd'

/**
 * What `spawn` is handed for a line: the shell, its arguments, the line - built as Node builds
 * its own `shell: true` call. `cmd.exe /d /s /c` takes the rest of its command line VERBATIM and,
 * with `/s`, strips the first and the last quote of it: the line is wrapped in one pair of quotes
 * so that what cmd.exe runs is exactly the line on the card (a line starting with `"` included).
 */
export const spawnArgsOf = (
  shell: ShellSpec,
  commandLine: string,
): { file: string; args: string[]; verbatim: boolean } => {
  const cmd = isCmd(shell.path)
  return {
    file: shell.path,
    args: [...shell.args, cmd ? `"${commandLine}"` : commandLine],
    verbatim: cmd,
  }
}

export interface RunRequest {
  shell: ShellSpec
  commandLine: string
  cwd: string
  timeoutMs: number
  /** The turn's stop, the terminal's Ctrl+C or its close. */
  signal?: AbortSignal
  /** Raw output as it comes (the terminal the person sees). */
  onData?: (chunk: string) => void
  env?: NodeJS.ProcessEnv
}

export interface RunResult {
  /** `null` when it ended by a signal. */
  exitCode: number | null
  /** The output (stdout and stderr, interleaved as they came), cleaned and capped. */
  output: string
  truncated?: true
  timedOut?: true
  stopped?: true
  /** It left something running when it ended (`cmd &`): that was stopped with its group. */
  backgroundStopped?: true
  /** It could not start (the shell missing). */
  error?: string
}

/** End a process and everything it started: its group (POSIX) or its tree (Windows). */
export const killTree = (pid: number, hard: boolean): void => {
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', ...(hard ? ['/F'] : [])], () => {})
    return
  }
  try {
    process.kill(-pid, hard ? 'SIGKILL' : 'SIGTERM')
  } catch {
    try {
      process.kill(pid, hard ? 'SIGKILL' : 'SIGTERM')
    } catch {
      // Gone already.
    }
  }
}

/** A process started and not waited for (a background command: a server, a watcher). */
export interface ProcessHandle {
  /** Settles when it ends (never rejects). */
  done: Promise<RunResult>
  /** Whether it is still running. */
  running(): boolean
  /**
   * What it printed after `mark` (0: from the start), cleaned, and the mark to read on from. Only
   * the start and the most recent part are kept: `lost` counts the characters after `mark` that
   * are gone (the text has `…` in their place).
   */
  read(mark: number): { text: string; mark: number; lost: number }
  /** Stop it and everything it started. */
  stop(): void
}

/** Run one command line; never rejects (a failure to start is `error`). */
export const runProcess = (req: RunRequest): Promise<RunResult> => startProcess(req).done

/**
 * Start one command line and hand back its handle at once. `timeoutMs` 0: no time limit (a
 * background command runs until it is stopped - by the agent, the person, or VS Code closing).
 */
export const startProcess = (req: RunRequest): ProcessHandle => {
  let ended = false
  let stopIt: () => void = () => {}
  let readNow: ProcessHandle['read'] = () => ({ text: '', mark: 0, lost: 0 })
  const done = new Promise<RunResult>((resolve) => {
    let raw = ''
    let dropped = 0
    let timedOut = false
    let stopped = false
    let settled = false
    let backgroundStopped = false
    const spec = spawnArgsOf(req.shell, req.commandLine)
    const child = spawn(spec.file, spec.args, {
      cwd: req.cwd,
      env: req.env ?? commandEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      // Its own process group: a stop ends the children it started too.
      detached: process.platform !== 'win32',
      windowsHide: true,
      // cmd.exe takes its command line as written (no quoting by Node): `spawnArgsOf` quotes it.
      windowsVerbatimArguments: spec.verbatim,
    })
    const take = (text: string) => {
      if (!text) return
      req.onData?.(text)
      raw += text
      if (raw.length > PROCESS_LIMITS.bufferChars) {
        // Keep the start (the head shown) and the most recent output.
        const head = raw.slice(0, PROCESS_LIMITS.headChars)
        const cut = raw.length - PROCESS_LIMITS.bufferChars
        dropped += cut
        raw = head + raw.slice(PROCESS_LIMITS.headChars + cut)
      }
    }
    // A character may arrive in two chunks: each stream keeps its own half until the rest comes.
    for (const stream of [child.stdout, child.stderr]) {
      const decoder = new StringDecoder('utf8')
      stream?.on('data', (chunk: Buffer) => take(decoder.write(chunk)))
      stream?.on('end', () => take(decoder.end()))
    }

    let graceTimer: ReturnType<typeof setTimeout> | undefined
    const end = (why: 'timeout' | 'stop') => {
      if (settled || child.pid === undefined) return
      if (why === 'timeout') timedOut = true
      else stopped = true
      killTree(child.pid, false)
      graceTimer = setTimeout(() => {
        if (child.pid !== undefined) killTree(child.pid, true)
      }, PROCESS_LIMITS.killGraceMs)
      graceTimer.unref?.()
    }
    const timer =
      req.timeoutMs > 0 ? setTimeout(() => end('timeout'), Math.max(1, req.timeoutMs)) : undefined
    const onAbort = () => end('stop')
    stopIt = onAbort
    readNow = (mark) => {
      // An escape sequence cut off at the end waits for the rest of it.
      const held = ended ? 0 : (PARTIAL_ESCAPE.exec(raw.slice(-256))?.[0].length ?? 0)
      const next = raw.length + dropped - held
      const from = Math.min(mark, next)
      // With something dropped `raw` is the first `head` characters and the most recent ones.
      const head = PROCESS_LIMITS.headChars
      const end = raw.length - held
      if (!dropped || from >= head + dropped) {
        return { text: cleanOutput(raw.slice(from - dropped, end)), mark: next, lost: 0 }
      }
      const before = from < head ? `${cleanOutput(raw.slice(from, head))}\n…\n` : ''
      return {
        text: before + cleanOutput(raw.slice(head, end)),
        mark: next,
        lost: head + dropped - Math.max(from, head),
      }
    }
    if (req.signal?.aborted) onAbort()
    else req.signal?.addEventListener('abort', onAbort, { once: true })

    const finish = (result: Omit<RunResult, 'output'> & { output?: string }) => {
      if (settled) return
      settled = true
      ended = true
      clearTimeout(timer)
      req.signal?.removeEventListener('abort', onAbort)
      // The group may outlive the shell (a child in the background): end it all the same.
      if (child.pid !== undefined && (timedOut || stopped)) killTree(child.pid, true)
      if (graceTimer) clearTimeout(graceTimer)
      const text = cleanOutput(raw)
      const capped = capOutput(text)
      resolve({
        ...result,
        output: result.output ?? capped.text,
        ...(capped.truncated || dropped ? { truncated: true } : {}),
        ...(timedOut ? { timedOut: true } : {}),
        ...(stopped ? { stopped: true } : {}),
        ...(backgroundStopped ? { backgroundStopped: true } : {}),
      })
    }
    // The shell ended: whatever it left running in its group (`cmd &`, a daemon that kept the
    // group) is stopped now - nothing the person allowed keeps running after the run (POSIX; a
    // process that left the group with `setsid` is out of reach, as in any terminal).
    child.on('exit', () => {
      if (child.pid === undefined || process.platform === 'win32') return
      try {
        process.kill(-child.pid, 0)
      } catch {
        return
      }
      if (!timedOut && !stopped) backgroundStopped = true
      killTree(child.pid, true)
    })
    child.on('error', (err) =>
      finish({
        exitCode: null,
        output: '',
        error: `could not start: ${err.message}`.slice(0, 300),
      }),
    )
    // 'close': the pipes are drained too.
    child.on('close', (code) => finish({ exitCode: code }))
  })
  return {
    done,
    running: () => !ended,
    read: (mark) => readNow(mark),
    stop: () => stopIt(),
  }
}
