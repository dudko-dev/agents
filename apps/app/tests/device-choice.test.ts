// The capability pickers' rules (`models/device-choice.ts`, `ui/CapabilityPicker.tsx`): what each
// row of "On this device" says, and what picking it does - nothing is ever selected in a state that
// does not work; a model that is not here is downloaded first (its consent), and Cancel keeps the
// selection there was. Plus the settings' view as ONE choice per capability (the migration: a
// record from before the pickers maps as it is) and the registry adapter's shape.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  deviceChoiceOf,
  deviceChoicePatch,
  fitOfChatModel,
  fitOfDeviceModel,
  pickAction,
  pickable,
  rowStateOf,
  settlePending,
  unavailableOf,
  type DeviceRowState,
} from '../src/models/device-choice.ts'
import { deviceBackendOf } from '../src/capabilities/adapter.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const GB = 1024 ** 3
type Phase = Parameters<typeof deviceBackendOf>[0]['phase']
type Fit = Parameters<typeof deviceBackendOf>[0]['fit']
const backend = (phase: Phase, fit: Fit = 'ok', progress?: number) =>
  deviceBackendOf({
    capability: 'image',
    id: 'lcm-dreamshaper-v7',
    label: 'LCM',
    phase,
    fit,
    bytes: 1.4 * GB,
    ...(progress !== undefined ? { progress } : {}),
  })

describe('a row of "On this device": its state', () => {
  test('downloaded, download with its size, downloading with its share', () => {
    assert.deepEqual(rowStateOf(backend('ready'), false), { kind: 'downloaded' })
    assert.deepEqual(rowStateOf(backend('missing'), false), { kind: 'download', bytes: 1.4 * GB })
    assert.deepEqual(rowStateOf(backend('downloading', 'ok', 0.427), false), {
      kind: 'downloading',
      percent: 42,
    })
    // The registry's progress as 0-100 reads the same; never "100 %" while it still downloads.
    const of = (progress: number) =>
      rowStateOf({ state: { s: 'downloading', progress }, note: '' }, false)
    assert.deepEqual(of(42.7), { kind: 'downloading', percent: 42 })
    assert.deepEqual(of(100), { kind: 'downloading', percent: 99 })
    assert.deepEqual(rowStateOf(backend('downloading'), false), { kind: 'downloading', percent: 0 })
  })
  test('the SELECTED model gone from the device needs a download (stopped and failed too)', () => {
    for (const phase of ['missing', 'stopped', 'failed'] as const)
      assert.deepEqual(rowStateOf(backend(phase), true), {
        kind: 'needs-download',
        bytes: 1.4 * GB,
      })
  })
  test('not read yet: checking - never offered as missing', () => {
    assert.deepEqual(rowStateOf(backend('unknown'), true), { kind: 'checking' })
  })
  test('unavailable wins over everything, with its reason - even downloaded', () => {
    for (const fit of ['no-webgpu', 'no-f16', 'memory', 'memory-unknown', 'unsupported'] as const)
      for (const phase of ['ready', 'missing', 'unknown'] as const)
        assert.deepEqual(rowStateOf(backend(phase, fit), false), {
          kind: 'unavailable',
          reason: fit,
        })
    // The registry's own words (not a code of the pickers') are shown as they are.
    assert.deepEqual(
      rowStateOf(
        { state: { s: 'unavailable', reason: 'this build does not run it' }, note: '' },
        false,
      ),
      { kind: 'unavailable', reason: 'this build does not run it' },
    )
    assert.equal(unavailableOf('not-chat'), 'not-chat')
  })
  test('the fit rules map onto the reasons: the memory rule, the f16 rule, WebGPU', () => {
    assert.equal(fitOfDeviceModel('too-big', false), 'memory')
    assert.equal(fitOfDeviceModel('too-big', true), 'memory-unknown')
    assert.equal(fitOfDeviceModel('no-f16', false), 'no-f16')
    assert.equal(fitOfDeviceModel('no-webgpu', false), 'no-webgpu')
    // Heavy and "not sure" are offered (their notes say why).
    assert.equal(fitOfDeviceModel('heavy', false), 'heavy')
    assert.equal(fitOfDeviceModel('gpu-unsure', false), 'gpu-unsure')
    assert.equal(fitOfChatModel('f16'), 'no-f16')
    assert.equal(fitOfChatModel('memory'), 'memory')
    assert.equal(fitOfChatModel('unknown-memory'), 'memory-unknown')
    assert.equal(fitOfChatModel('ok'), 'ok')
    // The chat window's rules (#362): too small a window is not for chat; one the memory cannot
    // hold is too little memory.
    assert.equal(fitOfChatModel('small-window'), 'not-chat')
    assert.equal(fitOfChatModel('window-memory'), 'memory')
  })
})

