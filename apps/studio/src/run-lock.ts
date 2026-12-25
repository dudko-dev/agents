// A Web Lock per live run: held by the tab that runs it for as long as the run goes (a closed or
// reloaded page lets go of it), so another tab tells a live run from one a page left behind.
// Without `navigator.locks` a tab knows its own run only.

const nameOf = (runId: string) => `agent-studio:run:${runId}`

/** Take the run's lock; answers what lets it go. */
export const holdRun = (runId: string): Promise<() => void> => {
  const locks = globalThis.navigator?.locks
  if (!locks) return Promise.resolve(() => {})
  return new Promise((taken) => {
    void locks
      .request(nameOf(runId), () => new Promise<void>((release) => taken(release)))
      .catch(() => taken(() => {}))
  })
}

/** Whether a tab holds the run's lock: the run is going on there. */
export const runIsHeld = async (runId: string): Promise<boolean> => {
  const state = await globalThis.navigator?.locks?.query()
  return state?.held?.some((l) => l.name === nameOf(runId)) ?? false
}
