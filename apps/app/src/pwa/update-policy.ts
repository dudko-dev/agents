// The page's side of an update (sw-core.ts is the worker's: the two share no chunk).

/** What the page does when a new version is ready: reload now, or offer it (a run or a draft is in progress). */
export const onUpdateReady = (busy: { running: boolean; draft: boolean }): 'reload' | 'offer' =>
  busy.running || busy.draft ? 'offer' : 'reload'
