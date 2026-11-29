// `sharedLimits` for the agent: one token bucket every attempt of every session draws from (a
// provider's rate limit is per key, not per worker), in a DynamoDB item per bucket (`global`, or
// one per provider + model). A call takes a token in a TRANSACTION on the bucket's item (the item
// is still the version that was read, or the take runs again). No token: the call waits (in the
// worker, outside the transaction) for the refill; a wait beyond `maxWaitMs` is a refusal, which
// the core turns into ModelCallRefusedError (never retried). The math is examples/swarm's
// src/db/limiter.ts, unchanged; the row lock there is the transaction here.
//
// THE CLOCK is the taking process's own: DynamoDB has none a caller can read. The bucket keeps the
// LATEST time any taker saw (`updatedMs` never goes back), so a worker whose clock is behind
// refills nothing rather than twice; one whose clock is ahead refills early by its lead - Lambda
// and Fargate keep their clocks within milliseconds (Amazon Time Sync), against a refill counted
// in tokens per second.
//
// A bucket's item is written once per model call: at many calls a second the takes contend (they
// are run again; the bucket stays right, the calls slow down) - use LIMITER_SCOPE=model to spread
// a busy deployment over several buckets.
import type { IModelCall, ISharedLimits } from '@dudko.dev/agent'
import { transact, type IPaths } from './dynamo.ts'

export interface IBucketConfig {
  capacity: number
  refillPerSecond: number
}

export interface IBucketState {
  tokens: number
  updatedMs: number
}

export type BucketDecision =
  { take: true; state: IBucketState } | { take: false; state: IBucketState; waitMs: number }

export const refill = (s: IBucketState, nowMs: number, cfg: IBucketConfig): IBucketState => {
  const elapsed = Math.max(0, nowMs - s.updatedMs)
  return {
    tokens: Math.min(cfg.capacity, s.tokens + (elapsed / 1000) * cfg.refillPerSecond),
    updatedMs: Math.max(nowMs, s.updatedMs),
  }
}

export const takeOrWait = (
  s: IBucketState,
  nowMs: number,
  cost: number,
  cfg: IBucketConfig,
): BucketDecision => {
  const state = refill(s, nowMs, cfg)
  if (state.tokens >= cost) {
    return { take: true, state: { ...state, tokens: state.tokens - cost } }
  }
  return {
    take: false,
    state,
    waitMs: Math.ceil(((cost - state.tokens) / cfg.refillPerSecond) * 1000),
  }
}

export type LimiterScope = 'global' | 'model'

export const bucketOf = (call: Pick<IModelCall, 'provider' | 'modelId'>, scope: LimiterScope) =>
  scope === 'global' ? 'global' : `${call.provider ?? 'unknown'}:${call.modelId}`.slice(0, 200)

export interface ILimiterConfig extends IBucketConfig {
  scope: LimiterScope
  maxWaitMs: number
  cost?: number
}

export class RateLimitRefusal extends Error {
  constructor(bucket: string, waitMs: number, maxWaitMs: number) {
    super(
      `rate limit "${bucket}": the call would wait ${waitMs} ms in all, more than the ${maxWaitMs} ms allowed`,
    )
    this.name = 'RateLimitRefusal'
  }
}

interface IBucketDoc {
  tokens: number
  at: number
  // When DynamoDB's TTL may delete an idle bucket (epoch seconds; it is made again, full, on the
  // next call).
  ttl: number
}

// A bucket nobody drew from for this long is deleted by the table's TTL (a full one is made again).
const BUCKET_IDLE_MS = 7 * 86_400_000

// One try at the bucket, by this process's clock (or a test's own).
export const takeBucket = (
  p: IPaths,
  bucket: string,
  cost: number,
  cfg: IBucketConfig,
  now: () => number = Date.now,
): Promise<BucketDecision> =>
  transact(p.db, async (u) => {
    const ref = p.limiter(bucket)
    const row = await u.get<IBucketDoc>(ref)
    const at = now()
    const decision = takeOrWait(
      row ? { tokens: row.tokens, updatedMs: row.at } : { tokens: cfg.capacity, updatedMs: at },
      at,
      cost,
      cfg,
    )
    u.set(ref, {
      tokens: decision.state.tokens,
      at: decision.state.updatedMs,
      ttl: Math.ceil((Date.now() + BUCKET_IDLE_MS) / 1000),
    } satisfies IBucketDoc)
    return decision
  })

const abortableSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

// The attempt's side: the core's ISharedLimits over the buckets (`take` is one transaction).
export const createSharedLimits = (
  take: (bucket: string, cost: number, cfg: IBucketConfig) => Promise<BucketDecision>,
  cfg: ILimiterConfig,
  sleep: (ms: number, signal?: AbortSignal) => Promise<void> = abortableSleep,
): ISharedLimits => {
  const cost = cfg.cost ?? 1
  const bucketCfg = { capacity: cfg.capacity, refillPerSecond: cfg.refillPerSecond }
  return {
    beforeModelCall: async (call, { signal }) => {
      const bucket = bucketOf(call, cfg.scope)
      let waited = 0
      for (;;) {
        const decision = await take(bucket, cost, bucketCfg)
        if (decision.take) {
          return
        }
        if (waited + decision.waitMs > cfg.maxWaitMs) {
          throw new RateLimitRefusal(bucket, waited + decision.waitMs, cfg.maxWaitMs)
        }
        await sleep(decision.waitMs, signal)
        waited += decision.waitMs
      }
    },
  }
}
