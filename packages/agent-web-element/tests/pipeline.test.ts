import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

// `<dd-pipeline-editor>` (`./pipeline`) without a DOM: the tag defined once on import and never
// redefined, the options' whitelist, the lists a page gives, and the sheet with its theme tokens
// moved to the host (a page's tokens on the element must win) - refused for another sheet.

class Registry {
  map = new Map<string, unknown>()
  defined: string[] = []
  get(name: string) {
    return this.map.get(name)
  }
  define(name: string, ctor: unknown) {
    if (this.map.has(name)) throw new Error(`redefined ${name}`)
    this.map.set(name, ctor)
    this.defined.push(name)
  }
}
const registry = new Registry()
;(globalThis as unknown as { customElements: Registry }).customElements = registry
const warnings: string[] = []
console.warn = (msg: string) => warnings.push(String(msg))

const { CHAT_CSS } = await import('../dist/element.js')
const mod = await import('../dist/pipeline.js')
const {
  definePipelineEditor,
  PipelineEditorElement,
  PIPELINE_EDITOR_TAG,
  pickPipelineOptions,
  pipelineOptionsOf,
  parsePipelineTheme,
  isDefinition,
  isPipelineState,
  shownRunOf,
  isPipelineRunSource,
  runControllerOf,
  PIPELINE_PROPERTIES,
  shadowPipelineCss,
  PIPELINE_CSS,
} = mod

test('importing ./pipeline defines dd-pipeline-editor once; another name on request', () => {
  assert.deepEqual(registry.defined, [PIPELINE_EDITOR_TAG])
  const again = definePipelineEditor()
  assert.equal(again, registry.get(PIPELINE_EDITOR_TAG))
  assert.deepEqual(registry.defined, [PIPELINE_EDITOR_TAG], 'never redefined')
  const other = definePipelineEditor('my-editor')
  assert.ok(other!.prototype instanceof PipelineEditorElement)
  class Foreign {}
  registry.map.set('taken-tag', Foreign)
  assert.equal(definePipelineEditor('taken-tag'), Foreign)
  assert.ok(warnings.some((w) => w.includes('taken-tag')))
})

test('guard options: only the data keys; a render prop, a controller or a style is dropped', () => {
  const dropped: string[][] = []
  const out = pickPipelineOptions(
    {
      showCode: false,
      snap: 8,
      renderNode: () => null,
      controller: {},
      slots: {},
      className: 'x',
      onChange: () => {},
    },
    (keys: string[]) => dropped.push(keys),
  )
  assert.deepEqual(out, { showCode: false, snap: 8 })
  assert.deepEqual(dropped, [['renderNode', 'controller', 'slots', 'className', 'onChange']])
  assert.deepEqual(pickPipelineOptions(null), {})
})

test('lists: entries with a string id only, nothing else kept', () => {
  assert.deepEqual(
    pipelineOptionsOf([
      { id: 'a', label: 'A', description: 'd', extra: 1 },
      { id: 2 },
      null,
      'b',
      { id: 'c', label: 3 },
    ]),
    [{ id: 'a', label: 'A', description: 'd' }, { id: 'c' }],
  )
  assert.equal(pipelineOptionsOf('nope'), undefined)
  assert.equal(parsePipelineTheme('dark'), 'dark')
  assert.equal(parsePipelineTheme('blue'), undefined)
})

