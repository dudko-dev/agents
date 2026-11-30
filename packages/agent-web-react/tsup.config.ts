import { copyFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Options } from 'tsup'

// React, react-dom and the core agent are peers — never bundled. Consumers
// bring their own React and install @dudko.dev/agent-web (which in turn
// dynamically imports only the model providers it needs).
const EXTERNAL = [
  // The framework-free UI logic: a regular dependency, imported (never bundled) so a page has
  // one copy of it, whatever else uses it.
  '@dudko.dev/agent-web-ui',
  /^@dudko\.dev\/agent-web-ui\//,
  'react',
  'react-dom',
  'react/jsx-runtime',
  '@dudko.dev/agent-web',
  '@dudko.dev/agent-web/mcp',
  'ai',
  'zod',
]

// The `./markdown` entry's components need the main entry's file link and its context (the
// transcript's ONE listing). Bundled into the entry, they would be a second copy - in CJS, where
// tsup splits nothing, a second context the transcript never provides. So its imports of the main
// entry (`src/markdown/*` → `../index.js`) are the package itself, imported: one copy on a page.
const MAIN_ENTRY = resolve('src/index.ts')
const MARKDOWN_DIR = resolve('src/markdown')
const markdownImportsMain: NonNullable<Options['esbuildPlugins']>[number] = {
  name: 'markdown-imports-main',
  setup(build) {
    build.onResolve({ filter: /^\.\.\/index\.js$/ }, (args) =>
      args.importer.startsWith(MARKDOWN_DIR) &&
      resolve(args.resolveDir, '../index.ts') === MAIN_ENTRY
        ? { path: '@dudko.dev/agent-web-react', external: true }
        : undefined,
    )
  },
}

export default defineConfig({
  // `mcp` is its own entry so that nothing in `index` can pull the core's MCP connector (and with
  // it the optional MCP SDK) into a host's build — see src/mcp.ts.
  // `pipeline` is its own entry too: the editor (a canvas, an inspector, a code generator) is not
  // something a chat should carry, and it needs a core that has `createPipeline` - see
  // src/pipeline.ts.
  // `mcp-app-sandbox` is the sandbox proxy page for a SERVER (a Worker, Node): no React, no core -
  // a re-export of `@dudko.dev/agent-web-ui/mcp-app-sandbox`.
  entry: {
    index: 'src/index.ts',
    mcp: 'src/mcp.ts',
    pipeline: 'src/pipeline.ts',
    'mcp-app-sandbox': 'src/mcp-app-sandbox.ts',
    // `markdown`: the answers' Markdown (`<Markdown>`, `markdownContent`, `markdownFileContent`,
    // the ui package's parser re-exported) - nothing of it in `index`, whose size stays as it is.
    markdown: 'src/markdown.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  // No source maps: they were about half of the package's unpacked size, and nothing reads them
  // at run time (tests/no-source-maps.test.ts).
  sourcemap: false,
  clean: true,
  target: 'es2022',
  external: EXTERNAL,
  esbuildPlugins: [markdownImportsMain],
  esbuildOptions(options) {
    // Emit the classic-free automatic JSX runtime so the bundle never assumes a
    // global `React` in scope.
    options.jsx = 'automatic'
  },
  // The stylesheets are optional and framework-agnostic. They live in @dudko.dev/agent-web-ui
  // (its src/styles.css and src/pipeline.css) and are copied verbatim from its built dist (through
  // this package's own node_modules link) next to the JS, so hosts keep importing
  // '@dudko.dev/agent-web-react/styles.css' (the chat) and '@dudko.dev/agent-web-react/pipeline.css'
  // (the pipeline editor; it stands on its own) - the same files, at the same paths.
  onSuccess: async () => {
    for (const file of ['styles.css', 'pipeline.css']) {
      copyFileSync(`node_modules/@dudko.dev/agent-web-ui/dist/${file}`, `dist/${file}`)
    }
  },
})
