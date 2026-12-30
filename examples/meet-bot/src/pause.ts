import type { SpokenText } from '@dudko.dev/agent-web-ui/voice-session'
import { isAssent } from './words.ts'

/**
 * The pause before what cannot be undone. A SECURITY BOUNDARY. The mechanism of the app's
 * conversation on autopilot (`packages/agent-web-ui/src/voice/chat.ts`, "announce"): what is about
 * to happen is said aloud, whole, and happens after a wait in which nobody objected. Any words but a
 * plain go-ahead cancel it: an objection cannot be recognised in every language, so it is assumed.
 * Whatever keeps the call from hearing it, or the bot from hearing the call, cancels it too - when it
 * begins in the pause, and when it was there before.
 */
export interface Pause {
  /** Say `text`, wait: true when the action may go on. One at a time, in the order they came. */
  ask(text: string, signal?: AbortSignal): Promise<boolean>
  /** Somebody began to speak; every start is followed by one `heard`. */
  began(id: string): void
  heard(id: string, text: string, incomplete: boolean): void
  /** While on, the call cannot be heard: nothing goes on. */
  deaf(on: boolean): void
  /** The call is over: nothing goes on. */
  close(): void
}

export interface PauseOptions {
  say: (text: string) => Promise<SpokenText>
  waitMs: number
  /** Whether the call hears the bot now: asked before and after it speaks, and before the action. */
  present: () => Promise<boolean>
  /** Speech is noticed half a second after it began, and may have waited a second to be heard. */
  noticeMs?: number
  /** The longest wait for the words of somebody who is speaking when the pause ends. */
  wordsMs?: number
}

export const createPause = ({
  say,
  waitMs,
  present,
  noticeMs = 1500,
  wordsMs = 15_000,
}: PauseOptions): Pause => {
  let closed = false
  let deaf = false
  let last: Promise<unknown> = Promise.resolve()
  let current: { open: Set<string>; cancel: () => void; settled: () => void } | undefined

  const run = async (text: string, signal?: AbortSignal): Promise<boolean> => {
    if (closed || deaf || signal?.aborted) return false
    let cancelled = false
    let wake = (): void => {}
    const now = {
      open: new Set<string>(),
      cancel: () => {
        cancelled = true
        wake()
      },
      /** Nobody is speaking any more. */
      settled: () => wake(),
    }
    current = now
    signal?.addEventListener('abort', now.cancel)
    const wait = (ms: number, early: () => boolean): Promise<void> =>
      new Promise((resolve) => {
        const timer = setTimeout(resolve, ms)
        wake = () => {
          if (!early()) return
          clearTimeout(timer)
          resolve()
        }
      })
    try {
      if (!(await present()) || cancelled) return false
      const said = await say(text)
      if (!said.completed || cancelled || !(await present())) return false
      await wait(waitMs + noticeMs, () => cancelled)
      if (!cancelled && now.open.size > 0) {
        await wait(wordsMs, () => cancelled || now.open.size === 0)
      }
      // What came while it looked counts too.
      const heard = await present()
      return heard && !cancelled && now.open.size === 0
    } catch {
      return false
    } finally {
      signal?.removeEventListener('abort', now.cancel)
      current = undefined
    }
  }

  return {
    ask(text, signal) {
      const answer = last.then(() => run(text, signal))
      last = answer
      return answer
    },
    began(id) {
      current?.open.add(id)
    },
    heard(id, text, incomplete) {
      if (!current?.open.delete(id)) return
      if (incomplete || (text.trim() && !isAssent(text))) current.cancel()
      else current.settled()
    },
    deaf(on) {
      deaf = on
      if (on) current?.cancel()
    },
    close() {
      closed = true
      current?.cancel()
    },
  }
}
