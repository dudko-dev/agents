import { defineConfig } from 'tsup'

// A thin binding: nothing is bundled that a host already has. Vue and the core are peers (one copy
// on a page), the ui package a dependency (one copy on a page whatever else uses it) - all three
// imported, never inlined (tests/entries.test.ts).
const EXTERNAL = [/^vue$/, /^@dudko\.dev\/agent-web(\/.*)?$/, /^@dudko\.dev\/agent-web-ui(\/.*)?$/]

export default defineConfig({
  entry: { index: 'src/index.ts', pipeline: 'src/pipeline.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  // No source maps: they were about half of the package's unpacked size, and nothing reads them
  // at run time (tests/no-source-maps.test.ts).
  sourcemap: false,
  clean: true,
  target: 'es2022',
  external: EXTERNAL,
})
