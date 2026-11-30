// A server render (SvelteKit's) with Svelte 5's and Svelte 4's own compilers and renderers: the
// README's component, compiled now, rendered in Node. `$agent` gives the initial snapshot and NO
// controller is made - neither during the render nor after it (the creation would be a microtask
// later, and the render has unsubscribed by then).
import { base, counted, plain, sleep } from './helpers/agent.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { compile as compile5 } from 'svelte/compiler'
import { render } from 'svelte/server'
import { compile as compile4 } from 'svelte4/compiler'

const fixture = (name: string) =>
  readFileSync(new URL(`../e2e/fixtures/${name}`, import.meta.url), 'utf8')
const DIST = new URL('../dist/index.js', import.meta.url).href

/** Load compiled code as a module, its bare imports pointed at `map` (absolute URLs). */
const load = async (
  code: string,
  map: Record<string, string>,
): Promise<Record<string, unknown>> => {
  let out = code
  for (const [from, to] of Object.entries(map))
    out = out.replaceAll(`'${from}'`, `'${to}'`).replaceAll(`"${from}"`, `"${to}"`)
  assert.doesNotMatch(out, /from ['"](svelte|@dudko)/, 'every bare import was mapped')
  return import(`data:text/javascript,${encodeURIComponent(out)}`)
}

test('ssr: Svelte 5 - the initial snapshot is rendered and no controller is made', async () => {
  const { js } = compile5(fixture('Chat5.svelte'), { generate: 'server' })
  const mod = await load(js.code, {
    'svelte/internal/server': import.meta.resolve('svelte/internal/server'),
    '@dudko.dev/agent-web-svelte': DIST,
  })
  const { config, reads } = counted(base(plain('hi').model))
  const { body } = render(mod.default as never, { props: { config } })
  assert.match(body, /<p class="status">idle<\/p>/)
  assert.match(body, /<button disabled[^>]*>Send<\/button>/, 'not ready: Send is off')
  assert.doesNotMatch(body, /class="msg/)
  await sleep(50)
  assert.equal(reads(), 0, 'no agent was built on the server')
  const store = (globalThis as { agentStore?: { agent: unknown } }).agentStore
  assert.ok(store, 'the component made its store')
  assert.equal(store.agent, undefined)
})

test('ssr: Svelte 4 - the initial snapshot is rendered and no controller is made', async () => {
  const { js } = compile4(fixture('Chat4.svelte'), { generate: 'ssr' })
  const mod = await load(js.code, {
    'svelte/internal': import.meta.resolve('svelte4/internal'),
    '@dudko.dev/agent-web-svelte': DIST,
  })
  const { config, reads } = counted(base(plain('hi').model))
  const { html } = (mod.default as { render: (props: unknown) => { html: string } }).render({
    config,
  })
  assert.match(html, /<p class="status">idle<\/p>/)
  assert.match(html, /<button disabled[^>]*>Send<\/button>/)
  await sleep(50)
  assert.equal(reads(), 0, 'no agent was built on the server ($: agent.update ran: same config)')
})

test('ssr: the client compile of both examples succeeds (they are what the browser tests run)', () => {
  assert.ok(compile5(fixture('Chat5.svelte'), { generate: 'client' }).js.code.length > 0)
  assert.ok(compile4(fixture('Chat4.svelte'), { generate: 'dom' }).js.code.length > 0)
})
