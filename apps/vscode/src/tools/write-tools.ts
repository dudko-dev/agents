// The agent's WRITE tools: `create_file`, `edit_file`, `rename_file`, `delete_file`. None is
// read-only: under the agent's `ask-writes` mode each call is asked in the chat, and the change is
// shown in VS Code's diff view BEFORE the person decides (`agent-runner.ts` opens the review from
// the approval request, through `planChange` - the same function the tool runs again when it
// executes, so what is applied is checked at that moment too). No `vscode` here: the editor is a
// `WriteHost` (`vscode-host.ts` applies a `WorkspaceEdit`; the tests write to disk).
//
// Every path goes through `write-paths.ts` (containment, links, the deny list, protected paths).
import { readFile } from 'node:fs/promises'
import { withApprovalSummary } from '@dudko.dev/agent'
import { tool, type Tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { hasMixedEndings, toLf, withEndings, type Eol } from './eol.ts'
import { PathRefusedError, createDenyList, type DenyList, type WorkspaceFolder } from './paths.ts'
import { resolveWritePath, type WriteTarget } from './write-paths.ts'
import type { WorkspaceHost } from './workspace-tools.ts'

export const WRITE_LIMITS = {
  /** Characters of a file the agent writes. */
  contentChars: 1024 * 1024,
  /** Replacements of one `edit_file` call. */
  edits: 50,
  /** Bytes checked for a NUL (a binary file is never edited). */
  binarySniff: 8192,
} as const

/** The write tools, by name (what the approval handler previews). */
export const WRITE_TOOL_NAMES = ['create_file', 'edit_file', 'rename_file', 'delete_file'] as const
export type WriteToolName = (typeof WRITE_TOOL_NAMES)[number]
export const isWriteTool = (name: string): name is WriteToolName =>
  (WRITE_TOOL_NAMES as readonly string[]).includes(name)

/** One change of the workspace, checked. */
export type FileChange =
  | { kind: 'create'; target: WriteTarget; after: string }
  | { kind: 'edit'; target: WriteTarget; before: string; after: string }
  | { kind: 'rename'; target: WriteTarget; to: WriteTarget }
  | { kind: 'delete'; target: WriteTarget; before: string }

/** What a write needs of the editor. */
export interface WriteHost {
  /** A file's text as the editor has it (an open document's unsaved text wins), else from disk. */
  readText(absolute: string): Promise<string>
  /** Apply a change (in the editor: one undoable `WorkspaceEdit`, saved). */
  apply(change: FileChange): Promise<void>
  /** The `files.eol` setting for a path (`\n`, `\r\n` or `auto`), where the host has one. */
  eol?(absolute: string): string | undefined
}

/** A change shown to the person: the text they left in the proposal (they may revert hunks). */
export interface Review {
  /** The text to write, as the person left it (`undefined`: the proposal as made). */
  finalText(): string | undefined
  /** Take the diff down. */
  close(): Promise<void>
}

/**
 * The reviews open now, by the CALL they belong to (the model's `toolCallId`): a review answers
 * one call only. A change is held from before its diff opens (`hold`) until its call runs or the
 * turn ends, so a second change to a file under review is seen (`busy`).
 */
export interface ReviewStore {
  /** Hold a change for a call, before its diff is opened. */
  hold(callId: string, change: FileChange): void
  /** The diff of a held change is open. */
  attach(callId: string, review: Review): void
  /** The change and review of a call, taken out (the review may be missing: not shown). */
  take(callId: string): { change: FileChange; review?: Review } | undefined
  /** Whether a held change touches one of these absolute paths. */
  busy(paths: readonly string[]): boolean
  /** Close every review (the turn ended, the agent is rebuilt). */
  closeAll(): Promise<void>
}

/** The files a change touches (absolute). */
export const pathsOf = (change: FileChange): string[] =>
  change.kind === 'rename' ? [change.target.absolute, change.to.absolute] : [change.target.absolute]

export const createReviewStore = (): ReviewStore => {
  const open = new Map<string, { change: FileChange; review?: Review }>()
  const close = (r?: Review) => void r?.close().catch(() => {})
  return {
    hold: (callId, change) => {
      close(open.get(callId)?.review)
      open.set(callId, { change })
    },
    attach: (callId, review) => {
      const held = open.get(callId)
      if (held) held.review = review
      else close(review)
    },
    take: (callId) => {
      const held = open.get(callId)
      open.delete(callId)
      return held
    },
    busy: (paths) => {
      for (const { change } of open.values()) {
        if (pathsOf(change).some((p) => paths.includes(p))) return true
      }
      return false
    },
    closeAll: async () => {
      const all = [...open.values()]
      open.clear()
      await Promise.all(all.map((h) => h.review?.close().catch(() => {})))
    },
  }
}

export interface WriteToolsOptions {
  host: WorkspaceHost
  write: WriteHost
  reviews: ReviewStore
  /** Extra patterns writes never touch (a project's `Edit(...)` deny rules), on top of the deny list. */
  writeDeny?: () => readonly string[]
  /** Instructions of nested folders for a file the agent touches (`conventions.ts`), once a turn. */
  nested?: (folder: WorkspaceFolder, relative: string) => Promise<string | undefined>
}

const editSchema = z.object({
  oldText: z.string().min(1).describe('Text that is in the file now - exactly, once'),
  newText: z.string().describe('What replaces it'),
  replaceAll: z.boolean().optional().describe('Replace every occurrence (default: exactly one)'),
})

const createInput = z.object({
  path: z.string().describe('Workspace-relative path of the new file'),
  content: z.string(),
})
const editInput = z.object({
  path: z.string(),
  edits: z.array(editSchema).optional().describe('Replacements, applied in order'),
  content: z.string().optional().describe("The file's whole new content (instead of edits)"),
})
const renameInput = z.object({ from: z.string(), to: z.string() })
const deleteInput = z.object({ path: z.string() })

const countOf = (text: string, part: string): number => {
  let n = 0
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + part.length)) n += 1
  return n
}

