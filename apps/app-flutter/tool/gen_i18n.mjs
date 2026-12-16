// Writes the app's own words in its 33 languages (lib/app/i18n/*.g.dart) from two sources:
//
// - the WEB app's catalogs (apps/app/src/i18n/en.ts and locales/<tag>.ts): every key the Flutter
//   app calls (`tr('set.language')`, `trn('tiers.count', n)` anywhere under lib/) is taken from
//   there in every language - the same words, translated once;
// - the Flutter app's own catalog (i18n/<tag>.json, `en.json` the source): the words the web app
//   has no counterpart for, under keys starting with `fl.`.
//
// Placeholders are `{name}`, plural entries an object of the language's plural categories (the
// web's format; `{count}` picks the form). The generator refuses a key a call names that neither
// source has, a key of the Flutter catalog no call names, a language missing a key, a placeholder
// that differs from English's and plural forms that are not the language's categories
// (`Intl.PluralRules`). `--check` fails when the generated files are stale (CI:
// `nx run app-flutter:flutter:gen-check`); `test/i18n_test.dart` holds the generated maps too.
//
//   node --experimental-strip-types tool/gen_i18n.mjs [--check]
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { en as webEn } from '../../app/src/i18n/en.ts'
import { LOADERS } from '../../app/src/i18n/catalogs.ts'
import { LOCALES } from '../../app/src/i18n/detect.ts'
import { LOCALE_META } from '../../app/src/i18n/meta.ts'

const here = dirname(fileURLToPath(import.meta.url))
const app = join(here, '..')
const outDir = join(app, 'lib/app/i18n')
const check = process.argv.includes('--check')
// While translating: a key a language lacks is English there (never with --check).
const allowMissing = !check && process.argv.includes('--allow-missing')
const problems = []
const missing = new Map()

// ── the keys the app calls ──────────────────────────────────────────────────
const CALL = /\btrn?\(\s*'([A-Za-z0-9_.\-]+)'/g
const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.dart') && !p.endsWith('.g.dart')) out.push(p)
  }
  return out
}
const used = new Set()
// A call that picks one of two keys: \`tr(cond ? 'a.x' : 'a.y')\`.
const PICK = /\btrn?\(\s*[^();]*?\?\s*'([A-Za-z0-9_.\-]+)'\s*:\s*'([A-Za-z0-9_.\-]+)'/g
// A key handed over as data: a named argument or field \`...Key: 'set.x'\` (the providers' words,
// which tool/gen_providers.mjs writes so, among them).
const KEY_FIELD = /\b[a-z]\w*Key: '([A-Za-z][\w-]*\.[\w.-]+)'/g
for (const m of readFileSync(join(app, 'lib/app/providers.g.dart'), 'utf8').matchAll(KEY_FIELD)) {
  used.add(m[1])
}
for (const file of walk(join(app, 'lib'))) {
  // Comment lines are not calls.
  const code = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '')
  for (const m of code.matchAll(CALL)) used.add(m[1])
  for (const m of code.matchAll(PICK)) used.add(m[1]).add(m[2])
  for (const m of code.matchAll(KEY_FIELD)) used.add(m[1])
}

// ── the sources ─────────────────────────────────────────────────────────────
const readJson = (tag) => {
  const p = join(app, 'i18n', `${tag}.json`)
  if (!existsSync(p)) {
    problems.push(`i18n/${tag}.json is missing`)
    return {}
  }
  return JSON.parse(readFileSync(p, 'utf8'))
}
const flEn = readJson('en')
const web = { en: webEn }
for (const tag of LOCALES) if (tag !== 'en') web[tag] = (await LOADERS[tag]()).default
const fl = Object.fromEntries(LOCALES.map((tag) => [tag, tag === 'en' ? flEn : readJson(tag)]))

for (const key of Object.keys(flEn)) {
  if (!key.startsWith('fl.')) problems.push(`i18n/en.json: ${key} does not start with "fl."`)
  if (!used.has(key)) problems.push(`i18n/en.json: ${key} is called nowhere under lib/`)
}
const webKeys = [...used].filter((k) => !k.startsWith('fl.')).sort()
for (const key of webKeys) {
  if (!(key in webEn)) problems.push(`${key}: called under lib/, but not in apps/app's en.ts`)
}
for (const key of used) {
  if (key.startsWith('fl.') && !(key in flEn)) problems.push(`${key}: called, not in i18n/en.json`)
}
const flKeys = Object.keys(flEn).sort()

