// What a server may ask of the client besides a person's answer (`elicitation`): a completion
// from the agent's model (`sampling/createMessage`) and the folders the host lets it see
// (`roots/list`). Both are OFF unless the host turns them on (`mcpSampling`, a server's
// `roots`), and declared only then.
//
// Sampling is a security boundary: a server's text reaches the agent's model, on the host's key
// and budget. A request is checked here (the parts this client takes, the caps), counted against
// the server's rate limit, shown to the HOST's consent callback exactly as the model will get it
// - and only an approved request is sent: no tools, nothing of the agent's context, nothing
// kept. The answer goes back to that server and nowhere else. Roots are the host's list as it
// is, checked when the server connects: `file://` URIs only. The Rust port has the same rules
// (`packages/agent-rust/src/mcp/sampling.rs`): change both, with tests.
import { generateText, type LanguageModel, type ModelMessage } from 'ai'

/** The most a server may have the model write per request: a larger `maxTokens` is lowered. */
export const MCP_SAMPLING_MAX_TOKENS = 1024
/** At most this many messages in one request. */
export const MCP_SAMPLING_MAX_MESSAGES = 20
/** At most this many content blocks in one message. */
export const MCP_SAMPLING_MAX_BLOCKS = 10
/** The text of a request (its messages and system prompt): at most this many characters. */
export const MCP_SAMPLING_MAX_INPUT_CHARS = 16_000
/** A server's system prompt: at most this many characters (counted in the input too). */
export const MCP_SAMPLING_MAX_SYSTEM_CHARS = 4_000
/** Images of one request (only with `images: true`): at most this many ... */
export const MCP_SAMPLING_MAX_IMAGES = 4
/** ... each at most this many bytes. */
export const MCP_SAMPLING_MAX_IMAGE_BYTES = 4 * 1024 * 1024
/** Requests of one server per minute. */
export const MCP_SAMPLING_PER_MINUTE = 5
/** Requests of one server for the life of the connection. */
export const MCP_SAMPLING_PER_SERVER = 30
/** How long the host's consent may take (the elicitation default). */
export const MCP_SAMPLING_CONSENT_TIMEOUT_MS = 300_000
/** The model's call, once approved. */
export const MCP_SAMPLING_MODEL_TIMEOUT_MS = 120_000
/** At most this many roots. */
export const MCP_ROOTS_MAX = 64
/** A root's URI: at most this many characters. */
export const MCP_ROOT_URI_MAX_CHARS = 2048
/** A root's name: at most this many characters. */
export const MCP_ROOT_NAME_MAX_CHARS = 200

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
// eslint-disable-next-line no-control-regex
const HIDDEN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** An image of a request, as checked. */
export interface IMcpSamplingImage {
  mediaType: string
  /** Base64. */
  data: string
  /** Its size, decoded. */
  bytes: number
}

/** One message of a request, as the host is shown it and the model is sent it. */
export interface IMcpSamplingMessage {
  role: 'user' | 'assistant'
  /** Its text blocks, joined, without invisible characters. */
  text: string
  images: IMcpSamplingImage[]
}

/** A request as checked: what the consent callback is shown, and exactly what the model gets. */
export interface IMcpSamplingRequest {
  /** The server that asks. */
  server: string
  /** The tool call it asks in, when there is one. */
  tool?: string
  messages: IMcpSamplingMessage[]
  systemPrompt?: string
  /** What the model may write: the server's `maxTokens`, at most the cap. */
  maxTokens: number
  /** What the server asked for. */
  requestedMaxTokens: number
  temperature?: number
}

export type McpSamplingDecision = 'approve' | 'deny'

/**
 * `mcpSampling`: a server may ask the agent's model for a completion, with the host's consent
 * each time. The HOST decides (a person, or a rule of its own), never the model.
 */