test('guard tokens: on the host, not on .awr-pipeline; the non-token declarations stay', () => {
  const css = shadowPipelineCss(PIPELINE_CSS)
  assert.match(css, /:host \{\n {2}--awr-bg: #ffffff;/)
  assert.match(css, /:host\(:not\(\[theme='light'\]\)\) \{\n {2}--awr-bg: #0f1115;/)
  assert.match(css, /:host\(\[theme='dark'\]\) \{\n {2}--awr-bg: #0f1115;/)
  // No token is declared on the editor's own root any more.
  const rules = css.match(/:where\(\.awr-pipeline, [^{]*\{[^}]*\}/g) ?? []
  assert.ok(rules.length >= 1)
  for (const rule of rules) assert.doesNotMatch(rule, /--awr-[\w-]+:/, rule)
  assert.ok(rules.some((r) => r.includes('color: var(--awr-fg)')))
})

test('guard tokens: a sheet without the three token rules is refused', () => {
  assert.throws(() => shadowPipelineCss('.awr-pipeline { color: red }'), /0 token rules/)
})

test('guard sheets: the ui package’s rules, all of them, without its comments', () => {
  const require = createRequire(import.meta.url)
  const rules = (css: string) =>
    css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, ' ')
      .trim()
  for (const [name, css] of [
    ['pipeline.css', PIPELINE_CSS],
    ['styles.css', CHAT_CSS],
  ] as const) {
    const real = readFileSync(require.resolve(`@dudko.dev/agent-web-ui/${name}`), 'utf8')
    assert.ok(rules(css) === rules(real), `${name}: the same rules`)
    // Only the marks the element's code looks for are left (every page would load the rest).
    const left = css.match(/\/\*[\s\S]*?\*\//g) ?? []
    assert.deepEqual(
      left.filter((c) => !/^\/\* awr-[a-z-]+:(start|end) \*\/$/.test(c)),
      [],
      name,
    )
  }
})

test('guard value: only an object with nodes and edges is drawn', () => {
  assert.equal(isDefinition({ nodes: [], edges: [] }), true)
  for (const bad of ['x', {}, { nodes: [] }, { nodes: {}, edges: [] }, null, 42])
    assert.equal(isDefinition(bad), false, JSON.stringify(bad))
})

test('guard state: only a run state is drawn; it is data, the run and stop it gets do nothing', async () => {
  const idle = { status: 'idle', nodes: {}, edges: {}, lastFired: [], visits: [] }
  assert.equal(isPipelineState(idle), true)
  for (const bad of [
    'x',
    {},
    { ...idle, status: 1 },
    { ...idle, nodes: null },
    { ...idle, visits: {} },
    { ...idle, lastFired: undefined },
    null,
  ])
    assert.equal(isPipelineState(bad), false, JSON.stringify(bad))
  const running = shownRunOf({ ...idle, status: 'running' } as never)
  assert.equal(running.isRunning, true)
  assert.equal(await running.run('go'), undefined)
  assert.doesNotThrow(() => running.stop())
  assert.equal(shownRunOf(idle as never).isRunning, false)
  assert.ok(PIPELINE_PROPERTIES.includes('state'), 'set before the upgrade, taken over')

  const el = new PipelineEditorElement()
  const before = warnings.length
  el.state = { status: 'running' } as never
  assert.equal(el.state, undefined, 'refused')
  assert.ok(warnings.slice(before).some((w) => w.includes('state')))
  el.state = idle as never
  assert.equal(el.state, idle)
  el.state = null
  assert.equal(el.state, undefined)
})

test('value: a selection the new definition lacks is cleared AND told (dd-pipeline-select, null); one it has is kept, untold', () => {
  const told: { type: string; selection: unknown }[] = []
  class Probe extends PipelineEditorElement {
    dispatchEvent(e: Event) {
      told.push({ type: e.type, selection: (e as CustomEvent).detail.selection })
      return true
    }
  }
  const el = new Probe()
  const def = (ids: string[]) => ({
    version: 1,
    name: 'p',
    entry: ids[0],
    nodes: ids.map((id) => ({ id })),
    edges: [],
  })
  el.value = def(['a', 'b']) as never
  el.selection = { kind: 'node', id: 'b' }
  el.value = def(['b', 'c']) as never
  assert.deepEqual(el.selection, { kind: 'node', id: 'b' })
  assert.deepEqual(told, [], 'still there: nothing to tell')
  el.value = def(['c']) as never
  assert.equal(el.selection, null)
  assert.deepEqual(told, [{ type: 'dd-pipeline-select', selection: null }])
})

test("the built types name no build-time module: a consumer's typecheck cannot resolve 'virtual:'", () => {
  const dir = new URL('../dist/', import.meta.url)
  for (const file of ['pipeline.d.ts', 'index.d.ts', 'element.d.ts']) {
    const text = readFileSync(new URL(file, dir), 'utf8')
    assert.doesNotMatch(text, /virtual:/, file)
  }
  assert.equal(typeof PIPELINE_CSS, 'string')
})

test('guard controller: a run source (subscribe, run, stop) drives the run bar; its methods are called', async () => {
  const idle = { status: 'idle', nodes: {}, edges: {}, lastFired: [], visits: [] }
  const calls: unknown[][] = []
  const source = {
    subscribe: () => () => {},
    getSnapshot: () => idle,
    run: async (input: string) => (calls.push(['run', input]), 'ran'),
    stop: () => calls.push(['stop']),
    pause: () => calls.push(['pause']),
    resume: (note?: string) => calls.push(['resume', note]),
  }
  assert.equal(isPipelineRunSource(source), true)
  for (const bad of [null, 'x', {}, { subscribe() {}, run() {} }, { ...idle }])
    assert.equal(isPipelineRunSource(bad), false, JSON.stringify(bad))

  const shown = runControllerOf(
    source as never,
    {
      ...idle,
      status: 'running',
      isRunning: true,
      paused: true,
      held: ['b'],
    } as never,
  )
  assert.equal(shown.isRunning, true)
  assert.equal(shown.paused, true)
  assert.deepEqual(shown.held, ['b'])
  assert.equal(await shown.run('go'), 'ran')
  shown.stop()
  shown.pause!()
  shown.resume!('a note')
  assert.deepEqual(calls, [['run', 'go'], ['stop'], ['pause'], ['resume', 'a note']])

  // Without pause and resume: no steering, the run bar has Run / Stop only.
  const plain = runControllerOf(
    { ...source, pause: undefined, resume: undefined } as never,
    {
      ...idle,
      status: 'running',
    } as never,
  )
  assert.equal(plain.pause, undefined)
  assert.equal(plain.isRunning, true, 'running from the status when the snapshot has no isRunning')
  assert.ok(PIPELINE_PROPERTIES.includes('controller'), 'set before the upgrade, taken over')

  const el = new PipelineEditorElement()
  const before = warnings.length
  el.controller = { run() {} } as never
  assert.equal(el.controller, undefined, 'refused')
  assert.ok(warnings.slice(before).some((w) => w.includes('controller')))
})
