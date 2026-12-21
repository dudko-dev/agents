// What the tests share: the contract's own code, imported from where it lives (the package is a
// sibling in the monorepo, not a dependency: it is private and runs straight from its sources).
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
export const STORAGE_DIR = join(here, '..', '..', 'agent-protocol', 'storage')

export const fromContract = <T>(path: string): Promise<T> =>
  import(join(STORAGE_DIR, path)) as Promise<T>

/** A small deterministic random generator, so a failure names a seed that repeats. */
export const rng = (seed: number): (() => number) => {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000
  }
}
