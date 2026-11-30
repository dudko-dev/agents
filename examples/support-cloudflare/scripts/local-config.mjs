// The local Wrangler config: wrangler.jsonc without "ai" (the AI binding is remote-only - a local
// `wrangler dev` with it asks for a Cloudflare login, and nothing here logs in). Written to
// .wrangler.local.jsonc (gitignored) next to wrangler.jsonc, so its relative paths stay right.
// SUPPORT_AGENT_PROVIDER=cloudflare cannot run locally; anthropic and google can.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

// JSONC -> JSON: comments (outside strings) and trailing commas out.
export const parseJsonc = (text) => {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      out += c
      if (c === '\\') out += text[++i]
      else if (c === '"') inString = false
    } else if (c === '"') {
      inString = true
      out += c
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2) + 1
    } else {
      out += c
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

export const localConfig = () => {
  const config = parseJsonc(readFileSync(join(root, 'wrangler.jsonc'), 'utf8'))
  delete config.ai
  delete config.$schema
  return config
}

export const LOCAL_CONFIG = join(root, '.wrangler.local.jsonc')

export const writeLocalConfig = () => {
  writeFileSync(LOCAL_CONFIG, `${JSON.stringify(localConfig(), null, 2)}\n`)
  return LOCAL_CONFIG
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(writeLocalConfig())
