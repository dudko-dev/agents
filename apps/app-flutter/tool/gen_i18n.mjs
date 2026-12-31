// Writes the app's own words in its 33 languages (lib/app/i18n/*.g.dart) from two sources:
//
// - the WEB app's catalogs (apps/app/src/i18n/en.ts and locales/<tag>.ts): every key the Flutter
//   app calls (`tr('set.language')`, `trn('tiers.count', n)` anywhere under lib/) is taken from
//   there in every language - the same words, translated once;
// - the Flutter app's own catalog (i18n/<tag>.json, `en.json` the source): the words the web app
//   has no counterpart for, under keys starting with `fl.`;
// - the words a conversation by voice says and listens for: the ui library's own catalogs
//   (@dudko.dev/agent-web-ui/locales/voice/<tag>, from its build), whole, at the end of each
//   language's asset. English is the Flutter package's own (`englishVoiceCatalog`).
//
// English is compiled in (lib/app/i18n/en.g.dart), every other language is an asset read when it
// is picked (assets/i18n/<tag>.txt).
//
// Placeholders are `{name}`, plural entries an object of the language's plural categories (the
// web's format; `{count}` picks the form). The generator refuses a key a call names that neither
// source has, a key of the Flutter catalog no call names, a language missing a key, a placeholder
// that differs from English's and plural forms that are not the language's categories
// (`Intl.PluralRules`). `--check` fails when the generated files are stale (CI:
// `nx run app-flutter:flutter:gen-check`); `test/i18n_test.dart` holds the generated maps too.
//
//   node --experimental-strip-types tool/gen_i18n.mjs [--check]
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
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

// ── the Dart file and the assets ─────────────────────────────────────────────
// A language is ONE string: its texts in the order of `appWordKeys`, each ended by \u0001; plural
// forms as \u0002<category>\u0003<text>... English is compiled in (en.g.dart); every other
// language is an asset (assets/i18n/<tag>.txt), read when it is picked - as the web app loads a
// language as a chunk of its own. Compiled in, the 32 others made the web build's main.dart.wasm
// about 1.5 MB bigger for every visitor, who reads one of them.
const q = (s) =>
  `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$').replace(/\n/g, '\\n')}'`
const END = '\u0001'
const FORM = '\u0002'
const TEXT = '\u0003'
const dartEsc = (s) => s.replace(/[\u0001-\u0003]/g, (c) => `\\u000${c.charCodeAt(0)}`)
const packed = (tag, key, e) => {
  for (const t of typeof e === 'string' ? [e] : Object.values(e)) {
    if (/[\u0001-\u0003]/.test(t)) problems.push(`${tag}: ${key} holds a control character`)
  }
  return typeof e === 'string'
    ? `${e}${END}`
    : `${Object.entries(e)
        .map(([c, t]) => `${FORM}${c}${TEXT}${t}`)
        .join('')}${END}`
}
const assetDir = join(app, 'assets/i18n')
const assetOf = (tag) => `${tag}.txt`

// What a conversation by voice says and listens for, from the ui library's build.
const VOICE = '\u0004'
const voiceOf = async (tag) =>
  (await import(join(app, '../../packages/agent-web-ui/dist/locales/voice', `${tag}.js`))).catalog
const voiceKeys = Object.keys(await voiceOf('en')).sort()
const voice = {}
for (const tag of LOCALES) {
  if (tag === 'en') continue
  const catalog = await voiceOf(tag)
  const lacking = voiceKeys.filter((k) => typeof catalog[k] !== 'string' || !catalog[k])
  if (lacking.length) problems.push(`${tag}: the voice catalog lacks ${lacking}`)
  voice[tag] = JSON.stringify(Object.fromEntries(voiceKeys.map((k) => [k, catalog[k]])))
}

