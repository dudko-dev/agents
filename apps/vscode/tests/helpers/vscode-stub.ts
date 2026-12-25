// Lets a Node test import a module of the extension that imports `vscode`: the module gets what
// the test gives. Call it before the module is imported (`await import(…)`).
import * as nodeModule from 'node:module'

type Resolve = (specifier: string, context: unknown, next: Resolve) => unknown

export const stubVscode = (api: Record<string, unknown>): void => {
  ;(globalThis as unknown as { dudkoVscode: unknown }).dudkoVscode = api
  const exports = Object.keys(api).map(
    (name) => `export const ${name} = globalThis.dudkoVscode.${name}`,
  )
  const url = `data:text/javascript,${encodeURIComponent(exports.join('\n'))}`
  const hooks = nodeModule as unknown as {
    registerHooks?: (hooks: { resolve: Resolve }) => void
    register: (loader: string) => void
  }
  if (hooks.registerHooks) {
    hooks.registerHooks({
      resolve: (specifier, context, next) =>
        specifier === 'vscode' ? { url, shortCircuit: true } : next(specifier, context, next),
    })
    return
  }
  // Node 22 before `registerHooks`: the same hook in a loader thread.
  const loader = `export const resolve = (s, c, next) => s === 'vscode' ? { url: ${JSON.stringify(url)}, shortCircuit: true } : next(s, c)`
  hooks.register(`data:text/javascript,${encodeURIComponent(loader)}`)
}