export interface IMcpSamplingOptions {
  /** Shown the request exactly as the model will get it. A throw is a denial. */
  onRequest: (request: IMcpSamplingRequest, signal: AbortSignal) => Promise<McpSamplingDecision>
  /** The model that answers. Default: the agent's own (its executor's). */
  model?: LanguageModel
  /** Images reach the model (only when it reads them: the host says so). Default false. */
  images?: boolean
  /** The most the model writes per request (default 1024). */
  maxTokens?: number
  /** Requests of one server per minute (default 5). */
  maxRequestsPerMinute?: number
  /** Requests of one server for the connection's life (default 30). */
  maxRequests?: number
  /** Characters of a request's text (default 16 000). */
  maxInputChars?: number
  /** How long the consent may take (default 300 000 ms). */
  timeoutMs?: number
}

/** One root the host lets a server see (`roots/list`): a `file://` URI. */
export interface IMcpRoot {
  uri: string
  name?: string
}

/** Why a request was not answered, as the JSON-RPC error the server gets. */
export class McpSamplingError extends Error {
  readonly code: number
  constructor(code: number, message: string) {
    super(message)
    this.name = 'McpSamplingError'
    this.code = code
  }
}

const invalid = (m: string) => new McpSamplingError(-32602, m)
const unsupported = (m: string) => new McpSamplingError(-32602, m)
export const MCP_SAMPLING_DENIED = (): McpSamplingError =>
  new McpSamplingError(-1, 'User rejected sampling request')

/** Text as the host is shown it and the model reads it: nothing invisible in it. */
export const mcpSamplingText = (text: string): string => text.replace(HIDDEN, '')

const hasTools = (v: unknown): boolean =>
  v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0)

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export interface IMcpSamplingLimits {
  maxTokens: number
  maxInputChars: number
  /** Whether the model reads pictures. */
  images: boolean
}

/**
 * The parts of `params` (MCP's `CreateMessageRequest.params`) this client takes, checked: 1 to
 * 20 messages of role `user` / `assistant`, each a text block or a list of blocks (text; an
 * image - PNG, JPEG, GIF, WebP, base64 - in a user message only, and only for a model that reads
 * them); a system prompt; `maxTokens` (required, lowered to the cap); a temperature from 0 to 2.
 * Refused: tools (`tools` / `toolChoice`, tool-use and tool-result blocks), audio, more text
 * than the cap. Ignored: `modelPreferences` (the host picks the model), `includeContext` (no
 * context is ever added), `stopSequences`, `metadata`.
 */
