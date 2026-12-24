/**
 * The two things codeql.yml decides:
 *
 *  - `scope`: which languages to analyse. It reads the files a pull request changes from stdin
 *    (`git diff --name-only ... | node .github/scripts/codeql.mjs scope`) and prints
 *    `languages=[...]` for $GITHUB_OUTPUT. A language runs when a file of its changes, all of them
 *    when the analysis itself changes. No list at all (main, the schedule, a manual run): all.
 *  - `drop-vendored <dir>`: takes the results in vendored code out of the SARIF files of a
 *    directory, before they are uploaded. The config's paths-ignore cannot: a C file of ours
 *    `#include`s the vendored source, and CodeQL reads it with it.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The files of each language CodeQL analyses here. */
export const LANGUAGES = {
  'javascript-typescript': /\.(?:[cm]?[jt]sx?|html?|vue|svelte|astro)$/,
  actions: /^\.github\/(?:workflows|actions)\/|(?:^|\/)action\.ya?ml$/,
  rust: /\.rs$|(?:^|\/)(?:Cargo\.(?:toml|lock)|rust-toolchain(?:\.toml)?)$/,
  'c-cpp': /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/,
  python: /\.py$/,
}

/** What decides how every language is analysed: the workflow, this script, the config. */
export const ANALYSIS = /^\.github\/(?:workflows\/codeql\.yml$|scripts\/codeql[.]|codeql\/)/

/**
 * @param {string[]} files
 * @returns {string[]}
 */
export const languagesOf = (files) => {
  const all = Object.keys(LANGUAGES)
  // An empty list says nothing about the change: everything runs.
  if (files.length === 0 || files.some((file) => ANALYSIS.test(file))) return all
  return all.filter((language) => files.some((file) => LANGUAGES[language].test(file)))
}

const VENDORED = /(?:^|\/)third_party\//

/** A SARIF log without the results whose place is in vendored code. */
export const withoutVendored = (sarif) => ({
  ...sarif,
  runs: sarif.runs.map((run) => ({
    ...run,
    results: (run.results ?? []).filter(
      (result) =>
        !VENDORED.test(result.locations?.[0]?.physicalLocation?.artifactLocation?.uri ?? ''),
    ),
  })),
})

const count = (sarif) => sarif.runs.reduce((n, run) => n + (run.results?.length ?? 0), 0)

/** Rewrites every SARIF file of `dir`; returns how many results went. */
export const dropVendored = async (dir) => {
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sarif'))
  // Nothing to filter would mean the upload that follows is of nothing: say so.
  if (files.length === 0) throw new Error(`no SARIF file in ${dir}`)
  let dropped = 0
  for (const name of files) {
    const path = join(dir, name)
    const sarif = JSON.parse(await readFile(path, 'utf8'))
    const kept = withoutVendored(sarif)
    dropped += count(sarif) - count(kept)
    await writeFile(path, JSON.stringify(kept))
  }
  return dropped
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, dir] = process.argv.slice(2)
  if (command === 'scope') {
    let text = ''
    for await (const chunk of process.stdin) text += chunk
    console.log(`languages=${JSON.stringify(languagesOf(text.split('\n').filter(Boolean)))}`)
  } else if (command === 'drop-vendored' && dir) {
    console.log(`Results in vendored code, left out: ${await dropVendored(dir)}`)
  } else {
    console.error('usage: codeql.mjs scope | codeql.mjs drop-vendored <dir>')
    process.exit(2)
  }
}
