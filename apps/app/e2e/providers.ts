import { readFileSync } from 'node:fs'
import type { Page, Route } from '@playwright/test'

/**
 * Scripted stand-ins for the providers, installed with `page.route`: the page runs the real agent
 * with the real provider SDK, and only the HTTP answers are scripted. A Gemini call is routed by
 * the stage marker in its system instruction, as in the React package's `e2e/gemini.ts`.
 */
export const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../tests/fixtures/${name}`, import.meta.url), 'utf8'))

export const CORS = { 'access-control-allow-origin': '*' }
const json = (body: unknown, status = 200) => ({
  status,
  headers: { 'content-type': 'application/json', ...CORS },
  body: JSON.stringify(body),
})

export interface GeminiCall {
  stage: 'planner' | 'replanner' | 'executor' | 'synthesizer' | 'other'
  system: string
  user: string
  functionResponses: { name: string; response: unknown }[]
  tools: string[]
  model: string
  /** The media types of the image / file parts sent with the call (`inlineData`). */
  images: string[]
  /** Those parts themselves: the media type and the base64 data. */
  inline: { mimeType: string; data: string }[]
  /** The key the call carried (`x-goog-api-key`). */
  key: string
  /** A grounded search (the core's Google provider): the request carries `google_search`. */
  search: boolean
  /** The call's `generationConfig.thinkingConfig` (what a thinking level became), if any. */
  thinking?: { thinkingLevel?: string; thinkingBudget?: number; includeThoughts?: boolean }
  /** Everything of the request as text - its URL, every header, the body: what a leak would be in. */
  raw: string
}

/**
 * What a function response told the model, as text: the result's JSON - or, when the result came
 * as content (a generated picture with it: the core's `media.viewGenerated`), the text Gemini got
 * in `response.content`, which is that JSON and the line that goes with the picture.
 */
export const resultText = (fr: { response: unknown } | undefined): string => {
  const content = (fr?.response as { content?: unknown } | undefined)?.content
  return typeof content === 'string' ? content : JSON.stringify(fr?.response)
}

export type GeminiReply =
  /** `thoughts`: the model's reasoning, sent before the text as a thought part. */
  (
    | { text: string; thoughts?: string }
    | { call: { name: string; args: Record<string, unknown> } }
    /** An image model's answer: one picture (base64). */
    | { image: string; mimeType?: string }
    /** A grounded search's answer: the text, and the sources it says each sentence came from. */
    | { grounded: { text: string; sources: { title: string; uri: string; said?: string }[] } }
    | {
        error: {
          status: number
          message: string
          status_word?: string
          details?: unknown[]
        }
      }
  ) & {
    /** The answer is held until this settles (a run that is still going, for another tab to see). */
    waitFor?: Promise<unknown>
    /** What the call is said to have cost, where it matters (`USAGE` else). */
    tokens?: number
  }

type Part = {
  inlineData?: { mimeType?: string; data?: string }
  text?: string
  functionCall?: unknown
  functionResponse?: { name: string; response: unknown }
}
type Body = {
  systemInstruction?: { parts?: Part[] }
  contents?: { role: string; parts?: Part[] }[]
  tools?: { functionDeclarations?: { name: string }[]; google_search?: unknown }[]
  generationConfig?: {
    responseModalities?: string[]
    speechConfig?: { voiceConfig?: { prebuiltVoiceConfig?: { voiceName?: string } } }
    thinkingConfig?: GeminiCall['thinking']
  }
}

/** A call to a speech-to-text model: which, the audio's type and size, the key it carried. */
export interface TranscriptionCall {
  host: string
  model: string
  mimeType: string
  bytes: number
  key: string
}

/** A call to a text-to-speech model: which, what it was asked to say, the voice, the key. */
export interface SpeechCall {
  host: string
  model: string
  text: string
  voice: string
  key: string
}

/** A short WAV of silence (0.2 s, 24 kHz): what a speech model answers here - it plays and ends. */
export const SILENT_WAV = (() => {
  const samples = 4800
  const buf = Buffer.alloc(44 + samples * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + samples * 2, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(24000, 24)
  buf.writeUInt32LE(48000, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(samples * 2, 40)
  return buf
})()

const stageOf = (system: string): GeminiCall['stage'] =>
  system.includes('REPLANNER')
    ? 'replanner'
    : system.includes('PLANNER')
      ? 'planner'
      : system.includes('EXECUTOR')
        ? 'executor'
        : system.includes('SYNTHESIZER')
          ? 'synthesizer'
          : 'other'

const USAGE = { promptTokenCount: 900, candidatesTokenCount: 30, totalTokenCount: 930 }

/** A one-step plan, as the planner's JSON. */
export const plan = (...steps: string[]): GeminiReply => ({
  text: JSON.stringify({ thought: 'On it.', steps: steps.map((description) => ({ description })) }),
})

/**
 * Gemini: the model list (`GET /v1beta/models`, the recorded listing) and `generateContent` /
 * `streamGenerateContent` answered by `script`. `listStatus` makes the listing fail (a bad key).
 */
/** One embedding request the scripted Gemini answered: the texts it carried, its model and key. */
export interface EmbeddingCall {
  host: string
  model: string
  texts: string[]
  dimensions: number | undefined
  taskType: string | undefined
  key: string
}

/**
 * The scripted embedding model: a word's CONCEPT, not the word - so a text and a query that share
 * no word but mean the same land close. Eight dimensions (money, plumbing, garden, food, travel,
 * health, music, and a small constant so no vector is zero). Neutral words only.
 */
const CONCEPTS: RegExp[] = [
  /\b(invoice|invoices|payment|paid|pay|bill|receipt|cost|price|settled|euro|euros)\b/gi,
  /\b(plumber|plumbing|pipe|pipes|leak|tap|drain|boiler|repair)\b/gi,
  /\b(garden|allotment|compost|beds|shed|seeds|spring)\b/gi,
  /\b(recipe|soup|bread|dinner|cook|oven)\b/gi,
  /\b(train|flight|trip|hotel|travel|ticket)\b/gi,
  /\b(doctor|health|appointment|medicine)\b/gi,
  /\b(piano|song|music|concert)\b/gi,
]
export const toyEmbedding = (text: string, size?: number): number[] => {
  const v = [...CONCEPTS.map((re) => (text.match(re) ?? []).length), 0.05]
  // The size the request asked for (`dimensions` / `outputDimensionality`), as a real model
  // answers it - zeros after the concepts, so the similarities are the same.
  return size && size > v.length ? [...v, ...new Array<number>(size - v.length).fill(0)] : v
}

export const mockGemini = async (
  page: Page,
  script: (call: GeminiCall) => GeminiReply = () => ({ text: 'Hello.' }),
  options: {
    listStatus?: number
    /** The listing as it is from the Nth request on (a re-check sees a changed list). */
    models?: (request: number) => unknown
    /** What the speech-to-text model (`POST /v1beta/interactions`) heard - or its error status. */
    transcribe?: (call: TranscriptionCall) => string | { status: number }
    /** An embedding request's answer status instead of the vectors (a refusal, a quota). */
    embedStatus?: (call: EmbeddingCall) => number | undefined
  } = {},
) => {
  const calls: GeminiCall[] = []
  const embeddings: EmbeddingCall[] = []
  const transcriptions: TranscriptionCall[] = []
  const speeches: SpeechCall[] = []
  const listing: { requests: number; keys: string[] } = { requests: 0, keys: [] }
  /** Every request but a preflight, as text (URL, headers, body). */
  const raw: string[] = []
  await page.route('https://generativelanguage.googleapis.com/**', async (route: Route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.method() !== 'OPTIONS') raw.push(rawOf(req))
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: { ...CORS, 'access-control-allow-headers': '*' },
      })
    if (req.method() === 'GET' && url.pathname === '/v1beta/models') {
      listing.requests++
      listing.keys.push(req.headers()['x-goog-api-key'] ?? '')
      if (options.listStatus)
        return route.fulfill(
          json(
            {
              error: {
                code: options.listStatus,
                message: 'API key not valid',
                status: 'INVALID_ARGUMENT',
              },
            },
            options.listStatus,
          ),
        )
      return route.fulfill(
        json(options.models?.(listing.requests) ?? fixture('google-models.json')),
      )
    }
    if (req.method() === 'POST' && url.pathname === '/v1beta/interactions') {
      // The transcription model (gemini-3.5-transcribe): audio in, the text out.
      const sent = (req.postDataJSON() ?? {}) as {
        model?: string
        input?: { type?: string; data?: string; mime_type?: string }[]
      }
      const audio = sent.input?.find((i) => i.type === 'audio')
      const call: TranscriptionCall = {
        host: url.host,
        model: sent.model ?? '',
        mimeType: audio?.mime_type ?? '',
        bytes: Buffer.from(audio?.data ?? '', 'base64').length,
        key: req.headers()['x-goog-api-key'] ?? '',
      }
      transcriptions.push(call)
      const heard = options.transcribe?.(call) ?? '(heard)'
      if (typeof heard !== 'string')
        return route.fulfill(
          json(
            { error: { code: heard.status, message: 'Internal error', status: 'INTERNAL' } },
            heard.status,
          ),
        )
      return route.fulfill(
        json({
          id: 'v1_test',
          status: 'completed',
          object: 'interaction',
          model: call.model,
          steps: [
            {
              type: 'model_output',
              content: [{ type: 'text', text: heard }],
            },
          ],
          usage: { total_input_tokens: 40, total_output_tokens: 8, total_tokens: 48 },
        }),
      )
    }
    const embed = /\/models\/([^:/?]+):(batchEmbedContents|embedContent)$/.exec(url.pathname)
    if (req.method() === 'POST' && embed) {
      // The embedding model ("Search by meaning"): texts in, the toy vectors out.
      type One = {
        content?: { parts?: { text?: string }[] }
        outputDimensionality?: number
        taskType?: string
      }
      const sent = (req.postDataJSON() ?? {}) as One & { requests?: One[] }
      const ones = embed[2] === 'batchEmbedContents' ? (sent.requests ?? []) : [sent]
      const call: EmbeddingCall = {
        host: url.host,
        model: embed[1],
        texts: ones.map((o) => (o.content?.parts ?? []).map((p) => p.text ?? '').join('')),
        dimensions: ones[0]?.outputDimensionality,
        taskType: ones[0]?.taskType,
        key: req.headers()['x-goog-api-key'] ?? '',
      }
      embeddings.push(call)
      const status = options.embedStatus?.(call)
      if (status)
        return route.fulfill(
          json(
            { error: { code: status, message: 'Refused', status: 'RESOURCE_EXHAUSTED' } },
            status,
          ),
        )
      const vectors = call.texts.map((t) => ({ values: toyEmbedding(t, call.dimensions) }))
      return route.fulfill(
        json(
          embed[2] === 'batchEmbedContents' ? { embeddings: vectors } : { embedding: vectors[0] },
        ),
      )
    }
    const body = (req.postDataJSON() ?? {}) as Body
    if (body.generationConfig?.responseModalities?.includes('AUDIO')) {
      // A speech model (Gemini TTS): the text in, a WAV out.
      speeches.push({
        host: url.host,
        model: /\/models\/([^:/?]+)/.exec(req.url())?.[1] ?? '',
        text: (body.contents ?? [])
          .flatMap((c) => c.parts ?? [])
          .map((p) => p.text ?? '')
          .join(''),
        voice:
          body.generationConfig.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName ?? '',
        key: req.headers()['x-goog-api-key'] ?? '',
      })
      return route.fulfill(
        json({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  { inlineData: { mimeType: 'audio/wav', data: SILENT_WAV.toString('base64') } },
                ],
              },
              finishReason: 'STOP',
              index: 0,
            },
          ],
          usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 19, totalTokenCount: 22 },
        }),
      )
    }
    const system = (body.systemInstruction?.parts ?? []).map((p) => p.text ?? '').join('\n')
    const parts = (body.contents ?? []).flatMap((c) =>
      (c.parts ?? []).map((p) => ({ role: c.role, ...p })),
    )
    const call: GeminiCall = {
      stage: stageOf(system),
      system,
      user: parts
        .filter((p) => p.role === 'user' && p.text)
        .map((p) => p.text)
        .join('\n'),
      functionResponses: parts.filter((p) => p.functionResponse).map((p) => p.functionResponse!),
      tools: (body.tools ?? []).flatMap((t) => (t.functionDeclarations ?? []).map((d) => d.name)),
      model: /\/models\/([^:/?]+)/.exec(req.url())?.[1] ?? '',
      images: parts.filter((p) => p.inlineData).map((p) => p.inlineData?.mimeType ?? ''),
      inline: parts
        .filter((p) => p.inlineData)
        .map((p) => ({ mimeType: p.inlineData?.mimeType ?? '', data: p.inlineData?.data ?? '' })),
      key: req.headers()['x-goog-api-key'] ?? '',
      search: (body.tools ?? []).some((t) => t.google_search !== undefined),
      ...(body.generationConfig?.thinkingConfig
        ? { thinking: body.generationConfig.thinkingConfig }
        : {}),
      raw: rawOf(req),
    }
    calls.push(call)
    const reply = script(call)
    if (reply.waitFor) {
      await reply.waitFor.catch(() => undefined)
      // The page went away, or stopped the run (the request was aborted) meanwhile.
      if (page.isClosed()) return
    }
    if ('error' in reply) {
      return route.fulfill(
        json(
          {
            error: {
              code: reply.error.status,
              message: reply.error.message,
              status: reply.error.status_word ?? 'ERROR',
              ...(reply.error.details ? { details: reply.error.details } : {}),
            },
          },
          reply.error.status,
        ),
      )
    }
    if ('grounded' in reply) {
      // What the Gemini API answers to a grounded search: the text, the sources as Google
      // redirect links with the site's name, and which sentence came from which.
      const { text, sources } = reply.grounded
      return route.fulfill(
        json({
          candidates: [
            {
              content: { role: 'model', parts: [{ text }] },
              finishReason: 'STOP',
              index: 0,
              groundingMetadata: {
                groundingChunks: sources.map((s) => ({ web: { uri: s.uri, title: s.title } })),
                groundingSupports: sources.flatMap((s, i) =>
                  s.said ? [{ segment: { text: s.said }, groundingChunkIndices: [i] }] : [],
                ),
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 40,
            toolUsePromptTokenCount: 60,
            candidatesTokenCount: 30,
          },
        }),
      )
    }
    const candidate = {
      content: {
        role: 'model',
        parts:
          'text' in reply
            ? [
                ...(reply.thoughts ? [{ text: reply.thoughts, thought: true }] : []),
                { text: reply.text },
              ]
            : 'image' in reply
              ? [{ inlineData: { mimeType: reply.mimeType ?? 'image/png', data: reply.image } }]
              : [{ functionCall: reply.call }],
      },
      finishReason: 'STOP',
      index: 0,
    }
    const usageMetadata = reply.tokens
      ? { ...USAGE, promptTokenCount: reply.tokens, totalTokenCount: reply.tokens + 30 }
      : USAGE
    const chunk = { candidates: [candidate], usageMetadata }
    const streaming = req.url().includes(':streamGenerateContent')
    return route
      .fulfill(
        streaming
          ? {
              status: 200,
              headers: { 'content-type': 'text/event-stream', ...CORS },
              body: `data: ${JSON.stringify(chunk)}\r\n\r\n`,
            }
          : json(chunk),
      )
      .catch((err: unknown) => {
        // A held answer whose request the page aborted (a stop) has nobody to go to.
        if (!reply.waitFor) throw err
      })
  })
  return { calls, listing, raw, transcriptions, speeches, embeddings }
}

/**
 * OpenAI's audio API (`POST /v1/audio/transcriptions` - a multipart upload - and
 * `/v1/audio/speech`), scripted. Register it AFTER `mockChatApi` for the same host: Playwright
 * tries the last route first, and this one passes every other path on.
 */
export const mockOpenAIAudio = async (
  page: Page,
  transcribe: (call: TranscriptionCall) => string = () => '(heard)',
  /** A model OpenAI no longer serves: asked for, it answers 404 `model_not_found`. */
  gone: (model: string) => boolean = () => false,
) => {
  const refusal = (model: string) =>
    json(
      { error: { message: `The model ${model} has been deprecated`, code: 'model_not_found' } },
      404,
    )
  const transcriptions: TranscriptionCall[] = []
  const speeches: SpeechCall[] = []
  const raw: string[] = []
  await page.route('https://api.openai.com/v1/audio/**', async (route: Route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: { ...CORS, 'access-control-allow-headers': '*' },
      })
    raw.push(rawOf(req))
    const key = (req.headers().authorization ?? '').replace(/^Bearer /, '')
    if (url.pathname === '/v1/audio/transcriptions') {
      const body = req.postDataBuffer() ?? Buffer.alloc(0)
      const text = body.toString('latin1')
      const call: TranscriptionCall = {
        host: url.host,
        model: /name="model"\r\n\r\n([^\r]+)/.exec(text)?.[1] ?? '',
        mimeType: /name="file"[^\r]*\r\nContent-Type: ([^\r]+)/i.exec(text)?.[1] ?? '',
        bytes: body.length,
        key,
      }
      transcriptions.push(call)
      if (gone(call.model)) return route.fulfill(refusal(call.model))
      return route.fulfill(
        json({ text: transcribe(call), usage: { type: 'duration', seconds: 2 } }),
      )
    }
    if (url.pathname === '/v1/audio/speech') {
      const body = (req.postDataJSON() ?? {}) as { model?: string; input?: string; voice?: string }
      speeches.push({
        host: url.host,
        model: body.model ?? '',
        text: body.input ?? '',
        voice: body.voice ?? '',
        key,
      })
      if (gone(body.model ?? '')) return route.fulfill(refusal(body.model ?? ''))
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'audio/wav', ...CORS },
        body: SILENT_WAV,
      })
    }
    return route.fulfill(json({ error: { message: 'not scripted' } }, 404))
  })
  return { transcriptions, speeches, raw }
}

/**
 * OpenAI's embeddings (`POST /v1/embeddings`), scripted with the same toy embedding of concepts
 * as Gemini's. Register it AFTER `mockChatApi` for the same host: Playwright tries the last route
 * first, and this one passes every other path on. Every request is recorded (texts, model, key).
 */
export const mockOpenAIEmbeddings = async (page: Page) => {
  const embeddings: EmbeddingCall[] = []
  await page.route('https://api.openai.com/v1/embeddings', async (route: Route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: { ...CORS, 'access-control-allow-headers': '*' },
      })
    const body = (req.postDataJSON() ?? {}) as {
      model?: string
      input?: string | string[]
      dimensions?: number
    }
    const texts = Array.isArray(body.input) ? body.input : [body.input ?? '']
    embeddings.push({
      host: new URL(req.url()).host,
      model: body.model ?? '',
      texts,
      dimensions: body.dimensions,
      taskType: undefined,
      key: (req.headers().authorization ?? '').replace(/^Bearer /, ''),
    })
    const tokens = texts.join(' ').length
    return route.fulfill(
      json({
        object: 'list',
        model: body.model,
        data: texts.map((t, index) => ({
          object: 'embedding',
          index,
          embedding: toyEmbedding(t, body.dimensions),
        })),
        usage: { prompt_tokens: tokens, total_tokens: tokens },
      }),
    )
  })
  return { embeddings }
}

/**
 * OpenRouter's embeddings endpoint, scripted (`POST /api/v1/embeddings`, OpenAI-compatible): the
 * toy vectors, or the error `status` answers for a call (401, 402, 429…). Every request is kept
 * with its key and its raw text (what a leak would be in).
 */
export const mockOpenRouterEmbeddings = async (
  page: Page,
  status: (call: EmbeddingCall) => number | undefined = () => undefined,
) => {
  const embeddings: (EmbeddingCall & { raw: string })[] = []
  await page.route(`${OPENROUTER_API}/embeddings`, async (route: Route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: { ...CORS, 'access-control-allow-headers': '*' },
      })
    const body = (req.postDataJSON() ?? {}) as {
      model?: string
      input?: string | string[]
      dimensions?: number
    }
    const texts = Array.isArray(body.input) ? body.input : [body.input ?? '']
    const call = {
      host: new URL(req.url()).host,
      model: body.model ?? '',
      texts,
      dimensions: body.dimensions,
      taskType: undefined,
      key: (req.headers().authorization ?? '').replace(/^Bearer /, ''),
      raw: rawOf(req),
    }
    embeddings.push(call)
    const failed = status(call)
    if (failed)
      return route.fulfill(json({ error: { code: failed, message: 'scripted failure' } }, failed))
    const tokens = texts.join(' ').length
    return route.fulfill(
      json({
        id: 'gen-emb-test',
        object: 'list',
        model: body.model,
        provider: 'Test',
        data: texts.map((t, index) => ({ object: 'embedding', index, embedding: toyEmbedding(t) })),
        usage: { prompt_tokens: tokens, total_tokens: tokens, cost: tokens * 2e-8 },
      }),
    )
  })
  return { embeddings }
}

/** A request as text: its method and URL, every header, the body. */
export const rawOf = (req: ReturnType<Route['request']>): string =>
  [
    `${req.method()} ${req.url()}`,
    ...Object.entries(req.headers()).map(([k, v]) => `${k}: ${v}`),
    req.postData() ?? '',
  ].join('\n')

/**
 * Anthropic's model list (the recorded pages); other calls are not scripted. Every request but a
 * preflight is recorded: its path, and everything of it as text (what a leak would be in).
 */
export const mockAnthropic = async (page: Page) => {
  const pages = fixture('anthropic-models.json').pages
  const requests: { method: string; path: string; key: string; raw: string }[] = []
  await page.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: { ...CORS, 'access-control-allow-headers': '*' },
      })
    const url = new URL(req.url())
    requests.push({
      method: req.method(),
      path: url.pathname,
      key: req.headers()['x-api-key'] ?? '',
      raw: rawOf(req),
    })
    if (url.pathname === '/v1/models')
      return route.fulfill(json(url.searchParams.get('after_id') ? pages[1] : pages[0]))
    return route.fulfill(json({ error: { type: 'not_scripted' } }, 500))
  })
  return { requests }
}

/** Connect Google from the first screen with a (fake) key; ends on the models screen. */
export const connectGoogle = async (page: Page) => {
  await page.getByRole('button', { name: /^Google AI/ }).click()
  await page.getByLabel('API key').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Connect' }).click()
}

/** Width of the page beyond the viewport: sideways scroll (0 = none). */
/**
 * How far the page scrolls sideways (0: not at all). A desktop keeps a scrollbar's room on every
 * service (`scrollbar-gutter`): with the bars hidden (headless Chromium) the root's box is that
 * much narrower than `clientWidth`, which is not a sideways scroll - only a positive difference is.
 */
export const sidewaysScroll = (page: Page) =>
  page.evaluate(() =>
    Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
  )

/**
 * The model chip's own words. The chip's second line is the thinking level (`.awr-tchip__sub`,
 * "Default" on Auto), so a check of what will ANSWER reads the label alone.
 */
export const chipLabel = (page: Page) => page.locator('.awr-popwrap--model .awr-tchip__label')

/** A thinking level's row in the model chip's menu (its first section), in English. */
export const THINKING_ROW = /^(Default.*|No thinking|Low|Medium|High|Extra high|Max)$/

/** The model rows of the model chip's menu (the thinking levels above them left out). */
export const modelRows = (page: Page) =>
  page.getByRole('menu').getByRole('menuitemradio').filter({ hasNotText: THINKING_ROW })

// ── OpenAI-compatible providers: DeepSeek, Qwen (Model Studio), Kimi ─────────

export interface ChatCall {
  stage: GeminiCall['stage']
  host: string
  model: string
  system: string
  user: string
  /** The results of tool calls sent back (`role: 'tool'`). */
  toolResults: string[]
  tools: string[]
  /** The Authorization header the request carried. */
  authorization: string
  /** Everything of the request as text (URL, headers, body). */
  raw: string
}

export type ChatReply =
  | { text: string }
  | { call: { name: string; args: Record<string, unknown> } }
  | { error: { status: number; body: unknown } }

/** A Responses API request (`POST …/responses`: the app's web search at OpenAI, Kimi, Qwen). */
export interface ResponsesCall {
  host: string
  model: string
  input: string
  instructions: string
  tools: unknown[]
  authorization: string
  raw: string
}

type ChatMessage = { role: string; content?: unknown }
type ChatBody = {
  model?: string
  stream?: boolean
  messages?: ChatMessage[]
  tools?: { function?: { name?: string } }[]
}

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((p) => (p as { text?: string }).text ?? '').join('\n')
      : ''

/**
 * A scripted OpenAI-compatible API at `base` (an origin plus the path before `/models` and
 * `/chat/completions`): the model list is `listing` (a `/models` with a query - OpenRouter's
 * `?output_modalities=embeddings` - is answered by `listingFor` where given), a chat completion
 * is answered by `script` (routed by the stage marker of the system message), streamed when the
 * request asks. Every request is recorded with its host and Authorization header.
 */
export const mockChatApi = async (
  page: Page,
  base: string,
  listing: unknown,
  script: (call: ChatCall) => ChatReply = () => ({ text: 'Hello.' }),
  /** `POST …/responses` (a web search), answered with this status and body; none: not scripted. */
  responses?: (call: ResponsesCall) => { status?: number; body: unknown },
  /** `GET …/models?…`, answered with this status and body; undefined: `listing`. */
  listingFor?: (url: URL) => { status?: number; body: unknown } | undefined,
) => {
  const { origin, pathname } = new URL(base)
  const prefix = pathname.replace(/\/$/, '')
  const calls: ChatCall[] = []
  const searches: ResponsesCall[] = []
  const requests: { method: string; url: string; authorization: string; raw: string }[] = []
  await page.route(`${origin}/**`, async (route: Route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: { ...CORS, 'access-control-allow-headers': '*' },
      })
    const authorization = req.headers().authorization ?? ''
    requests.push({ method: req.method(), url: req.url(), authorization, raw: rawOf(req) })
    if (req.method() === 'GET' && url.pathname === `${prefix}/models`) {
      const other = url.search ? listingFor?.(url) : undefined
      return route.fulfill(other ? json(other.body, other.status ?? 200) : json(listing))
    }
    if (responses && req.method() === 'POST' && url.pathname === `${prefix}/responses`) {
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>
      const search: ResponsesCall = {
        host: url.host,
        model: String(body.model ?? ''),
        input: String(body.input ?? ''),
        instructions: String(body.instructions ?? ''),
        tools: Array.isArray(body.tools) ? body.tools : [],
        authorization,
        raw: rawOf(req),
      }
      searches.push(search)
      const answer = responses(search)
      return route.fulfill(json(answer.body, answer.status ?? 200))
    }
    if (req.method() !== 'POST' || url.pathname !== `${prefix}/chat/completions`)
      return route.fulfill(json({ error: { message: 'not scripted', type: 'not_scripted' } }, 404))
    const body = (req.postDataJSON() ?? {}) as ChatBody
    const messages = body.messages ?? []
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => textOf(m.content))
      .join('\n')
    const call: ChatCall = {
      stage: stageOf(system),
      host: url.host,
      model: body.model ?? '',
      system,
      user: messages
        .filter((m) => m.role === 'user')
        .map((m) => textOf(m.content))
        .join('\n'),
      toolResults: messages.filter((m) => m.role === 'tool').map((m) => textOf(m.content)),
      tools: (body.tools ?? []).map((t) => t.function?.name ?? ''),
      authorization,
      raw: rawOf(req),
    }
    calls.push(call)
    const reply = script(call)
    if ('error' in reply) return route.fulfill(json(reply.error.body, reply.error.status))
    const message =
      'text' in reply
        ? { role: 'assistant', content: reply.text }
        : {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                index: 0,
                id: `call_${calls.length}`,
                type: 'function',
                function: { name: reply.call.name, arguments: JSON.stringify(reply.call.args) },
              },
            ],
          }
    const finish = 'text' in reply ? 'stop' : 'tool_calls'
    const usage = { prompt_tokens: 900, completion_tokens: 30, total_tokens: 930 }
    const head = { id: 'chatcmpl-test', created: 1, model: call.model }
    if (!body.stream)
      return route.fulfill(
        json({
          ...head,
          object: 'chat.completion',
          choices: [{ index: 0, message, finish_reason: finish }],
          usage,
        }),
      )
    const chunk = (choices: unknown[], more: object = {}) =>
      `data: ${JSON.stringify({ ...head, object: 'chat.completion.chunk', choices, ...more })}\n\n`
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', ...CORS },
      body:
        chunk([{ index: 0, delta: message, finish_reason: null }]) +
        chunk([{ index: 0, delta: {}, finish_reason: finish }], { usage }) +
        'data: [DONE]\n\n',
    })
  })
  return { calls, requests, searches }
}

export const DEEPSEEK_API = 'https://api.deepseek.com'
export const QWEN_API = {
  intl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  cn: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
}
export const KIMI_API = { intl: 'https://api.moonshot.ai/v1', cn: 'https://api.moonshot.cn/v1' }

// ── OpenRouter ───────────────────────────────────────────────────────────────

export const OPENROUTER_API = 'https://openrouter.ai/api/v1'

/** A speech-to-text call through OpenRouter: a chat completion that carries `input_audio`. */
export interface OpenRouterAudioCall {
  model: string
  /** `input_audio.format` - `wav`, as the app sends every recording. */
  format: string
  /** The decoded audio's size, and whether it is a RIFF / WAVE file. */
  bytes: number
  wav: boolean
  system: string
  temperature: unknown
  tools: unknown
  /** The key the call carried (Authorization). */
  key: string
  raw: string
}

