import { copyFileSync, readdirSync } from 'node:fs'
import { defineConfig, type Options } from 'tsup'

// The chat's labels in each language (`./locales/<tag>`) and the words of a voice conversation
// (`./locales/voice/<tag>`): one entry per language, so a host that loads Russian downloads Russian
// only; `./locales` and `./locales/voice` are the small loaders.
const LOCALE_ENTRIES = Object.fromEntries(
  ['locales', 'locales/voice'].flatMap((dir) =>
    readdirSync(`src/${dir}`)
      .filter((f) => /^[a-z]{2,3}(-[A-Za-z0-9]+)?\.ts$/.test(f))
      .map((f) => [`${dir}/${f.slice(0, -3)}`, `src/${dir}/${f}`]),
  ),
)

// The loader's `import('./<tag>.js')` stays an import of that language's own file, in both
// formats (`./<tag>.cjs` in CommonJS) - never the 33 catalogs inlined into the loader.
const localeFiles: NonNullable<Options['esbuildPlugins']>[number] = {
  name: 'locale-files',
  setup(build) {
    const cjs = build.initialOptions.format === 'cjs'
    build.onResolve({ filter: /^\.\/(voice\/)?[a-z]{2,3}(-[A-Za-z0-9]+)?\.js$/ }, (args) =>
      /[\\/]src[\\/]locales[\\/](index|voice)\.ts$/.test(args.importer)
        ? { path: cjs ? args.path.replace(/\.js$/, '.cjs') : args.path, external: true }
        : undefined,
    )
  },
}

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
  // - `pipeline-format`: the pipeline definition format (types, validator, JSON Schema,
  //   converters) for an editor AND an executor (a Worker, Node): imports nothing at all.
  // - `canvas`: the generic canvas's maths and strings (nothing of agents).
  // - `markdown`: the answers' Markdown as a tree (parser, streaming parser, renderer helpers):
  //   nothing a chat without Markdown should carry; it imports nothing but its own chunks.
  // - `controller`: the agent as a store (`createAgentController`) - what every binding wraps. It
  //   imports the core's `createAgent` at run time, which the main entry does not.
  // - `voice-session`: a hands-free conversation (the session, turns, sentences, the speech
  //   queue, approvals by voice, the transports): no import but its own chunks.
  // - `zip`: the workspace as one archive (the files panel's "Download all"); no import at all.
  entry: {
    index: 'src/index.ts',
    'mcp-app': 'src/mcp-app-entry.ts',
    'mcp-app-sandbox': 'src/mcp-app-sandbox.ts',
    pipeline: 'src/pipeline.ts',
    'pipeline-format': 'src/pipeline-format.ts',
    canvas: 'src/canvas/index.ts',
    markdown: 'src/markdown/index.ts',
    controller: 'src/controller.ts',
    'voice-session': 'src/voice-session.ts',
    zip: 'src/zip.ts',
    // The chat's labels in each language (see LOCALE_ENTRIES).
    'locales/index': 'src/locales/index.ts',
    'locales/voice': 'src/locales/voice.ts',
    ...LOCALE_ENTRIES,
  },
  format: ['esm', 'cjs'],
  dts: true,
  // No source maps: they were about half of the package's unpacked size, and nothing reads them
  // at run time (tests/no-source-maps.test.ts).
  sourcemap: false,
  clean: true,
  target: 'es2022',
  external: EXTERNAL,
  esbuildPlugins: [localeFiles],
  esbuildOptions(options) {
    // The catalogs' letters as they are, not `\uXXXX` (half the size of a language's file).
    options.charset = 'utf8'
  },
  // The stylesheets are optional and framework-agnostic; shipped verbatim next to the JS. The
  // React package copies them into its own dist from here, at the same paths as before.
  onSuccess: async () => {
    copyFileSync('src/styles.css', 'dist/styles.css')
    copyFileSync('src/pipeline.css', 'dist/pipeline.css')
  },
})
