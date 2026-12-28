import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CONTACT_PATH } from '../src/contact.ts'
import { DEMO_MCP_PATH } from '../src/demo-server.ts'
import { BUILDS_PREFIX, VERSION_PATH } from '../src/downloads.ts'
import { handleRequest, type Env } from '../src/index.ts'
import { DEMO_SKILL_URIS } from '../src/skills.ts'
import { DEMO_TOOL_NAMES, DOCS_PATH } from '../src/tools.ts'
import { APP_DOCS_PATH } from '../src/trip-board.ts'
import { modernRequest, read } from './wire.ts'

// The Worker as Cloudflare runs it: which paths reach it (the root wrangler.jsonc), what it does
// with them (the source, and the bundle `main` names), and that every other path stays the
// static site.

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../../..')

/** JSON with comments, as wrangler reads it: `//` and block comments outside strings. */
const parseJsonc = (source: string): any => {
  let out = ''
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '"') {
      const end = /"(?:[^"\\]|\\.)*"/y
      end.lastIndex = i
      const match = end.exec(source)
      assert.ok(match, `unterminated string at ${i}`)
      out += match[0]
      i += match[0].length - 1
    } else if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i += 1
      out += '\n'
    } else if (ch === '/' && source[i + 1] === '*') {
      i = source.indexOf('*/', i + 2) + 1
    } else {
      out += ch
    }
  }
  return JSON.parse(out)
}

const config = parseJsonc(readFileSync(resolve(repo, 'wrangler.jsonc'), 'utf8'))

/**
 * Whether a path matches `assets.run_worker_first` (Cloudflare's route patterns: `*` matches
 * anything, `/` included; a pattern that starts with `!` sends its matches back to the assets).
 */
const reachesWorker = (patterns: string[], path: string): boolean => {
  const matches = (pattern: string) =>
    new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(path)
  return (
    patterns.some((p) => !p.startsWith('!') && matches(p)) &&
    !patterns.some((p) => p.startsWith('!') && matches(p.slice(1)))
  )
}

test('wrangler.jsonc: a Worker for /mcp/*, /api/contact and the downloads only, in front of the same static site', () => {
  assert.equal(config.main, './apps/worker/dist/index.js')
  assert.deepEqual(config.assets, {
    directory: './apps/site/dist',
    not_found_handling: '404-page',
    binding: 'ASSETS',
    run_worker_first: ['/mcp/*', CONTACT_PATH, VERSION_PATH, `${BUILDS_PREFIX}*`],
  })
  // The bindings the Worker reads are the ones the config names: the assets, the contact form's
  // e-mail and rate limiter, its vars (the secret is not in the config: `wrangler secret put`),
  // and the downloads' bucket.
  const env: Required<Env> = {
    ASSETS: { fetch: async () => new Response() },
    CONTACT_EMAIL: { send: async () => {} },
    CONTACT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    TURNSTILE_SECRET: 'x',
    CONTACT_FROM: 'x',
    CONTACT_TO: 'x',
    CONTACT_HOSTNAME: 'x',
    CONTACT_PLUS_ADDRESSING: 'x',
    BUILDS: { head: async () => null, get: async () => null },
  }
  assert.equal(config.assets.binding, 'ASSETS')
  assert.deepEqual(config.r2_buckets, [{ binding: 'BUILDS', bucket_name: 'agents-builds' }])
  assert.deepEqual(config.send_email, [{ name: 'CONTACT_EMAIL' }])
  assert.deepEqual(config.ratelimits, [
    { name: 'CONTACT_RATE_LIMITER', namespace_id: '1001', simple: { limit: 5, period: 60 } },
  ])
  assert.deepEqual(config.vars, {
    CONTACT_FROM: 'noreply@dudko.dev',
    CONTACT_TO: 'support@dudko.dev',
    CONTACT_HOSTNAME: 'agent.dudko.dev',
    CONTACT_PLUS_ADDRESSING: 'false',
  })
  assert.equal(config.vars.TURNSTILE_SECRET, undefined, 'the secret is never in the config')
  for (const name of [
    config.assets.binding,
    ...config.send_email.map((b: { name: string }) => b.name),
    ...config.ratelimits.map((b: { name: string }) => b.name),
    ...config.r2_buckets.map((b: { binding: string }) => b.binding),
    ...Object.keys(config.vars),
  ])
    assert.ok(name in env, `${name} is not in Env`)
  // Workers Builds' previews need the block, even empty.
  assert.deepEqual(config.previews, {})
  // The SDK runs on workerd as it is: no Node compatibility layer.
  assert.equal(config.compatibility_flags, undefined)

  const patterns: string[] = config.assets.run_worker_first
  assert.equal(reachesWorker(patterns, DEMO_MCP_PATH), true)
  assert.equal(reachesWorker(patterns, '/mcp/anything/else'), true)
  assert.equal(reachesWorker(patterns, CONTACT_PATH), true)
  assert.equal(reachesWorker(patterns, VERSION_PATH), true)
  assert.equal(reachesWorker(patterns, '/builds/0.0.3/ai-agent-0.0.3-macos.zip'), true)
  for (const path of [
    '/contact/',
    '/api/',
    '/api/contact/',
    '/api/contact/x',
    '/api/other',
    '/api/version/',
    '/api/versions',
    '/builds',
    '/builds-of-ours/',
    '/download/',
    '/',
    '/demo/',
    '/studio/',
    '/docs/browser/',
    '/mcp',
    '/demo/mcp/demo',
    '/404',
  ]) {
    assert.equal(reachesWorker(patterns, path), false, path)
  }
})

