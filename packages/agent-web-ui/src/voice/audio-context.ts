/**
 * Keeping an `AudioContext` that hears or speaks running: a phone call or the system suspends it,
 * and nothing would be heard while the page shows an open microphone.
 */

/** A context that does not run for this long hears and says nothing: the session must end. */
const STUCK_MS = 5000

/** Settles when it runs (or `closed`), or with an error when it does not. */
const run = (context: AudioContext, closed: () => boolean) =>
  new Promise<void>((resolve, reject) => {
    const look = () => {
      if (!closed() && context.state !== 'running') return
      clearTimeout(timer)
      context.removeEventListener('statechange', look)
      resolve()
    }
    const timer = setTimeout(() => {
      context.removeEventListener('statechange', look)
      reject(new Error('The sound was stopped by the browser or the system'))
    }, STUCK_MS)
    context.addEventListener('statechange', look)
    context.resume().then(look, () => {})
    look()
  })

/**
 * Wait until all of them run (rejects when one does not), then keep them so: `onLost` when one
 * was stopped and cannot be started again.
 */
export const keepRunning = async (
  contexts: readonly AudioContext[],
  { closed, onLost }: { closed: () => boolean; onLost: (err: unknown) => void },
): Promise<void> => {
  await Promise.all(contexts.map((context) => run(context, closed)))
  if (closed()) return
  for (const context of contexts) {
    let trying = false
    context.addEventListener('statechange', () => {
      if (closed() || trying || context.state === 'running') return
      trying = true
      run(context, closed)
        .catch((err) => {
          if (!closed()) onLost(err)
        })
        .finally(() => (trying = false))
    })
  }
}
