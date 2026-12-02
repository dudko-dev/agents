// What the Chrome Web Store's build must not contain: `page_run_js` - code the model wrote, run in
// a page through DevTools - is left out of it (`src/edition.ts`). `storeLeftovers(dir)` lists every
// file of a build that still names it, so `pack.mjs` refuses to zip one (`tests/store.test.ts`).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/** The words only that tool's code has: its name, the worker's operation, the DevTools call. */
export const STORE_FORBIDDEN = ['page_run_js', 'cdp_evaluate', 'Runtime.evaluate']

const TEXT = /\.(?:m?js|html|json|css|txt)$/

/** `[file, word]` for every text file under `dir` that still carries a forbidden word. */
export const storeLeftovers = (dir) => {
  const found = []
  const walk = (at) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (TEXT.test(name)) {
        const text = readFileSync(path, 'utf8')
        for (const word of STORE_FORBIDDEN)
          if (text.includes(word)) found.push([relative(dir, path), word])
      }
    }
  }
  walk(dir)
  return found
}
