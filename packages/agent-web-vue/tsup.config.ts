import { defineConfig } from 'tsup'

// A thin binding: nothing is bundled that a host already has. Vue and the core are peers (one copy
// on a page), the ui package a dependency (one copy on a page whatever else uses it) - all three
// imported, never inlined (tests/entries.test.ts).
const EXTERNAL = [/^vue$/, /^@dudko\.dev\/agent-web(\/.*)?$/, /^@dudko\.dev\/agent-web-ui(\/.*)?$/]

export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  external: EXTERNAL,
})
