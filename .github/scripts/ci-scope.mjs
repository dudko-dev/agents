/**
 * Which groups of ci.yml's jobs a pull request needs, from the files it changes. Read by the
 * "What changed" job: `git diff --name-only ... | node .github/scripts/ci-scope.mjs`, its output
 * is `key=value` lines for $GITHUB_OUTPUT. A push to main runs every job, whatever changed.
 *
 *  - `code`:   anything but Markdown. The Rust core and the site's own browser tests (the site
 *              shows every package's README) run whenever this is true, and "Checks" always.
 *  - `others`: something outside the Rust crate. The Dart, Flutter and VS Code jobs: no code of
 *              theirs reads the crate.
 *  - `web`:    something the browser packages and apps can depend on. False only when every file is
 *              in a folder of NOT_WEB: none of them is a dependency of a web package or app (the
 *              test reads that from the package.json files). agent-protocol is not in the list.
 *
 * A folder that is not listed counts as web: a new one runs everything until someone says less.
 */
import { fileURLToPath } from 'node:url'

export const RUST = 'packages/agent-rust/'

export const NOT_WEB = [
  RUST,
  'packages/agent/',
  'packages/agent-dart/',
  'packages/agent-dart-quickjs/',
  'packages/agent-dart-sqlite/',
  'packages/agent-flutter/',
  'packages/agent-flutter-llamadart/',
  'packages/agent-store-dart/',
  'packages/agent-store-indexeddb-dart/',
  'packages/agent-store-sqlite-dart/',
  'apps/app-flutter/',
]

/** @param {string[]} files */
export const scopeOf = (files) => {
  const code = files.filter((file) => !file.endsWith('.md'))
  // An empty list says nothing about the change: everything runs.
  if (files.length === 0) return { code: true, others: true, web: true }
  return {
    code: code.length > 0,
    others: code.some((file) => !file.startsWith(RUST)),
    web: code.some((file) => !NOT_WEB.some((dir) => file.startsWith(dir))),
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  const scope = scopeOf(text.split('\n').filter(Boolean))
  for (const [key, value] of Object.entries(scope)) console.log(`${key}=${value}`)
}
