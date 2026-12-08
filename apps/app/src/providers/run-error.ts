import { runErrorOf } from '@dudko.dev/agent-web'
import { PROVIDERS } from './registry.ts'
import { isProviderId } from './types.ts'
import {
  MARKER,
  TOOLS_REFUSED,
  toUserError,
  windowWords,
  type RunErrorContext,
  type UserError,
} from './user-error.ts'

/**
 * A run's error in the chat's words: `toUserError` with the reader of the core's own failures.
 * Apart from `user-error.ts` because it imports the core, which only the chat's chunk loads (the
 * key form, in the first script, must not pull the core and zod in - zod's probe is a CSP
 * violation there).
 */
export const toRunError = (err: unknown, run?: Omit<RunErrorContext, 'failure'>): UserError =>
  toUserError(err, run ? { ...run, failure: runFailure } : { failure: runFailure })

/**
 * The core's own failures of a run (`runErrorOf`: the prompt did not fit, no plan, no answer) and
 * a refusal of the tools, each as its own sentence that names the model and what to do.
 */
export const runFailure = (
  text: string,
  ctx: RunErrorContext | undefined,
): UserError | undefined => {
  if (text.includes(TOOLS_REFUSED)) {
    const provider = MARKER.exec(text)?.[1]
    const server =
      ctx?.server ?? (provider && isProviderId(provider) ? PROVIDERS[provider].label : '—')
    return { key: 'err.toolsRefused', params: { server, model: ctx?.model ?? '—' } }
  }
  const info = runErrorOf(text)
  if (!info) return undefined
  const model = ctx?.model ?? (info.kind === 'context-window' ? info.model : undefined) ?? '—'
  if (info.kind === 'context-window') {
    if (ctx?.firstTurn)
      return {
        key: 'err.runOverhead',
        params: { model, tokens: ctx.overhead ? windowWords(ctx.overhead) : '—' },
      }
    const window = info.windowTokens ?? (ctx?.windowAssumed ? undefined : ctx?.window)
    return window
      ? { key: 'err.runContext', params: { model, window: windowWords(window) } }
      : { key: 'err.runContextNoSize', params: { model } }
  }
  if (info.kind === 'no-answer') return { key: 'err.runNoAnswer', params: { model } }
  if (!info.cut) return { key: 'err.runNoPlan', params: { model } }
  const tokens = String(info.capTokens ?? '—')
  // Cut by a share of a window nobody said: the window to type is the way out.
  if (info.windowTokens && ctx?.windowAssumed && ctx.server)
    return {
      key: 'err.runCutAssumed',
      params: { model, tokens, window: windowWords(info.windowTokens), server: ctx.server },
    }
  return { key: 'err.runCutOff', params: { model, tokens } }
}
