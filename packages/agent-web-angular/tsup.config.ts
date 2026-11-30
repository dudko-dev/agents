import { defineConfig } from 'tsup'

// Nothing a host already has is bundled: Angular and the core are peers (one of each per page),
// `@dudko.dev/agent-web-ui` a dependency imported as it is (one copy on a page, shared with any
// other binding or `<dd-agent-chat>`). What is left is this package's own few lines.
const EXTERNAL = [/^@angular\//, /^@dudko\.dev\/agent-web(\/.*)?$/, /^@dudko\.dev\/agent-web-ui(\/.*)?$/]

export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  external: EXTERNAL,
})
