/**
 * What the first script of the app loads (`main.tsx`, by static imports): nothing of the core's main
 * entry. That entry brings the whole agent - and zod, whose parser compiler probes `new Function`
 * before the app's `jitless` config is read: a violation of the pages' CSP, at every start.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const SRC = fileURLToPath(new URL('../src/', import.meta.url))

/** Served by a small file of the core's build, without the agent: what `storage.ts` takes of it. */
const LIGHT = new Set(['onStorageChange', 'postStorageChange'])

/** The modules `file` imports as it loads: no types, no `import()`. */
const importsOf = (file: string): string[] =>
  ts
    .createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
    .statements.flatMap((s) => {
      if (ts.isImportDeclaration(s)) {
        const clause = s.importClause
        const named = clause?.namedBindings
        const nothing =
          clause?.isTypeOnly ||
          (clause !== undefined &&
            !clause.name &&
            named !== undefined &&
            ts.isNamedImports(named) &&
            named.elements.length > 0 &&
            named.elements.every((e) => e.isTypeOnly || LIGHT.has((e.propertyName ?? e.name).text)))
        return nothing ? [] : [(s.moduleSpecifier as ts.StringLiteral).text]
      }
      if (ts.isExportDeclaration(s) && s.moduleSpecifier && !s.isTypeOnly)
        return [(s.moduleSpecifier as ts.StringLiteral).text]
      return []
    })

test('the app starts without the core: no module of its first script imports it', () => {
  const seen = new Set<string>()
  const wrong: string[] = []
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const name of importsOf(file)) {
      if (name === '@dudko.dev/agent-web' || name === 'zod' || name === 'ai')
        wrong.push(`${file.slice(SRC.length)} imports ${name}`)
      const next = resolve(dirname(file), name)
      if (name.startsWith('.') && /\.tsx?$/.test(next) && existsSync(next)) visit(next)
    }
  }
  visit(resolve(SRC, 'main.tsx'))
  assert.ok(seen.size > 50, `the walk covers the app (${seen.size} modules)`)
  assert.deepEqual(wrong, [])
})
