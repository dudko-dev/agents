import { copyFileSync } from 'node:fs'
import { defineConfig } from 'tsup'

// The core agent is a peer - never bundled (one core instance per page). This package has no
// other runtime dependency at all.
const EXTERNAL = ['@dudko.dev/agent-web', '@dudko.dev/agent-web/mcp', 'ai', 'zod']

export default defineConfig({
  // One entry per kind of consumer, so a host carries only what it uses:
  // - `index`: the reducer, the types, the labels, the pure helpers, voice, the sandboxed frame.
  //   Nothing of MCP Apps, the pipeline or the core's `./mcp` (tests/entries.test.ts).
  // - `mcp-app`: MCP Apps on the page's side (the frame's policy, shell and bridge).
  // - `mcp-app-sandbox`: the sandbox page for a SERVER (a Worker, Node): no core, no import at all.
  // - `pipeline`: the pipeline editor's logic (it needs a core with the pipeline API).
  // - `canvas`: the generic canvas's maths and strings (nothing of agents).
  // - `markdown`: the answers' Markdown as a tree (parser, streaming parser, renderer helpers):
  //   nothing a chat without Markdown should carry; it imports nothing but its own chunks.
  entry: {
    index: 'src/index.ts',
    'mcp-app': 'src/mcp-app-entry.ts',
    'mcp-app-sandbox': 'src/mcp-app-sandbox.ts',
    pipeline: 'src/pipeline.ts',
    canvas: 'src/canvas/index.ts',
    markdown: 'src/markdown/index.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  external: EXTERNAL,
  // The stylesheets are optional and framework-agnostic; shipped verbatim next to the JS. The
  // React package copies them into its own dist from here, at the same paths as before.
  onSuccess: async () => {
    copyFileSync('src/styles.css', 'dist/styles.css')
    copyFileSync('src/pipeline.css', 'dist/pipeline.css')
  },
})
