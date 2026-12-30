import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// What each entry of this package exports, as a host sees it: the runtime names (and what kind of
// value each is) of the ESM and the CJS build, and every name of the entry's declarations - types
// included. `tests/exports.test.ts` holds it to `tests/fixtures/exports.json`, recorded from the
// package as it was before the UI logic moved to `@dudko.dev/agent-web-ui`.

export const ENTRIES = ['index', 'mcp', 'pipeline', 'mcp-app-sandbox', 'markdown', 'voice'] as const

export interface EntryExports {
  esm: Record<string, string>
  cjs: Record<string, string>
  types: string[]
}

const dist = (file: string): string => fileURLToPath(new URL(`../../dist/${file}`, import.meta.url))

const kinds = (mod: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.keys(mod)
      .filter((name) => name !== 'default' && name !== '__esModule')
      .sort()
      .map((name) => [name, typeof mod[name]]),
  )

const declared = (file: string): string[] => {
  const program = ts.createProgram([file], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    skipLibCheck: true,
    noEmit: true,
  })
  const checker = program.getTypeChecker()
  const source = program.getSourceFile(file)
  if (!source) throw new Error(`no declarations at ${file}`)
  const symbol = checker.getSymbolAtLocation(source)
  if (!symbol) throw new Error(`${file} is not a module`)
  return checker
    .getExportsOfModule(symbol)
    .map((s) => s.getName())
    .sort()
}

export const exportsOf = async (entry: string): Promise<EntryExports> => {
  const require = createRequire(import.meta.url)
  return {
    esm: kinds((await import(dist(`${entry}.js`))) as Record<string, unknown>),
    cjs: kinds(require(dist(`${entry}.cjs`)) as Record<string, unknown>),
    types: declared(dist(`${entry}.d.ts`)),
  }
}

export const allExports = async (): Promise<Record<string, EntryExports>> => {
  const out: Record<string, EntryExports> = {}
  for (const entry of ENTRIES) out[entry] = await exportsOf(entry)
  return out
}
