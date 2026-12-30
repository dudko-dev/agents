import type { AgentLabels } from './labels.js'
import type { AgentUiState } from './types.js'

/**
 * Pure helpers behind `<AgentComposer>`: slash commands, attachments, notices
 * and the elapsed-time label. No React, no DOM — unit-tested on their own.
 */

/** A command offered when the input starts with "/". */
export interface SlashCommand {
  /** Typed after the slash, e.g. "compact" for "/compact". */
  name: string
  description: string
  /**
   * 'action' runs at once on Enter (e.g. /compact); 'prefix' stays in the
   * input and rewrites the goal on submit (e.g. /chess-coach <goal>).
   */
  kind?: 'action' | 'prefix'
  /**
   * For 'action' commands: whether it needs text after its name. `'optional'` (the default) runs
   * at once - picked from the "/" menu, or on Enter - with whatever follows the name (often
   * nothing: /compact). `'required'` (e.g. /orchestrate <task>): picked from the menu it puts
   * "/name " in the box and focuses it, as a 'prefix' command does; Enter with nothing after the
   * name keeps the box and says what to type (the `commandNeedsText` label and `argsHint`); Enter
   * with text runs it and clears the box. 'prefix' commands always need text (or an attachment).
   */
  args?: 'optional' | 'required'
  /**
   * For 'action' commands: whether the text after the name is one it can take. Text it refuses is
   * not run: the box stays and the notice says what to type (`argsHint`, else `description`).
   */
  accepts?: (args: string) => boolean
  /**
   * What to write after the name, in the host's words ("Describe the task for the graph of
   * agents."): said when the command is picked and when Enter finds nothing after the name.
   * Without it the notice names the command's `description`.
   */
  argsHint?: string
  /**
   * Texts the person can take with one click where the command asks for its text (picked from the
   * menu, or Enter with nothing after the name): each a button in that notice, named by its first
   * line (`commandUseExample`), that puts "/name " and the text in the box - editable, NOT sent.
   * For a command whose text is easier shown than said (a task for a graph of agents, say).
   */
  examples?: string[]
  /** For 'action' commands: what to do (receives the text after the name). */
  run?: (args: string) => void | Promise<void>
  /** For 'prefix' commands: the goal to send, built from the text after the name. */
  transform?: (args: string) => string
  /** Grouping label in the palette ("Commands", "Skills", …). */
  group?: string
}

/** "/name rest of text" → { name, args }; undefined unless the text starts with "/". */
export const parseSlash = (text: string): { name: string; args: string } | undefined => {
  const m = /^\/([\w-]*)(?:\s+([\s\S]*))?$/.exec(text.trimStart())
  return m ? { name: m[1].toLowerCase(), args: (m[2] ?? '').trim() } : undefined
}

/** What pressing Enter does while the agent is working (see {@link steerIntent}). */
export type SteerIntent =
  /** The agent is idle: submit as usual. */
  | 'idle'
  /** Say it to the running agent. */
  | 'steer'
  /** There are attachments, which cannot be added to a run that is going. */
  | 'attachments'
  /** Nothing to do (empty, a slash command, or steering is switched off). */
  | 'ignore'

/**
 * Decide what Enter means while the agent works: text goes to the running agent,
 * files cannot (they are sent with the next message), a "/command" is not a message,
 * and a host that switched steering off gets the old behaviour (nothing happens).
 */
export const steerIntent = (input: {
  /** The trimmed text. */
  raw: string
  busy: boolean
  steering: boolean
  hasAttachments: boolean
}): SteerIntent => {
  if (!input.busy) return 'idle'
  if (!input.steering) return 'ignore'
  if (!input.raw && !input.hasAttachments) return 'ignore'
  if (parseSlash(input.raw)) return 'ignore'
  return input.hasAttachments ? 'attachments' : 'steer'
}

/** What a send (Enter or the Send button) does when the agent is not working (see {@link notReadyIntent}). */
export type NotReadyIntent =
  /** The agent is ready: send now. */
  | 'send'
  /** The agent is starting: remember the send and make it when the agent is ready. */
  | 'wait'
  /** The send cannot go and is not remembered: say why ({@link NotReadyReason}), keep the text. */
  | 'refuse'
  /** Nothing to send (an empty box): nothing happens, as before. */
  | 'ignore'

/** Why a send cannot go now. */
export type NotReadyReason =
  /** The host turned the composer off (`disabled`). */
  | 'disabled'
  /** The agent could not be built (`status === 'error'`). */
  | 'failed'
  /** There is no agent: nothing is being built (no model yet, say). */
  | 'unavailable'

/** What decides {@link notReadyIntent} and {@link waitingSendStep}. */
export interface NotReadyInput {
  /** The agent's status as the composer shows it (`useAgent().status`). */
  status: AgentUiState['status']
  /** The agent can take a run now (`useAgent().isReady`). */
  ready: boolean
  /** The host turned the composer off. */
  disabled: boolean
}

