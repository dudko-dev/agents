// A decision model out of any OpenAI-compatible server that returns token log-probabilities
// (llama.cpp's server, vLLM, a small open model of yours, OpenAI itself): the question is asked as
// a lettered multiple choice, the answer is cut to ONE token, and the probability of each option
// is read from `top_logprobs` - the mass of that option's letter, renormalised over the options'
// letters. The choice is the most probable letter; its confidence is that renormalised
// probability. No text is parsed: a probability the server did not give is never made up.
//
// A server that answers without logprobs cannot be a decision model: that is said once, clearly,
// and the model is not asked again (every later question falls back at once, with no request).
//
// Pure and dependency-free: the request goes through the `fetch` it is given (the cores pass their
// guarded / safe fetch, pinned to the server's host). It is a COPY of the sibling package's
// `src/decision-logprobs.ts`, byte for byte: change both (the Node package's
// `tests/decision-logprobs.test.ts` compares them).

export interface ILogprobsDecisionOptions {
  // The server's OpenAI-compatible base, e.g. 'http://127.0.0.1:8080/v1'. `/chat/completions` is
  // appended.
  baseURL: string
  // The model the server serves (llama.cpp ignores it; vLLM needs it).
  model: string
  // The fetch the request goes through.
  fetch: (url: string, init: RequestInit) => Promise<Response>
  // Sent as `Authorization: Bearer` when set (a local server usually needs none).
  apiKey?: string
  headers?: Record<string, string>
  // For events and logs. Default 'openai-compatible:<model>'.
  name?: string
  // How many alternatives the server is asked for (default 20, OpenAI's maximum).
  topLogprobs?: number
}

interface ILogprobsQuestion {
  id: string
  prompt: string
  options: readonly { id: string; description?: string }[]
  context?: string
}

interface ILogprobsAnswer {
  choice: string
  confidence: number
  usage?: { inputTokens?: number; outputTokens?: number }
}

// One letter per option; a question with more options than letters is not asked.
export const LOGPROBS_DECISION_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

export const LOGPROBS_DECISION_SYSTEM =
  'You answer multiple-choice questions. Reply with exactly one capital letter: the letter of the option that fits best. No other text.'

const NO_LOGPROBS =
  'decisionModel: the server answered without logprobs, so it cannot be a decision model (it needs `logprobs` and `top_logprobs` on /chat/completions: llama.cpp and vLLM have them). Not asked again.'

// The user message of the question: the context as data, the question, the lettered options.
export const logprobsDecisionPrompt = (question: ILogprobsQuestion): string => {
  const options = question.options.map((o, i) => {
    const description = o.description?.trim()
    return `${LOGPROBS_DECISION_LETTERS[i]}. ${description && description !== o.id ? `${o.id}: ${description}` : o.id}`
  })
  const context = question.context?.trim()
  return [
    ...(context ? ['<context>', context, '</context>', ''] : []),
    `Question: ${question.prompt}`,
    '',
    'Options:',
    ...options,
    '',
    `Answer with one letter (${LOGPROBS_DECISION_LETTERS.slice(0, options.length).split('').join(', ')}) and nothing else.`,
  ].join('\n')
}

