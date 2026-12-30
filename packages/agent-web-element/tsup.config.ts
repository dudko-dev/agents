import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { defineConfig, type Options } from 'tsup'

// What the element carries and what it leaves to the page.
//
// INSIDE: React, react-dom and the React package (`@dudko.dev/agent-web-react` and its
// `./markdown`): the point of the element is a page without React, and React is one copy per
// root - a host's own React (if it has one) never meets the element's.
//
// OUTSIDE, imported:
// - the core `@dudko.dev/agent-web` (a peer: the page picks its version and its optional
//   providers; one core per page, shared with the page's own code);
// - `@dudko.dev/agent-web-ui` (a dependency): framework-free, one copy on a page whatever else
//   uses it; its languages stay chunks of their own (`./locales/<tag>`), loaded on demand. Its
//   stylesheet is the exception: read as TEXT at build time (`virtual:awr-chat-css`), the element
//   puts it into the document itself (`src/styles.ts`), so one tag is enough.
const UI = /^@dudko\.dev\/agent-web-ui(\/.*)?$/
// The core's main entry is external through `coreWithoutSideEffects` below: tsup would otherwise
// make it external itself (a peer), with side effects - so it is in `noExternal` (`CORE_MAIN`),
// which only tells tsup's own plugin to leave it to ours. Its other names here.
const CORE_MAIN = /^@dudko\.dev\/agent-web$/
const CORE = ['@dudko.dev/agent-web/mcp', 'ai', 'zod']

const require = createRequire(import.meta.url)

// `virtual:awr-chat-css`: `@dudko.dev/agent-web-ui/styles.css` as a string. A name of its own, not
// the `.css` path: tsup's own CSS handling takes every `.css` import (and its externals every
// import of a dependency), and the element needs the text, not a stylesheet file beside it.
// Without its comments and indentation: they are for whoever edits the sheet, and a text in a
// script is not minified by anybody's bundler, so every page would load them. Kept: a comment that
// marks a part of the sheet (`awr-skin-tokens:start`), which `src/styles.ts` looks for.
const withoutComments = (css: string): string =>
  css
    .replace(
      /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\* awr-[a-z-]+:(?:start|end) \*\/)|\/\*[\s\S]*?\*\//g,
      (_, kept?: string) => kept ?? '',
    )
    .replace(/\s*\n\s*/g, '\n')

const cssAsText: NonNullable<Options['esbuildPlugins']>[number] = {
  name: 'css-as-text',
  setup(build) {
    // The path is a name, not the file's: tsup's own CSS loader takes any path ending in `.css`.
    build.onResolve({ filter: /^virtual:awr-(chat|pipeline)-css$/ }, (args) => ({
      path: args.path.slice('virtual:'.length),
      namespace: 'css-text',
    }))
    build.onLoad({ filter: /.*/, namespace: 'css-text' }, (args) => {
      const file = require.resolve(
        args.path === 'awr-pipeline-css'
          ? '@dudko.dev/agent-web-ui/pipeline.css'
          : '@dudko.dev/agent-web-ui/styles.css',
      )
      return {
        contents: withoutComments(readFileSync(file, 'utf8')),
        loader: 'text',
        watchFiles: [file],
      }
    })
  },
}

// `virtual:awr-icon-geometry`: the geometry of every shape of the React package's icons, read off
// its built code (`jsx("path", { d: "…" })`, `jsx("circle", { cx: "12", … })`): the element says
// it again in CSS, matched by the attribute, so a page's `* { all: revert }` - which drops SVG
// presentation attributes, `d` included - leaves the icons drawn (src/styles.ts).
const GEOMETRY: Record<string, string[]> = {
  path: ['d'],
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
}
const iconGeometry: NonNullable<Options['esbuildPlugins']>[number] = {
  name: 'icon-geometry',
  setup(build) {
    build.onResolve({ filter: /^virtual:awr-icon-geometry$/ }, () => ({
      path: 'awr-icon-geometry',
      namespace: 'icon-geometry',
    }))
    build.onLoad({ filter: /.*/, namespace: 'icon-geometry' }, () => {
      const dist = dirname(require.resolve('@dudko.dev/agent-web-react'))
      const files = readdirSync(dist)
        .filter((f) => f.endsWith('.js'))
        .map((f) => join(dist, f))
      const found = new Set<string>()
      for (const file of files) {
        const code = readFileSync(file, 'utf8')
        for (const m of code.matchAll(/"(path|circle|ellipse|rect)", \{([^{}]*)\}/g)) {
          const [, tag, attrs] = m
          for (const a of attrs.matchAll(/(\w+): "([^"\\]*)"/g)) {
            if (GEOMETRY[tag].includes(a[1])) found.add(JSON.stringify([tag, a[1], a[2]]))
          }
        }
      }
      if (found.size < 20)
        throw new Error(`icon-geometry: only ${found.size} shapes found in ${dist}`)
      const list = [...found].sort().map((s) => JSON.parse(s))
      return { contents: JSON.stringify(list), loader: 'json', watchFiles: files }
    })
  },
}

