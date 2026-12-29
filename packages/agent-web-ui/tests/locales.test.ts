import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { defaultLabels } from '../dist/index.js'
import {
  AGENT_LABEL_LOCALES,
  agentLabelLocaleOf,
  labelsFromCatalog,
  loadAgentLabels,
  type AgentLabelCatalog,
  type AgentLabelEntry,
} from '../dist/locales/index.js'
import { flattenLabels, withNumberMarkers } from './helpers/label-samples.ts'

// The chat's labels in every language (`./locales/<tag>`), held to:
// - the golden record (`tests/golden/<tag>.json`): what the app's `agentLabelsOf` gave on main
//   (616d64c) before its translations moved here, string by string and call by call - numbers as
//   markers of their `Intl.NumberFormat` call (`withNumberMarkers`), plural forms by the real
//   `Intl.PluralRules`. `emptyState` is the app's own (`chat.emptyTitle`), not here.
// - the catalogs' rules: English's keys exactly, its placeholders, one form per plural category of
//   the language, `{count}` in every form but `one`;
// - the shape: only keys `AgentLabels` has, a function where it has one, no more parameters than
//   it declares;
// - the files: a language's chunk carries that language only (and the base of a variant).
// Each check is a function that throws, so the mutation tests at the end run it on a broken copy.

type Catalog = Record<string, AgentLabelEntry>
type Entry = { catalog: AgentLabelCatalog; labels: object }

const read = (file: string): string =>
  readFileSync(new URL(`../dist/${file}`, import.meta.url), 'utf8')
const entryOf = (tag: string): Promise<Entry> => import(`../dist/locales/${tag}.js`)
const goldenOf = (tag: string): Record<string, string> =>
  JSON.parse(readFileSync(new URL(`./golden/${tag}.json`, import.meta.url), 'utf8'))

const isPlural = (e: AgentLabelEntry): e is Exclude<AgentLabelEntry, string> =>
  typeof e !== 'string'
const textsOf = (e: AgentLabelEntry): string[] => (isPlural(e) ? Object.values(e) : [e])
const placeholdersOf = (text: string): string[] =>
  [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()

/** What the golden record holds for a language's labels (without the app's own `emptyState`). */
const checkGolden = async (tag: string, labels: object) => {
  const { emptyState: _app, ...golden } = goldenOf(tag)
  const got = await withNumberMarkers(() => flattenLabels(labels))
  assert.deepEqual(Object.keys(got).sort(), Object.keys(golden).sort(), `${tag}: the same labels`)
  for (const [key, value] of Object.entries(golden)) assert.equal(got[key], value, `${tag} ${key}`)
}

/** The rules of a catalog, against English's. */
const checkCatalog = (tag: string, catalog: Catalog, en: Catalog) => {
  const keys = Object.keys(en).sort()
  assert.deepEqual(Object.keys(catalog).sort(), keys, `${tag}: every key, no extra`)
  const categories = new Intl.PluralRules(tag).resolvedOptions().pluralCategories.slice().sort()
  for (const key of keys) {
    const source = en[key]
    const entry = catalog[key]
    assert.equal(isPlural(entry), isPlural(source), `${tag} ${key}: plural as in English`)
    const expected = placeholdersOf(textsOf(source).join(' '))
    for (const text of textsOf(entry)) {
      assert.equal(typeof text, 'string')
      assert.ok(text.trim().length > 0, `${tag} ${key} is empty`)
      if (!isPlural(source)) assert.deepEqual(placeholdersOf(text), expected, `${tag} ${key}`)
    }
    if (isPlural(entry)) {
      assert.deepEqual(Object.keys(entry).sort(), categories, `${tag} ${key}: plural categories`)
      for (const [category, text] of Object.entries(entry)) {
        const allowed = new Set([...expected, 'count'])
        for (const p of placeholdersOf(text))
          assert.ok(allowed.has(p), `${tag} ${key}.${category}: {${p}}`)
        if (category !== 'one')
          assert.ok(text.includes('{count}'), `${tag} ${key}.${category} needs {count}`)
      }
    }
  }
}

/** How many parameters each function of `AgentLabels` declares (from its source). */
const declaredArity = (() => {
  const source = ['labels.ts', 'composer.ts']
    .map((f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'))
    .join('\n')
  const count = (params: string) =>
    params
      .replace(/\{[^}]*\}/g, '')
      .split(',')
      .filter((p) => /\w+\??\s*:/.test(p)).length
  const arity = new Map<string, number>()
  for (const [, name, params] of source.matchAll(/^\s+(\w+)\??:\s*\(([^)]*)\)\s*=>\s*string/gm))
    if (!arity.has(name)) arity.set(name, count(params))
  const errors = /elicitationErrors:\s*Record<\w+,\s*\(([^)]*)\)/.exec(source)
  assert.ok(errors, 'the elicitation errors are declared')
  return (path: string) =>
    path.startsWith('elicitationErrors.') ? count(errors[1]) : arity.get(path.split('.').at(-1)!)
})()

