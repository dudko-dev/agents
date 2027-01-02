import { jsonSchema, tool, type ToolSet } from 'ai'
import { markReadOnly } from '../tools/approval.js'
import { withUndo } from '../agent/task-undo-shared.js'
import { toolRunContextOf, toolUndoOf } from '../tools/wrap.js'
import { canUndoFile, changeFile, type FileToolNames, inFileTurn, mountedNames } from './undo.js'
import { isTextMime, normalizePath, textContentOf, type VirtualFileSystem } from './vfs.js'

export interface FileToolsOptions {
  /** Tool-name prefix (default 'fs_' → fs_list, fs_read, fs_write, fs_delete). */
  prefix?: string
  /** Mount only the read tools (default false). */
  readOnly?: boolean
  /** Cap on the text fs_read returns (default 50 000 chars; the rest is cut with a marker). */
  maxReadChars?: number
}

const FILE_TOOL = Symbol.for('@dudko.dev/agent-web:file-tool')

/** What one of these tools does, and on which file system (read by `config.sandbox`). */
export interface FileToolBinding {
  vfs: VirtualFileSystem
  op: 'list' | 'read' | 'write' | 'delete'
}

const bind = <T extends object>(t: T, binding: FileToolBinding): T => {
  Object.defineProperty(t, FILE_TOOL, { value: binding, enumerable: false })
  return t
}

/** The file-system binding of a tool made by `createFileTools` (undefined for any other tool). */
export const fileToolBindingOf = (t: unknown): FileToolBinding | undefined =>
  t && typeof t === 'object' ? (t as { [FILE_TOOL]?: FileToolBinding })[FILE_TOOL] : undefined

/** A line range `fs_read` was asked for: 1-based, inclusive; `to` undefined is to the end. */
interface LineRange {
  from: number
  to?: number
}

/** The range of `fs_read`'s arguments, checked - or undefined for the whole file. Throws on a bad one. */
const lineRangeOf = (startLine: unknown, endLine: unknown): LineRange | undefined => {
  if (startLine === undefined && endLine === undefined) return undefined
  const whole = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 1
  if (startLine !== undefined && !whole(startLine))
    throw new Error('startLine is a whole number, 1 or more (1 is the first line)')
  if (endLine !== undefined && !whole(endLine))
    throw new Error('endLine is a whole number, 1 or more')
  const from = (startLine as number | undefined) ?? 1
  const to = endLine as number | undefined
  if (to !== undefined && to < from)
    throw new Error(`endLine (${to}) is before startLine (${from})`)
  return { from, ...(to !== undefined ? { to } : {}) }
}

/**
 * Lines `from`..`to` of a file, after one line that says which they are of how many - and, when
 * they are more than `maxChars`, the whole lines that fit and the line to read on from.
 */
const readLines = (path: string, text: string, range: LineRange, maxChars: number): string => {
  const lines = text.split('\n')
  // A file that ends with a newline has no empty last line to read.
  const count = lines.length > 1 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length
  if (range.from > count)
    throw new Error(
      `"${path}" has ${count} line${count === 1 ? '' : 's'}; startLine ${range.from} is past its end`,
    )
  const last = Math.min(range.to ?? count, count)
  const out: string[] = []
  let size = 0
  let line = range.from
  for (; line <= last; line++) {
    const next = lines[line - 1]
    // At least part of the first line, so a range always gives something to read.
    if (size + next.length + 1 > maxChars && out.length > 0) break
    out.push(next.length > maxChars ? `${next.slice(0, maxChars)}… [line cut]` : next)
    size += next.length + 1
  }
  const shown = line - 1
  const head = `[${path}, lines ${range.from}-${shown} of ${count}]`
  const tail =
    shown < last ? `\n… [truncated at ${maxChars} chars: read on from line ${shown + 1}]` : ''
  return `${head}\n${out.join('\n')}${tail}`
}

/**
 * Tools that give the agent the virtual file system: list, read, write and
 * delete. Listing and reading are marked read-only, so the `ask-writes`
 * consent mode lets them through and asks before writes and deletes.
 * `fs_read` takes an optional line range (`startLine` / `endLine`) for part of a long file.
 */