/**
 * OpenRouter, scripted (never the real one): `GET /api/v1/key` (the key check), the listing and
 * its embedding models (`/models?output_modalities=embeddings`, the recorded answer - or what
 * `embeddingListing` says for its n-th request: a 503 for "could not be read"), the chat
 * completions of the agent (`mockChatApi`, routed by stage; every request recorded, the listing's
 * too), and the speech-to-text calls - a chat completion with an audio part - answered by
 * `transcribe` (the model's whole answer).
 */
export const mockOpenRouter = async (
  page: Page,
  listing: unknown,
  script: (call: ChatCall) => ChatReply = () => ({ text: 'Hello.' }),
  transcribe: (call: OpenRouterAudioCall) => string = () => '<transcript>(heard)</transcript>',
  embeddingListing: (n: number) => { status?: number; body: unknown } = () => ({
    body: fixture('openrouter-embeddings.json'),
  }),
) => {
  let listed = 0
  const chat = await mockChatApi(page, OPENROUTER_API, listing, script, undefined, (url) =>
    url.searchParams.get('output_modalities') === 'embeddings'
      ? embeddingListing(listed++)
      : undefined,
  )
  const audio: OpenRouterAudioCall[] = []
  await page.route(`${OPENROUTER_API}/key`, (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': '*' } })
      : route.fulfill(json({ data: { label: 'test', usage: 0, limit: null } })),
  )
  // Registered after `mockChatApi`: tried first; anything without audio goes on to it.
  await page.route(`${OPENROUTER_API}/chat/completions`, async (route) => {
    const req = route.request()
    if (req.method() !== 'POST') return route.fallback()
    const body = (req.postDataJSON() ?? {}) as ChatBody & { temperature?: unknown }
    const parts = (body.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    const part = parts.find((p) => (p as { type?: string }).type === 'input_audio') as
      { input_audio?: { data?: string; format?: string } } | undefined
    if (!part) return route.fallback()
    const data = Buffer.from(part.input_audio?.data ?? '', 'base64')
    const call: OpenRouterAudioCall = {
      model: body.model ?? '',
      format: part.input_audio?.format ?? '',
      bytes: data.length,
      wav:
        data.subarray(0, 4).toString('latin1') === 'RIFF' &&
        data.subarray(8, 12).toString('latin1') === 'WAVE',
      system: (body.messages ?? [])
        .filter((m) => m.role === 'system')
        .map((m) => textOf(m.content))
        .join('\n'),
      temperature: body.temperature,
      tools: body.tools,
      key: (req.headers().authorization ?? '').replace(/^Bearer /, ''),
      raw: rawOf(req),
    }
    audio.push(call)
    return route.fulfill(
      json({
        id: 'gen-test',
        model: call.model,
        object: 'chat.completion',
        created: 1,
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: { role: 'assistant', content: transcribe(call) },
          },
        ],
        usage: { prompt_tokens: 50, completion_tokens: 12, total_tokens: 62 },
      }),
    )
  })
  return { ...chat, audio }
}

/**
 * The page at rest: every finite animation and transition run to its end (the chat components
 * move softly - a side panel slides in, a menu grows from 97 % - so a box read while one runs is
 * not where it stays). Looping ones (a spinner) are left be.
 */
export const atRest = (page: Page): Promise<unknown> =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => null)),
    ),
  )
