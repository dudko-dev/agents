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
import type { SearchApi, SearchCall } from './types.ts'

/**
 * The Responses API's hosted `web_search` tool - one shape at three providers, each with its own
 * host and key: OpenAI, Kimi (Moonshot AI) and Qwen (Alibaba Cloud Model Studio). One request per
 * search: the query as the input, the fixed instruction, the tool, the consulted sources asked
 * for (`include: ["web_search_call.action.sources"]`).
 *
 *   output[]: `web_search_call` { action: { type: "search", query, sources: [{ type: "url", url,
 *     title? }] } } and a `message` whose `output_text` parts carry `annotations[]` of type
 *     `url_citation` { url, title, start_index, end_index } - a citation's place in the text
 *   usage: input_tokens, output_tokens, output_tokens_details.reasoning_tokens
 *
 * What each provider's docs say, read 2026-11-29:
 * - OpenAI (developers.openai.com/api/docs/guides/tools-web-search): `web_search`, any GPT-5 model
 *   with reasoning above `minimal`, GPT-4.1 / 4o; `tool_choice: "required"` forces the search.
 *   $10 per 1,000 calls with a reasoning model (search content tokens billed at the model's
 *   rates), $25 without one (those tokens free).
 * - Kimi (platform.kimi.ai/docs/api/responses): `web_search` on `kimi-k3.1-pro`,
 *   `kimi-k3.1-pro-highspeed` and `kimi-k3` only; `tool_choice` takes `auto` only; `reasoning.
 *   effort` low / high / max (default max); sources only with the `include`; $0.005 a search.
 *   Its `/v1/tools/search` API - a plain search with snippets - is NOT used: it refuses a
 *   browser's preflight (403, no CORS headers, both hosts, checked 2026-11-29).
 * - Qwen (alibabacloud.com/help/en/model-studio/web-search and .../compatibility-with-openai-
 *   responses-api): `web_search` on the Qwen3.5-3.8 and Qwen4 models; sources are URLs. The
 *   Chat Completions `enable_search` is not used: "the OpenAI-compatible protocol does not support
 *   returning search sources" - an answer with no links to show; the DashScope protocol returns
 *   them, but the current (multimodal) models need its multimodal endpoint, streamed. Search fee
 *   per 1,000 calls: $10 in Singapore, about $0.57 in Beijing.
 *
 * CORS, checked 2026-11-29 with curl from Origin https://agent.dudko.dev: the preflight of
 * `/responses` allows `authorization, content-type` at api.openai.com (`*`), api.moonshot.ai and
 * api.moonshot.cn (the origin), dashscope-intl.aliyuncs.com and dashscope.aliyuncs.com
 * (`/compatible-mode/v1/responses`, the origin); a made-up key's 401 carries the header at
 * Moonshot and Model Studio. OpenAI's 401 for a bad key carries none (the browser then sees no
 * answer at all) - its successful answers are read by the app's chat already.
 */
export interface ResponsesSearchOptions {
  /** The API's base (`https://api.openai.com/v1`, a region's base): `/responses` is added. */
  base: (call: SearchCall) => string
  /** Who searches, for the note ("OpenAI", "Kimi", "Qwen"). */
  vendor: string
  /** What else this provider's request takes (reasoning effort, tool choice, storage). */
  extra?: (model: string) => Record<string, unknown>
}

export const responsesSearch = (options: ResponsesSearchOptions): SearchApi => ({
  request: (call) => ({
    url: `${options.base(call).replace(/(?<!\/)\/+$/, '')}/responses`,
    headers: {
      authorization: `Bearer ${call.credential.apiKey ?? ''}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: call.model,
      instructions: SEARCH_INSTRUCTION,
      input: searchPrompt(call),
      tools: [{ type: 'web_search' }],
      include: ['web_search_call.action.sources'],
      max_output_tokens: SEARCH_MAX_OUTPUT_TOKENS,
      ...options.extra?.(call.model),
    }),
  }),
  parse: (json) => {
    const body = record(json)
    const output = list(body.output).map(record)
    const sources = new Sources()
    let summary = ''
    // What the answer cites first, each with the sentence that cites it; then what the search
    // consulted and the answer did not cite.
    for (const item of output) {
      if (item.type !== 'message') continue
      for (const part of list(item.content).map(record)) {
        if (part.type !== 'output_text' || typeof part.text !== 'string') continue
        summary += part.text
        for (const a of list(part.annotations).map(record))
          if (a.type === 'url_citation')
            sources.add(a.url, a.title, citedSentence(part.text, a.start_index))
      }
    }
    for (const item of output)
      if (item.type === 'web_search_call')
        for (const s of list(record(item.action).sources).map(record)) sources.add(s.url, s.title)
    const usage = record(body.usage)
    const inputTokens = count(usage.input_tokens)
    const outputTokens = count(usage.output_tokens)
    const reasoningTokens = Math.min(
      count(record(usage.output_tokens_details).reasoning_tokens),
      outputTokens,
    )
    return {
      results: sources.results(),
      ...(summary.trim() ? { summary } : {}),
      ...(inputTokens || outputTokens
        ? { usage: { inputTokens, outputTokens, reasoningTokens } }
        : {}),
    }
  },
  note: (model) =>
    `Web search by ${options.vendor} (${model}): a snippet is that model's sentence citing the source, not a quote from the page; a result without one is a page the search consulted; the summary is the model's own words.`,
})