describe('the selection rules', () => {
  const rows: Record<string, DeviceRowState> = {
    downloaded: { kind: 'downloaded' },
    download: { kind: 'download', bytes: 1 },
    needs: { kind: 'needs-download', bytes: 1 },
    downloading: { kind: 'downloading', percent: 3 },
    unavailable: { kind: 'unavailable', reason: 'no-webgpu' },
    checking: { kind: 'checking' },
  }
  test('only a downloaded model is selected at once', () => {
    assert.equal(pickAction(rows.downloaded!), 'select')
    for (const k of ['download', 'needs', 'downloading', 'unavailable', 'checking'])
      assert.notEqual(pickAction(rows[k]!), 'select', k)
  })
  test('a model that is not here opens its consent; one downloading waits for it', () => {
    assert.equal(pickAction(rows.download!), 'consent')
    assert.equal(pickAction(rows.needs!), 'consent')
    assert.equal(pickAction(rows.downloading!), 'wait')
  })
  test('an unavailable model (or one being read) cannot be picked', () => {
    assert.equal(pickAction(rows.unavailable!), 'none')
    assert.equal(pickable(rows.unavailable!), false)
    assert.equal(pickAction(rows.checking!), 'none')
  })
  test('a pending pick becomes the selection only when whole; a stop or failure keeps waiting', () => {
    assert.equal(settlePending(rows.downloaded!), 'select')
    for (const k of ['download', 'needs', 'downloading', 'checking'])
      assert.equal(settlePending(rows[k]!), 'keep', k)
    assert.equal(settlePending(rows.unavailable!), 'drop')
  })
  test('the picker: onPick only for a downloaded row or a settled download - Cancel keeps the selection', () => {
    const ui = src('ui/CapabilityPicker.tsx')
    // Two callers of the selection: the pick of a downloaded row, and a pending one that settled.
    assert.equal(ui.match(/device\?\.onPick\(/g)?.length, 3)
    assert.match(
      ui,
      /if \(action === 'select'\) \{\s*setPending\(undefined\)\s*device\?\.onPick\(m\)/,
    )
    assert.match(ui, /if \(settled === 'select'\) device\?\.onPick\(pending\)/)
    // Switching to "On this device" picks only a model that is here.
    assert.match(ui, /state\.kind === 'downloaded'\)\?\.id\s*if \(here\) device\?\.onPick\(here\)/)
    // Cancel (the consent's, and "Keep the current choice") only drops the pending pick.
    assert.match(ui, /renderDownload\(pending, \(\) => setPending\(undefined\)\)/)
    // The model field's value is the pending pick or the selection - never a model not chosen.
    assert.match(ui, /value=\{pending \?\? chosen \?\? ''\}/)
  })
  test('the consent is the existing one, opened by the picker: its confirm stays the one download', () => {
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /\{\.\.\.\(props\.ask && props\.id \? \{ consentFor: props\.id \} : \{\}\)\}/)
    assert.equal(src('ui/settings/device-source.tsx').match(/downloadDeviceModel/g), null)
  })
})

