// What this page is doing for the person right now that ending it, or changing what it runs on,
// would stop: the answers being written (in the chat shown and in those answered unseen), a
// conversation by voice and its background tasks. Each part registers itself (`registerWork`);
// what would end them asks first (`askToEnd`), then ends them and waits until what was written is
// saved (`stopWork`).

/** How long something that was stopped is waited for. */
export const STOP_WAIT_MS = 10_000
/** How often it is looked at meanwhile. */
const LOOK_MS = 25

export interface Work {
  /** Something of it goes on. */
  working: () => boolean
  /** End it. Resolves once it is over and what was written so far is saved. */
  stop: () => Promise<void>
  /** Save what it has written so far, and let it go on. */
  save?: () => Promise<unknown>
}

const all = new Set<Work>()

export const registerWork = (work: Work): (() => void) => {
  all.add(work)
  return () => void all.delete(work)
}

export const isWorking = (): boolean => [...all].some((work) => work.working())

export const stopWork = async (): Promise<void> => {
  await Promise.all([...all].map((work) => work.stop().catch((err: unknown) => console.error(err))))
}

let ending = 0

/** Work is being ended for something that needs it over: nothing new is run meanwhile. */
export const isEnding = (): boolean => ending > 0

/** `stopWork`, then `then`, which needed it over. Nothing new is run until that is done. */
export const endWork = async <T = void>(then?: () => T | Promise<T>): Promise<T> => {
  ending += 1
  try {
    await stopWork()
    return (await then?.()) as T
  } finally {
    ending -= 1
  }
}

export const saveWork = async (): Promise<void> => {
  await Promise.all(
    [...all].map(async (work) => {
      try {
        await work.save?.()
      } catch (err) {
        console.error(err)
      }
    }),
  )
}

/** True once `done` is, looked at until `ms` have passed: false then. */
export const until = async (done: () => boolean, ms = STOP_WAIT_MS): Promise<boolean> => {
  const end = Date.now() + ms
  while (!done()) {
    if (Date.now() >= end) return false
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
  }
  return true
}

/**
 * Before something that ends the answers being written. With nothing going on, `question` (what
 * the act asks anyway) is asked as it is, and no question means yes. Else `note` goes under it, or
 * is the question.
 */
export const askToEnd = (
  question: string | undefined,
  note: string,
  ask: (text: string) => boolean = (text) => window.confirm(text),
): boolean => {
  if (!isWorking()) return question === undefined || ask(question)
  return ask(question === undefined ? note : `${question}\n\n${note}`)
}
