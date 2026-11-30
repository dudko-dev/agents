import { defineConfig } from 'tsup'

// Nothing a host already has is bundled: the core (a peer, one per page), `@dudko.dev/agent-web-ui`
// (a dependency, one copy on a page - its controller is what this package wraps) and `svelte` (a
// peer; nothing of it is imported at run time anyway). `tests/entries.test.ts` pins it.
const EXTERNAL = [
  /^@dudko\.dev\/agent-web(\/.*)?$/,
  /^@dudko\.dev\/agent-web-ui(\/.*)?$/,
  /^svelte(\/.*)?$/,
]

export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  external: EXTERNAL,
})
