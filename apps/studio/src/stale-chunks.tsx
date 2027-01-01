// A tab left open across a deploy still holds the old page, and the chunks it names are gone: the
// next lazy import (a provider's SDK, a model's runtime) fails. The new page is the fix, but a
// reload ends a run and can drop what is not saved, so Studio never reloads by itself: it says so,
// and the person reloads. Nothing reloads on its own, so a chunk that is really gone cannot loop.
import { useSyncExternalStore } from 'react'

let failed = false
const listeners = new Set<() => void>()

/** Called once, before anything is imported lazily. */
export const watchStaleChunks = (): void => {
  // The event is not prevented: the import that failed is refused to its caller, which says so.
  window.addEventListener('vite:preloadError', () => {
    failed = true
    for (const listener of listeners) listener()
  })
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** `running`: a run of this page is going on, which a reload would end. */
export const StaleNotice = ({ running }: { running: boolean }) => {
  if (!useSyncExternalStore(subscribe, () => failed)) return null
  return (
    <section className="st-banner" aria-label="Update" data-testid="stale">
      <p role="status">
        A part of Studio did not load. It may have been updated since this page was opened:{' '}
        {running ? 'reload when the run has ended.' : 'save your changes, then reload.'}
      </p>
      <div className="st-banner__actions">
        <button
          type="button"
          className="st-btn st-btn--small"
          disabled={running}
          onClick={() => window.location.reload()}
        >
          Reload
        </button>
      </div>
    </section>
  )
}