const checkContent = (content: string): void => {
  if (content.length > WRITE_LIMITS.contentChars) {
    throw new PathRefusedError(`the content is over ${WRITE_LIMITS.contentChars} characters`)
  }
  if (content.includes('\0')) throw new PathRefusedError('the content contains a NUL character')
}

const readExisting = async (
  write: WriteHost,
  target: WriteTarget,
  maxBytes: number,
): Promise<string> => {
  const bytes = await readFile(target.absolute)
  if (bytes.length > maxBytes) {
    throw new PathRefusedError(`"${target.display}" is over the ${maxBytes}-byte limit`)
  }
  if (bytes.subarray(0, WRITE_LIMITS.binarySniff).includes(0)) {
    throw new PathRefusedError(`"${target.display}" looks binary: it is not changed`)
  }
  return write.readText(target.absolute)
}

/** The ending of a new file, and of the lines added to a file of a single line. */
const eolFor = (write: WriteHost, absolute: string): Eol =>
  write.eol?.(absolute) === '\r\n' ? '\r\n' : '\n'

// A byte-order mark in the model's own text: never matched, never written - the host keeps the
// file's own.
const unmarked = (text: string): string => text.replace(/^\ufeff/, '')

/**
 * Apply `edit_file`'s replacements to `before`, or a refusal the model reads. Matched in LF (what
 * `read_file` showed), written with the file's own endings.
 */
export const applyEdits = (
  before: string,
  edits: z.infer<typeof editSchema>[],
  eol: Eol = '\n',
): string => {
  if (edits.length === 0) throw new PathRefusedError('give at least one edit, or "content"')
  if (edits.length > WRITE_LIMITS.edits) {
    throw new PathRefusedError(`at most ${WRITE_LIMITS.edits} edits a call`)
  }
  let text = toLf(before)
  edits.forEach((e, i) => {
    const oldText = toLf(unmarked(e.oldText))
    const newText = toLf(unmarked(e.newText))
    if (!oldText) throw new PathRefusedError(`edit ${i + 1}: "oldText" is empty`)
    const n = countOf(text, oldText)
    if (n === 0) throw new PathRefusedError(`edit ${i + 1}: "oldText" is not in the file`)
    if (n > 1 && !e.replaceAll) {
      throw new PathRefusedError(
        `edit ${i + 1}: "oldText" is in the file ${n} times - give more context, or replaceAll`,
      )
    }
    text = e.replaceAll ? text.split(oldText).join(newText) : text.replace(oldText, () => newText)
  })
  return withEndings(before, text, eol)
}

/**
 * A write tool's call → the change it makes, every guard checked now (a refusal is a
 * `PathRefusedError`). Used to preview the change before the person decides, and again when the
 * tool runs.
 */
