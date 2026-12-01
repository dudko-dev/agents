// What a command line may be, before anyone is asked about it - a SECURITY BOUNDARY
// (`tests/command-policy.test.ts`, each guard with a mutation check). Pure: no process, no
// `vscode`.
//
// THE CARD IS THE GATE: every command is shown to the person as its exact line and runs only once
// they allow it. What follows is a filter ON TOP of the card, and it FAILS CLOSED: a shell line
// cannot be read airtight (variables, substitutions, aliases, an interpreter's own `-e`), so where
// this check cannot see what a line runs, it refuses the line rather than guess.
//
// - The card shows EXACTLY what runs: one line, no control or invisible character (a newline, a
//   bidirectional override or a zero-width character would make the text read on the card differ
//   from what the shell gets), bounded.
// - A deny rule holds, read WIDELY (`readShell`): the line is cut into its commands (at the
//   shell's operators, inside `$(…)` / `` `…` `` / `sh -c '…'` / `eval …` too), quotes and
//   backslashes taken out, a word compared by its name (`/bin/rm`, `./rm`, `\rm` are `rm`; a
//   pattern such as `/bin/r?` that could name it counts), and the rule's words looked for in order
//   anywhere in one command - so wrappers (`env`, `sudo`, `nice`, `xargs`, `find -exec`, …) and
//   options between its words do not hide it. While a deny rule exists, a line with any shell
//   expansion (`$`, backticks, `$'…'`, `${…}`, `{a,b}`, `<(…)`, a trailing `\`) is refused: write
//   it plainly.
// - Whatever the rules: a command named by an expansion or a pattern (`$x args`, `r$()m`,
//   `/bin/r?`), a shell reading its commands from a pipe (`… | sh`), and a git command with any
//   expansion are refused - the check could not see what runs.
// - `git push` never runs as a command, in any form the check can see (`push` / `send-pack`
//   anywhere in a line that runs git, by any path or wrapper; aliases - `-c alias.…`,
//   `config alias.…` - refused): `git_push` is the one way to push (asked, then confirmed in a
//   modal dialog every time). An alias already in the person's git config is not visible here:
//   the card is what shows it.
// - The agent never changes its own permissions: a line naming `.claude/settings` is refused, and
//   so is a shell write into `.claude/` (a redirection, a known writer such as tee / cp / mv /
//   sed -i / rm, or `cd` into it).
import { HIDDEN } from './invisible.ts'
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

/** A word of a command as the shell would see it: quotes out; whether a pattern names files. */
export interface ShellWord {
  text: string
  /** It has an unquoted `*`, `?` or `[` (the shell would replace it with file names). */
  glob: boolean
  /** It has an expansion (`$…`, a backtick) - what it becomes is not known here. */
  dynamic: boolean
}

/** A line read as the check reads it (`readShell`). */
export interface ShellReading {
  /** Its simple commands (cut at `; & | ( )`, `$(`, backticks), nested ones too. */
  commands: ShellWord[][]
  /** Where its output redirections write (`> x`, `>> x`, `&> x`). */
  writes: string[]
  /** The first expansion found, said in words - undefined when it has none. */
  expansion?: string
  /** A shell that reads its commands from a pipe (`… | sh`). */
  shellFromPipe?: boolean
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish', 'busybox'])
/** Programs that run the command named in their arguments. */
const WRAPPERS = new Set([
  'env',
  'command',
  'builtin',
  'exec',
  'nice',
  'nohup',
  'sudo',
  'doas',
  'xargs',
  'time',
  'timeout',
  'stdbuf',
  'setsid',
  'unbuffer',
  'ionice',
  'chroot',
  'watch',
  'strace',
  'parallel',
  '-exec',
  '-execdir',
  '-ok',
  '-okdir',
])
/** Programs that write the files named in their arguments (refused into `.claude/`). */
const WRITERS = new Set([
  'tee',
  'cp',
  'mv',
  'rm',
  'rmdir',
  'mkdir',
  'ln',
  'install',
  'touch',
  'truncate',
  'dd',
  'sed',
  'perl',
  'chmod',
  'chown',
  'rsync',
  'unlink',
  'shred',
  'patch',
  'tar',
  'unzip',
  'cd',
  'pushd',
])

/** A command word by its name: the path's last part, `.exe` off, lower case (fail closed). */
export const commandName = (word: string): string =>
  (word.replace(/\\/g, '/').split('/').pop() ?? '').toLowerCase().replace(/\.exe$/, '')

const globRegExp = (glob: string): RegExp => {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!
    if (c === '*') out += '.*'
    else if (c === '?') out += '.'
    else if (c === '[') {
      const close = glob.indexOf(']', i + 2)
      if (close < 0) out += '\\['
      else {
        const body = glob
          .slice(i + 1, close)
          .replace(/^!/, '^')
          .replace(/\\/g, '\\\\')
        out += `[${body}]`
        i = close
      }
    } else out += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  }
  try {
    return new RegExp(`^${out}$`, 'i')
  } catch {
    return /^.*$/
  }
}

