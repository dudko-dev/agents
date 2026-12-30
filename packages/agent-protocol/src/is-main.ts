// Whether the module at `url` is the script Node was started with (the repository's runner
// scripts; the package's own command is `cli.ts`, which always runs).
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const isMainModule = (url: string): boolean => {
  const script = process.argv[1]
  if (!script) return false
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(url))
  } catch {
    return false
  }
}