/** The assets, as a fake that records what was handed back to it. */
const assets = () => {
  const seen: string[] = []
  const env: Env = {
    ASSETS: {
      fetch: async (request) => {
        seen.push(new URL(request.url).pathname)
        return new Response('<!doctype html><title>Not found</title>', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        })
      },
    },
  }
  return { env, seen }
}

type Handler = (request: Request, env: Env) => Promise<Response>

const routes = async (fetch: Handler): Promise<void> => {
  const { env, seen } = assets()
  const mcp = await read(await fetch(modernRequest('tools/list'), env))
  assert.equal(mcp.status, 200)
  assert.equal(mcp.message.result.tools.length, DEMO_TOOL_NAMES.length)
  // The skills' entries are built where they are served (sha256 by WebCrypto): in the bundle too.
  const skills = await read(await fetch(modernRequest('skills/list'), env))
  assert.deepEqual(
    skills.message.result.skills.map((s: { uri: string }) => s.uri),
    DEMO_SKILL_URIS,
  )
  // The contact form's endpoint: a GET is 405, a POST from the site with no secret configured 503.
  const get = await fetch(new Request(`https://agent.dudko.dev${CONTACT_PATH}`), env)
  assert.equal(get.status, 405)
  const unconfigured = await fetch(
    new Request(`https://agent.dudko.dev${CONTACT_PATH}`, {
      method: 'POST',
      headers: { origin: 'https://agent.dudko.dev', 'content-type': 'application/json' },
      body: '{}',
    }),
    env,
  )
  assert.equal(unconfigured.status, 503)
  assert.deepEqual(await unconfigured.json(), { ok: false, error: 'unavailable' })
  // The downloads, with no bucket bound: 503.
  for (const path of [VERSION_PATH, '/builds/0.0.3/ai-agent-0.0.3-linux.tar.gz']) {
    const res = await fetch(new Request(`https://agent.dudko.dev${path}`), env)
    assert.equal(res.status, 503, path)
  }
  // Any other path the Worker sees is the assets' answer: the site's own 404 page.
  for (const path of ['/mcp/other', '/mcp/demo/', '/']) {
    const res = await fetch(new Request(`https://agent.dudko.dev${path}`), env)
    assert.equal(res.status, 404)
    assert.match(await res.text(), /Not found/)
  }
  assert.deepEqual(seen, ['/mcp/other', '/mcp/demo/', '/'])
}

test('the Worker (source): /mcp/demo is the MCP server, every other path goes to the assets', async () => {
  await routes(handleRequest)
})

test('the Worker (the bundle wrangler deploys): the same', async () => {
  const bundle = resolve(repo, config.main)
  assert.ok(existsSync(bundle), `${config.main} is not built: run \`pnpm nx build worker\``)
  const mod = (await import(pathToFileURL(bundle).href)) as { default: { fetch: Handler } }
  await routes(mod.default.fetch)
})

test('open_docs and the trip board app link to sections of the docs that exist', () => {
  // The site's pages are generated from the packages' Markdown (apps/site/scripts/sync-docs.mjs):
  // /docs/browser/capabilities/ is packages/agent-web/docs/capabilities.md, and an anchor is its
  // heading, slugged the way Starlight does (lower case, punctuation dropped, spaces to dashes).
  const doc = readFileSync(resolve(repo, 'packages/agent-web/docs/capabilities.md'), 'utf8')
  const slugs = [...doc.matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) =>
    (heading as string)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/\s/g, '-'),
  )
  for (const link of [DOCS_PATH, APP_DOCS_PATH]) {
    const [path, anchor] = link.split('#')
    assert.equal(path, '/docs/browser/capabilities/')
    assert.ok(slugs.includes(anchor as string), `no heading slugs to #${anchor}`)
  }
})
