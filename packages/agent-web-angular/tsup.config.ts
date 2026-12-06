import { defineConfig } from 'tsup'

// Nothing a host already has is bundled: Angular and the core are peers (one of each per page),
// `@dudko.dev/agent-web-ui` a dependency imported as it is (one copy on a page, shared with any
// other binding or `<dd-agent-chat>`). What is left is this package's own few lines.
const EXTERNAL = [/^@angular\//, /^@dudko\.dev\/agent-web(\/.*)?$/, /^@dudko\.dev\/agent-web-ui(\/.*)?$/]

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
