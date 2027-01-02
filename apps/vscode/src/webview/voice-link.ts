// The page's side of ONE microphone session of the host (`native-audio.ts` through
// `view-channel.ts`): asked for, open, let go. Every session has an id, and what the host says of
// another one - a "stopped" of the mode before, still on its way when the next mode opened - is
// not for this one. While a session is asked for or open the page tells the host it is alive; a page
// that stops doing so (it hangs, it crashed, it was torn down) loses the microphone there.
// No DOM: tested in Node (`tests/voice-link.test.ts`).
import type { HostMessage, WebviewMessage } from '../protocol.ts'

/** How often the page says it is alive. */
export const ALIVE_EVERY_MS = 1000

type Settle = { resolve: () => void; reject: (e: Error) => void }

export const createVoiceLink = (deps: {
  post: (message: WebviewMessage) => void
  /** The session is over - the host ended it: what hangs on it ends. */
  onLost: () => void
  /** What the host's refusal becomes. */
  errorOf: (kind: string | undefined, message: string) => Error
  nextId: () => string
  now?: () => number
  setInterval?: (run: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
}) => {
  const now = deps.now ?? (() => Date.now())
  const every = deps.setInterval ?? ((run, ms) => setInterval(run, ms))
  const clear = deps.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>))
  let session: { id: string; opened: Promise<void>; settle: Settle; timer: unknown } | undefined
  let told = 0

  const alive = (): void => {
    if (!session || now() - told < ALIVE_EVERY_MS - 50) return
    told = now()
    deps.post({ type: 'voice-alive', session: session.id })
  }
  const end = (): void => {
    if (!session) return
    clear(session.timer)
    session = undefined
  }

  return {
    /** The session going: its id. */
    id: (): string | undefined => session?.id,
    /** Settles once the host opened the devices, or could not; `undefined`: no session. */
    opened: (): Promise<void> | undefined => session?.opened,
    open: (): Promise<void> => {
      if (session) return session.opened
      let settle!: Settle
      const opened = new Promise<void>((resolve, reject) => {
        settle = { resolve, reject }
      })
      opened.catch(() => {})
      const id = deps.nextId()
      told = now()
      session = { id, opened, settle, timer: every(alive, ALIVE_EVERY_MS) }
      deps.post({ type: 'voice-open', session: id })
      return opened
    },
    close: (): void => {
      if (!session) return
      const { id, settle } = session
      end()
      settle.reject(deps.errorOf(undefined, 'The microphone was let go.'))
      deps.post({ type: 'voice-close', session: id })
    },
    /** Whether a message of the host's is about the session going. */
    isMine: (message: { session: string }): boolean => session?.id === message.session,
    /**
     * A frame came and was taken: said at most once a second, and from here because a timer of a
     * page nobody looks at may be held back for a minute, a message is not.
     */
    alive,
    state: (message: HostMessage & { type: 'voice-state' }): void => {
      if (session?.id !== message.session) return
      const { settle } = session
      if (message.state === 'started') settle.resolve()
      else if (message.state === 'failed' || message.state === 'stopped') {
        end()
        settle.reject(deps.errorOf(message.kind, message.error ?? 'The microphone was let go.'))
        deps.onLost()
      }
    },
  }
}
