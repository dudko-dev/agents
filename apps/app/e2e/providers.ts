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
}

export type GeminiReply =
  | { text: string }
  | { call: { name: string; args: Record<string, unknown> } }
  /** An image model's answer: one picture (base64). */
  | { image: string; mimeType?: string }
  | {
      error: {
        status: number
        message: string
        status_word?: string
        details?: unknown[]
      }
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
  tools?: { functionDeclarations?: { name: string }[] }[]
}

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
export const mockGemini = async (
  page: Page,
  script: (call: GeminiCall) => GeminiReply = () => ({ text: 'Hello.' }),
  options: {
    listStatus?: number
    /** The listing as it is from the Nth request on (a re-check sees a changed list). */
    models?: (request: number) => unknown
  } = {},
) => {
  const calls: GeminiCall[] = []
  const listing: { requests: number; keys: string[] } = { requests: 0, keys: [] }
  await page.route('https://generativelanguage.googleapis.com/**', async (route: Route) => {
    const req = route.request()
    const url = new URL(req.url())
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
    const body = (req.postDataJSON() ?? {}) as Body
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
    }
    calls.push(call)
    const reply = script(call)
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
    const candidate = {
      content: {
        role: 'model',
        parts:
          'text' in reply
            ? [{ text: reply.text }]
            : 'image' in reply
              ? [{ inlineData: { mimeType: reply.mimeType ?? 'image/png', data: reply.image } }]
              : [{ functionCall: reply.call }],
      },
      finishReason: 'STOP',
      index: 0,
    }
    const chunk = { candidates: [candidate], usageMetadata: USAGE }
    const streaming = req.url().includes(':streamGenerateContent')
    return route.fulfill(
      streaming
        ? {
            status: 200,
            headers: { 'content-type': 'text/event-stream', ...CORS },
            body: `data: ${JSON.stringify(chunk)}\r\n\r\n`,
          }
        : json(chunk),
    )
  })
  return { calls, listing }
}

/** Anthropic's model list (the recorded pages); other calls are not scripted. */
export const mockAnthropic = async (page: Page) => {
  const pages = fixture('anthropic-models.json').pages
  await page.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: { ...CORS, 'access-control-allow-headers': '*' },
      })
    const url = new URL(req.url())
    if (url.pathname === '/v1/models')
      return route.fulfill(json(url.searchParams.get('after_id') ? pages[1] : pages[0]))
    return route.fulfill(json({ error: { type: 'not_scripted' } }, 500))
  })
}

/** Cloudflare AI Gateway: `blocked` - the browser gets no answer (as a refused preflight); else the key check passes and the gateway lists nothing. */
export const mockCloudflare = async (page: Page, mode: 'blocked' | 'ok') => {
  const seen: string[] = []
  await page.route('https://gateway.ai.cloudflare.com/**', async (route) => {
    seen.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`)
    if (mode === 'blocked') return route.abort('failed')
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: { ...CORS, 'access-control-allow-headers': '*' },
      })
    if (route.request().url().endsWith('/chat/completions'))
      return route.fulfill(
        json({
          id: 'x',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'p' }, finish_reason: 'length' },
          ],
        }),
      )
    return route.fulfill(json({ error: 'not found' }, 404))
  })
  return seen
}

/** Connect Google from the first screen with a (fake) key; ends on the models screen. */
export const connectGoogle = async (page: Page) => {
  await page.getByRole('button', { name: /^Google AI/ }).click()
  await page.getByLabel('API key').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Connect' }).click()
}

/** Width of the page beyond the viewport: sideways scroll (0 = none). */
export const sidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
