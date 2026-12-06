import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  DEVICE_MODELS_WARN_BYTES,
  defaultLabels,
  deviceModelConsent,
  deviceModelFitOf,
  deviceModelsReducer,
  deviceModelsView,
  mergeLabels,
  type DeviceModelInfo,
  type DeviceModelsStatuses,
} from '../dist/index.js'

// "Models on this device": the view model of the component - which rows, what each offers, the
// fit, the totals and the 5 GB warning, the consent's numbers and the states. The component draws
// this; the host's engines and guards (what may download, and when) stay the host's.

const GB = 1024 ** 3
const MB = 1024 ** 2
const model = (
  id: string,
  bytes: number,
  extra: Partial<DeviceModelInfo> = {},
): DeviceModelInfo => ({
  id,
  name: id.toUpperCase(),
  bytes,
  ...extra,
})
const CATALOGUE = [
  model('small', 500 * MB),
  model('mid', 2 * GB),
  model('big', 3 * GB),
  model('huge', 9 * GB, { more: true }),
  model('wont', 1 * GB, { fit: 'too-big' }),
  model('cant', 1 * GB, { fit: 'unsupported', more: true }),
]

describe('the fit', () => {
  test('unsupported when the browser cannot run it, whatever its memory', () => {
    assert.equal(
      deviceModelFitOf({ bytes: 1 }, { supported: false, memoryBytes: 64 * GB }),
      'unsupported',
    )
  })
  test('unknown when the browser does not say its memory', () => {
    assert.equal(deviceModelFitOf({ bytes: 1 * GB }, {}), 'unknown')
    assert.equal(deviceModelFitOf({ bytes: 1 * GB }, { memoryBytes: 0 }), 'unknown')
    assert.equal(deviceModelFitOf({ bytes: 1 * GB }, { memoryBytes: Number.NaN }), 'unknown')
  })
  test('by the memory it needs (else its download) against what the device has', () => {
    const device = { memoryBytes: 8 * GB }
    assert.equal(deviceModelFitOf({ bytes: 1 * GB }, device), 'ok')
    assert.equal(deviceModelFitOf({ bytes: 4 * GB }, device), 'ok', 'half is still ok')
    assert.equal(deviceModelFitOf({ bytes: 4 * GB + 1 }, device), 'heavy')
    assert.equal(deviceModelFitOf({ bytes: 8 * GB }, device), 'heavy')
    assert.equal(deviceModelFitOf({ bytes: 8 * GB + 1 }, device), 'too-big')
    // The memory to run counts, not the download.
    assert.equal(deviceModelFitOf({ bytes: 1 * GB, memoryBytes: 9 * GB }, device), 'too-big')
  })
})