export const checkMcpSamplingRequest = (
  server: string,
  params: unknown,
  limits: IMcpSamplingLimits,
): IMcpSamplingRequest => {
  if (!isObject(params)) {
    throw invalid('params must be an object')
  }
  if (hasTools(params.tools) || hasTools(params.toolChoice)) {
    throw unsupported('Tools in sampling are not supported by this client (no sampling.tools)')
  }
  const raw = params.messages
  if (!Array.isArray(raw) || raw.length === 0) {
    throw invalid('messages must be a non-empty list')
  }
  if (raw.length > MCP_SAMPLING_MAX_MESSAGES) {
    throw invalid(`at most ${MCP_SAMPLING_MAX_MESSAGES} messages`)
  }
  const requested = params.maxTokens
  if (typeof requested !== 'number' || !Number.isInteger(requested) || requested < 1) {
    throw invalid('maxTokens must be a whole number of at least 1')
  }
  let temperature: number | undefined
  if (params.temperature !== undefined && params.temperature !== null) {
    const t = params.temperature
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > 2) {
      throw invalid('temperature must be a number from 0 to 2')
    }
    temperature = t
  }
  let systemPrompt: string | undefined
  if (params.systemPrompt !== undefined && params.systemPrompt !== null) {
    if (typeof params.systemPrompt !== 'string') {
      throw invalid('systemPrompt must be text')
    }
    if (params.systemPrompt.length > MCP_SAMPLING_MAX_SYSTEM_CHARS) {
      throw invalid(`the system prompt is longer than ${MCP_SAMPLING_MAX_SYSTEM_CHARS} characters`)
    }
    systemPrompt = mcpSamplingText(params.systemPrompt).trim() || undefined
  }
  let chars = systemPrompt?.length ?? 0
  let images = 0
  const messages: IMcpSamplingMessage[] = []
  raw.forEach((m, i) => {
    const n = i + 1
    const role = isObject(m) ? m.role : undefined
    if (role !== 'user' && role !== 'assistant') {
      throw invalid(`message ${n}: role must be "user" or "assistant"`)
    }
    const content = (m as Record<string, unknown>).content
    const blocks = Array.isArray(content) ? content : [content]
    if (blocks.length === 0 || blocks.length > MCP_SAMPLING_MAX_BLOCKS) {
      throw invalid(`message ${n}: 1 to ${MCP_SAMPLING_MAX_BLOCKS} content blocks`)
    }
    const texts: string[] = []
    const pictures: IMcpSamplingImage[] = []
    for (const block of blocks) {
      const kind = isObject(block) ? block.type : undefined
      if (typeof kind !== 'string') {
        throw invalid(`message ${n}: a content block must be an object with a type`)
      }
      const b = block as Record<string, unknown>
      if (kind === 'text') {
        if (typeof b.text !== 'string') {
          throw invalid(`message ${n}: text must be text`)
        }
        texts.push(b.text)
      } else if (kind === 'image') {
        if (!limits.images) {
          throw unsupported("Images are not supported: the client's model does not read them")
        }
        if (role !== 'user') {
          throw unsupported('An image is accepted in a user message only')
        }
        if (typeof b.mimeType !== 'string' || !IMAGE_TYPES.includes(b.mimeType)) {
          throw unsupported(`an image must be one of ${IMAGE_TYPES.join(', ')}`)
        }
        if (typeof b.data !== 'string' || !BASE64.test(b.data)) {
          throw invalid(`message ${n}: an image's data must be base64`)
        }
        const padding = b.data.length - b.data.replace(/=+$/, '').length
        const bytes = Math.max(0, Math.floor((b.data.length * 3) / 4) - padding)
        if (bytes > MCP_SAMPLING_MAX_IMAGE_BYTES) {
          throw invalid(`an image is larger than ${MCP_SAMPLING_MAX_IMAGE_BYTES} bytes`)
        }
        images += 1
        if (images > MCP_SAMPLING_MAX_IMAGES) {
          throw invalid(`at most ${MCP_SAMPLING_MAX_IMAGES} images`)
        }
        pictures.push({ mediaType: b.mimeType, data: b.data, bytes })
      } else if (kind === 'audio' || kind === 'tool_use' || kind === 'tool_result') {
        throw unsupported(`${kind} content is not supported by this client`)
      } else {
        throw invalid(`message ${n}: unknown content type ${JSON.stringify(kind.slice(0, 40))}`)
      }
    }
    const text = mcpSamplingText(texts.join('\n\n')).trim()
    if (!text && pictures.length === 0) {
      throw invalid(`message ${n} is empty`)
    }
    chars += text.length
    if (chars > limits.maxInputChars) {
      throw invalid(`the request's text is longer than ${limits.maxInputChars} characters`)
    }
    messages.push({ role, text, images: pictures })
  })
  return {
    server,
    messages,
    ...(systemPrompt ? { systemPrompt } : {}),
    maxTokens: Math.min(requested, limits.maxTokens),
    requestedMaxTokens: requested,
    ...(temperature !== undefined ? { temperature } : {}),
  }
}

/** Why the model stopped, in MCP's words. */
export const mcpSamplingStopReason = (finish: string): string =>
  finish === 'length' ? 'maxTokens' : finish === 'stop' || finish === 'unknown' ? 'endTurn' : finish

/**
 * The rate limit, per server: at most `perMinute` requests in any 60 s, and `total` for the
 * life of the limiter. A request over either is not counted.
 */
export const createMcpSamplingLimiter = (
  perMinute: number,
  total: number,
  now: () => number = Date.now,
): ((server: string) => 'minute' | 'total' | undefined) => {
  const seen = new Map<string, { count: number; recent: number[] }>()
  return (server) => {
    const t = now()
    const s = seen.get(server) ?? { count: 0, recent: [] }
    seen.set(server, s)
    if (s.count >= total) {
      return 'total'
    }
    s.recent = s.recent.filter((at) => t - at < 60_000)
    if (s.recent.length >= perMinute) {
      return 'minute'
    }
    s.recent.push(t)
    s.count += 1
    return undefined
  }
}

