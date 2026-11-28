#!/usr/bin/env node
// Add one message to every catalog: `node scripts/add-i18n-key.mjs <key> <after-key> <texts.json>`.
// texts.json is { "en": "…", "de": "…", … } with every full catalog; es-419, fr-CA and sr-Latn take
// their base language's text unless given (sr-Latn is transliterated from sr by the app). The key
// goes after <after-key> in each file; prettier and `pnpm nx test app` (tests/i18n.test.ts) check
// the rest - placeholders, plural forms, a text that is still English.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const [key, after, file] = process.argv.slice(2)
if (!key || !after || !file) {
  console.error('usage: node scripts/add-i18n-key.mjs <key> <after-key> <texts.json>')
  process.exit(2)
}
const texts = JSON.parse(readFileSync(file, 'utf8'))
const root = new URL('../src/i18n/', import.meta.url).pathname
const DERIVED = new Set(['es-419', 'fr-CA', 'sr-Latn'])
const targets = [
  ['en', join(root, 'en.ts')],
  ...readdirSync(join(root, 'locales')).map((f) => [
    f.replace(/\.ts$/, ''),
    join(root, 'locales', f),
  ]),
]
const quote = (text) => `'${String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
const missing = targets
  .filter(([loc]) => !DERIVED.has(loc) && texts[loc] === undefined)
  .map(([l]) => l)
if (missing.length) {
  console.error(`no text for: ${missing.join(', ')}`)
  process.exit(1)
}
for (const [loc, path] of targets) {
  if (texts[loc] === undefined) continue
  const lines = readFileSync(path, 'utf8').split('\n')
  if (lines.some((l) => l.startsWith(`  '${key}':`))) {
    console.error(`${loc}: ${key} is there already`)
    process.exit(1)
  }
  let at = lines.findIndex((l) => l.startsWith(`  '${after}':`))
  if (at < 0) {
    console.error(`${loc}: no ${after} to put it after`)
    process.exit(1)
  }
  while (!lines[at].trimEnd().endsWith(',')) at++
  lines.splice(at + 1, 0, `  '${key}': ${quote(texts[loc])},`)
  writeFileSync(path, lines.join('\n'))
}
console.log(`${key}: added to ${targets.filter(([l]) => texts[l] !== undefined).length} catalogs`)