describe('the rows', () => {
  test('the short list; "Show all" holds the rest - never a model on the device or chosen', () => {
    const short = deviceModelsView({ models: CATALOGUE })
    assert.deepEqual(
      short.rows.map((r) => r.model.id),
      ['small', 'mid', 'big', 'wont'],
    )
    assert.equal(short.hiddenCount, 2)
    const all = deviceModelsView({ models: CATALOGUE, showAll: true })
    assert.equal(all.rows.length, 6)
    assert.equal(all.hiddenCount, 0)
    const kept = deviceModelsView({
      models: CATALOGUE,
      statuses: { huge: { phase: 'partial' } },
    })
    assert.ok(
      kept.rows.some((r) => r.model.id === 'huge'),
      'a partial download is never hidden',
    )
    const chosen = deviceModelsView({ models: CATALOGUE, selected: ['cant'] })
    assert.ok(
      chosen.rows.some((r) => r.model.id === 'cant'),
      'the chosen model is never hidden',
    )
  })

  test('a model that does not fit, or cannot run, is not offered for download', () => {
    const view = deviceModelsView({ models: CATALOGUE, showAll: true })
    const by = (id: string) => view.rows.find((r) => r.model.id === id)!
    assert.equal(by('small').canDownload, true)
    assert.equal(by('wont').canDownload, false)
    assert.equal(by('cant').canDownload, false)
    // heavy and unknown are offered (with a note).
    const offered = deviceModelsView({
      models: [model('h', 1, { fit: 'heavy' }), model('u', 1, { fit: 'unknown' })],
    })
    assert.deepEqual(
      offered.rows.map((r) => r.canDownload),
      [true, true],
    )
  })

  test('the actions of each state; one download at a time', () => {
    const statuses: DeviceModelsStatuses = {
      small: { phase: 'ready', persistence: 'kept' },
      mid: { phase: 'partial' },
      big: { phase: 'failed', error: 'no network' },
    }
    const idle = deviceModelsView({ models: CATALOGUE, statuses })
    const by = (v: typeof idle, id: string) => v.rows.find((r) => r.model.id === id)!
    assert.deepEqual(
      [by(idle, 'small').canDownload, by(idle, 'small').canDelete, by(idle, 'small').onDevice],
      [false, true, true],
    )
    assert.deepEqual([by(idle, 'mid').canDownload, by(idle, 'mid').resume], [true, true])
    assert.equal(by(idle, 'mid').canDelete, true, 'a partial download can be deleted')
    assert.deepEqual([by(idle, 'big').canDownload, by(idle, 'big').canDelete], [true, false])

    const busy = deviceModelsView({
      models: CATALOGUE,
      statuses: { ...statuses, big: { phase: 'downloading', loaded: 1 * GB, total: 3 * GB } },
    })
    assert.equal(busy.busy, true)
    assert.equal(by(busy, 'big').canStop, true)
    assert.equal(by(busy, 'big').canDelete, false)
    assert.ok(Math.abs(by(busy, 'big').progress! - 1 / 3) < 1e-9)
    assert.equal(by(busy, 'mid').canDownload, false, 'another download waits')
    assert.equal(by(busy, 'small').canDelete, false, 'nothing deleted during a download')
    assert.equal(deviceModelConsent(busy, 'mid'), undefined, 'no consent while one downloads')
  })

  test('progress from a fraction when the engine reports no bytes; clamped', () => {
    const view = deviceModelsView({
      models: [model('a', 1 * GB), model('b', 1 * GB)],
      statuses: {
        a: { phase: 'downloading', progress: 0.4 },
        b: { phase: 'downloading', progress: 7 },
      },
    })
    assert.equal(view.rows[0]!.progress, 0.4)
    assert.equal(view.rows[1]!.progress, 1)
  })

  test('an unread device is unknown, never absent (nothing offered as if missing)', () => {
    const view = deviceModelsView({ models: [model('a', 1)], statusesRead: false })
    assert.equal(view.rows[0]!.phase, 'unknown')
    assert.equal(view.rows[0]!.canDownload, false)
    assert.equal(view.rows[0]!.canDelete, false)
  })
})

