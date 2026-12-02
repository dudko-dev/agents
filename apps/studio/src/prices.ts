// What a run costs, estimated, and the budget that stops it - pure (tests/prices.test.ts).
//
// The prices are the providers' list prices in US dollars per million tokens, for the models the
// Studio suggests where they are known (Anthropic's price table, read 2026-11-03). An estimate:
// cached input is counted as full input (so it errs high), and a model without a known price is
// counted in tokens only - the budget then stops the run by its token cap instead.

export interface ModelPrice {
  /** US dollars per million input tokens. */
  input: number
  /** US dollars per million output tokens (reasoning included). */
  output: number
}

export const PRICES_READ = '2026-11-03'

const PRICES: Record<string, ModelPrice> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-sonnet-4-6': { input: 3, output: 15 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-haiku-4-5': { input: 1, output: 5 },
  'claude-fable-5-2': { input: 8, output: 40 },
}

/** The price of a model id (a node's `<provider>:<model>` or the bare id), if known. */
export const priceOf = (modelId: string | undefined): ModelPrice | undefined => {
  if (!modelId) return undefined
  const bare = modelId.includes(':') ? modelId.slice(modelId.indexOf(':') + 1) : modelId
  return PRICES[bare.trim().toLowerCase()]
}

export interface TokenUsage {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
}

/** US dollars for these tokens at this price. */
export const costOf = (usage: TokenUsage, price: ModelPrice): number =>
  ((usage.inputTokens ?? 0) * price.input + (usage.outputTokens ?? 0) * price.output) / 1_000_000

export interface RunBudget {
  /** Stop when the estimated cost reaches this many dollars (models with a known price). */
  usd: number
  /** Stop when the run's tokens reach this many (always; the only cap for unknown prices). */
  tokens: number
}

export const DEFAULT_BUDGET: RunBudget = { usd: 2, tokens: 2_000_000 }
const BUDGET_KEY = 'agent-studio:budget'

const positive = (n: unknown, fallback: number): number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : fallback

export const parseBudget = (raw: unknown): RunBudget => {
  const b = (raw ?? {}) as Partial<RunBudget>
  return {
    usd: positive(b.usd, DEFAULT_BUDGET.usd),
    tokens: positive(b.tokens, DEFAULT_BUDGET.tokens),
  }
}

export const readBudget = (): RunBudget => {
  try {
    return parseBudget(JSON.parse(localStorage.getItem(BUDGET_KEY) ?? 'null'))
  } catch {
    return DEFAULT_BUDGET
  }
}

export const saveBudget = (b: RunBudget): void => {
  try {
    localStorage.setItem(BUDGET_KEY, JSON.stringify(b))
  } catch {
    // private mode
  }
}

/** A run's spend so far, model by model: dollars where the price is known, tokens always. */
export interface Spend {
  usd: number
  tokens: number
  /** Tokens of models without a known price. */
  unpricedTokens: number
}

export const NO_SPEND: Spend = { usd: 0, tokens: 0, unpricedTokens: 0 }

export const addSpend = (spend: Spend, usage: TokenUsage, price: ModelPrice | undefined): Spend => {
  const tokens = usage.totalTokens ?? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)
  return {
    usd: spend.usd + (price ? costOf(usage, price) : 0),
    tokens: spend.tokens + tokens,
    unpricedTokens: spend.unpricedTokens + (price ? 0 : tokens),
  }
}

/** Why the budget stops the run now, or undefined while it is within it. */
export const overBudget = (spend: Spend, budget: RunBudget): 'usd' | 'tokens' | undefined =>
  spend.usd >= budget.usd ? 'usd' : spend.tokens >= budget.tokens ? 'tokens' : undefined