export const planChange = async (
  options: Pick<WriteToolsOptions, 'host' | 'write' | 'writeDeny'>,
  name: WriteToolName,
  rawInput: unknown,
): Promise<FileChange> => {
  const { host, write } = options
  const deny: DenyList = createDenyList([...host.denyPatterns(), ...(options.writeDeny?.() ?? [])])
  const folders = host.folders()
  const max = host.maxReadBytes()
  switch (name) {
    case 'create_file': {
      const input = createInput.parse(rawInput)
      checkContent(input.content)
      const target = await resolveWritePath(folders, input.path, deny, { mustNotExist: true })
      const after = withEndings('', toLf(input.content), eolFor(write, target.absolute))
      return { kind: 'create', target, after }
    }
    case 'edit_file': {
      const input = editInput.parse(rawInput)
      const target = await resolveWritePath(folders, input.path, deny, { mustExist: true })
      const before = await readExisting(write, target, max)
      if (input.content !== undefined && input.edits?.length) {
        throw new PathRefusedError('give "edits" or "content", not both')
      }
      const eol = eolFor(write, target.absolute)
      const after =
        input.content !== undefined
          ? withEndings(before, toLf(unmarked(input.content)), eol)
          : applyEdits(before, input.edits ?? [], eol)
      checkContent(after)
      if (after === before) throw new PathRefusedError('the edit changes nothing')
      return { kind: 'edit', target, before, after }
    }
    case 'rename_file': {
      const input = renameInput.parse(rawInput)
      const target = await resolveWritePath(folders, input.from, deny, { mustExist: true })
      const to = await resolveWritePath(folders, input.to, deny, { mustNotExist: true })
      if (to.folder !== target.folder) {
        throw new PathRefusedError('a file is renamed within its workspace folder only')
      }
      return { kind: 'rename', target, to }
    }
    case 'delete_file': {
      const input = deleteInput.parse(rawInput)
      const target = await resolveWritePath(folders, input.path, deny, { mustExist: true })
      const before = await readExisting(write, target, max)
      return { kind: 'delete', target, before }
    }
  }
}

const lineCount = (text: string): number => (text ? text.split(/\r?\n/).length : 0)

const failure = (err: unknown): { error: string } => ({
  error:
    err instanceof PathRefusedError
      ? err.message
      : err instanceof z.ZodError
        ? `invalid input: ${err.issues.map((i) => i.message).join('; ')}`.slice(0, 500)
        : `failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500),
})

/** Whether the change planned now is the one the person was shown: the same files and texts. */
export const sameChange = (shown: FileChange, now: FileChange): boolean =>
  shown.kind === now.kind &&
  pathsOf(shown).join('\0') === pathsOf(now).join('\0') &&
  ('before' in now ? 'before' in shown && shown.before === now.before : true) &&
  ('after' in now ? 'after' in shown && shown.after === now.after : true)

const linesOf = (text: string): string[] => (text ? text.split(/\r?\n/) : [])

/**
 * Lines added and removed from `a` to `b` (a line diff: Myers' algorithm, bounded - past the bound
 * the differing middle counts as all removed and all added).
 */
export const lineChanges = (a: string, b: string): { added: number; removed: number } => {
  const A = linesOf(a)
  const B = linesOf(b)
  let s = 0
  while (s < A.length && s < B.length && A[s] === B[s]) s += 1
  let ea = A.length
  let eb = B.length
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) {
    ea -= 1
    eb -= 1
  }
  const x = A.slice(s, ea)
  const y = B.slice(s, eb)
  const n = x.length
  const m = y.length
  if (n === 0 || m === 0) return { added: m, removed: n }
  const max = Math.min(n + m, 2000)
  const off = max + 1
  const v = new Int32Array(2 * max + 3)
  for (let d = 0; d <= max; d += 1) {
    for (let k = -d; k <= d; k += 2) {
      let xx =
        k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!)
          ? v[off + k + 1]!
          : v[off + k - 1]! + 1
      let yy = xx - k
      while (xx < n && yy < m && x[xx] === y[yy]) {
        xx += 1
        yy += 1
      }
      v[off + k] = xx
      if (xx >= n && yy >= m) {
        const common = (n + m - d) / 2
        return { added: m - common, removed: n - common }
      }
    }
  }
  return { added: m, removed: n }
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The consent card's words about a change: what, where, how many lines. */
export const describeChange = (change: FileChange): string => {
  const inDiff = "\nShown in VS Code's diff view: you may change it there before you allow it."
  switch (change.kind) {
    case 'create':
      return `Create ${change.target.display}: +${plural(linesOf(change.after).length, 'line')}${inDiff}`
    case 'edit': {
      const { added, removed } = lineChanges(change.before, change.after)
      return `Edit ${change.target.display}: +${added} -${removed} ${added + removed === 1 ? 'line' : 'lines'}${inDiff}`
    }
    case 'rename':
      return `Rename ${change.target.display} to ${change.to.display}`
    case 'delete':
      return `Delete ${change.target.display}: -${plural(linesOf(change.before).length, 'line')}\nShown in VS Code's diff view.`
  }
}