/** Whether a pattern word (a file pattern) could become `name`. */
const globCouldBe = (word: string, name: string): boolean =>
  globRegExp(commandName(word)).test(name)

/**
 * A line read the way the check reads it - not a shell, a wide reading: quotes and backslashes
 * out, cut into simple commands at every operator, `$(`, backtick and bracket, the strings of
 * `sh -c '…'` / `eval …` read as lines of their own, every expansion noted (inside single quotes
 * nothing expands).
 */
export const readShell = (line: string, depth = 0): ShellReading => {
  const commands: ShellWord[][] = []
  const writes: string[] = []
  let expansion: string | undefined
  const found = (what: string) => void (expansion ??= what)
  let quote: '' | "'" | '"' = ''
  let text = ''
  let has = false
  let glob = false
  let dynamic = false
  let redirect = false
  let cmd: ShellWord[] = []
  const endWord = () => {
    if (has) {
      if (redirect) {
        writes.push(text)
        redirect = false
      } else cmd.push({ text, glob, dynamic })
    }
    text = ''
    has = glob = dynamic = false
  }
  const endCommand = () => {
    endWord()
    if (cmd.length) commands.push(cmd)
    cmd = []
  }
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    const next = line[i + 1]
    if (quote === "'") {
      if (c === "'") quote = ''
      else text += c
      continue
    }
    if (quote === '"') {
      if (c === '"') quote = ''
      else if (c === '\\' && next !== undefined && '$`"\\'.includes(next)) {
        text += next
        i++
      } else {
        if (c === '$') {
          found(next === '(' ? 'a command substitution $(…)' : 'a variable ($…)')
          dynamic = true
        } else if (c === '`') {
          found('a command substitution `…`')
          dynamic = true
        }
        text += c
      }
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      has = true
    } else if (c === '\\') {
      if (next === undefined) found('a line continuation (\\)')
      else {
        text += next
        has = true
        i++
      }
    } else if (c === '$') {
      found(
        next === "'"
          ? "an ANSI-C string $'…'"
          : next === '('
            ? 'a command substitution $(…)'
            : next === '{'
              ? 'a parameter expansion ${…}'
              : 'a variable ($…)',
      )
      text += c
      has = dynamic = true
    } else if (c === '`') {
      found('a command substitution `…`')
      dynamic = true
      has = true
      endCommand()
    } else if ((c === '<' || c === '>') && next === '(') {
      found('a process substitution <(…)')
      endCommand()
      i++
    } else if (c === '{') {
      // `{a,b}` / `{1..3}`: brace expansion (bash, zsh) - a word made of words.
      const close = line.indexOf('}', i + 1)
      const inner = close > i ? line.slice(i + 1, close) : ''
      if (close > i && !/\s/.test(inner) && (inner.includes(',') || inner.includes('..'))) {
        found('a brace expansion {…}')
        dynamic = true
      }
      if (!has && (next === undefined || /\s/.test(next))) endCommand()
      else {
        text += c
        has = true
      }
    } else if (c === '}' && !has) {
      endCommand()
    } else if (/\s/.test(c)) {
      endWord()
    } else if (c === '>' || (c === '&' && next === '>')) {
      // An output redirection: the next word is a file it writes (`>`, `>>`, `>|`, `&>`).
      const fd = /^\d+$/.test(text) && has
      if (fd) {
        text = ''
        has = false
      } else endWord()
      if (c === '&') i++
      while (line[i + 1] === '>' || line[i + 1] === '|') i++
      if (line[i + 1] === '&') {
        // `>&2`: a descriptor, not a file.
        i++
        continue
      }
      redirect = true
    } else if (c === '<') {
      endWord()
      while (line[i + 1] === '<') i++
    } else if (';&|()'.includes(c)) {
      endCommand()
    } else {
      if (c === '*' || c === '?' || c === '[') glob = true
      text += c
      has = true
    }
  }
  if (quote) found('an unclosed quote')
  endCommand()

  // Strings run as lines of their own: `sh -c '…'`, `eval …`.
  let shellFromPipe = false
  if (depth < 4) {
    for (const [n, words] of [...commands].entries()) {
      for (let i = 0; i < words.length; i++) {
        const name = commandName(words[i]!.text)
        let nested: string | undefined
        if (name === 'eval')
          nested = words
            .slice(i + 1)
            .map((w) => w.text)
            .join(' ')
        else if (SHELLS.has(name)) {
          const rest = words.slice(i + 1)
          const c = rest.findIndex((w) => /^-[a-z]*c[a-z]*$/i.test(w.text))
          if (c >= 0 && rest[c + 1]) nested = rest[c + 1]!.text
          else if (n > 0 && rest.every((w) => w.text.startsWith('-'))) shellFromPipe = true
        }
        if (nested === undefined) continue
        const inner = readShell(nested, depth + 1)
        commands.push(...inner.commands)
        writes.push(...inner.writes)
        if (inner.expansion) found(inner.expansion)
        if (inner.shellFromPipe) shellFromPipe = true
      }
    }
  }
  return {
    commands,
    writes,
    ...(expansion ? { expansion } : {}),
    ...(shellFromPipe ? { shellFromPipe: true } : {}),
  }
}

