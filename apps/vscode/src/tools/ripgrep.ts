// Listing and searching with ripgrep - the one VS Code ships (`@vscode/ripgrep` under its install,
// found by `vscode-host.ts`), or any `rg` given. ripgrep respects `.gitignore` / `.ignore` itself;
// the workspace's `files.exclude` / `search.exclude` come in as `excludes` (`--glob !…`). The
// deny list is applied by the caller on what comes back. Output is bounded: the process is
// killed once `max` results are in, or when `signal` aborts.
import { spawn } from 'node:child_process'

export interface RgListOptions {
  rgPath: string
  cwd: string
  /** An include glob (relative to `cwd`). */
  glob?: string
  /** Globs to leave out (VS Code's `files.exclude` patterns). */
  excludes?: readonly string[]
  max: number
  signal?: AbortSignal
}

export interface RgSearchOptions extends RgListOptions {
  query: string
  isRegex?: boolean
  caseSensitive?: boolean
  /** Characters kept of a matching line. */
  lineChars: number
}

export interface RgMatch {
  /** `/`-separated, relative to `cwd`. */
  path: string
  line: number
  text: string
}

const commonArgs = (o: RgListOptions): string[] => {
  // `--no-require-git`: a .gitignore counts in a folder that is not (yet) a git repository too.
  const args = [
    '--hidden',
    '--no-require-git',
    '--glob',
    '!.git',
    '--no-messages',
    '--color',
    'never',
  ]
  for (const ex of o.excludes ?? []) {
    if (ex.trim()) args.push('--glob', `!${ex.trim()}`)
  }
  if (o.glob?.trim()) args.push('--glob', o.glob.trim())
  return args
}

/**
 * Run rg and hand every stdout line to `onLine` until it returns false (then rg is killed).
 * Resolves when rg ended; exit 1 ("nothing found") is not an error.
 */
const runLines = (
  rgPath: string,
  args: string[],
  cwd: string,
  signal: AbortSignal | undefined,
  onLine: (line: string) => boolean,
): Promise<{ stopped: boolean }> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'))
    const child = spawn(rgPath, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let buffer = ''
    let stopped = false
    let stderr = ''
    const stop = () => {
      stopped = true
      child.kill()
    }
    const onAbort = () => stop()
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (stopped) return
      buffer += chunk
      let nl = buffer.indexOf('\n')
      while (nl >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, '')
        buffer = buffer.slice(nl + 1)
        if (line && !onLine(line)) return stop()
        nl = buffer.indexOf('\n')
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 2000) stderr += chunk
    })
    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'))
      if (!stopped && buffer.trim()) onLine(buffer.trim())
      if (stopped || code === 0 || code === 1) return resolve({ stopped })
      reject(new Error(`ripgrep failed (${code}): ${stderr.trim().split('\n')[0] ?? ''}`))
    })
  })

/** Files under `cwd` (relative, `/`-separated), at most `accept`ed `max`. */
export const rgListFiles = async (
  o: RgListOptions,
  accept: (relative: string) => boolean = () => true,
): Promise<{ files: string[]; truncated: boolean }> => {
  const files: string[] = []
  let truncated = false
  // `--sort path`: ripgrep walks in parallel and prints files in no fixed order, and the walk stops
  // at the cap - sorted, the files a capped listing keeps are always the first ones by path (one
  // thread: a listing reads names only, so the cost is small).
  await runLines(
    o.rgPath,
    ['--files', '--sort', 'path', ...commonArgs(o)],
    o.cwd,
    o.signal,
    (line) => {
      const rel = line.replace(/\\/g, '/').replace(/^\.\//, '')
      if (!accept(rel)) return true
      if (files.length >= o.max) {
        truncated = true
        return false
      }
      files.push(rel)
      return true
    },
  )
  return { files, truncated }
}

/** Matching lines under `cwd`, at most `max` `accept`ed. */
export const rgSearch = async (
  o: RgSearchOptions,
  accept: (relative: string) => boolean = () => true,
): Promise<{ matches: RgMatch[]; truncated: boolean }> => {
  const args = [
    '--json',
    ...commonArgs(o),
    '--max-filesize',
    '2M',
    o.caseSensitive ? '--case-sensitive' : '--ignore-case',
    ...(o.isRegex ? [] : ['--fixed-strings']),
    '--regexp',
    o.query,
    '--',
    '.',
  ]
  const matches: RgMatch[] = []
  let truncated = false
  await runLines(o.rgPath, args, o.cwd, o.signal, (line) => {
    let msg: {
      type?: string
      data?: { path?: { text?: string }; line_number?: number; lines?: { text?: string } }
    }
    try {
      msg = JSON.parse(line)
    } catch {
      return true
    }
    if (msg.type !== 'match' || !msg.data?.path?.text || !msg.data.line_number) return true
    const rel = msg.data.path.text.replace(/\\/g, '/').replace(/^\.\//, '')
    if (!accept(rel)) return true
    if (matches.length >= o.max) {
      truncated = true
      return false
    }
    const text = (msg.data.lines?.text ?? '').replace(/\r?\n$/, '')
    matches.push({ path: rel, line: msg.data.line_number, text: text.slice(0, o.lineChars) })
    return true
  })
  // The search stays parallel (`--sort` would make it one thread over the whole tree): when the cap
  // cuts it, WHICH matches are kept may vary (`truncated` says so); their order does not.
  matches.sort((x, y) => (x.path === y.path ? x.line - y.line : x.path < y.path ? -1 : 1))
  return { matches, truncated }
}