const atLeastOne = (value: number | undefined, name: string, fallback: number): number => {
  if (value === undefined) {
    return fallback
  }
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`mcpSampling.${name} must be a whole number of at least 1, got: ${value}`)
  }
  return value
}

/** Where a server's request lands: the call in flight's clock pauses, its stop. */
export interface IMcpServerRequestScope {
  tool?: string
  /** Each stops a clock while the host decides; returns what starts it again. */
  pauses: (() => () => void)[]
  signal?: AbortSignal
}

export interface IMcpSampler {
  /** Answer one `sampling/createMessage`: MCP's `CreateMessageResult`, or a McpSamplingError. */
  answer: (server: string, params: unknown, scope: IMcpServerRequestScope) => Promise<unknown>
}

/** An error by its kind only: a provider's text never reaches a log here. */
const errorKind = (err: unknown): string =>
  err instanceof Error && /abort|timeout/i.test(err.name) ? err.name : 'error'

/**
 * The sampling side of a connector: the options resolved (a cap that is not a whole number of
 * at least 1 throws), the model got when first needed, the rate limiter.
 */
export const createMcpSampler = (
  options: IMcpSamplingOptions,
  model: () => Promise<LanguageModel>,
  log: (level: 'info' | 'warn' | 'error', message: string) => void,
): IMcpSampler => {
  const maxTokens = atLeastOne(options.maxTokens, 'maxTokens', MCP_SAMPLING_MAX_TOKENS)
  const perMinute = atLeastOne(
    options.maxRequestsPerMinute,
    'maxRequestsPerMinute',
    MCP_SAMPLING_PER_MINUTE,
  )
  const total = atLeastOne(options.maxRequests, 'maxRequests', MCP_SAMPLING_PER_SERVER)
  const maxInputChars = atLeastOne(
    options.maxInputChars,
    'maxInputChars',
    MCP_SAMPLING_MAX_INPUT_CHARS,
  )
  const timeoutMs =
    options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : MCP_SAMPLING_CONSENT_TIMEOUT_MS
  const take = createMcpSamplingLimiter(perMinute, total)
  return {
    answer: async (server, params, scope) => {
      let request: IMcpSamplingRequest
      try {
        request = checkMcpSamplingRequest(server, params, {
          maxTokens,
          maxInputChars,
          images: options.images === true,
        })
      } catch (err) {
        log('warn', `[mcp] ${server}: a sampling request was refused (${(err as Error).message})`)
        throw err
      }
      if (scope.tool) {
        request.tool = scope.tool
      }
      const hit = take(server)
      if (hit) {
        log('warn', `[mcp] ${server}: a sampling request was refused (rate limit: ${hit})`)
        throw new McpSamplingError(
          -32000,
          hit === 'minute'
            ? 'too many sampling requests in a minute'
            : 'too many sampling requests on this connection',
        )
      }
      // A person may be asked: the clocks of the call in flight stand still meanwhile.
      const resumes = scope.pauses.map((pause) => pause())
      const asked = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      let decision: McpSamplingDecision | undefined
      try {
        decision = await new Promise<McpSamplingDecision | undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), timeoutMs)
          scope.signal?.addEventListener('abort', () => resolve(undefined), { once: true })
          if (scope.signal?.aborted) {
            resolve(undefined)
          }
          options
            .onRequest(structuredClone(request), asked.signal)
            .then(resolve, () => resolve(undefined))
        })
      } finally {
        clearTimeout(timer)
        asked.abort()
        for (const resume of resumes) {
          resume()
        }
      }
      if (decision !== 'approve') {
        log('info', `[mcp] ${server}: a sampling request was denied`)
        throw MCP_SAMPLING_DENIED()
      }
      const messages: ModelMessage[] = request.messages.map((m) =>
        m.role === 'assistant'
          ? { role: 'assistant', content: [{ type: 'text', text: m.text }] }
          : {
              role: 'user',
              content: [
                ...(m.text ? [{ type: 'text' as const, text: m.text }] : []),
                ...m.images.map((i) => ({
                  type: 'image' as const,
                  image: i.data,
                  mediaType: i.mediaType,
                })),
              ],
            },
      )
      const signals = [AbortSignal.timeout(MCP_SAMPLING_MODEL_TIMEOUT_MS)]
      if (scope.signal) {
        signals.push(scope.signal)
      }
      const chosen = options.model ?? (await model())
      try {
        const out = await generateText({
          model: chosen,
          ...(request.systemPrompt ? { system: request.systemPrompt } : {}),
          messages,
          maxOutputTokens: request.maxTokens,
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
          abortSignal: AbortSignal.any(signals),
          maxRetries: 0,
        })
        log(
          'info',
          `[mcp] ${server}: answered a sampling request (${out.usage.totalTokens ?? 0} tokens)`,
        )
        return {
          role: 'assistant',
          content: { type: 'text', text: out.text },
          model: typeof chosen === 'string' ? chosen : chosen.modelId,
          stopReason: mcpSamplingStopReason(out.finishReason),
        }
      } catch (err) {
        log(
          'warn',
          `[mcp] ${server}: the model could not answer a sampling request (${errorKind(err)})`,
        )
        throw new McpSamplingError(-32603, 'the model could not answer')
      }
    },
  }
}

