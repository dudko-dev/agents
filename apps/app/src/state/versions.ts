// The version the app opens each of its databases of before the storage ports at: what this build
// knows it at, except where a start found the database raised by the move (only a build with the
// storage switch does, when it is left on the old data) - then one above, and never more: a version
// above that is a newer build's (`state/outdated.ts`).
import { BUILT_IN_VERSIONS } from '../storage.ts'

let raised: ReadonlySet<string> = new Set()

/** Once, before anything opens a database: the names a move has raised. */
export const useRaised = (names: Iterable<string>): void => {
  raised = new Set(names)
}

export const openVersion = (name: string): number => {
  const known = BUILT_IN_VERSIONS[name]
  if (known === undefined) throw new Error(`no version is known for the database "${name}"`)
  return raised.has(name) ? known + 1 : known
}