export const createFileTools = (vfs: VirtualFileSystem, opts: FileToolsOptions = {}): ToolSet => {
  const p = opts.prefix ?? 'fs_'
  const maxRead = opts.maxReadChars ?? 50_000
  const tools: ToolSet = {
    [`${p}list`]: markReadOnly(
      tool({
        description:
          'List the files in the workspace (attachments the user added, files you wrote). Optionally only under a directory prefix.',
        inputSchema: jsonSchema<{ prefix?: string }>({
          type: 'object',
          properties: { prefix: { type: 'string', description: 'Directory prefix, e.g. "/docs"' } },
          additionalProperties: false,
        }),
        execute: async ({ prefix }) =>
          (await vfs.list(prefix || '/')).map((f) => ({
            path: f.path,
            mimeType: f.mimeType,
            size: f.size,
          })),
      }),
    ),
    [`${p}read`]: markReadOnly(
      tool({
        description:
          'Read a text file from the workspace by its path. For part of a long file, pass a line range: startLine (1 is the first line) and endLine (inclusive; to the end when left out).',
        inputSchema: jsonSchema<{ path: string; startLine?: number; endLine?: number }>({
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Absolute path, e.g. "/notes.md"' },
            startLine: {
              type: 'integer',
              minimum: 1,
              description: 'The first line to read (1-based). Leave out for the whole file.',
            },
            endLine: {
              type: 'integer',
              minimum: 1,
              description: 'The last line to read (inclusive). Leave out to read to the end.',
            },
          },
          required: ['path'],
          additionalProperties: false,
        }),
        execute: async ({ path, startLine, endLine }) => {
          const range = lineRangeOf(startLine, endLine)
          const f = await vfs.read(path)
          if (!f) {
            const known = (await vfs.list()).map((x) => x.path).slice(0, 30)
            throw new Error(`no file "${path}"; files: ${known.join(', ') || 'none'}`)
          }
          if (f.encoding === 'base64' && !isTextMime(f.mimeType)) {
            return `"${f.path}" is a binary file (${f.mimeType}, ${f.size} bytes) and cannot be read as text.`
          }
          const text = textContentOf(f)
          if (range) return readLines(f.path, text, range, maxRead)
          return text.length > maxRead
            ? `${text.slice(0, maxRead)}… [truncated ${text.length - maxRead} chars]`
            : text
        },
      }),
    ),
  }
  // What the rules know the tools by: as mounted in the run, else as made here.
  const namesFor = (undo: unknown): FileToolNames => ({
    write: `${p}write`,
    delete: `${p}delete`,
    ...mountedNames(undo),
  })
  bind(tools[`${p}list`], { vfs, op: 'list' })
  bind(tools[`${p}read`], { vfs, op: 'read' })
  if (opts.readOnly) return tools
  // Writes to one path run one after another: an append is a read and then a write, and the AI SDK
  // runs a round's tool calls at the same time - two appends to one file would each read the same
  // text and the second write would drop the first part. Keyed by the normalised path.
  const queues = new Map<string, Promise<unknown>>()
  const serialised = <T>(path: string, fn: () => Promise<T>): Promise<T> => {
    let key: string
    try {
      key = normalizePath(path)
    } catch {
      return fn() // the file system refuses the path itself
    }
    const prev = queues.get(key) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    const tail = next.then(
      () => undefined,
      () => undefined,
    )
    queues.set(key, tail)
    void tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key)
    })
    return next
  }
  tools[`${p}write`] = tool({
    description:
      'Write a text file to the workspace (creates or replaces it). Use it for reports, drafts, data the user should be able to open. A long file goes in parts: the first call writes the beginning, each next one adds a part with append: true.',
    inputSchema: jsonSchema<{
      path: string
      content: string
      mimeType?: string
      append?: boolean
    }>({
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path, e.g. "/reports/summary.md"' },
        content: {
          type: 'string',
          description: 'The file content (with append: true, the part to add at its end)',
        },
        mimeType: { type: 'string', description: 'Optional MIME type (guessed from the name)' },
        append: {
          type: 'boolean',
          description:
            'true: add the content at the end of the existing text file (or create it). Leave out to replace the file.',
        },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    }),
    execute: async ({ path, content, mimeType, append }, options) => {
      const undo = toolUndoOf(options)
      const write = async () => {
        let body = content
        if (append === true) {
          const before = await vfs.read(path)
          if (before && before.encoding === 'base64') {
            throw new Error(`"${before.path}" is a binary file: append adds to text files only`)
          }
          if (before) body = before.content + content
        }
        return changeFile(vfs, path, body, undo, undefined, namesFor(undo), () =>
          vfs.write(path, body, mimeType ? { mimeType } : {}),
        )
      }
      // The turn first: a call waiting for it keeps no place that a call with its turn waits behind.
      const info = await inFileTurn(
        vfs,
        path,
        () => serialised(path, write),
        undo,
        options.abortSignal,
      )
      // Tell the run what was written (a UI shows it in the turn). Only after the write succeeded.
      const run = toolRunContextOf(options)
      run?.emit({
        type: 'file.written',
        path: info.path,
        mediaType: info.mimeType,
        bytes: info.size,
        ...(run.step ? { step: run.step } : {}),
      })
      return { written: info.path, size: info.size }
    },
  })
  tools[`${p}delete`] = tool({
    description: 'Delete a file from the workspace.',
    inputSchema: jsonSchema<{ path: string }>({
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
      additionalProperties: false,
    }),
    execute: async ({ path }, options) => {
      const undo = toolUndoOf(options)
      const remove = () =>
        changeFile(vfs, path, undefined, undo, undefined, namesFor(undo), () => vfs.delete(path))
      const deleted = await inFileTurn(vfs, path, remove, undo, options.abortSignal)
      const run = toolRunContextOf(options)
      if (deleted) {
        run?.emit({
          type: 'file.deleted',
          path: normalizePath(path),
          ...(run.step ? { step: run.step } : {}),
        })
      }
      return { deleted }
    },
  })
  bind(tools[`${p}write`], { vfs, op: 'write' })
  bind(tools[`${p}delete`], { vfs, op: 'delete' })
  withUndo(tools[`${p}write`], (input, room) =>
    canUndoFile(vfs, input, room, 'write', namesFor(room)),
  )
  withUndo(tools[`${p}delete`], (input, room) =>
    canUndoFile(vfs, input, room, 'delete', namesFor(room)),
  )
  return tools
}