describe('the 5 GB warning', () => {
  test('the limit is 5 GiB', () => {
    assert.equal(DEVICE_MODELS_WARN_BYTES, 5 * 1024 ** 3)
  })

  test('over 5 GB on the device: warned; at 5 GB exactly: not', () => {
    const at = deviceModelsView({
      models: [model('a', 2 * GB), model('b', 3 * GB)],
      statuses: { a: { phase: 'ready' }, b: { phase: 'ready' } },
    })
    assert.equal(at.onDeviceBytes, 5 * GB)
    assert.equal(at.overLimit, false)
    const over = deviceModelsView({
      models: [model('a', 2 * GB), model('b', 3 * GB + 1)],
      statuses: { a: { phase: 'ready' }, b: { phase: 'ready' } },
    })
    assert.equal(over.overLimit, true)
  })

  test('partial and downloading models count; absent, stopped and failed do not', () => {
    const view = deviceModelsView({
      models: [model('a', 1 * GB), model('b', 1 * GB), model('c', 1 * GB), model('d', 1 * GB)],
      statuses: {
        a: { phase: 'partial' },
        b: { phase: 'downloading' },
        c: { phase: 'stopped' },
        d: { phase: 'failed' },
      },
    })
    assert.equal(view.onDeviceBytes, 2 * GB)
  })

  test('selected models count too (once), and other features’ models through extraBytes', () => {
    const view = deviceModelsView({
      models: CATALOGUE,
      statuses: { mid: { phase: 'ready' } },
      selected: ['mid', 'big'],
      extraBytes: 1 * GB,
    })
    assert.equal(view.onDeviceBytes, 3 * GB, 'mid on the device + 1 GB of another feature')
    assert.equal(view.selectedBytes, 3 * GB, 'big chosen; mid not counted twice')
    assert.equal(view.totalBytes, 6 * GB)
    assert.equal(view.overLimit, true)
  })

  test('the consent states the total with the model, before the yes', () => {
    const view = deviceModelsView({
      models: CATALOGUE,
      statuses: { mid: { phase: 'ready' }, big: { phase: 'ready' } },
    })
    assert.equal(view.overLimit, false)
    const small = deviceModelConsent(view, 'small')!
    assert.equal(small.bytes, 500 * MB)
    assert.equal(small.totalAfter, 5 * GB + 500 * MB)
    assert.equal(small.overLimit, true, 'this one takes the device over 5 GB')
    const chosen = deviceModelsView({ models: CATALOGUE, selected: ['small'] })
    assert.equal(deviceModelConsent(chosen, 'small')!.totalAfter, 500 * MB, 'counted once')
  })

  test('a host may set another limit', () => {
    const view = deviceModelsView({
      models: [model('a', 2 * GB)],
      statuses: { a: { phase: 'ready' } },
      limitBytes: 1 * GB,
    })
    assert.equal(view.overLimit, true)
  })

  test('no consent for a model that is not offered', () => {
    const view = deviceModelsView({ models: CATALOGUE, showAll: true })
    assert.equal(deviceModelConsent(view, 'wont'), undefined)
    assert.equal(deviceModelConsent(view, 'cant'), undefined)
    assert.equal(deviceModelConsent(view, 'nope'), undefined)
  })
})

describe('the states', () => {
  test('start → progress → done; a late progress after Stop is dropped', () => {
    let s: DeviceModelsStatuses = {}
    s = deviceModelsReducer(s, { type: 'start', id: 'a', total: 100 })
    assert.deepEqual(s.a, { phase: 'downloading', loaded: 0, total: 100, progress: 0 })
    s = deviceModelsReducer(s, { type: 'progress', id: 'a', loaded: 40 })
    assert.equal(s.a!.loaded, 40)
    s = deviceModelsReducer(s, { type: 'progress', id: 'a', progress: 2 })
    assert.equal(s.a!.progress, 1, 'clamped')
    const stopped = deviceModelsReducer(s, { type: 'stopped', id: 'a' })
    assert.equal(stopped.a!.phase, 'stopped')
    assert.equal(deviceModelsReducer(stopped, { type: 'progress', id: 'a', loaded: 90 }), stopped)
    s = deviceModelsReducer(s, { type: 'done', id: 'a', persistence: 'may-evict' })
    assert.deepEqual(s.a, { phase: 'ready', persistence: 'may-evict' })
  })

  test('stopped / failed with files kept are partial; failed keeps the host’s words', () => {
    assert.equal(
      deviceModelsReducer({}, { type: 'stopped', id: 'a', partial: true }).a!.phase,
      'partial',
    )
    assert.deepEqual(deviceModelsReducer({}, { type: 'failed', id: 'a', error: 'x' }).a, {
      phase: 'failed',
      error: 'x',
    })
  })

  test('deleted is absent; persistence changes the same object only when it changes', () => {
    const ready: DeviceModelsStatuses = { a: { phase: 'ready', persistence: 'kept' } }
    assert.equal(deviceModelsReducer(ready, { type: 'deleted', id: 'a' }).a!.phase, 'absent')
    assert.equal(
      deviceModelsReducer(ready, { type: 'persistence', id: 'a', persistence: 'kept' }),
      ready,
    )
    assert.equal(
      deviceModelsReducer(ready, { type: 'persistence', id: 'a', persistence: 'may-evict' }).a!
        .persistence,
      'may-evict',
    )
    assert.equal(
      deviceModelsReducer(ready, { type: 'persistence', id: 'b', persistence: 'kept' }),
      ready,
    )
  })

  test('read replaces the statuses with what the host read', () => {
    const s = deviceModelsReducer(
      { a: { phase: 'ready' } },
      { type: 'read', statuses: { b: { phase: 'partial' } } },
    )
    assert.deepEqual(s, { b: { phase: 'partial' } })
  })
})