const PLACEHOLDER = /\{(\w+)\}/g
const holes = (s) => [...new Set([...s.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort().join(',')
const textsOf = (e) => (typeof e === 'string' ? [e] : Object.values(e))
const categories = (tag) => {
  try {
    return new Intl.PluralRules(tag).resolvedOptions().pluralCategories.slice().sort()
  } catch {
    return ['other']
  }
}

/** The entry of [key] in [tag], checked against English. */
const entryOf = (tag, key, source, english) => {
  if (english === undefined) return ''
  const e = source[key]
  if (e === undefined) {
    missing.set(tag, [...(missing.get(tag) ?? []), key])
    return english
  }
  const want = holes(textsOf(english).join(' '))
  for (const t of textsOf(e)) {
    // A plural form may leave {count} out ("one file"), as the web's catalogs do.
    const got = holes(t)
    const okHoles =
      got === want ||
      (typeof english !== 'string' &&
        got ===
          want
            .split(',')
            .filter((h) => h !== 'count')
            .join(','))
    if (!okHoles) problems.push(`${tag}: ${key} has {${got}}, English {${want}}`)
  }
  if ((typeof e === 'string') !== (typeof english === 'string')) {
    problems.push(`${tag}: ${key} is ${typeof e === 'string' ? 'a string' : 'plural'}, English not`)
  } else if (typeof e !== 'string') {
    const forms = Object.keys(e).sort().join(',')
    const need = categories(tag)
    const missing = need.filter((c) => !(c in e))
    if (missing.length) problems.push(`${tag}: ${key} lacks the plural forms ${missing}`)
    const extra = Object.keys(e).filter((c) => !need.includes(c))
    if (extra.length) problems.push(`${tag}: ${key} has forms ${forms}, the language ${need}`)
  }
  return e
}

// ── the Dart files ──────────────────────────────────────────────────────────
const q = (s) =>
  `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$').replace(/\n/g, '\\n')}'`
const dartEntry = (e) =>
  typeof e === 'string'
    ? q(e)
    : `{${Object.entries(e)
        .map(([c, t]) => `${q(c)}: ${q(t)}`)
        .join(', ')}}`
const fileOf = (tag) => `${tag.toLowerCase().replace(/-/g, '_')}.g.dart`
const nameOf = (tag) => `words${tag.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase())}`

const files = new Map()
const header = `// GENERATED by tool/gen_i18n.mjs from apps/app/src/i18n and i18n/*.json - do not edit.\n`
for (const tag of LOCALES) {
  const lines = []
  for (const key of webKeys) lines.push(`  ${q(key)}: ${dartEntry(entryOf(tag, key, web[tag], webEn[key]))},`)
  for (const key of flKeys) lines.push(`  ${q(key)}: ${dartEntry(entryOf(tag, key, fl[tag], flEn[key]))},`)
  files.set(
    fileOf(tag),
    `${header}// ${LOCALE_META[tag].name}\n// ignore_for_file: lines_longer_than_80_chars\n\n` +
      `/// The app's words in ${LOCALE_META[tag].name} (\`${tag}\`).\nconst ${nameOf(tag)} = <String, Object>{\n${lines.join('\n')}\n};\n`,
  )
}
files.set(
  'all.g.dart',
  `${header}// ignore_for_file: lines_longer_than_80_chars\n\n` +
    LOCALES.map((t) => `import '${fileOf(t)}';\n`).join('') +
    `\n/// The app's languages, the web app's order (\`LOCALES\`).\nconst appLocales = <String>[${LOCALES.map(q).join(', ')}];\n\n` +
    `/// Each language's own name (the web app's \`LOCALE_META\`).\nconst appLocaleNames = <String, String>{\n${LOCALES.map((t) => `  ${q(t)}: ${q(LOCALE_META[t].name)},`).join('\n')}\n};\n\n` +
    `/// The languages a native speaker has not read (machine-made, as on the web).\nconst appLocalesUnreviewed = <String>{${LOCALES.filter((t) => !LOCALE_META[t].reviewed)
      .map(q)
      .join(', ')}};\n\n` +
    `/// The words of each language.\nconst appWordCatalogs = <String, Map<String, Object>>{\n${LOCALES.map((t) => `  ${q(t)}: ${nameOf(t)},`).join('\n')}\n};\n`,
)

for (const [tag, keys] of missing) {
  const line = `${tag}: ${keys.length} key(s) missing - ${keys.slice(0, 5).join(', ')}${keys.length > 5 ? ', ...' : ''}`
  if (allowMissing) console.warn(line)
  else problems.push(line)
}
if (problems.length) {
  console.error(problems.join('\n'))
  console.error(`\n${problems.length} problem(s): nothing written.`)
  process.exit(1)
}

// Formatted as `dart format` would leave it, so the format check passes on generated files.
const { execFileSync } = await import('node:child_process')
const tmp = join(app, '.dart_tool', 'gen_i18n')
mkdirSync(tmp, { recursive: true })
for (const [name, text] of files) writeFileSync(join(tmp, name), text)
execFileSync('dart', ['format', '--line-length', '100', tmp], { stdio: 'ignore' })

let stale = []
mkdirSync(outDir, { recursive: true })
for (const name of files.keys()) {
  const text = readFileSync(join(tmp, name), 'utf8')
  const target = join(outDir, name)
  const now = existsSync(target) ? readFileSync(target, 'utf8') : null
  if (now === text) continue
  if (check) stale.push(relative(app, target))
  else writeFileSync(target, text)
}
for (const name of readdirSync(outDir)) {
  if (!files.has(name)) {
    if (check) stale.push(`${relative(app, join(outDir, name))} (not generated)`)
  }
}
if (check && stale.length) {
  console.error(`Stale: ${stale.join(', ')}. Run: node --experimental-strip-types tool/gen_i18n.mjs`)
  process.exit(1)
}
console.log(
  `${check ? 'Up to date' : 'Written'}: ${webKeys.length} keys of the web app's, ${flKeys.length} of the app's own, ${LOCALES.length} languages.`,
)