/** The four write tools. NOT marked read-only: the approval gate asks for each. */
export const createWriteTools = (options: WriteToolsOptions): ToolSet => {
  const run = async (name: WriteToolName, input: unknown, callId: string | undefined) => {
    // The review of THIS call: a change nobody was shown is never written.
    const reviewed = callId ? options.reviews.take(callId) : undefined
    try {
      if (!reviewed?.review) {
        return { error: 'this change was not shown to the person in a diff: nothing was written' }
      }
      const review = reviewed.review
      // Checked again now: the disk may have changed since the review was opened.
      let change: FileChange
      try {
        change = await planChange(options, name, input)
      } catch (err) {
        await review.close().catch(() => {})
        throw err
      }
      if (!sameChange(reviewed.change, change)) {
        await review.close()
        const fileChanged =
          reviewed.change.kind === change.kind &&
          pathsOf(reviewed.change).join('\0') === pathsOf(change).join('\0') &&
          'before' in change &&
          'before' in reviewed.change &&
          reviewed.change.before !== change.before
        return {
          error: fileChanged
            ? 'the file changed after the diff was shown: nothing was written - read it again'
            : 'this is not the change the person was shown: nothing was written',
        }
      }
      // What the person left in the diff is what is written - exactly.
      let applied = change
      let editedByPerson = false
      let text = review.finalText()
      if (text !== undefined && (change.kind === 'edit' || change.kind === 'create')) {
        checkContent(text)
        // The editor gives a file of mixed endings one for all: lines left alone keep theirs.
        if (hasMixedEndings(change.after)) text = withEndings(change.after, toLf(text), '\n')
        if (text !== change.after) {
          editedByPerson = true
          applied = { ...change, after: text }
        }
      }
      try {
        await options.write.apply(applied)
      } finally {
        await review.close().catch(() => {})
      }
      const where = applied.kind === 'rename' ? applied.to : applied.target
      const nested =
        applied.kind === 'delete' ? undefined : await options.nested?.(where.folder, where.relative)
      const base =
        applied.kind === 'create'
          ? { created: applied.target.display, lines: lineCount(applied.after) }
          : applied.kind === 'edit'
            ? {
                edited: applied.target.display,
                linesBefore: lineCount(applied.before),
                linesAfter: lineCount(applied.after),
              }
            : applied.kind === 'rename'
              ? { renamed: applied.target.display, to: applied.to.display }
              : { deleted: applied.target.display }
      return {
        ...base,
        ...(editedByPerson
          ? {
              editedByPerson: true,
              note: 'The person changed your proposal in the diff before accepting it: read the file again before editing it further.',
            }
          : {}),
        ...(nested ? { instructions: nested } : {}),
      }
    } catch (err) {
      return failure(err)
    }
  }

  const summarize = (name: WriteToolName) => async (input: unknown) => {
    try {
      return describeChange(await planChange(options, name, input))
    } catch (err) {
      return `Cannot be made: ${failure(err).error}`
    }
  }
  const t = (name: WriteToolName, made: Tool) => withApprovalSummary(made, summarize(name))
  return {
    create_file: t(
      'create_file',
      tool({
        description:
          "Create a new text file in the workspace (refused if it exists). The person sees the file in VS Code's diff view and accepts or rejects it - and may change it - before it is written.",
        inputSchema: createInput,
        execute: (input, o) => run('create_file', input, o?.toolCallId),
      }),
    ),
    edit_file: t(
      'edit_file',
      tool({
        description:
          "Change a text file of the workspace: `edits` (each `oldText` exactly as in the file, once unless replaceAll) or the whole new `content`. Read the file first. The person sees the change in VS Code's diff view and accepts or rejects it (and may undo parts of it) before it is written.",
        inputSchema: editInput,
        execute: (input, o) => run('edit_file', input, o?.toolCallId),
      }),
    ),
    rename_file: t(
      'rename_file',
      tool({
        description:
          'Rename or move a file within its workspace folder (refused if the target exists). Asked first.',
        inputSchema: renameInput,
        execute: (input, o) => run('rename_file', input, o?.toolCallId),
      }),
    ),
    delete_file: t(
      'delete_file',
      tool({
        description:
          "Delete a file of the workspace. The person sees what goes in VS Code's diff view and accepts or rejects it first; the deletion can be undone in the editor.",
        inputSchema: deleteInput,
        execute: (input, o) => run('delete_file', input, o?.toolCallId),
      }),
    ),
  }
}
