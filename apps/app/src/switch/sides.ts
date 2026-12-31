// What the start sets up for the side it chose, and what it does when that cannot be done: the
// error screen - never the app on the side it did not choose.
import type { StorageBackend } from '@dudko.dev/agent-store-indexeddb'
import { MoveHalfMade } from '@dudko.dev/agent-store-indexeddb/move'
import { start, wipe, type Show, type StartEnv, type Why } from './start.ts'

export interface Sides {
  /** The storage ports: the core's database pinned, the choice made, the settings read. */
  ports(backend: StorageBackend): Promise<void>
  /** The old data: the databases the move raised are opened one above. */
  old(versions: Readonly<Record<string, number>>): Promise<void>
}

export interface Taken {
  restore?: boolean
  why?: Why
  /** The app is on the old data: with `why` where that is to be said. */
  old?: boolean
}

export const takeSide = async (env: StartEnv, screen: Show, sides: Sides): Promise<Taken> => {
  try {
    const started = await start(env, screen)
    if (started.side === 'new') {
      await sides.ports(started.backend)
      return { restore: started.restore }
    }
    await sides.old(started.versions)
    return { why: started.why, old: true }
  } catch (error) {
    // Neither side could be set up: never a blank page, and never a quiet other side.
    console.error('[app] the start failed', error)
    screen({
      kind: 'error',
      retry: env.reload,
      remove: () => void wipe(env, screen),
      ...(error instanceof MoveHalfMade ? { halfMade: true } : {}),
    })
    // The start ends here: the screen's buttons load the page again.
    return new Promise<never>(() => {})
  }
}
