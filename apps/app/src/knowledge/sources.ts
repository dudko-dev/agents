import type { ChatMessageText } from './chunk.ts'
import type { KnowledgeDoc } from './engine.ts'
import { KNOWLEDGE_LIMITS, TEXT_EXTENSIONS, type TextFormat } from './limits.ts'

/**
 * What the index is made of, as the page reads it: which files of the workspace are text it
 * keeps, a file's text, a chat's messages. Pure but for the reads the caller hands in.
 */

/** A file as the workspace lists it. */
export interface FileInfo {
  path: string
  size: number
  updatedAt: number
  mimeType: string
}

/** A file as the workspace reads it. */
export interface FileRecord extends FileInfo {
  content: string
  encoding: 'utf8' | 'base64'
}

/** The workspace, as far as the index needs it (`Workspace` is one). */
export interface FileSource {
  list(prefix?: string): Promise<FileInfo[]>
  read(path: string): Promise<FileRecord | undefined>
}

/** A saved chat as its list has it, and as it is read. */
export interface ChatInfo {
  id: string
  title: string
  updatedAt: number
  messageCount: number
}
export interface ChatRecordLike {
  id: string
  title: string
  updatedAt: number
  messages: readonly { role: string; content: unknown; pending?: boolean }[]
}

/** The saved chats, as far as the index needs them (the React package's `ChatHistoryStore` is one). */
export interface ChatSource {
  list(): Promise<ChatInfo[]>
  get(id: string): Promise<ChatRecordLike | undefined>
}

/** Something the index looks at: a file or a chat, with what says it changed. */
export type Candidate =
  | {
      kind: 'file'
      key: string
      sig: string
      updatedAt: number
      path: string
      format: TextFormat
      size: number
    }
  | { kind: 'chat'; key: string; sig: string; updatedAt: number; chatId: string }

export const fileKey = (path: string) => `file:${path}`
export const chatKey = (id: string) => `chat:${id}`

/** What kind of text a file is, by its extension - or undefined: not one the index reads. */
export const textFormatOf = (path: string): TextFormat | undefined => {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return undefined
  return (TEXT_EXTENSIONS as Record<string, TextFormat>)[name.slice(dot + 1)]
}

/** How many files the index left out, and why. */
export interface Skipped {
  /** Over `maxFileBytes`. */
  tooLarge: number
}

/**
 * The files of the workspace the index keeps: text by extension (pictures, audio, PDFs and other
 * binaries are not - a PDF's text is its converted `.md`), up to `maxFileBytes`. A long PDF's
 * beginning (`report.excerpt.md`, the message's attachment) is left out when its whole text
 * (`report.md`) is there beside it: the same words twice. A scanned PDF has no text to keep: the
 * note its message carried (`scan.scan.md`, which pages went as pictures) is left out beside the
 * PDF (`scan.pdf`) - it is the app's words about the file, not the file's.
 */
export const fileCandidates = (
  files: readonly FileInfo[],
): { candidates: Candidate[]; skipped: Skipped } => {
  const paths = new Set(files.map((f) => f.path))
  const candidates: Candidate[] = []
  let tooLarge = 0
  for (const f of files) {
    const format = textFormatOf(f.path)
    if (!format) continue
    if (/\.excerpt\.md$/i.test(f.path) && paths.has(f.path.replace(/\.excerpt\.md$/i, '.md')))
      continue
    if (/\.scan\.md$/i.test(f.path) && paths.has(f.path.replace(/\.scan\.md$/i, '.pdf'))) continue
    if (f.size > KNOWLEDGE_LIMITS.maxFileBytes) {
      tooLarge++
      continue
    }
    candidates.push({
      kind: 'file',
      key: fileKey(f.path),
      sig: `${f.size}:${f.updatedAt}`,
      updatedAt: f.updatedAt,
      path: f.path,
      format,
      size: f.size,
    })
  }
  return { candidates, skipped: { tooLarge } }
}

/** The saved chats the index keeps (each by what says it changed). */
export const chatCandidates = (chats: readonly ChatInfo[]): Candidate[] =>
  chats
    .filter((c) => typeof c.id === 'string' && c.id && c.messageCount > 0)
    .map((c) => ({
      kind: 'chat' as const,
      key: chatKey(c.id),
      sig: `${c.updatedAt}:${c.messageCount}`,
      updatedAt: c.updatedAt,
      chatId: c.id,
    }))

/** A file's content as text: UTF-8 as stored, or decoded from base64. Undefined when it is not text. */
export const fileText = (file: FileRecord): string | undefined => {
  let text: string
  if (file.encoding === 'utf8') text = file.content
  else {
    try {
      const bin = atob(file.content)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    } catch {
      return undefined
    }
  }
  // A file named like text that is not (NUL bytes): not indexed.
  if (text.includes('\u0000')) return undefined
  return text.startsWith('\uFEFF') ? text.slice(1) : text
}

/**
 * A chat's messages as the index keeps them: the text of the person's and the assistant's
 * messages (no tool calls, no attachments), each cut at `maxMessageChars`, the newest first up to
 * `maxChatChars` (`partial` when older ones did not fit), back in their order.
 */
export const chatMessages = (
  record: ChatRecordLike,
): { messages: ChatMessageText[]; partial: boolean } => {
  const all: ChatMessageText[] = []
  record.messages.forEach((m, index) => {
    if ((m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') return
    const text = m.content.slice(0, KNOWLEDGE_LIMITS.maxMessageChars)
    if (text.trim()) all.push({ index, role: m.role, text })
  })
  const kept: ChatMessageText[] = []
  let size = 0
  let partial = false
  for (let i = all.length - 1; i >= 0; i--) {
    if (size + all[i].text.length > KNOWLEDGE_LIMITS.maxChatChars) {
      partial = true
      break
    }
    size += all[i].text.length
    kept.unshift(all[i])
  }
  return { messages: kept, partial }
}

/**
 * The document of a candidate, read: its text, or null when there is none to index - or undefined
 * when it was NOT read: a listed file or chat answered nothing (gone since the listing, or a store
 * that cannot give its bytes just now). Nothing is known of it then.
 */
export const readCandidate = async (
  c: Candidate,
  files: FileSource,
  chats: ChatSource,
): Promise<KnowledgeDoc | null | undefined> => {
  if (c.kind === 'file') {
    const file = await files.read(c.path)
    if (!file) return undefined
    const text = fileText(file)
    if (text === undefined || !text.trim()) return null
    return {
      kind: 'file',
      key: c.key,
      // As read: a write between the listing and the read is the one indexed.
      sig: `${file.size}:${file.updatedAt}`,
      updatedAt: file.updatedAt,
      path: c.path,
      format: c.format,
      text,
    }
  }
  const record = await chats.get(c.chatId)
  if (!record) return undefined
  const { messages, partial } = chatMessages(record)
  if (!messages.length) return null
  return {
    kind: 'chat',
    key: c.key,
    sig: c.sig,
    updatedAt: c.updatedAt,
    chatId: c.chatId,
    title: typeof record.title === 'string' ? record.title : '',
    messages,
    ...(partial ? { partial: true } : {}),
  }
}