describe('the labels', () => {
  test('a group of its own, merged key by key', () => {
    const merged = mergeLabels(defaultLabels, { deviceModels: { download: 'Get it' } })
    assert.equal(merged.deviceModels.download, 'Get it')
    assert.equal(merged.deviceModels.stop, defaultLabels.deviceModels.stop)
  })
  test('sizes as browsers count them: MB, then GB', () => {
    const { bytes } = defaultLabels.deviceModels
    assert.equal(bytes(500 * MB), '500 MB')
    assert.equal(bytes(2.5 * GB), '2.5 GB')
    assert.equal(bytes(5 * GB), '5.0 GB')
  })
})

describe('the groups', () => {
  const grouped: DeviceModelInfo[] = [
    model('e5', 129 * MB, { group: 'embeddings' }),
    model('qwen4', 2 * GB, { group: 'chat' }),
    model('whisper', 76 * MB, { group: 'speech-to-text' }),
    model('tiny', 1 * GB, { group: 'chat', more: true }),
    model('loose', 1 * MB),
    model('qwen8', 4 * GB, { group: 'chat' }),
  ]

  test('one section per group, in the fixed order (chat, speech to text, text to speech, embeddings, other); empty ones left out', () => {
    const view = deviceModelsView({ models: grouped })
    assert.deepEqual(
      view.groups.map((g) => [g.key, g.rows.map((r) => r.model.id)]),
      [
        ['chat', ['qwen4', 'qwen8']],
        ['speech-to-text', ['whisper']],
        ['embeddings', ['e5']],
        ['other', ['loose']],
      ],
    )
    const chat = view.groups[0]!
    assert.equal(chat.hiddenCount, 1)
    assert.equal(chat.hasMore, true)
    assert.equal(view.groups[1]!.hasMore, false)
  })

  test('"Show all" of one group opens only that group; the short list first', () => {
    const view = deviceModelsView({ models: grouped, showAll: ['chat'] })
    assert.deepEqual(
      view.groups[0]!.rows.map((r) => r.model.id),
      ['qwen4', 'qwen8', 'tiny'],
    )
    assert.equal(view.groups[0]!.hiddenCount, 0)
    const none = deviceModelsView({ models: grouped, showAll: ['embeddings'] })
    assert.equal(none.groups[0]!.hiddenCount, 1)
  })

  test('the 5 GB total counts every group', () => {
    const view = deviceModelsView({
      models: grouped,
      statuses: {
        qwen8: { phase: 'ready' },
        whisper: { phase: 'ready' },
        e5: { phase: 'ready' },
        tiny: { phase: 'partial' },
      },
    })
    assert.equal(view.onDeviceBytes, 4 * GB + 76 * MB + 129 * MB + 1 * GB)
    assert.equal(view.overLimit, true)
    const consent = deviceModelConsent(view, 'loose')!
    assert.equal(consent.totalAfter, view.onDeviceBytes + 1 * MB)
  })
})