const isAssignment = (w: ShellWord): boolean => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w.text)
const isWrapper = (w: ShellWord): boolean =>
  WRAPPERS.has(commandName(w.text)) || WRAPPERS.has(w.text)

/**
 * The words of a command that may run as a program: the first (after `FOO=1` assignments), and
 * after a wrapper (`env`, `sudo`, `xargs`, `-exec`, …) the first word that is not an option - and,
 * failing closed, every expansion after it.
 */
export const commandPositions = (words: readonly ShellWord[]): Set<ShellWord> => {
  const out = new Set<ShellWord>()
  let take = true
  let afterWrapper = false
  for (const w of words) {
    if (take && !(isAssignment(w) && !w.dynamic) && !(afterWrapper && w.text.startsWith('-'))) {
      out.add(w)
      take = false
    } else if (afterWrapper && w.dynamic) out.add(w)
    if (isWrapper(w)) {
      take = true
      afterWrapper = true
    }
  }
  return out
}

/** Every word's name with `\\` read as a path separator (cmd.exe, PowerShell: `C:\\bin\\git.exe`). */
const windowsNames = (line: string): string[] =>
  line
    .replace(/["']/g, '')
    .split(/[\s;&|()<>`]+/)
    .filter(Boolean)
    .map(commandName)

const nameMatches = (word: ShellWord, pattern: string, position: boolean): boolean => {
  if (wordMatches(word.text, pattern)) return true
  if (pattern.includes('/')) return false
  const p = pattern.toLowerCase()
  if (wordMatches(commandName(word.text), p)) return true
  // A file pattern in a command's place that could name it (`/bin/r?`).
  return position && word.glob && !p.endsWith('*') && globCouldBe(word.text, p)
}

/**
 * Whether a rule's words occur in the command line (read widely): the first word anywhere in one
 * of its commands - by its name, through any wrapper -, the others after it, in order, in the
 * same command; or the rule's words consecutively among all of the line's words.
 */
export const matchesCommandPattern = (line: string, pattern: string): boolean => {
  // A trailing `*` stands for "anything after": the words before it must be there.
  let pat = patternWords(pattern)
  while (pat.length && pat[pat.length - 1] === '*') pat = pat.slice(0, -1)
  if (pat.length === 0) return true
  const words = commandWords(line)
  for (let i = 0; i + pat.length <= words.length; i++) {
    if (pat.every((p, j) => wordMatches(words[i + j]!, p))) return true
  }
  if (pat.length === 1 && !pat[0]!.includes('/')) {
    if (windowsNames(line).some((n) => wordMatches(n, pat[0]!.toLowerCase()))) return true
  }
  for (const cmd of readShell(line).commands) {
    const positions = commandPositions(cmd)
    for (let i = 0; i < cmd.length; i++) {
      if (!nameMatches(cmd[i]!, pat[0]!, positions.has(cmd[i]!))) continue
      let j = 1
      for (let k = i + 1; k < cmd.length && j < pat.length; k++) {
        if (nameMatches(cmd[k]!, pat[j]!, false)) j++
      }
      if (j === pat.length) return true
    }
  }
  return false
}

/** Plainly said: the check cannot see through an expansion. */
const expansionRefusal = (what: string, why: string): CommandRefusedError =>
  new CommandRefusedError(
    `this command uses shell expansion (${what}) ${why}: the check cannot see what it runs - write it plainly (nothing was run)`,
  )

const GIT_PUSH =
  'a push never runs as a command: use git_push (asked, then confirmed in VS Code) - nothing was run'

/** A path that is in, or is, a `.claude` folder (or a pattern that could be). */
const namesClaudeFolder = (word: string): boolean =>
  word
    .replace(/\\/g, '/')
    .split('/')
    .some(
      (part) =>
        part.toLowerCase() === '.claude' ||
        (/[*?[]/.test(part) && globRegExp(part).test('.claude')),
    )

/**
 * Every refusal of a checked command line: a deny rule's words in it, an expansion the check
 * cannot see through, `git push`, the agent's own settings. Throws a {@link CommandRefusedError}.
 */
export const refuseCommand = (line: string, deny: readonly string[]): void => {
  for (const pattern of deny) {
    if (matchesCommandPattern(line, pattern)) {
      throw new CommandRefusedError(
        `refused by a deny rule (Bash(${pattern.slice(0, 100)})): nothing was run`,
      )
    }
  }
  const read = readShell(line)
  if (read.expansion && deny.length > 0) {
    throw expansionRefusal(read.expansion, 'and deny rules are set')
  }
  for (const cmd of read.commands) {
    for (const w of commandPositions(cmd)) {
      if (w.dynamic) throw expansionRefusal(read.expansion ?? 'a variable', 'in a command name')
      if (w.glob) {
        throw new CommandRefusedError(
          `the command is named by a file pattern (${w.text.slice(0, 60)}): name it plainly - nothing was run`,
        )
      }
    }
  }
  if (read.shellFromPipe) {
    throw new CommandRefusedError(
      'a shell reading its commands from a pipe: the check cannot see them - nothing was run',
    )
  }
  // A word that runs git, by its name (`git`, `/usr/bin/git`, `C:\\git\\git.exe`, `git-push`; a
  // pattern in a command's place was refused above).
  const git = windowsNames(line).some((n) => n === 'git' || n.startsWith('git-'))
  if (git) {
    const flat = line.replace(/["'\\`$(){}]/g, '').toLowerCase()
    if (/push|send-pack/.test(flat)) throw new CommandRefusedError(GIT_PUSH)
    if (/alias/.test(flat)) {
      throw new CommandRefusedError(
        `a git alias can run anything, a push too: ${GIT_PUSH.slice(GIT_PUSH.indexOf('use'))}`,
      )
    }
    if (read.expansion) throw expansionRefusal(read.expansion, 'in a git command')
  }
  if (/\.claude[/\\]+settings/i.test(line.replace(/["'\\]/g, (c) => (c === '\\' ? '/' : '')))) {
    throw new CommandRefusedError(
      "a command never touches the agent's permissions (.claude/settings*.json)",
    )
  }
  const intoClaude =
    read.writes.some(namesClaudeFolder) ||
    read.commands.some((cmd) => {
      const writer = cmd.findIndex((w) => WRITERS.has(commandName(w.text)))
      return writer >= 0 && cmd.slice(writer + 1).some((w) => namesClaudeFolder(w.text))
    })
  if (intoClaude) {
    throw new CommandRefusedError(
      "a command never writes into .claude/ or works inside it (the agent's permissions, skills and settings) - nothing was run",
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
