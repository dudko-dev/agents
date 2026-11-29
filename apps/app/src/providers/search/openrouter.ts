import {
  SEARCH_INSTRUCTION,
  SEARCH_MAX_OUTPUT_TOKENS,
  Sources,
  citedSentence,
  count,
  list,
  record,
  searchPrompt,
} from './common.ts'
import type { SearchApi } from './types.ts'

/**
 * OpenRouter's web search: its `web` plugin on a chat completion, one request per search - the
 * query as the only user message, the plugin on the Exa engine (a fixed price per search, any
 * model) with as many results as the agent asked for. Per openrouter.ai/docs/guides/features/
 * web-search, read 2026-11-29:
 *
 *   POST https://openrouter.ai/api/v1/chat/completions  Authorization: Bearer
 *   { plugins: [{ id: "web", engine: "exa", max_results }] }  (the `:online` suffix is the same)
 *   choices[0].message.annotations[]: { type: "url_citation", url_citation: { url, title,
 *     content (an excerpt of the page, when OpenRouter has one), start_index, end_index } }
 *   usage: prompt_tokens, completion_tokens (+ completion_tokens_details.reasoning_tokens)
 *   Exa: $0.007 a search with up to 10 results, from the account's credits (also with a free
 *   model), plus the model's tokens - the results are part of its prompt.
 *
 * CORS, checked 2026-11-29 with curl from Origin https://agent.dudko.dev: the preflight of
 * /api/v1/chat/completions answers 204 with `access-control-allow-origin: *` and allows
 * Authorization and Content-Type - the host the app's chat already calls.
 */
export const OPENROUTER_SEARCH_URL = 'https://openrouter.ai/api/v1/chat/completions'

export const openrouterSearch: SearchApi = {
  request: (call) => ({
    url: OPENROUTER_SEARCH_URL,
    headers: {
      authorization: `Bearer ${call.credential.apiKey ?? ''}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: call.model,
      messages: [
        { role: 'system', content: SEARCH_INSTRUCTION },
        { role: 'user', content: searchPrompt(call) },
      ],
      plugins: [{ id: 'web', engine: 'exa', max_results: call.maxResults }],
      max_tokens: SEARCH_MAX_OUTPUT_TOKENS,
    }),
  }),
  parse: (json) => {
    const body = record(json)
    const message = record(record(list(body.choices)[0]).message)
    const text = typeof message.content === 'string' ? message.content : ''
    const sources = new Sources()
    for (const a of list(message.annotations).map(record)) {
      if (a.type !== 'url_citation') continue
      const c = record(a.url_citation)
      // The page's excerpt when OpenRouter gives one, else the sentence that cites it.
      const said =
        typeof c.content === 'string' && c.content.trim()
          ? c.content
          : citedSentence(text, c.start_index)
      sources.add(c.url, c.title, said)
    }
    const usage = record(body.usage)
    const inputTokens = count(usage.prompt_tokens)
    const outputTokens = count(usage.completion_tokens)
    const reasoningTokens = Math.min(
      count(record(usage.completion_tokens_details).reasoning_tokens),
      outputTokens,
    )
    return {
      results: sources.results(),
      ...(text.trim() ? { summary: text } : {}),
      ...(inputTokens || outputTokens
        ? { usage: { inputTokens, outputTokens, reasoningTokens } }
        : {}),
    }
  },
  note: (model) =>
    `Web search through OpenRouter (Exa, with ${model}): a snippet is an excerpt of the page as the search returned it, or that model's sentence citing it; the summary is the model's own words.`,
}