/**
 * Decide what a send means when the agent is not working: a ready agent takes it now; one that
 * is starting takes it when it is ready (the composer remembers it, keeping the text in the box);
 * every other state refuses it out loud - never a send that does nothing and says nothing.
 * A run that goes on is {@link steerIntent}'s, decided before this.
 */
export const notReadyIntent = (input: NotReadyInput & { hasContent: boolean }): NotReadyIntent => {
  if (!input.hasContent) return 'ignore'
  if (input.disabled) return 'refuse'
  if (input.ready) return 'send'
  if (input.status === 'initializing') return 'wait'
  return 'refuse'
}

/** Why a send is refused now (the words of the notice). */
export const notReadyReason = (
  input: Pick<NotReadyInput, 'status' | 'disabled'>,
): NotReadyReason =>
  input.disabled ? 'disabled' : input.status === 'error' ? 'failed' : 'unavailable'

/** What becomes of a remembered send as the agent's state changes. */
export type WaitingSendStep =
  /** Still starting (or another tab's run holds the conversation): keep waiting. */
  | 'wait'
  /** Ready: send what is in the box now. */
  | 'send'
  /** The agent could not start: the wait ends, nothing is sent, the text stays. */
  | 'failed'
  /** Anything else (turned off, no agent any more): the wait ends, nothing is sent. */
  | 'stop'

/** Where a remembered send stands now (see {@link notReadyIntent}). */
export const waitingSendStep = (input: NotReadyInput): WaitingSendStep => {
  if (input.disabled) return 'stop'
  if (input.ready) return 'send'
  if (input.status === 'initializing' || input.status === 'running') return 'wait'
  if (input.status === 'error') return 'failed'
  return 'stop'
}

/** Whether a command takes the text after its name: a 'prefix' command, or `args: 'required'`. */
export const commandNeedsText = (cmd: Pick<SlashCommand, 'kind' | 'args'>): boolean =>
  cmd.kind === 'prefix' || cmd.args === 'required'

/**
 * What picking a command from the "/" menu does: `'prefill'` - "/name " goes into the box, focused,
 * for the text the command needs; `'run'` - it runs at once (with no text: what is typed while the
 * menu is open is the name).
 */
export const commandPickAction = (cmd: Pick<SlashCommand, 'kind' | 'args'>): 'prefill' | 'run' =>
  commandNeedsText(cmd) ? 'prefill' : 'run'

/** What Enter on "/name text" does (see {@link commandSubmitIntent}). */
export type CommandSubmitIntent =
  /** An 'action' command: run it with the text, clear the box. */
  | 'run'
  /** A 'prefix' command: send the goal it builds. */
  | 'send'
  /** Nothing after a name that needs text, or text it cannot take: keep the box and say what to type - never silent. */
  | 'needs-text'
  /** No such command: nothing happens, the text stays. */
  | 'unknown'

/**
 * Decide what Enter means for a "/command": an action runs (unless it needs text and has none),
 * a prefix command sends what it builds (it needs text, or an attachment to send).
 */
export const commandSubmitIntent = (input: {
  command: Pick<SlashCommand, 'kind' | 'args' | 'accepts'> | undefined
  /** The text after the name, trimmed. */
  args: string
  hasAttachments: boolean
}): CommandSubmitIntent => {
  const { command, args } = input
  if (!command) return 'unknown'
  if (command.kind === 'prefix') return args || input.hasAttachments ? 'send' : 'needs-text'
  if (command.args === 'required' && !args) return 'needs-text'
  return command.accepts && !command.accepts(args) ? 'needs-text' : 'run'
}

/** The words of the notice for a command that needs text: the label, then the host's hint. */
export const commandNeedsTextNotice = (
  cmd: Pick<SlashCommand, 'name' | 'description' | 'argsHint'>,
  labels: Pick<AgentLabels, 'commandNeedsText'>,
): string => {
  const hint = (cmd.argsHint ?? cmd.description).trim()
  const said = labels.commandNeedsText(cmd.name)
  return hint ? `${said} ${hint}` : said
}

/** The longest title an example's button shows (its first line, cut with an ellipsis). */
export const COMMAND_EXAMPLE_TITLE_MAX = 80

/** What an example's button is named by: its first line, without a closing colon, cut. */
export const commandExampleTitle = (example: string): string => {
  const first = (example.trim().split(/\r?\n/)[0] ?? '').trim().replace(/[:：]\s*$/, '')
  return first.length > COMMAND_EXAMPLE_TITLE_MAX
    ? `${first.slice(0, COMMAND_EXAMPLE_TITLE_MAX - 1).trimEnd()}…`
    : first
}

/** What the box holds once an example is taken: the command and the example, lines kept. */
export const commandWithExample = (cmd: Pick<SlashCommand, 'name'>, example: string): string =>
  `/${cmd.name} ${example.trim()}`

