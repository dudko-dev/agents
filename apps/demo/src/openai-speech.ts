/**
 * OpenAI's speech models the demo can use, best first. OpenAI retires models, so which one a key
 * has is asked of its model list, and with none there is no `generate_speech`.
 */
export const OPENAI_SPEECH = ['gpt-4o-mini-tts', 'tts-1'] as const

/** The first of them OpenAI's model list (`GET /v1/models`) names; undefined with none. */
export const openaiSpeechModel = (list: unknown): string | undefined => {
  const data = (list as { data?: unknown } | null | undefined)?.data
  if (!Array.isArray(data)) return undefined
  const ids = new Set(data.map((m) => (m as { id?: unknown } | null)?.id))
  return OPENAI_SPEECH.find((id) => ids.has(id))
}

/** Asked of the key's own list; undefined when the list cannot be read. */
export const listedOpenaiSpeechModel = async (
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> => {
  try {
    const res = await fetchImpl('https://api.openai.com/v1/models', {
      headers: { authorization: `Bearer ${apiKey}` },
    })
    return res.ok ? openaiSpeechModel(await res.json()) : undefined
  } catch {
    return undefined
  }
}
