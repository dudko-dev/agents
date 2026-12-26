// The listing of a gateway, shaped like the ones that made the choice needed: thousands of ids
// under dozens of prefixes, most of them nothing the gateway can serve.

/** The prefixes, with how many ids each has (58 of them, 3700 ids in all). */
const PREFIXES: readonly (readonly [string, number])[] = [
  ['openai', 120],
  ['anthropic', 40],
  ['google-ai-studio', 90],
  ['workers-ai', 110],
  ['alibaba', 600],
  ['amazon-bedrock', 300],
  ['azure-openai', 250],
  ['openrouter', 900],
  ['together', 200],
  ['fireworks', 150],
  ...Array.from({ length: 47 }, (_, i) => [`vendor-${String(i).padStart(2, '0')}`, 19] as const),
  ['zz-last', 47],
]

const idOf = (prefix: string, i: number): string => {
  if (prefix === 'openai')
    return i < 3 ? `openai/${['gpt-5.6', 'gpt-5.6-mini', 'gpt-5.6-nano'][i]}` : `openai/gpt-x-${i}`
  if (prefix === 'anthropic')
    return i < 3
      ? `anthropic/${['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5'][i]}`
      : `anthropic/claude-x-${i}`
  if (prefix === 'workers-ai') return `workers-ai/@cf/meta/llama-3.3-${i + 8}b-instruct`
  if (prefix === 'alibaba') return `alibaba/alibaba/qwen-x-${i}`
  return `${prefix}/model-${i}`
}

export const GATEWAY_PREFIXES = PREFIXES.map(([p]) => p)

export const gatewayModels = (): string[] =>
  PREFIXES.flatMap(([prefix, count]) => Array.from({ length: count }, (_, i) => idOf(prefix, i)))
