import type { Page, Route } from '@playwright/test'

/**
 * A scripted stand-in for the Gemini API, installed with `page.route` (a trimmed copy of the React
 * package's `e2e/gemini.ts`): the page runs the core's real pipeline engine - one real agent per
 * node, the real `@ai-sdk/google` provider - and only the HTTP answers are scripted. A call is
 * routed by the stage marker in its system instruction.
 */
export interface GeminiCall {
  stage: 'planner' | 'replanner' | 'executor' | 'synthesizer' | 'other'
  system: string
  user: string
  /** The key the call carried (`x-goog-api-key`). */
  key: string
  model: string
  /** The functions offered to the model on this call. */
  tools: string[]
  /** Function responses already in the conversation (where the tool loop is). */
  functionResponses: { name: string; response: unknown }[]
  /** An image model's call (responseModalities has IMAGE): answered with TINY_PNG. */
  image: boolean
  /** What the call asked of the model's reasoning (`generationConfig.thinkingConfig`), if anything. */
  thinking?: { thinkingLevel?: string; thinkingBudget?: number; includeThoughts?: boolean }
}

export type GeminiReply = (
  | { text: string }
  | { call: { name: string; args: Record<string, unknown> } }
  | { error: { status: number; message: string } }
) & {
  /** Hold the answer this long (a slow model, to act mid-run). */
  delayMs?: number
}

type Part = { text?: string; functionResponse?: { name: string; response: unknown } }
type Body = {
  systemInstruction?: { parts?: Part[] }
  contents?: { role: string; parts?: Part[] }[]
  tools?: { functionDeclarations?: { name: string }[] }[]
  generationConfig?: { responseModalities?: string[]; thinkingConfig?: GeminiCall['thinking'] }
}

const stageOf = (system: string): GeminiCall['stage'] => {
  if (system.includes('REPLANNER')) return 'replanner'
  if (system.includes('PLANNER')) return 'planner'
  if (system.includes('EXECUTOR')) return 'executor'
  if (system.includes('SYNTHESIZER')) return 'synthesizer'
  return 'other'
}

const CORS = { 'access-control-allow-origin': '*' }
const USAGE = { promptTokenCount: 900, candidatesTokenCount: 30, totalTokenCount: 930 }

export const mockGemini = async (
  page: Page,
  script: (call: GeminiCall) => GeminiReply,
  /** What an image model answers (base64 PNG): TINY_PNG unless given. */
  imagePng: string = TINY_PNG,
): Promise<GeminiCall[]> => {
  const calls: GeminiCall[] = []
  await page.route('https://generativelanguage.googleapis.com/**', async (route: Route) => {
    const req = route.request()
    const body = (req.postDataJSON() ?? {}) as Body
    const system = (body.systemInstruction?.parts ?? []).map((p) => p.text ?? '').join('\n')
    const call: GeminiCall = {
      stage: stageOf(system),
      system,
      user: (body.contents ?? [])
        .filter((c) => c.role === 'user')
        .flatMap((c) => (c.parts ?? []).map((p) => p.text ?? ''))
        .join('\n'),
      key: req.headers()['x-goog-api-key'] ?? '',
      model: /\/models\/([^:/?]+)/.exec(req.url())?.[1] ?? '',
      tools: (body.tools ?? []).flatMap((t) => (t.functionDeclarations ?? []).map((d) => d.name)),
      image: (body.generationConfig?.responseModalities ?? []).includes('IMAGE'),
      ...(body.generationConfig?.thinkingConfig
        ? { thinking: body.generationConfig.thinkingConfig }
        : {}),
      functionResponses: (body.contents ?? []).flatMap((c) =>
        (c.parts ?? []).flatMap((p) => (p.functionResponse ? [p.functionResponse] : [])),
      ),
    }
    calls.push(call)
    if (call.image) {
      // An image model: one small picture, whatever the prompt.
      const chunk = {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ inlineData: { mimeType: 'image/png', data: imagePng } }],
            },
            finishReason: 'STOP',
            index: 0,
          },
        ],
        usageMetadata: USAGE,
      }
      const streaming = req.url().includes(':streamGenerateContent')
      await route.fulfill({
        status: 200,
        headers: { 'content-type': streaming ? 'text/event-stream' : 'application/json', ...CORS },
        body: streaming ? `data: ${JSON.stringify(chunk)}\r\n\r\n` : JSON.stringify(chunk),
      })
      return
    }
    const reply = script(call)
    if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs))
    if ('error' in reply) {
      await route.fulfill({
        status: reply.error.status,
        headers: { 'content-type': 'application/json', ...CORS },
        body: JSON.stringify({
          error: { code: reply.error.status, message: reply.error.message, status: 'ERROR' },
        }),
      })
      return
    }
    const chunk = {
      candidates: [
        {
          content: {
            role: 'model',
            parts: 'text' in reply ? [{ text: reply.text }] : [{ functionCall: reply.call }],
          },
          finishReason: 'STOP',
          index: 0,
        },
      ],
      usageMetadata: USAGE,
    }
    const streaming = req.url().includes(':streamGenerateContent')
    await route.fulfill({
      status: 200,
      headers: {
        'content-type': streaming ? 'text/event-stream' : 'application/json',
        ...CORS,
      },
      body: streaming ? `data: ${JSON.stringify(chunk)}\r\n\r\n` : JSON.stringify(chunk),
    })
  })
  return calls
}

/** A one-step plan, as the planner's JSON. */
export const plan = (...steps: string[]): GeminiReply => ({
  text: JSON.stringify({ thought: 'On it.', steps: steps.map((description) => ({ description })) }),
})

/** A valid PNG, 48x48 of one colour: what the image model answers here (base64). */
export const TINY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAOklEQVR42u3OQQ0AAAgEoGtkZKsZxRbOBxsBSPW8EiEhISEhISEhISEhISEhISEhISEhISEhISGhOwu8+x7ikHzBkQAAAABJRU5ErkJggg=='
