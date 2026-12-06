import assert from 'node:assert/strict'
import test from 'node:test'

// `<dd-device-models>` (`./device-models`) without a DOM: the tag defined once on import and never
// redefined, the options' whitelist, and the catalogue / states a page gives - checked field by
// field (a licence link only to http(s), unknown phases left out). What it draws is the React
// package's `DeviceModels` (its tests); the events are in e2e/device-models.spec.ts.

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

const {
  defineDeviceModels,
  DeviceModelsElement,
  DEVICE_MODELS_TAG,
  deviceModelsOf,
  deviceStatusesOf,
  pickDeviceModelsOptions,
  parseDeviceTheme,
} = await import('../dist/device-models.js')

test('importing ./device-models defines dd-device-models once; another name on request', () => {
  assert.deepEqual(registry.defined, [DEVICE_MODELS_TAG])
  assert.equal(defineDeviceModels(), registry.get(DEVICE_MODELS_TAG))
  assert.deepEqual(registry.defined, [DEVICE_MODELS_TAG], 'never redefined')
  const other = defineDeviceModels('my-models')
  assert.ok(other!.prototype instanceof DeviceModelsElement)
  class Foreign {}
  registry.map.set('taken-models', Foreign)
  assert.equal(defineDeviceModels('taken-models'), Foreign)
  assert.ok(warnings.some((w) => w.includes('taken-models')))
})

test('guard options: only the data keys; a render prop or a handler is dropped', () => {
  const dropped: string[][] = []
  const out = pickDeviceModelsOptions(
    {
      showTotals: false,
      limitBytes: 1,
      consent: 'dialog',
      allowDelete: false,
      renderRowExtra: () => null,
      onDownload: () => {},
      className: 'x',
    },
    (keys: string[]) => dropped.push(keys),
  )
  assert.deepEqual(out, {
    showTotals: false,
    limitBytes: 1,
    consent: 'dialog',
    allowDelete: false,
  })
  assert.deepEqual(dropped, [['renderRowExtra', 'onDownload', 'className']])
  assert.deepEqual(pickDeviceModelsOptions(null), {})
})

test('guard catalogue: an entry needs an id, a name and a size; a link only to http(s)', () => {
  const list = deviceModelsOf([
    {
      id: 'a',
      name: 'A',
      bytes: 10,
      memoryBytes: 20,
      licence: { name: 'MIT', url: 'javascript:alert(1)', commercial: 'maybe' },
      fit: 'heavy',
      notes: ['4-bit', 7],
      more: 'yes',
      group: 'chat',
      consentNote: 'Sent nowhere.',
    },
    {
      id: 'b',
      name: 'B',
      bytes: 5,
      licence: { url: 'https://example.com/l' },
      fit: 'huge',
      group: 'music',
    },
    { id: 'a', name: 'twice', bytes: 1 },
    { id: 'c', name: 'C', bytes: -1 },
    { id: 'd', bytes: 1 },
    'nope',
    null,
  ])
  assert.deepEqual(list, [
    {
      id: 'a',
      name: 'A',
      bytes: 10,
      memoryBytes: 20,
      licence: { name: 'MIT' },
      fit: 'heavy',
      notes: ['4-bit'],
      group: 'chat',
      consentNote: 'Sent nowhere.',
    },
    { id: 'b', name: 'B', bytes: 5, licence: { url: 'https://example.com/l' } },
  ])
  assert.deepEqual(deviceModelsOf('x'), [])
})

test('guard states: a known phase each, numbers where numbers', () => {
  assert.deepEqual(
    deviceStatusesOf({
      a: { phase: 'downloading', loaded: 5, total: 'x', progress: 0.5 },
      b: { phase: 'gone' },
      c: { phase: 'ready', persistence: 'kept', error: 3 },
      d: null,
    }),
    {
      a: { phase: 'downloading', loaded: 5, progress: 0.5 },
      c: { phase: 'ready', persistence: 'kept' },
    },
  )
  assert.deepEqual(deviceStatusesOf(undefined), {})
})

test('the theme attribute: light / dark, anything else the device’s', () => {
  assert.equal(parseDeviceTheme('dark'), 'dark')
  assert.equal(parseDeviceTheme('light'), 'light')
  assert.equal(parseDeviceTheme('blue'), undefined)
  assert.equal(parseDeviceTheme(null), undefined)
})