// 'A', ' A', 'A.', '(A)', 'a' -> 'A'; anything else -> undefined.
const letterOf = (token: unknown, count: number): string | undefined => {
  if (typeof token !== 'string') return undefined
  const t = token
    .trim()
    .replace(/^[("'*]+|[)"'.:*]+$/g, '')
    .toUpperCase()
  if (t.length !== 1) return undefined
  const index = LOGPROBS_DECISION_LETTERS.indexOf(t)
  return index >= 0 && index < count ? t : undefined
}

interface ITopLogprob {
  token?: unknown
  logprob?: unknown
}

// The first generated token's alternatives, in either shape servers use: the chat one
// (`logprobs.content[0].top_logprobs: [{ token, logprob }]`, with the token itself) or the legacy
// completions one (`logprobs.top_logprobs[0]: { token: logprob }`). undefined = none given.
const alternativesOf = (choice: unknown): ITopLogprob[] | undefined => {
  const logprobs = (choice as { logprobs?: unknown } | undefined)?.logprobs as
    { content?: unknown; top_logprobs?: unknown } | null | undefined
  if (!logprobs || typeof logprobs !== 'object') return undefined
  if (Array.isArray(logprobs.content) && logprobs.content.length > 0) {
    const first = logprobs.content[0] as ITopLogprob & { top_logprobs?: unknown }
    const top = Array.isArray(first.top_logprobs) ? (first.top_logprobs as ITopLogprob[]) : []
    // The generated token itself counts too: it may be missing from a short top list.
    return [{ token: first.token, logprob: first.logprob }, ...top]
  }
  if (Array.isArray(logprobs.top_logprobs) && logprobs.top_logprobs.length > 0) {
    const first = logprobs.top_logprobs[0]
    if (first && typeof first === 'object') {
      return Object.entries(first as Record<string, unknown>).map(([token, logprob]) => ({
        token,
        logprob,
      }))
    }
  }
  return undefined
}

// The probability of each option letter, renormalised over the options. Each distinct token is
// counted once (the generated token is usually also in the top list), and ' A' and 'A' add up.
export const logprobsDistribution = (
  alternatives: readonly ITopLogprob[],
  count: number,
): Record<string, number> | undefined => {
  const seen = new Set<string>()
  const mass: Record<string, number> = {}
  let total = 0
  for (const alt of alternatives) {
    if (typeof alt.token !== 'string' || seen.has(alt.token)) continue
    seen.add(alt.token)
    const letter = letterOf(alt.token, count)
    const lp = alt.logprob
    if (!letter || typeof lp !== 'number' || !Number.isFinite(lp)) continue
    const p = Math.exp(lp)
    mass[letter] = (mass[letter] ?? 0) + p
    total += p
  }
  if (!(total > 0)) return undefined
  return Object.fromEntries(Object.entries(mass).map(([letter, p]) => [letter, p / total]))
}

const short = (text: string, max = 120): string =>
  text.length > max ? `${text.slice(0, max)}…` : text

export const logprobsDecisionModel = (
  options: ILogprobsDecisionOptions,
): {
  readonly name: string
  decide: (
    question: ILogprobsQuestion,
    call: { abortSignal?: AbortSignal },
  ) => Promise<ILogprobsAnswer>
} => {
  // Trailing slashes trimmed by hand: a regular expression on a host's string can be made slow.
  let base = options.baseURL
  while (base.endsWith('/')) base = base.slice(0, -1)
  const url = `${base}/chat/completions`
  const top = Math.max(2, Math.min(20, Math.floor(options.topLogprobs ?? 20)))
  // Set by the first answer without logprobs: the server cannot do this, and is not asked again.
  let unavailable = false
  return {
    name: options.name ?? `openai-compatible:${options.model}`,
    decide: async (question, call) => {
      if (unavailable) throw new Error(NO_LOGPROBS)
      const count = question.options.length
      if (count < 2 || count > LOGPROBS_DECISION_LETTERS.length) {
        throw new Error(
          `decisionModel: a lettered question takes 2 to ${LOGPROBS_DECISION_LETTERS.length} options, not ${count}`,
        )
      }
      const response = await options.fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(options.headers ?? {}),
          ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: options.model,
          messages: [
            { role: 'system', content: LOGPROBS_DECISION_SYSTEM },
            { role: 'user', content: logprobsDecisionPrompt(question) },
          ],
          // One token: the letter. Nothing else is generated, so nothing else is paid for.
          max_tokens: 1,
          temperature: 0,
          logprobs: true,
          top_logprobs: top,
        }),
        ...(call.abortSignal ? { signal: call.abortSignal } : {}),
      })
      const text = await response.text()
      if (!response.ok) {
        let message = ''
        try {
          const body = JSON.parse(text) as { error?: { message?: unknown } | string }
          message = typeof body.error === 'string' ? body.error : String(body.error?.message ?? '')
        } catch {
          // not JSON: the status says enough
        }
        throw new Error(
          `decisionModel: the server answered ${response.status}${message ? `: ${short(message)}` : ''}`,
        )
      }
      let body: {
        choices?: unknown[]
        usage?: { prompt_tokens?: unknown; completion_tokens?: unknown }
      }
      try {
        body = JSON.parse(text)
      } catch {
        throw new Error('decisionModel: the server did not answer JSON')
      }
      const alternatives = alternativesOf(body.choices?.[0])
      if (!alternatives) {
        unavailable = true
        throw new Error(NO_LOGPROBS)
      }
      const distribution = logprobsDistribution(alternatives, count)
      if (!distribution) {
        throw new Error(
          'decisionModel: none of the most likely tokens is an option letter (a model that thinks before it answers needs thinking turned off)',
        )
      }
      const [letter, confidence] = Object.entries(distribution).sort((a, b) => b[1] - a[1])[0]
      const usage = body.usage
      return {
        choice: question.options[LOGPROBS_DECISION_LETTERS.indexOf(letter)].id,
        confidence,
        usage: {
          ...(typeof usage?.prompt_tokens === 'number' ? { inputTokens: usage.prompt_tokens } : {}),
          ...(typeof usage?.completion_tokens === 'number'
            ? { outputTokens: usage.completion_tokens }
            : {}),
        },
      }
    },
  }
}
