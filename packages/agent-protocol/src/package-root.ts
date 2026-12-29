// The package's own directory: the nearest one above this file with a package.json. The same from
// the sources (run as they are in the repository) and from the build (`dist/`, as installed), so
// that the spec, the scenarios and the fixtures are found next to either.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const find = (from: string): string => {
  let dir = from
  while (!existsSync(join(dir, 'package.json'))) {
    const up = dirname(dir)
    if (up === dir) throw new Error(`no package.json above ${from}`)
    dir = up
  }
  return dir
}

export const PACKAGE_ROOT = find(dirname(fileURLToPath(import.meta.url)))
