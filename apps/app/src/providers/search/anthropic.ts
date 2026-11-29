import { ANTHROPIC_BROWSER } from '../anthropic.ts'
import {
  SEARCH_INSTRUCTION,
  SEARCH_MAX_OUTPUT_TOKENS,
  Sources,
  count,
  list,
  record,
  searchPrompt,
} from './common.ts'
import type { SearchApi, SearchFailureKind } from './types.ts'

/**
 * Anthropic's web search: the Messages API's server tool, one request per search - the query as
 * the only message, the tool limited to one search (`max_uses: 1`), the basic version
 * (`web_search_20250305`: Claude calls it directly, no dynamic filtering through code execution).
 * Per platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool, read 2026-11-29:
 *
 *   POST https://api.anthropic.com/v1/messages  x-api-key, anthropic-version,
 *     anthropic-dangerous-direct-browser-access (the app's chat sends the same three)
 *   content[]: `server_tool_use` (the query), `web_search_tool_result` (`content`: a list of
 *     `web_search_result` { url, title, page_age, encrypted_content } - or ONE
 *     `web_search_tool_result_error` { error_code } inside an HTTP 200), `text` blocks whose
 *     `citations[]` are `web_search_result_location` { url, title, cited_text (up to 150
 *     characters OF THE PAGE) }
 *   usage: input_tokens (+ cache_*), output_tokens, server_tool_use.web_search_requests
 *   $10 per 1,000 searches plus the tokens; a search that fails is not billed. An organization
 *   whose administrator switched web search off is answered 400 `invalid_request_error`.
 *
 * CORS, checked 2026-11-29 with curl from Origin https://agent.dudko.dev: the preflight of
 * /v1/messages allows the four headers (`access-control-allow-origin: *`), and the answer - a 401
 * for a made-up key - carries `access-control-allow-origin: *` too.
 */
export const ANTHROPIC_SEARCH_URL = 'https://api.anthropic.com/v1/messages'
export const ANTHROPIC_SEARCH_TOOL = 'web_search_20250305'

/** An error code inside a 200 (`web_search_tool_result_error.error_code`), as the chat says it. */
const IN_ANSWER: Record<string, SearchFailureKind> = {
  too_many_requests: 'quota',
  max_uses_exceeded: 'failed',
  invalid_tool_input: 'failed',
  query_too_long: 'failed',
  request_too_large: 'failed',
  unavailable: 'failed',
}

export const anthropicSearch: SearchApi = {
  request: (call) => ({
    url: ANTHROPIC_SEARCH_URL,
    headers: {
      'x-api-key': call.credential.apiKey ?? '',
      'anthropic-version': '2023-06-01',
      ...ANTHROPIC_BROWSER,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: call.model,
      max_tokens: SEARCH_MAX_OUTPUT_TOKENS,
      system: SEARCH_INSTRUCTION,
      messages: [{ role: 'user', content: searchPrompt(call) }],
      tools: [{ type: ANTHROPIC_SEARCH_TOOL, name: 'web_search', max_uses: 1 }],
    }),
  }),
  parse: (json) => {
    const body = record(json)
    const sources = new Sources()
    const quoted: { url: unknown; title: unknown; text: unknown }[] = []
    let summary = ''
    let failure: SearchFailureKind | undefined
    for (const raw of list(body.content)) {
      const block = record(raw)
      if (block.type === 'web_search_tool_result') {
        const content = block.content
        if (Array.isArray(content)) {
          for (const r of content.map(record))
            if (r.type === 'web_search_result') sources.add(r.url, r.title, undefined, r.page_age)
        } else {
          const code = record(content).error_code
          failure = (typeof code === 'string' && IN_ANSWER[code]) || 'failed'
        }
      } else if (block.type === 'text' && typeof block.text === 'string') {
        summary += block.text
        for (const c of list(block.citations).map(record))
          if (c.type === 'web_search_result_location')
            quoted.push({ url: c.url, title: c.title, text: c.cited_text })
      }
    }
    // A snippet is what the model quoted of a page; a source it did not quote has none.
    for (const q of quoted)
      sources.add(q.url, q.title, typeof q.text === 'string' ? q.text : undefined)
    const usage = record(body.usage)
    const inputTokens =
      count(usage.input_tokens) +
      count(usage.cache_creation_input_tokens) +
      count(usage.cache_read_input_tokens)
    const outputTokens = count(usage.output_tokens)
    const results = sources.results()
    return {
      results,
      ...(summary.trim() ? { summary } : {}),
      ...(inputTokens || outputTokens
        ? { usage: { inputTokens, outputTokens, reasoningTokens: 0 } }
        : {}),
      ...(failure && results.length === 0 ? { failure } : {}),
    }
  },
  note: (model) =>
    `Web search by Anthropic (${model}): a snippet is text that model quoted from the page; a result without one is a page the search returned; the summary is the model's own words.`,
}