/** Commands matching what was typed after "/" — name prefix first, then substring. */
export const filterCommands = (commands: SlashCommand[], query: string): SlashCommand[] => {
  const q = query.toLowerCase()
  if (!q) return commands
  const starts = commands.filter((c) => c.name.toLowerCase().startsWith(q))
  const contains = commands.filter(
    (c) =>
      !starts.includes(c) &&
      (c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)),
  )
  return [...starts, ...contains]
}

/**
 * Something attached to the next message:
 * - `text` — its content is inlined into the goal (works with every model);
 * - `image` / `pdf` / `file` — sent to the model as a file part (needs a model
 *   that takes that kind — see the core's `agent.capabilities`).
 */
export interface ComposerAttachment {
  id: string
  name: string
  kind: 'text' | 'image' | 'pdf' | 'file'
  mediaType: string
  /** Text content (kind 'text'). */
  text?: string
  /** Data URL (kinds image / pdf / file). */
  dataUrl?: string
  bytes: number
  /** Where it was saved in the virtual file system, if it was. */
  path?: string
  /** "converted from report.pdf" and the like. */
  note?: string
  /** A recording's length in milliseconds (a voice message). */
  durationMs?: number
  /**
   * A text the host made (`convertFile`): it carries its own note and goes to the model as it is,
   * never cut to an excerpt by `longText` (the host decides how much of a document goes).
   */
  converted?: boolean
}