/**
 * The host's roots, checked for `server`: at most 64, each a `file://` URI of a local absolute
 * path (no host but `localhost`, no credentials, query or fragment), at most 2048 characters,
 * nothing invisible; a name one line, cleaned, capped. The `roots/list` result.
 */
export const checkMcpRoots = (server: string, roots: IMcpRoot[]): { roots: IMcpRoot[] } => {
  const bad = (what: string) => new Error(`MCP server "${server}": roots: ${what}`)
  if (!Array.isArray(roots) || roots.length > MCP_ROOTS_MAX) {
    throw bad(`at most ${MCP_ROOTS_MAX} roots`)
  }
  return {
    roots: roots.map((root, i) => {
      const n = i + 1
      const uri = root?.uri
      if (
        typeof uri !== 'string' ||
        uri.length > MCP_ROOT_URI_MAX_CHARS ||
        mcpSamplingText(uri) !== uri
      ) {
        throw bad(`root ${n}: not a usable URI`)
      }
      let parsed: URL
      try {
        parsed = new URL(uri)
      } catch {
        throw bad(`root ${n}: not a URI`)
      }
      // Written out in full (which is also the scheme check): a parser reads `file:x` as
      // `file:///x`.
      if (!(uri.startsWith('file:///') || uri.startsWith('file://localhost/'))) {
        throw bad(`root ${n}: only file:// URIs are allowed`)
      }
      if (
        !['', 'localhost'].includes(parsed.hostname) ||
        parsed.username ||
        parsed.password ||
        uri.includes('?') ||
        uri.includes('#') ||
        uri.includes('@')
      ) {
        throw bad(
          `root ${n}: a file:// URI of a local absolute path, without a host, credentials, query or fragment`,
        )
      }
      const entry: IMcpRoot = { uri }
      if (typeof root.name === 'string') {
        let name = mcpSamplingText(root.name).split(/\s+/).filter(Boolean).join(' ')
        if (name.length > MCP_ROOT_NAME_MAX_CHARS) {
          name = `${name.slice(0, MCP_ROOT_NAME_MAX_CHARS - 1)}…`
        }
        if (name) {
          entry.name = name
        }
      }
      return entry
    }),
  }
}

/** The methods a connection answers besides elicitation, given what the host offered. */
export const mcpServerRequestMethods = (sampling: boolean, roots: boolean): string[] => [
  ...(sampling ? ['sampling/createMessage'] : []),
  ...(roots ? ['roots/list'] : []),
]