// The core is external in both builds, AND free of side effects (its own package.json says so for
// its main entry): esbuild then drops an import of it nothing uses - by default it keeps every
// import of an external module. What is left is the ui package's DYNAMIC import (`loadAgentCore`,
// when an agent is built in the page): a page with `backend` loads nothing of the core, and the
// browser build needs no import map entry for it then (tests/entries.test.ts).
const coreWithoutSideEffects: NonNullable<Options['esbuildPlugins']>[number] = {
  name: 'core-without-side-effects',
  setup(build) {
    build.onResolve({ filter: CORE_MAIN }, (args) => ({
      path: args.path,
      external: true,
      sideEffects: false,
    }))
  },
}

const common: Options = {
  platform: 'browser',
  target: 'es2022',
  esbuildPlugins: [coreWithoutSideEffects, cssAsText, iconGeometry],
  // React's own switch between its builds: the production one, decided here - a page without a
  // bundler has no `process`, and a host's bundler never sees inside this file to replace it.
  define: { 'process.env.NODE_ENV': '"production"' },
  esbuildOptions(options) {
    options.jsx = 'automatic'
    // The 33 languages as their letters, not \u escapes (a third of the size of a chunk).
    options.charset = 'utf8'
  },
}

export default defineConfig([
  // The npm entries (ESM): `.` defines <dd-agent-chat> on import; `./element` defines nothing.
  {
    ...common,
    entry: {
      index: 'src/index.ts',
      element: 'src/element.ts',
      pipeline: 'src/pipeline.ts',
      'device-models': 'src/device-models.ts',
    },
    format: ['esm'],
    dts: true,
    // No source maps, here or in the browser build: they were about half of the package's
    // unpacked size, and nothing reads them at run time (tests/no-source-maps.test.ts).
    sourcemap: false,
    clean: true,
    splitting: true,
    noExternal: ['react', 'react-dom', 'scheduler', /^@dudko\.dev\/agent-web-react/, CORE_MAIN],
    external: [...CORE, UI],
  },
  // The browser build for a `<script type="module">` without a bundler (a CDN, a download):
  // `dist/browser/agent-web-element.js` is the one file to load; everything but the core is in it.
  // A language's labels are a chunk beside it, fetched when `lang` asks for that language (33 of
  // them inlined would multiply the file). The core stays a bare import: map it with an import map
  // to the core's own `dist/agent-web.js`, the same URL the page imports it from - one core.
  {
    ...common,
    entry: { 'agent-web-element': 'src/index.ts' },
    outDir: 'dist/browser',
    format: ['esm'],
    dts: false,
    sourcemap: false,
    clean: false,
    minify: true,
    splitting: true,
    noExternal: [
      'react',
      'react-dom',
      'scheduler',
      /^@dudko\.dev\/agent-web-react/,
      /^@dudko\.dev\/agent-web-ui/,
      CORE_MAIN,
    ],
    external: CORE,
  },
  // `<dd-pipeline-editor>` for a page without a bundler: a build of its own, so the chat's browser
  // file stays what it was (in one build, splitting moved React into a chunk the two share). A
  // page with both carries React twice - one copy per root either way.
  {
    ...common,
    entry: { 'pipeline-editor': 'src/pipeline.ts' },
    outDir: 'dist/browser',
    format: ['esm'],
    dts: false,
    sourcemap: false,
    clean: false,
    minify: true,
    splitting: false,
    noExternal: [
      'react',
      'react-dom',
      'scheduler',
      /^@dudko\.dev\/agent-web-react/,
      /^@dudko\.dev\/agent-web-ui/,
      CORE_MAIN,
    ],
    external: CORE,
  },
  // `<dd-device-models>` for a page without a bundler: a build of its own, like the editor's.
  {
    ...common,
    entry: { 'device-models': 'src/device-models.ts' },
    outDir: 'dist/browser',
    format: ['esm'],
    dts: false,
    sourcemap: false,
    clean: false,
    minify: true,
    splitting: false,
    noExternal: [
      'react',
      'react-dom',
      'scheduler',
      /^@dudko\.dev\/agent-web-react/,
      /^@dudko\.dev\/agent-web-ui/,
      CORE_MAIN,
    ],
    external: CORE,
  },
])