/** The kind of an attachment from its media type and name. */
export const attachmentKindOf = (mediaType: string, name: string): ComposerAttachment['kind'] => {
  if (mediaType.startsWith('image/')) return 'image'
  if (mediaType === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf'
  if (
    mediaType.startsWith('text/') ||
    /json|xml|yaml|javascript|typescript|csv|markdown|x-sh|sql|toml/.test(mediaType) ||
    /\.(txt|md|markdown|json|csv|tsv|ya?ml|xml|html?|css|m?[jt]sx?|py|sh|log|sql|toml|ini|env)$/i.test(
      name,
    )
  ) {
    return 'text'
  }
  return 'file'
}

/** What `withAttachments` does with a long text attachment (`<AgentComposer longText>`). */
export interface AttachmentTextOptions {
  /**
   * OFF unless given. A text attachment longer than this many characters that was saved in the
   * workspace (`path`) goes as its BEGINNING with a note naming the file that holds it whole -
   * never whole. Only for an agent that can read the file: the core's `createFileTools` over the
   * same workspace (its `fs_read`, or the name `readTool` gives). One the host converted
   * (`converted`), or one without a `path`, goes whole.
   */
  excerptChars?: number
  /** The tool the note tells the model to read on with (default `fs_read`: `createFileTools`' prefix + `read`). */
  readTool?: string
}

/** The beginning of a long text, cut at a line's end when one is in its second half. */
export interface TextExcerpt {
  text: string
  /** The line the excerpt ends in (1-based). */
  lastLine: number
  /** Whether that line is whole in the excerpt (false: it is cut inside it). */
  lineWhole: boolean
  /** Lines of the whole text, counted as the core's `fs_read` counts them (a last line break
   * starts no line). */
  totalLines: number
}

/** A text's lines as the core's `fs_read` counts them: a text that ends with a line break has no
 * empty last line. */
export const lineCountOf = (text: string): number => {
  const lines = text.split('\n')
  return lines.length > 1 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length
}

/**
 * At most `maxChars` characters from the start of `text`: at the last line break when it is in
 * the second half of them (a model reads on by line), never in the middle of a surrogate pair.
 */
export const textExcerpt = (text: string, maxChars: number): TextExcerpt => {
  const totalLines = lineCountOf(text)
  if (text.length <= maxChars) return { text, lastLine: totalLines, lineWhole: true, totalLines }
  let end = Math.max(0, Math.floor(maxChars))
  const code = text.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  const head = text.slice(0, end)
  const lineEnd = head.lastIndexOf('\n')
  const atLine = lineEnd >= end / 2
  const cut = atLine ? head.slice(0, lineEnd) : head
  const lastLine = cut.split('\n').length
  return { text: cut, lastLine, lineWhole: atLine, totalLines }
}

/**
 * The note in front of an excerpt (for the MODEL, in English like the rest of the goal): how much
 * of the text this is, and how to read on. The file's path is NOT in it - the block's heading
 * names it once (a host that renames a placed file rewrites each mention it counts).
 */
export const excerptNote = (
  excerpt: TextExcerpt,
  totalChars: number,
  readTool = 'fs_read',
): string => {
  const from = excerpt.lineWhole ? excerpt.lastLine + 1 : excerpt.lastLine
  return `[This is only the beginning of a long text: the first ${excerpt.text.length} of ${totalChars} characters (lines 1-${excerpt.lastLine} of ${excerpt.totalLines}${excerpt.lineWhole ? '' : `, line ${excerpt.lastLine} cut`}). The whole text is in the file named above - read on with ${readTool} from line ${from} (startLine / endLine), or search it, only when the answer needs it.]`
}

/**
 * The goal the agent receives: the typed text followed by each attached TEXT
 * file in a fenced block. Binary attachments travel as file parts instead; the
 * ones saved in the workspace (`path`) are named with it, so a tool can take
 * the file itself (`generate_image`'s reference pictures). With `excerptChars`,
 * a long text saved in the workspace goes as its beginning and the file's path
 * (`AttachmentTextOptions`).
 */
export const withAttachments = (
  text: string,
  files: ComposerAttachment[],
  options: AttachmentTextOptions = {},
): string => {
  const texts = files.filter((f) => f.kind === 'text' && f.text !== undefined)
  // A picture or a file the model gets as itself: where it is in the workspace, so that a tool
  // can take it by its path (generate_image's reference pictures, a PDF to convert).
  const saved = files.filter((f) => f.kind !== 'text' && f.path)
  if (texts.length === 0 && saved.length === 0) return text
  const limit = options.excerptChars
  const blocks = texts.map((f) => {
    const whole = f.text as string
    const cuts = limit !== undefined && f.path !== undefined && !f.converted && whole.length > limit
    const excerpt = cuts ? textExcerpt(whole, limit) : undefined
    const body = excerpt ? excerpt.text : whole
    const fence = body.includes('```') ? '~~~' : '```'
    if (excerpt)
      return `### ${f.name} (its beginning; the whole text: ${f.path})\n${excerptNote(excerpt, whole.length, options.readTool)}\n${fence}\n${body}\n${fence}`
    const where = f.path ? ` (also saved as ${f.path})` : ''
    return `### ${f.name}${where}\n${fence}\n${body}\n${fence}`
  })
  const kind = (f: ComposerAttachment) =>
    f.kind === 'image' ? 'picture' : f.kind === 'pdf' ? 'PDF' : 'file'
  const lines = saved.map(
    (f) => `- ${kind(f)} "${f.name.replace(/["\s]+/g, ' ').trim()}" (also saved as ${f.path})`,
  )
  return [
    text,
    ...(blocks.length ? [`Attached file(s):\n${blocks.join('\n\n')}`] : []),
    ...(lines.length ? [`Also attached:\n${lines.join('\n')}`] : []),
  ].join('\n\n')
}

/**
 * The size bounds of an attachment (`<AgentComposer attachments={…}>`; these are the defaults).
 * - `maxBytes`: what is SENT. A file that goes as it is, by its size; one the composer transforms
 *   first, by the result - an image it downscales (a 13 MB photo goes as a few hundred KB), a
 *   file the host's `convertFile` turns into text (a 30 MB PDF goes as its Markdown).
 * - `maxSourceBytes`: the ORIGINAL of one it transforms, judged before it is read or decoded.
 * - `imageMaxSourcePixels`: the original of an image it downscales, by the pixels its header
 *   declares (`imageSizeOf`) - a decoded picture takes ~4 bytes a pixel. A format whose header is
 *   not read is held to the bytes only.
 * - `maxImages` / `maxTotalBytes`: ONE message - its pictures, and what all its attachments carry
 *   together (`messageOverLimit`), so a batch never meets the provider's request-size error.
 */
export interface AttachmentBounds {
  maxBytes: number
  maxSourceBytes: number
  imageMaxSourcePixels: number
  maxImages: number
  maxTotalBytes: number
}

export const ATTACHMENT_BOUNDS: AttachmentBounds = {
  maxBytes: 20 * 1024 * 1024,
  // The largest JPEGs a phone writes (a 200 MP shot: ~20-40 MB) pass, and a long PDF with its
  // pictures; past this it is read into memory for nothing the model would get.
  maxSourceBytes: 50 * 1024 * 1024,
  // The largest phone sensor (200 MP: 16320 × 12240) passes, ~800 MB decoded; past this is a
  // scan, a render or a decompression bomb (a PNG of a few KB can declare 30000 × 30000 px).
  imageMaxSourcePixels: 200_000_000,
  // Under what the providers take in one request (Anthropic: 100 pictures, 32 MB; OpenAI: 50 MB).
  maxImages: 20,
  maxTotalBytes: 20 * 1024 * 1024,
}

/**
 * How an attachment goes to the model: `'convert'` - as the text the host's `convertFile` makes
 * of it (`converts`: the composer will call it for this file); `'downscale'` - an image of a type
 * the composer draws smaller (not GIF - animated - or SVG - drawn at any size), while
 * `imageMaxDimension` is not false; `'none'` - as it is.
 */
export type AttachmentTransform = 'none' | 'downscale' | 'convert'

export const attachmentTransformOf = (input: {
  kind: ComposerAttachment['kind']
  mediaType: string
  imageMaxDimension: number | false
  converts: boolean
}): AttachmentTransform =>
  input.converts
    ? 'convert'
    : input.kind === 'image' &&
        input.imageMaxDimension !== false &&
        input.mediaType !== 'image/gif' &&
        input.mediaType !== 'image/svg+xml'
      ? 'downscale'
      : 'none'

/** The bound an attachment is over, and its value (bytes or pixels). */
export type AttachmentOverLimit = { bound: 'bytes' | 'pixels'; limit: number }

/**
 * Which bound an attachment is over, or undefined. `stage` is when it is judged: `'original'` -
 * the file as picked (and, for an image to downscale, its pixels when known); `'sent'` - what
 * goes to the model (the downscaled image, the converted text, or the file as it is). The
 * original of one the composer transforms is held to `maxSourceBytes` - never below `maxBytes`,
 * so nothing that passed before is refused for its size - and an image's to
 * `imageMaxSourcePixels`; what is sent, to `maxBytes`. One it does not transform: `maxBytes` on
 * the original, as it is.
 */
export const attachmentOverLimit = (
  file: { bytes: number; pixels?: number },
  stage: 'original' | 'sent',
  transform: AttachmentTransform,
  bounds: AttachmentBounds,
): AttachmentOverLimit | undefined => {
  if (stage === 'original' && transform !== 'none') {
    const sourceBytes = Math.max(bounds.maxSourceBytes, bounds.maxBytes)
    if (file.bytes > sourceBytes) return { bound: 'bytes', limit: sourceBytes }
    if (
      transform === 'downscale' &&
      file.pixels !== undefined &&
      file.pixels > bounds.imageMaxSourcePixels
    )
      return { bound: 'pixels', limit: bounds.imageMaxSourcePixels }
    return undefined
  }
  return file.bytes > bounds.maxBytes ? { bound: 'bytes', limit: bounds.maxBytes } : undefined
}

/**
 * Which limit of ONE message adding `next` to the attachments already in it would break:
 * `'images'` - it is a picture and `maxImages` are there; `'bytes'` - what they would carry
 * together is over `maxTotalBytes`. Each counts as it goes (`bytes`): a picture as downscaled, a
 * converted file as its text, a text file as itself. undefined: it fits.
 */
export const messageOverLimit = (
  inMessage: readonly Pick<ComposerAttachment, 'kind' | 'bytes'>[],
  next: Pick<ComposerAttachment, 'kind' | 'bytes'>,
  bounds: Pick<AttachmentBounds, 'maxImages' | 'maxTotalBytes'>,
): 'images' | 'bytes' | undefined => {
  if (
    next.kind === 'image' &&
    inMessage.filter((a) => a.kind === 'image').length >= bounds.maxImages
  )
    return 'images'
  const total = inMessage.reduce((n, a) => n + a.bytes, 0)
  return total + next.bytes > bounds.maxTotalBytes ? 'bytes' : undefined
}

/** The transcript label for a message with attachments. */
export const attachmentLabel = (text: string, files: ComposerAttachment[]): string =>
  files.length ? `${text}\n📎 ${files.map((f) => f.name).join(', ')}` : text

/**
 * Can the current model take this attachment? Returns the reason it can't
 * (an actionable sentence), or undefined. `caps` is the core agent's
 * `capabilities` (true / false / undefined per kind; undefined = will try).
 */
export const attachmentRefusal = (
  kind: ComposerAttachment['kind'],
  caps: { images?: boolean; pdf?: boolean; files?: boolean } | undefined,
  canConvertPdf = false,
): string | undefined => {
  if (kind === 'text' || !caps) return undefined
  if (kind === 'image' && caps.images === false) {
    return "This model can't see images — switch to a vision-capable model (Gemini, Claude, GPT-4o/5) to attach one."
  }
  if (kind === 'pdf' && caps.pdf === false && !canConvertPdf) {
    return "This model can't read PDF files — convert it to text first, or switch to Gemini, Claude or GPT-4o/5."
  }
  if (kind === 'file' && caps.files === false) {
    return "This model can't take file attachments — paste the text instead."
  }
  return undefined
}

/** One run of a chip menu's rows that share a `section` (none: rows drawn without a heading). */
export interface MenuSection<T> {
  section?: string
  options: T[]
}

/**
 * A chip menu's rows as the menu draws them: each run of rows that share a `section` under one
 * heading, in the order given (the host orders them - the keyboard goes the same way). A section
 * that comes back later is a new run: rows are never moved. Pure.
 */
export const menuSections = <T extends { section?: string }>(
  options: readonly T[],
): MenuSection<T>[] => {
  const out: MenuSection<T>[] = []
  for (const option of options) {
    const section = option.section || undefined
    const last = out[out.length - 1]
    if (last && last.section === section) last.options.push(option)
    else out.push({ ...(section ? { section } : {}), options: [option] })
  }
  return out
}

/**
 * The row a key moves to in a menu of `count` rows from row `index` (-1: none focused): ArrowDown /
 * ArrowUp to the next / previous (around the ends), Home / End to the first / last. Undefined for
 * any other key, or an empty menu. Pure.
 */
export const menuKeyTarget = (key: string, index: number, count: number): number | undefined => {
  if (count <= 0) return undefined
  switch (key) {
    case 'ArrowDown':
      return index < 0 ? 0 : (index + 1) % count
    case 'ArrowUp':
      return index < 0 ? count - 1 : (index - 1 + count) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return undefined
  }
}

/** 950 → "0s", 61_000 → "1m 1s", 3_725_000 → "1h 2m". */
export const formatElapsed = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

/** A banner above the input. */
export interface ComposerNotice {
  /** Stable per occurrence, so a dismissal sticks until something new happens. */
  id: string
  tone: 'info' | 'warn' | 'error'
  text: string
}

const kTokens = (n: number): string =>
  n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : `${n}`

/** The banner texts (override for another language). */
export interface NoticeTexts {
  /** A limit stopped the run; `kind` is 'input' | 'output' | 'reasoning' | 'total' | 'tool-calls'. */
  limit: (kind: string, used: number, cap: number) => string
  /** The context was compacted. */
  compacted: (scope: string, before: number, after: number) => string
}

export const defaultNoticeTexts: NoticeTexts = {
  limit: (kind, used, cap) => {
    const calls = kind === 'tool-calls'
    const what = calls ? 'Tool-call' : `${kind[0].toUpperCase()}${kind.slice(1)}-token`
    const amount = calls ? `${used}/${cap} calls` : `${kTokens(used)}/${kTokens(cap)} tokens`
    return `${what} limit reached · ${amount} — the agent stopped early and answered with what it had`
  },
  compacted: (scope, before, after) =>
    `Context compacted (${scope}) · ${kTokens(before)} → ${kTokens(after)} tokens`,
}

/**
 * The notices worth a banner for the current run: a limit that stopped it, the
 * latest compaction, a failure to start. Pure — derived from the UI state.
 */
export const noticesOf = (
  state: AgentUiState,
  texts: Partial<NoticeTexts> = {},
): ComposerNotice[] => {
  const t = { ...defaultNoticeTexts, ...texts }
  const out: ComposerNotice[] = []
  if (state.status === 'error' && state.error) {
    out.push({ id: `error:${state.error}`, tone: 'error', text: state.error })
  }
  if (state.budget) {
    const b = state.budget
    out.push({
      id: `budget:${state.goal ?? ''}:${b.kind}:${b.cap}`,
      tone: 'warn',
      text: t.limit(b.kind, b.tokens, b.cap),
    })
  }
  const last = state.compactions.at(-1)
  if (last) {
    out.push({
      id: `compact:${state.compactions.length}:${last.beforeTokens}:${last.afterTokens}`,
      tone: 'info',
      text: t.compacted(last.scope, last.beforeTokens, last.afterTokens),
    })
  }
  return out
}

/** A recording's length as a clock: `0:07`, `12:30`, `1:02:05`. */
export const formatClock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`
}

/**
 * What to say of a microphone or dictation failure: the recognizer's own words when it gave some
 * (a host's transcription error, already in its language), else the label of the code - a refused
 * permission says how to allow it again.
 */
export const micProblemText = (
  code: string | undefined,
  message: string | undefined,
  labels: Pick<
    AgentLabels,
    'micDenied' | 'micMissing' | 'micBusy' | 'micUnsupported' | 'dictationFailed' | 'microphone'
  >,
): string => {
  if (code === 'not-allowed' || code === 'service-not-allowed') return labels.micDenied
  if (code === 'audio-capture') return labels.micMissing
  if (code === 'busy') return labels.micBusy
  if (code === 'unsupported') return labels.micUnsupported
  if (message) return message
  return code && code !== 'transcription' && code !== 'failed'
    ? `${labels.dictationFailed} (${code})`
    : labels.dictationFailed
}

/** A voice message's file name, from when it was recorded: `voice-2026-11-29-1052.webm`. */
export const voiceMessageName = (at: Date, extension: string): string => {
  const two = (n: number) => String(n).padStart(2, '0')
  return `voice-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(
    at.getHours(),
  )}${two(at.getMinutes())}${two(at.getSeconds())}.${extension}`
}

// ── the message box's limit (`<AgentComposer longText>`) ─────────────────────

/** The counter shows from this share of the limit on ("3,650 / 4,000"). */
export const INPUT_COUNTER_FROM = 0.9

/** Whether the counter is shown for `count` characters of `max`. */
export const inputCounterShown = (count: number, max: number): boolean =>
  count >= Math.ceil(max * INPUT_COUNTER_FROM)

/**
 * A text's length as the box will hold it: a textarea keeps every line break as one `\n` (a
 * pasted CRLF or CR becomes LF), and its value is counted in UTF-16 code units - what the
 * counter shows and the limit is judged by (an emoji is 2, a letter 1, in every browser).
 */
export const boxLength = (text: string): number => text.replace(/\r\n?/g, '\n').length

/**
 * Whether inserting `inserted` into `current` over its selection `[start, end)` keeps the box
 * within `max` characters (`boxLength`).
 */
export const insertionFits = (
  current: string,
  start: number,
  end: number,
  inserted: string,
  max: number,
): boolean => current.length - Math.max(0, end - start) + boxLength(inserted) <= max

/**
 * Whether `text` is ONE character as a person types it: one grapheme (a letter, an emoji with its
 * modifiers, a line break) - what a key press inserts. At the limit that is typing, and it stops;
 * anything longer is never cut.
 */
export const isOneCharacter = (text: string): boolean => {
  if (text.length === 0) return false
  if (text.length === 1) return true
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter
  if (Segmenter) {
    const it = new Segmenter(undefined, { granularity: 'grapheme' })
      .segment(text)
      [Symbol.iterator]()
    it.next()
    return it.next().done === true
  }
  return [...text].length === 1
}

/**
 * Where text goes in a box with a limit:
 * - `'insert'` - into the box: it fits (or there is no limit);
 * - `'stop'` - nowhere, silently: ONE character typed into a full box (`fromBox`: it came through
 *   the box's own editing - a key, a paste of one letter) - typing stops at the limit;
 * - `'attach'` - the WHOLE of it as a text attachment (never cut);
 * - `'refuse'` - nowhere, said in words: attachments are off.
 * Dictation and a draft are not `fromBox`: a single dictated word is attached, never dropped.
 */
export const longTextRoute = (input: {
  current: string
  start: number
  end: number
  inserted: string
  max: number | undefined
  attachments: boolean
  fromBox?: boolean
}): 'insert' | 'stop' | 'attach' | 'refuse' => {
  if (input.max === undefined) return 'insert'
  if (insertionFits(input.current, input.start, input.end, input.inserted, input.max))
    return 'insert'
  if (input.fromBox && isOneCharacter(input.inserted)) return 'stop'
  return input.attachments ? 'attach' : 'refuse'
}

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff

/**
 * What an edit the composer could not stop beforehand inserted (an IME's commit, an insertion
 * whose `beforeinput` cannot be cancelled): the part of `next` that is not in `prev`, found by
 * their common start and end - around the caret, never splitting a surrogate pair. Undefined
 * when the box is within `max`, or did not grow (a deletion is never taken back).
 */
export const overflowOf = (
  prev: string,
  next: string,
  max: number,
): { inserted: string } | undefined => {
  if (next.length <= max || next.length <= prev.length) return undefined
  let head = 0
  const most = Math.min(prev.length, next.length)
  while (head < most && prev.charCodeAt(head) === next.charCodeAt(head)) head += 1
  if (head > 0 && isHigh(next.charCodeAt(head - 1)) && isLow(next.charCodeAt(head))) head -= 1
  let tail = 0
  while (
    tail < most - head &&
    prev.charCodeAt(prev.length - 1 - tail) === next.charCodeAt(next.length - 1 - tail)
  )
    tail += 1
  const to = next.length - tail
  if (tail > 0 && isLow(next.charCodeAt(to)) && isHigh(next.charCodeAt(to - 1))) tail -= 1
  return { inserted: next.slice(head, next.length - tail) }
}

/**
 * The name of a text attachment the composer made from a paste or a dictation, by when it was
 * made in local time: `pasted-2026-11-30-140509.txt` (`-2`, `-3`… when the message already holds
 * that name: two pastes in one second must not land in one file). `.txt`: it is plain text as it
 * was given - not Markdown (a paste of code or a log is no document) - and every reader of the
 * workspace (`fs_read`, a search index, a preview) takes it as text.
 */
export const longTextName = (
  at: Date,
  kind: 'pasted' | 'dictation' = 'pasted',
  taken: readonly string[] = [],
): string => {
  const two = (n: number) => String(n).padStart(2, '0')
  const stem = `${kind}-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(
    at.getHours(),
  )}${two(at.getMinutes())}${two(at.getSeconds())}`
  let name = `${stem}.txt`
  for (let n = 2; taken.includes(name); n += 1) name = `${stem}-${n}.txt`
  return name
}

// ── saving a message's attachments (`<AgentComposer files>`) ────────────────

/** What `saveAttachments` needs of a workspace (the core's `VirtualFileSystem` has it). */
export interface AttachmentFiles {
  read(path: string): Promise<unknown>
  write(path: string, content: string, opts?: { mimeType?: string }): Promise<unknown>
  writeDataUrl(path: string, dataUrl: string): Promise<unknown>
  delete(path: string): Promise<unknown>
  /**
   * A workspace that NAMES a message's attachments itself gives this, and then it decides where
   * each one goes: it is asked for `/attachments/<name>` and answers where the file is - never
   * over another file (beside it, `-2`…; or the very same file already there, `created: false`,
   * which is then never deleted again). The composer names THAT path to the model. Without it the
   * composer picks a name no file has (`freeAttachmentPath`) and writes there.
   */
  saveAttachment?(
    path: string,
    content: string,
    opts: { mimeType: string; encoding: 'utf8' | 'base64' },
  ): Promise<{ path: string; created: boolean }>
}

/** A data URL's parts as the core's `writeDataUrl` reads them (base64 or URL-encoded text). */
export const dataUrlParts = (
  dataUrl: string,
): { content: string; encoding: 'utf8' | 'base64'; mimeType: string } => {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl)
  if (!m) throw new Error('not a data URL')
  const mimeType = m[1] ?? 'application/octet-stream'
  return m[2]
    ? { content: m[3], encoding: 'base64', mimeType }
    : { content: decodeURIComponent(m[3]), encoding: 'utf8', mimeType }
}

/**
 * One path segment out of an attachment's name (`a b.txt` → `a_b.txt`): letters and digits of any
 * script stay, and a name over 80 characters is cut before its extension.
 */
export const attachmentFileName = (name: string): string => {
  const cleaned = [...name.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '_')]
  if (cleaned.length <= 80) return cleaned.join('') || 'file'
  const dot = cleaned.lastIndexOf('.')
  const ext = dot > 0 && cleaned.length - dot <= 12 ? cleaned.slice(dot) : []
  return [...cleaned.slice(0, 80 - ext.length), ...ext].join('')
}

/**
 * Where an attachment goes in the workspace: `/attachments/<name>`, or - when a file is there
 * already, or this message took the path - `<stem>-2<ext>`, `-3`…: never over another file.
 */
export const freeAttachmentPath = async (
  name: string,
  taken: (path: string) => Promise<boolean>,
): Promise<string> => {
  const file = attachmentFileName(name)
  const dot = file.lastIndexOf('.')
  const stem = dot > 0 ? file.slice(0, dot) : file
  const ext = dot > 0 ? file.slice(dot) : ''
  let path = `/attachments/${file}`
  for (let n = 2; await taken(path); n += 1) path = `/attachments/${stem}-${n}${ext}`
  return path
}

/** What `saveAttachments` did: every file written, or the ones it could not write (none kept). */
export type SavedAttachments = { saved: true } | { saved: false; failed: string[] }

/**
 * Write a message's attachments into the workspace before it is sent, each as a NEW file, and set
 * their `path`. Who names the file: the workspace, when it has `saveAttachment` (a host's policy -
 * the app keeps one file of the same bytes once); else this, by `freeAttachmentPath`. Never both:
 * a host that places a file the library already numbered writes it twice, under two names. All or
 * nothing: when one write fails (no room, over the workspace's file size, any error) the files
 * this message created are deleted again, no `path` is set, and the names of the ones that failed
 * come back - the message must not go (its text would otherwise reach the model whole, or not at
 * all).
 */
export const saveAttachments = async (
  files: AttachmentFiles,
  items: ComposerAttachment[],
  /**
   * Filled with the files this call made - never one that was there before -, for a message that
   * does not go after all to delete.
   */
  created: string[] = [],
): Promise<SavedAttachments> => {
  const paths = new Map<ComposerAttachment, string>()
  const mine = new Set<string>()
  const taken = async (path: string) => mine.has(path) || (await files.read(path)) !== undefined
  for (const a of items) {
    if (!a.dataUrl && a.text === undefined) continue
    try {
      if (files.saveAttachment) {
        const { content, encoding, mimeType } = a.dataUrl
          ? dataUrlParts(a.dataUrl)
          : { content: a.text as string, encoding: 'utf8' as const, mimeType: a.mediaType }
        const placed = await files.saveAttachment(
          `/attachments/${attachmentFileName(a.name)}`,
          content,
          { mimeType, encoding },
        )
        if (placed.created) created.push(placed.path)
        paths.set(a, placed.path)
        continue
      }
      const path = await freeAttachmentPath(a.name, taken)
      mine.add(path)
      if (a.dataUrl) await files.writeDataUrl(path, a.dataUrl)
      else await files.write(path, a.text as string, { mimeType: a.mediaType })
      created.push(path)
      paths.set(a, path)
    } catch {
      for (const path of created) {
        try {
          await files.delete(path)
        } catch {
          /* best effort: the failure is what is said */
        }
      }
      return { saved: false, failed: [a.name] }
    }
  }
  for (const [a, path] of paths) a.path = path
  return { saved: true }
}
