// What a command line may be, before anyone is asked about it - a SECURITY BOUNDARY
// (`tests/command-policy.test.ts`, each guard with a mutation check). Pure: no process, no
// `vscode`.
//
// - The card shows EXACTLY what runs: one line, no control or invisible character (a newline, a
//   bidirectional override or a zero-width character would make the text read on the card differ
//   from what the shell gets), bounded.
// - A deny rule holds, read WIDELY: a `Bash(…)` deny of the person's or the project's settings
//   (`conventions.ts`) refuses a command line in which its words appear anywhere as consecutive
//   words - after quotes and backslashes are taken out and the line is cut at the shell's
//   operators -, so `x && rm -rf y`, `"rm" -rf y`, `bash -c 'rm -rf y'` and `$(rm y)` are all
//   refused by `Bash(rm:*)`. It may refuse a harmless line that only names the words; it never
//   lets one through that runs them.
// - `git push` never runs as a command: `git_push` is the one way to push (asked, then confirmed
//   in a modal dialog every time).
// - The agent never changes its own permissions: a line naming `.claude/settings` is refused.
import { createDenyList } from './paths.ts'

export const COMMAND_LIMITS = {
  /** Characters of a command line. */
  commandChars: 2000,
  /** Seconds a command may run (default / most). */
  timeoutDefault: 120,
  timeoutMax: 1800,
} as const

/** A refusal of a command line (the reason says why; nothing was run). */
export class CommandRefusedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CommandRefusedError'
  }
}

// Control characters (the newline and the tab included: one plain line), zero-width and
// bidirectional controls, the BOM, tag characters - anything that reads differently than it runs.
const HIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{E0000}-\u{E007F}]/u

/** The command line as it runs: one plain line, bounded - or a refusal. */
export const checkCommandLine = (input: unknown): string => {
  if (typeof input !== 'string') throw new CommandRefusedError('the command must be text')
  const line = input.trim()
  if (!line) throw new CommandRefusedError('the command is empty')
  if (line.length > COMMAND_LIMITS.commandChars) {
    throw new CommandRefusedError(
      `the command is longer than ${COMMAND_LIMITS.commandChars} characters`,
    )
  }
  if (HIDDEN.test(line)) {
    throw new CommandRefusedError(
      'the command has a line break, a control or an invisible character: one plain line only, so the card shows exactly what runs',
    )
  }
  return line
}

/**
 * The words of a command line, read widely: quotes and backslashes taken out, cut at the shell's
 * operators and brackets (`; & | ( ) { } < > \``, `$(`), so every command of a compound line -
 * and of one nested in `$(…)` or a quoted `sh -c '…'` - is among them.
 */
export const commandWords = (line: string): string[] =>
  line
    .replace(/["'\\]/g, '')
    .replace(/\$\(|[;&|(){}<>`]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

/** A `Bash(…)` rule's specifier → the words it names (`npm run test:*` → npm, run, test*). */
export const patternWords = (pattern: string): string[] => {
  const p = pattern.trim().replace(/:\*$/, ' *').trim()
  return commandWords(p)
}

const wordMatches = (word: string, pattern: string): boolean => {
  if (pattern === '*') return true
  if (pattern.endsWith('*')) return word.startsWith(pattern.slice(0, -1))
  return word === pattern
}

/** Whether a rule's words occur in the command line, consecutively, anywhere (read widely). */
export const matchesCommandPattern = (line: string, pattern: string): boolean => {
  const words = commandWords(line)
  // A trailing `*` stands for "anything after": the words before it must be there.
  let pat = patternWords(pattern)
  while (pat.length && pat[pat.length - 1] === '*') pat = pat.slice(0, -1)
  if (pat.length === 0) return true
  for (let i = 0; i + pat.length <= words.length; i++) {
    if (pat.every((p, j) => wordMatches(words[i + j]!, p))) return true
  }
  return false
}

/** `git … push` in any form (`git push`, `git -C x push`, `git --no-pager push`). */
const pushes = (words: readonly string[]): boolean => {
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!
    if (w !== 'git' && !/[/]git$/.test(w) && w !== 'git.exe') continue
    if (words.slice(i + 1).includes('push')) return true
  }
  return false
}

/**
 * Every refusal of a checked command line: a deny rule's words in it, `git push`, the agent's own
 * settings named. Throws a {@link CommandRefusedError}.
 */
export const refuseCommand = (line: string, deny: readonly string[]): void => {
  for (const pattern of deny) {
    if (matchesCommandPattern(line, pattern)) {
      throw new CommandRefusedError(
        `refused by a deny rule (Bash(${pattern.slice(0, 100)})): nothing was run`,
      )
    }
  }
  const words = commandWords(line)
  if (pushes(words)) {
    throw new CommandRefusedError(
      'a push never runs as a command: use git_push (asked, then confirmed in VS Code)',
    )
  }
  if (/\.claude[/\\]+settings/i.test(line.replace(/["'\\]/g, (c) => (c === '\\' ? '/' : '')))) {
    throw new CommandRefusedError(
      "a command never touches the agent's permissions (.claude/settings*.json)",
    )
  }
}

/** The words of a line that name a file on the deny list (the card warns about them). */
export const deniedNames = (line: string, denyPatterns: readonly string[]): string[] => {
  const deny = createDenyList(denyPatterns)
  const out = new Set<string>()
  for (const word of commandWords(line)) {
    // `--file=.env`, `./config/.env`: the path part.
    const candidate = word.replace(/^[^=]*=/, '').replace(/^\.\/+/, '')
    if (!candidate || candidate.startsWith('-')) continue
    const rel = candidate.replace(/\\/g, '/').replace(/^\/+/, '')
    if (rel && deny.denies(rel)) out.add(candidate.slice(0, 100))
  }
  return [...out].slice(0, 10)
}

/** Whether a command line is on the person's own list of commands that run unasked: exactly. */
export const exactlyAllowed = (line: string, allowed: readonly unknown[]): boolean =>
  allowed.some((a) => typeof a === 'string' && a.length > 0 && a === line)