const files = new Map()
const assets = new Map()
const header = `// GENERATED by tool/gen_i18n.mjs from apps/app/src/i18n and i18n/*.json - do not edit.\n`
const allKeys = [...webKeys, ...flKeys]
const packedOf = (tag) => [
  ...webKeys.map((key) => packed(tag, key, entryOf(tag, key, web[tag], webEn[key]))),
  ...flKeys.map((key) => packed(tag, key, entryOf(tag, key, fl[tag], flEn[key]))),
]
for (const tag of LOCALES) {
  const texts = packedOf(tag)
  if (tag !== 'en') {
    assets.set(assetOf(tag), `${texts.join('')}${VOICE}${voice[tag]}`)
    continue
  }
  files.set(
    'en.g.dart',
    `${header}// ignore_for_file: lines_longer_than_80_chars\n\n` +
      `/// The app's words in English, in the order of \`appWordKeys\` (see \`unpackAppWords\`).\nconst appWordsEn =\n${texts.map((t) => `    ${dartEsc(q(t))}`).join('\n')};\n`,
  )
}
files.set(
  'all.g.dart',
  `${header}// ignore_for_file: lines_longer_than_80_chars\n\n` +
    `import 'dart:convert' show jsonDecode;\n\nexport 'en.g.dart';\n` +
    `\n/// The app's languages, the web app's order (\`LOCALES\`).\nconst appLocales = <String>[${LOCALES.map(q).join(', ')}];\n\n` +
    `/// Each language's own name (the web app's \`LOCALE_META\`).\nconst appLocaleNames = <String, String>{\n${LOCALES.map((t) => `  ${q(t)}: ${q(LOCALE_META[t].name)},`).join('\n')}\n};\n\n` +
    `/// The languages a native speaker has not read (machine-made, as on the web).\nconst appLocalesUnreviewed = <String>{${LOCALES.filter((t) => !LOCALE_META[t].reviewed)
      .map(q)
      .join(', ')}};\n\n` +
    `/// The asset that holds a language's words (every language but English, which is compiled in).\nString appWordsAsset(String tag) => 'assets/i18n/$tag.txt';\n\n` +
    `/// The keys, in the order every language's texts are in.\nconst appWordKeys = <String>[\n${allKeys.map((k) => `  ${q(k)},`).join('\n')}\n];\n\n` +
    `/// A language's words from its packed text (\`appWordsEn\`, an asset): a string or plural forms\n/// by key. Throws [FormatException] on a text that does not hold every key.\n` +
    `Map<String, Object> unpackAppWords(String packed) {\n  final end = packed.indexOf('\\u0004');\n  final texts = (end < 0 ? packed : packed.substring(0, end)).split('${dartEsc(END)}');\n  if (texts.length != appWordKeys.length + 1 || texts.last.isNotEmpty) {\n    throw const FormatException('not the words of this build');\n  }\n  final words = <String, Object>{};\n  for (var i = 0; i < appWordKeys.length; i++) {\n    final text = texts[i];\n    if (!text.startsWith('${dartEsc(FORM)}')) {\n      words[appWordKeys[i]] = text;\n      continue;\n    }\n    final forms = <String, String>{};\n    for (final form in text.substring(1).split('${dartEsc(FORM)}')) {\n      final at = form.indexOf('${dartEsc(TEXT)}');\n      if (at < 0) throw const FormatException('a plural form without its category');\n      forms[form.substring(0, at)] = form.substring(at + 1);\n    }\n    words[appWordKeys[i]] = forms;\n  }\n  return words;\n}\n` +
    `\n/// What a conversation by voice says and listens for, from a language's packed text (the ui\n/// library's catalog); empty where it holds none (English: the package's own).\n` +
    `Map<String, String> unpackVoiceWords(String packed) {\n  final at = packed.indexOf('\\u0004');\n  if (at < 0) return const {};\n  final catalog = jsonDecode(packed.substring(at + 1)) as Map<String, Object?>;\n  return {for (final MapEntry(:key, :value) in catalog.entries) key: value! as String};\n}\n`,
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
mkdirSync(assetDir, { recursive: true })
const put = (target, text) => {
  const now = existsSync(target) ? readFileSync(target, 'utf8') : null
  if (now === text) return
  if (check) stale.push(relative(app, target))
  else writeFileSync(target, text)
}
for (const name of files.keys()) put(join(outDir, name), readFileSync(join(tmp, name), 'utf8'))
for (const [name, text] of assets) put(join(assetDir, name), text)
for (const [dir, made] of [
  [outDir, files],
  [assetDir, assets],
]) {
  for (const name of readdirSync(dir)) {
    if (made.has(name)) continue
    if (check) stale.push(`${relative(app, join(dir, name))} (not generated)`)
    else rmSync(join(dir, name))
  }
}
if (check && stale.length) {
  console.error(`Stale: ${stale.join(', ')}. Run: node --experimental-strip-types tool/gen_i18n.mjs`)
  process.exit(1)
}
console.log(
  `${check ? 'Up to date' : 'Written'}: ${webKeys.length} keys of the web app's, ${flKeys.length} of the app's own, ${LOCALES.length} languages.`,
)