describe('the settings as one choice per capability (migration: nothing rewritten)', () => {
  const stored = (patch: Record<string, unknown>) => parseSettings(JSON.stringify(patch))!
  test('a record from before the pickers maps as it is: engine device + its model', () => {
    const s = stored({
      ...DEFAULT_SETTINGS,
      imageEngine: 'device',
      deviceImageModel: 'lcm-dreamshaper-v7',
      sttEngine: 'device',
      deviceSttModel: 'moonshine-base',
      readAloudEngine: 'model',
      readModel: 'supertonic-3',
      semanticEngine: 'device',
      deviceEmbeddingModel: 'embeddinggemma-2',
    })
    assert.deepEqual(deviceChoiceOf(s, 'image'), {
      provider: 'device',
      model: 'lcm-dreamshaper-v7',
    })
    assert.deepEqual(deviceChoiceOf(s, 'transcription'), {
      provider: 'device',
      model: 'moonshine-base',
    })
    assert.deepEqual(deviceChoiceOf(s, 'speech'), { provider: 'device', model: 'supertonic-3' })
    assert.deepEqual(deviceChoiceOf(s, 'embeddings'), {
      provider: 'device',
      model: 'embeddinggemma-2',
    })
  })
  test('a provider choice maps to no device choice; images off is no choice at all', () => {
    assert.equal(deviceChoiceOf(DEFAULT_SETTINGS, 'image'), undefined)
    assert.equal(deviceChoiceOf(DEFAULT_SETTINGS, 'transcription'), undefined)
    assert.equal(deviceChoiceOf(DEFAULT_SETTINGS, 'speech'), undefined)
    assert.equal(deviceChoiceOf(DEFAULT_SETTINGS, 'embeddings'), undefined)
    const off = { ...DEFAULT_SETTINGS, imageGeneration: false, imageEngine: 'device' as const }
    assert.equal(deviceChoiceOf(off, 'image'), undefined)
    // Read by a device model with no model named: not a device choice.
    assert.equal(
      deviceChoiceOf({ ...DEFAULT_SETTINGS, readAloudEngine: 'model' }, 'speech'),
      undefined,
    )
    // An image model this version does not know reads as the default (Janus-Pro), as before.
    const unknown = stored({ ...DEFAULT_SETTINGS, imageEngine: 'device', deviceImageModel: 'x' })
    assert.deepEqual(deviceChoiceOf(unknown, 'image'), {
      provider: 'device',
      model: 'janus-pro-1b',
    })
  })
  test('the writer writes the same stored fields every version read (backup, other tabs)', () => {
    assert.deepEqual(deviceChoicePatch('image', 'sana-sprint-0.6b'), {
      imageGeneration: true,
      imageEngine: 'device',
      deviceImageModel: 'sana-sprint-0.6b',
    })
    assert.deepEqual(deviceChoicePatch('transcription', 'whisper-small'), {
      sttEngine: 'device',
      deviceSttModel: 'whisper-small',
    })
    assert.deepEqual(deviceChoicePatch('speech', 'kokoro-82m-en'), {
      readAloudEngine: 'model',
      readModel: 'kokoro-82m-en',
    })
    // Round trip: what is written reads back as that choice.
    for (const [cap, model] of [
      ['image', 'lcm-dreamshaper-v7'],
      ['transcription', 'parakeet-ctc-0.6b'],
      ['speech', 'phonon-31m-en'],
    ] as const) {
      const s = stored({ ...DEFAULT_SETTINGS, ...deviceChoicePatch(cap, model) })
      assert.deepEqual(deviceChoiceOf(s, cap), { provider: 'device', model })
    }
  })
})

describe('the registry adapter (temporary: the registry’s Backend, PR #361)', () => {
  test('a device backend: id, kind, billing, provider, model, state with bytes, progress, reason', () => {
    const b = deviceBackendOf({
      capability: 'transcription',
      id: 'whisper-base',
      label: 'Whisper base',
      phase: 'ready',
      fit: 'ok',
      bytes: 1,
      selected: true,
    })
    assert.deepEqual(b, {
      id: 'device:whisper-base',
      capability: 'transcription',
      label: 'Whisper base',
      kind: 'device',
      billing: 'free',
      provider: 'device',
      modelId: 'whisper-base',
      note: '',
      isDefault: true,
      state: { s: 'ready' },
    })
    assert.deepEqual(backend('downloading', 'ok', 0.5).state, { s: 'downloading', progress: 0.5 })
    for (const phase of ['missing', 'stopped', 'failed'] as const)
      assert.deepEqual(backend(phase).state, { s: 'needs-download', bytes: 1.4 * GB })
    assert.deepEqual(backend('ready', 'no-f16').state, { s: 'unavailable', reason: 'no-f16' })
  })
})
