// The web side of the look comparison: the React package's <AgentChat> on a scripted state.
// Vite and React are the demo's (no dependency of this package): run from the repository root,
//   node apps/demo/node_modules/vite/bin/vite.js build -c packages/agent-flutter/tool/parity/web/vite.config.mjs
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../../../../..')
const demo = path.join(repo, 'apps/demo')
const require = createRequire(path.join(demo, 'package.json'))
const { defineConfig } = await import(require.resolve('vite'))
const react = (await import(require.resolve('@vitejs/plugin-react'))).default
const pkg = (name) => path.join(repo, 'packages', name)

export default defineConfig({
  root: here,
  base: './',
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^react$/, replacement: require.resolve('react') },
      { find: /^react\/jsx-runtime$/, replacement: require.resolve('react/jsx-runtime') },
      { find: /^react\/jsx-dev-runtime$/, replacement: require.resolve('react/jsx-dev-runtime') },
      { find: /^react-dom\/client$/, replacement: require.resolve('react-dom/client') },
      { find: /^react-dom$/, replacement: require.resolve('react-dom') },
      { find: /^#chat\/markdown$/, replacement: path.join(pkg('agent-web-react'), 'dist/markdown.js') },
      { find: /^#chat\/styles\.css$/, replacement: path.join(pkg('agent-web-react'), 'dist/styles.css') },
      { find: /^#chat$/, replacement: path.join(pkg('agent-web-react'), 'dist/index.js') },
      { find: /^@dudko\.dev\/agent-web-react$/, replacement: path.join(pkg('agent-web-react'), 'dist/index.js') },
      { find: /^#ui\/locales\/en$/, replacement: path.join(pkg('agent-web-ui'), 'dist/locales/en.js') },
      { find: /^#core$/, replacement: path.join(pkg('agent-web'), 'dist/index.js') },
    ],
  },
  build: { outDir: process.env.PARITY_WEB_DIST ?? path.join(here, 'dist'), emptyOutDir: true },
})