/** Only keys `AgentLabels` has; a string, a function or a group where it has one. */
const checkShape = (tag: string, labels: object, base: object = defaultLabels, at = '') => {
  for (const [key, value] of Object.entries(labels)) {
    const path = at ? `${at}.${key}` : key
    const expected = (base as Record<string, unknown>)[key]
    assert.ok(expected !== undefined, `${tag}: ${path} is not a label`)
    assert.equal(typeof value, typeof expected, `${tag}: ${path} is a ${typeof expected}`)
    if (typeof value === 'function') {
      const declared = declaredArity(path)
      assert.ok(declared !== undefined, `${tag}: ${path} has a declared signature`)
      assert.ok(value.length <= declared, `${tag}: ${path} takes at most ${declared} parameters`)
    } else if (value && typeof value === 'object') checkShape(tag, value, expected as object, path)
  }
}

const graphOf = (entry: string): string[] => {
  const seen = new Set<string>([entry])
  const queue = [entry]
  while (queue.length) {
    const file = queue.pop() as string
    const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : ''
    for (const [, spec] of read(file).matchAll(/from\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const next = new URL(spec, `file:///${dir}`).pathname.slice(1)
      if (!seen.has(next)) {
        seen.add(next)
        queue.push(next)
      }
    }
  }
  return [...seen]
}
const catalogsIn = (entry: string): string[] =>
  [
    ...new Set(
      graphOf(entry).flatMap((f) =>
        [...read(f).matchAll(/\/\/ src\/locales\/catalogs\/([\w-]+)\.ts/g)].map((m) => m[1]),
      ),
    ),
  ].sort()

const BASE: Record<string, string> = { 'es-419': 'es', 'fr-CA': 'fr', 'sr-Latn': 'sr' }

describe('the languages', () => {
  test('the same 33 tags as the golden record, each an entry of its own', () => {
    const golden = readdirSync(new URL('./golden/', import.meta.url))
      .map((f) => f.replace(/\.json$/, ''))
      .sort()
    assert.equal(AGENT_LABEL_LOCALES.length, 33)
    assert.deepEqual([...AGENT_LABEL_LOCALES].sort(), golden)
    const built = readdirSync(new URL('../dist/locales/', import.meta.url))
    for (const tag of AGENT_LABEL_LOCALES) {
      assert.ok(built.includes(`${tag}.js`) && built.includes(`${tag}.cjs`), `${tag} is built`)
    }
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    assert.ok(pkg.exports['./locales'] && pkg.exports['./locales/*'])
  })

  for (const tag of AGENT_LABEL_LOCALES) {
    test(`${tag}: exactly what the app showed (golden), the catalog's rules, the labels' shape`, async () => {
      const { catalog, labels } = await entryOf(tag)
      const en = (await entryOf('en')).catalog
      await checkGolden(tag, labels)
      checkCatalog(tag, catalog, en)
      checkShape(tag, labels)
      assert.equal(await loadAgentLabels(tag), labels, 'the loader gives the entry')
    })
  }

  test('a translation differs from English (no catalog is English in disguise)', async () => {
    const en = (await entryOf('en')).catalog as Catalog
    for (const tag of AGENT_LABEL_LOCALES.filter((t) => t !== 'en')) {
      const catalog = (await entryOf(tag)).catalog as Catalog
      const same = Object.keys(en).filter(
        (k) => JSON.stringify(catalog[k]) === JSON.stringify(en[k]),
      )
      assert.ok(same.length < Object.keys(en).length * 0.1, `${tag}: ${same.join(', ')}`)
    }
  })

  test('Serbian Latin is the Cyrillic catalog, transliterated', async () => {
    const latn = JSON.stringify((await entryOf('sr-Latn')).catalog)
    assert.doesNotMatch(latn, /[Ѐ-ӿ]/)
    assert.match(JSON.stringify((await entryOf('sr')).catalog), /[Ѐ-ӿ]/)
  })

  test('plurals by Intl.PluralRules of the language: Russian has three forms', async () => {
    const { labels } = (await entryOf('ru')) as { labels: { steps: (n: number) => string } }
    const forms = [1, 2, 5, 21, 22, 25].map((n) => labels.steps(n).replace(/\d+/, '#'))
    assert.deepEqual(forms, ['# шаг', '# шага', '# шагов', '# шаг', '# шага', '# шагов'])
  })
})

describe('the loader', () => {
  test('exact tag, then language and script, then language, then English', () => {
    const cases: [string, string][] = [
      ['ru', 'ru'],
      ['RU', 'ru'],
      ['ru-RU', 'ru'],
      ['pt-BR', 'pt-BR'],
      ['pt-br', 'pt-BR'],
      ['pt-PT', 'pt'],
      ['es-419', 'es-419'],
      ['es-MX', 'es'],
      ['fr-CA', 'fr-CA'],
      ['fr-BE', 'fr'],
      ['sr-Latn', 'sr-Latn'],
      ['sr-Latn-RS', 'sr-Latn'],
      ['sr-Cyrl-RS', 'sr'],
      ['sr', 'sr'],
      ['no', 'nb'],
      ['nb-NO', 'nb'],
      ['de-AT', 'de'],
      ['en-GB', 'en'],
      ['ja', 'en'],
      ['zh-Hant-TW', 'en'],
      ['', 'en'],
      ['not a tag!', 'en'],
    ]
    for (const [tag, expected] of cases) assert.equal(agentLabelLocaleOf(tag), expected, tag)
  })

  test('a language the package does not have gets the English labels', async () => {
    assert.equal(await loadAgentLabels('ja'), (await entryOf('en')).labels)
  })
})

describe('the files', () => {
  test('the loader carries no catalog: each language is loaded on its own', () => {
    assert.deepEqual(catalogsIn('locales/index.js'), [])
    const loader = read('locales/index.js')
    for (const tag of AGENT_LABEL_LOCALES)
      assert.ok(loader.includes(`import("./${tag}.js")`), `a literal import() of ${tag}`)
    const cjs = read('locales/index.cjs')
    for (const tag of AGENT_LABEL_LOCALES)
      assert.ok(cjs.includes(`"./${tag}.cjs"`), `the CommonJS loader loads ${tag}.cjs`)
    assert.doesNotMatch(
      cjs,
      /src\/locales\/catalogs\//,
      'no catalog inlined into the CommonJS loader',
    )
  })

  test('a language carries that language only (a variant: and its base)', () => {
    for (const tag of AGENT_LABEL_LOCALES) {
      const expected = BASE[tag] ? [BASE[tag], tag].sort() : [tag]
      assert.deepEqual(catalogsIn(`locales/${tag}.js`), expected, tag)
    }
  })

  test('the locale files import nothing but their own chunks: no core, no framework', () => {
    for (const tag of ['index', ...AGENT_LABEL_LOCALES]) {
      for (const file of graphOf(`locales/${tag}.js`)) {
        for (const [, target] of read(file).matchAll(
          /^(?:import|export)\b[^;'"]*?from\s*["']([^"']+)["']/gm,
        ))
          assert.match(
            target,
            /^\.{1,2}\/(chunk-[\w-]+|locales\/[\w-]+|[\w-]+)\.js$/,
            `${file}: ${target}`,
          )
      }
    }
  })
})

describe('mutation checks: the checks above fail on a broken language', () => {
  const ru = async () => structuredClone((await entryOf('ru')).catalog) as Catalog
  const en = async () => (await entryOf('en')).catalog as Catalog

  test('a plural form broken (Russian "few" said as "many"): the golden record fails', async () => {
    const broken = await ru()
    broken.steps = { ...(broken.steps as object), few: '{count} шагов' } as AgentLabelEntry
    await assert.rejects(checkGolden('ru', labelsFromCatalog('ru', broken as AgentLabelCatalog)))
    // A wrong form is still a well-formed catalog: only the record catches it.
    checkCatalog('ru', broken, await en())
  })

  test('a plural category missing: the catalog check and the golden record fail', async () => {
    const broken = await ru()
    // "many" falls back to "other" ("шага"): 5 шага.
    const { many: _many, ...rest } = broken.steps as Record<string, string>
    broken.steps = rest as AgentLabelEntry
    const english = await en()
    assert.throws(() => checkCatalog('ru', broken, english), /categories/)
    await assert.rejects(checkGolden('ru', labelsFromCatalog('ru', broken as AgentLabelCatalog)))
  })

  test('a key dropped: the catalog check fails, and the labels are not built', async () => {
    const broken = await ru()
    delete broken.send
    const english = await en()
    assert.throws(() => checkCatalog('ru', broken, english), /every key/)
    assert.throws(
      () => labelsFromCatalog('ru', broken as AgentLabelCatalog),
      /ru catalog has no "send"/,
    )
  })

  test("the keys the labels do not read (`more`): in every catalog, optional in a host's own", async () => {
    const { more } = (await import('../dist/locales/en.js')) as unknown as { more: Catalog }
    const keys = Object.keys(more)
    assert.ok(keys.length > 100)
    // The usage line's words are read where a catalog has them, English's where it does not.
    const usage = { tokensIn: 'in', tokensOut: 'out', tokensThink: 'think', tokensCached: 'cached' }
    const older = await ru()
    for (const key of Object.keys(usage)) delete older[key]
    const fell = labelsFromCatalog('ru', older as AgentLabelCatalog) as Record<string, unknown>
    for (const [key, word] of Object.entries(usage)) assert.equal(fell[key], word)
    // The subagents' rows, the graph's node cards and the files panel's menu are read the same
    // way: where a catalog has them.
    const read = [
      ...Object.keys(usage),
      ...keys.filter((k) =>
        /^(subagent|stopSubagent|files[A-Z]|resize|pipelineEntry|pipelineDefaultModel|pipelineActivity(Planning|Replanning|Answering|Tool)$|pipelineSkippedBy)/.test(
          k,
        ),
      ),
    ]
    assert.ok(read.length > 20, `${read.length}`)
    // A host's catalog without the rest builds the same labels: the web reads none of them.
    const own = await ru()
    for (const key of keys) if (!read.includes(key)) delete own[key]
    const labels = labelsFromCatalog('ru', own as AgentLabelCatalog)
    await checkGolden('ru', labels)
    // Without any of `more` it still builds: those labels are absent (English's apply).
    const bare = await ru()
    for (const key of keys) delete bare[key]
    const plain = labelsFromCatalog('ru', bare as AgentLabelCatalog) as Record<string, unknown>
    assert.equal(plain.filesMenu, undefined)
    assert.equal(plain.subagentHelper, undefined)
    assert.equal(plain.graphEntry, undefined)
    // ... while a catalog of this package that lost one fails the catalog check.
    const broken = await ru()
    delete broken[keys[0]]
    const english = await en()
    assert.throws(() => checkCatalog('ru', broken, english), /every key/)
  })

  test('a placeholder lost: the catalog check and the golden record fail', async () => {
    const broken = await ru()
    broken.remove = (broken.remove as string).replace('{name}', 'файл')
    const english = await en()
    assert.throws(() => checkCatalog('ru', broken, english), /ru remove/)
    await assert.rejects(checkGolden('ru', labelsFromCatalog('ru', broken as AgentLabelCatalog)))
  })

  test('a label AgentLabels does not have, or a function with too many parameters: the shape fails', () => {
    assert.throws(() => checkShape('x', { sendd: 'Send' }), /not a label/)
    assert.throws(() => checkShape('x', { send: () => 'Send' }), /is a string/)
    assert.throws(
      () => checkShape('x', { steps: (n: number, m: number) => `${n}${m}` }),
      /at most 1/,
    )
    assert.throws(() => checkShape('x', { status: { idel: 'Idle' } }), /status.idel/)
  })
})
