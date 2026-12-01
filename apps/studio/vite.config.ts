import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))

// Served at https://agent.dudko.dev/studio/ (apps/site/scripts/assemble.mjs copies `dist` there).
const base = (process.env.STUDIO_BASE ?? '/studio/').replace(/\/*$/, '/')

// The Content-Security-Policy the site serves /studio/* with (apps/site/public/_headers): the
// preview server sends the same one, so the browser tests run the page under it.
const sitePolicy = (): string => {
  const headers = readFileSync(at('../site/public/_headers'), 'utf8')
  const m = /^\/studio\/\*\n\s+Content-Security-Policy: (.+)$/m.exec(headers)
  if (!m) throw new Error('apps/site/public/_headers has no Content-Security-Policy for /studio/*')
  return m[1]!
}

export default defineConfig({
  base,
  plugins: [react()],
  resolve: {
    // One copy of each (two Reacts break every hook; one core per page).
    dedupe: ['react', 'react-dom', '@dudko.dev/agent-web', 'ai', 'zod'],
  },
  server: { port: 5175, strictPort: true },
  preview: { headers: { 'content-security-policy': sitePolicy() } },
})
