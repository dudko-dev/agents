// "Models on this device" (`<DeviceModels>`) as markup: the rows, their size, licence and fit,
// what each state offers, the 5 GB warning, the labels and the `show*` switches. Nothing is
// downloaded by drawing it (the consent's confirm is the one caller of `onDownload` - the browser
// tests of the app, Studio and the element click through it).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DeviceModels, type DeviceModelInfo, type DeviceModelsProps } from '../dist/index.js'

const GB = 1024 ** 3
const MB = 1024 ** 2
const MODELS: DeviceModelInfo[] = [
  {
    id: 'qwen',
    name: 'Qwen3 1.7B',
    bytes: 968 * MB,
    memoryBytes: 2 * GB,
    licence: { name: 'Apache-2.0', url: 'https://example.com/apache' },
    notes: ['4-bit'],
  },
  {
    id: 'research',
    name: 'Qwen2.5 3B',
    bytes: 2 * GB,
    licence: { name: 'Qwen Research License', url: 'https://example.com/r', commercial: 'no' },
    fit: 'heavy',
  },
  { id: 'big', name: 'Big 8B', bytes: 4.5 * GB, fit: 'too-big', more: true },
]

const html = (props: Partial<DeviceModelsProps> = {}) => {
  const calls: string[] = []
  const out = renderToStaticMarkup(
    createElement(DeviceModels, {
      models: MODELS,
      onDownload: (id) => void calls.push(`download ${id}`),
      onStop: (id) => void calls.push(`stop ${id}`),
      onDelete: (id) => void calls.push(`delete ${id}`),
      ...props,
    }),
  )
  return { out, calls }
}
const rowOf = (out: string, id: string) => {
  const start = out.indexOf(`data-device-model="${id}"`)
  assert.ok(start >= 0, `a row for ${id}`)
  const end = out.indexOf('</li>', start)
  return out.slice(start, end)
}

test('the rows: name, notes, size with memory, licence linked; drawing downloads nothing', () => {
  const { out, calls } = html()
  assert.deepEqual(calls, [], 'nothing called by a render')
  const qwen = rowOf(out, 'qwen')
  assert.match(qwen, /class="awr-dm__name">Qwen3 1\.7B</)
  assert.match(qwen, /data-testid="device-notes">4-bit</)
  assert.match(qwen, /Download 968 MB · needs 2\.0 GB of memory/)
  assert.match(
    qwen,
    /Licence: <a href="https:\/\/example\.com\/apache" target="_blank" rel="noopener noreferrer">Apache-2\.0<\/a>/,
  )
  assert.match(qwen, /data-testid="device-download"/)
  assert.ok(!out.includes('data-testid="device-consent"'), 'no consent until Download is pressed')
  assert.match(out, /<section class="awr-theme awr-dm"[^>]*aria-labelledby=/)
  assert.match(out, /Models on this device<\/h2>/)
})

test('fit and licence notes in the row; a model that does not fit has no Download', () => {
  const { out } = html({ showAll: true })
  const research = rowOf(out, 'research')
  assert.match(research, /data-testid="device-commercial" data-commercial="no"/)
  assert.match(research, /data-testid="device-fit" data-fit="heavy"/)
  assert.match(research, /data-testid="device-download"/, 'heavy is offered')
  const big = rowOf(out, 'big')
  assert.match(big, /Too large for this device’s memory\./)
  assert.ok(!big.includes('device-download'), 'too big: not offered')
})

test('"Show all": the short list first, the rest behind the button', () => {
  const short = html().out
  assert.ok(!short.includes('data-device-model="big"'))
  assert.match(short, /aria-expanded="false"[^>]*>Show all models</)
  const all = html({ showAll: true }).out
  assert.match(all, /data-testid="device-all"[\s\S]*data-device-model="big"/)
  assert.match(all, /aria-expanded="true"[^>]*>Show fewer models</)
})

test('downloading: the progress (bytes, else a share) and Stop; nothing else offered meanwhile', () => {
  const { out } = html({
    statuses: { qwen: { phase: 'downloading', loaded: 484 * MB, total: 968 * MB } },
  })
  const qwen = rowOf(out, 'qwen')
  assert.match(qwen, /role="status" data-testid="device-progress"/)
  assert.match(qwen, /<progress max="1" value="0\.5"/)
  assert.match(qwen, /Downloading: 484 MB of 968 MB/)
  assert.match(qwen, /data-testid="device-stop"/)
  assert.ok(!rowOf(out, 'research').includes('device-download'), 'one download at a time')
  const share = html({ statuses: { qwen: { phase: 'downloading', progress: 0.4 } } }).out
  assert.match(rowOf(share, 'qwen'), /Downloading: 40%/)
})

test('on the device: the badge, ready, persistence and Delete; stopped and failed said', () => {
  const { out } = html({
    statuses: {
      qwen: { phase: 'ready', persistence: 'may-evict' },
      research: { phase: 'failed', error: 'The connection broke off.' },
    },
  })
  const qwen = rowOf(out, 'qwen')
  assert.match(qwen, /awr-dm__badge--ok">On the device</)
  assert.match(qwen, /data-testid="device-ready">Downloaded: 968 MB on this device\.</)
  assert.match(qwen, /data-testid="device-persistence" data-state="may-evict"/)
  assert.match(qwen, /data-testid="device-delete"/)
  assert.ok(!qwen.includes('device-download'))
  assert.match(
    rowOf(out, 'research'),
    /role="alert" data-testid="device-failed">The connection broke off\.</,
  )
  const stopped = html({ statuses: { qwen: { phase: 'stopped' } } }).out
  assert.match(rowOf(stopped, 'qwen'), /data-testid="device-stopped"/)
  const partial = html({ statuses: { qwen: { phase: 'partial' } } }).out
  assert.match(rowOf(partial, 'qwen'), />Continue the download</)
  assert.match(rowOf(partial, 'qwen'), />Partly downloaded</)
})

test('no Delete or Stop without the host’s handler', () => {
  const { out } = html({
    onDelete: undefined,
    onStop: undefined,
    statuses: { qwen: { phase: 'ready' }, research: { phase: 'downloading' } },
  })
  assert.ok(!out.includes('device-delete'))
  assert.ok(!out.includes('device-stop'))
})

test('the 5 GB warning: past the limit on the device (and chosen), with the total', () => {
  const under = html({ statuses: { qwen: { phase: 'ready' }, research: { phase: 'ready' } } }).out
  assert.ok(!under.includes('device-models-over-limit'))
  assert.match(under, /data-testid="device-models-total">On this device: 2\.9 GB</)
  const over = html({
    statuses: { qwen: { phase: 'ready' }, research: { phase: 'ready' } },
    selected: ['big'],
  }).out
  assert.match(
    over,
    /role="alert" data-testid="device-models-over-limit">The models on this device take 7\.4 GB - more than 5\.0 GB\./,
  )
  // Another feature's models count through extraBytes; a host may set its own limit.
  assert.match(html({ extraBytes: 6 * GB }).out, /device-models-over-limit/)
  assert.match(
    html({ statuses: { qwen: { phase: 'ready' } }, limitBytes: 500 * MB }).out,
    /more than 500 MB/,
  )
})

test('labels: every word can be replaced; the switches hide their parts', () => {
  const { out } = html({
    labels: {
      deviceModels: {
        title: 'Chat on this device',
        download: 'Get it',
        bytes: (n) => `${Math.round(n / 1e6)} MB`,
        licence: 'Its licence:',
      },
    },
    showSize: false,
    showFit: false,
    showTotals: false,
    headingLevel: 3,
    statuses: { qwen: { phase: 'ready' } },
  })
  assert.match(out, /<h3[^>]*>Chat on this device<\/h3>/)
  assert.match(out, />Get it</)
  assert.match(out, /Its licence: <a/)
  assert.ok(!out.includes('device-size'))
  assert.ok(!out.includes('device-fit'))
  assert.ok(!out.includes('device-models-total'))
  assert.match(out, /Downloaded: 1015 MB on this device/)
  const bare = html({ showTitle: false, showLicence: false }).out
  assert.ok(!bare.includes('<h2'))
  assert.match(bare, /aria-label="Models on this device"/)
  assert.ok(!bare.includes('device-licence-row'))
})

test('slots: the host’s lead, notice, row extra and actions', () => {
  const { out } = html({
    lead: createElement('span', null, 'LEAD'),
    notice: createElement('span', { 'data-testid': 'n' }, 'NOTICE'),
    renderRowExtra: (row) => createElement('i', null, `extra ${row.model.id}`),
    renderRowActions: (row) =>
      row.model.id === 'qwen' ? createElement('button', { type: 'button' }, 'Use') : null,
  })
  assert.match(out, /awr-dm__lead"><span>LEAD/)
  assert.match(out, /awr-dm__notice"><span data-testid="n">NOTICE/)
  assert.match(rowOf(out, 'qwen'), /<i>extra qwen<\/i>/)
  assert.match(rowOf(out, 'qwen'), /<button type="button">Use<\/button>/)
})

test('the theme: data-awr-theme only when asked', () => {
  assert.match(html({ theme: 'dark' }).out, /data-awr-theme="dark"/)
  assert.ok(!html().out.includes('data-awr-theme'))
})

// A guard (the hosts' consent rests on it): the component asks the host for a download ONLY from
// the consent's confirm button, and for a deletion only from the question's - never from a render,
// an effect or the row's own Download / Delete buttons, which open those first.
test('guard: onDownload only from the consent’s confirm, onDelete only from the question’s', () => {
  const src = readFileSync(new URL('../src/components/DeviceModels.tsx', import.meta.url), 'utf8')
  assert.equal(src.match(/\bonDownload\(/g)?.length, 1, 'one call of onDownload')
  assert.match(
    src,
    /data-testid="device-consent-ok"[\s\S]{0,200}onClick=\{\(\) => \{\s+close\(\)\s+void onDownload\(m\.id, asking\)/,
  )
  assert.equal(src.match(/\bonDelete\(/g)?.length, 1, 'one call of onDelete')
  assert.match(
    src,
    /data-testid="device-delete-confirm"\s+onClick=\{\(\) => \{\s+setOpen\(undefined\)\s+const deleted = onDelete\(m\.id\)/,
  )
  // The row's Download opens the consent; it calls no host function.
  assert.match(
    src,
    /data-testid="device-download"\s+onClick=\{\(e\) => ask\(row, e\.currentTarget\)\}/,
  )
  // Nothing runs by itself: the one effect only OPENS a consent a host's picker asked for
  // (`consentFor`) - the question, never the download.
  assert.equal(src.match(/useEffect\(/g)?.length, 1, 'one effect')
  const effect = src.slice(src.indexOf('useEffect(() =>'), src.indexOf('}, [consentFor'))
  assert.doesNotMatch(effect, /onDownload|onDelete|onStop/)
  // The consent is ONE piece of markup (`consentOf`): drawn in the row (inline) or in the dialog -
  // the dialog holds nothing else, so its confirm is that same one caller of onDownload.
  assert.equal(src.match(/\{asking && consentOf\(asking\)\}/g)?.length, 1)
  assert.match(src, /<dialog[^>]*>[\s\S]*?\{consentOf\(consent\)\}\s*<\/dialog>/)
  assert.equal(src.match(/consentOf\(/g)?.length, 2, 'drawn in two places')
  assert.equal(src.match(/const consentOf = /g)?.length, 1, 'one markup')
  // Esc on the dialog only closes it (and tells the host the answer was no).
  assert.match(src, /onCancel=\{\(e\) => \{[\s\S]{0,120}e\.preventDefault\(\)\s+cancel\(\)\s+\}\}/)
})

test('consent "dialog": nothing of the consent in the rows; Download still only opens it', () => {
  const { out, calls } = html({ consent: 'dialog' })
  assert.deepEqual(calls, [])
  assert.ok(!out.includes('device-consent'))
  assert.ok(!out.includes('<dialog'), 'no dialog until Download is pressed')
  assert.match(rowOf(out, 'qwen'), /data-testid="device-download"/)
})

test('groups: a section each, titled when there are several; "Show all" per group', () => {
  const grouped: DeviceModelInfo[] = [
    { id: 'w', name: 'Whisper base', bytes: 76 * MB, group: 'speech-to-text' },
    { ...MODELS[0]!, group: 'chat' },
    { ...MODELS[2]!, group: 'chat' },
    { id: 'e5', name: 'multilingual-e5-small', bytes: 129 * MB, group: 'embeddings' },
  ]
  const out = html({ models: grouped }).out
  const order = ['chat', 'speech-to-text', 'embeddings'].map((g) =>
    out.indexOf(`data-testid="device-group-${g}"`),
  )
  assert.ok(order.every((i) => i > 0))
  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    order,
    'chat, speech to text, embeddings',
  )
  assert.match(out, /<h3[^>]*class="awr-dm__group-title">Chat<\/h3>/)
  assert.match(out, /class="awr-dm__group-title">Speech to text</)
  assert.match(out, /class="awr-dm__group-title">Search by meaning</)
  // The chat group's "Show all", none for the others.
  assert.equal(out.match(/>Show all models</g)?.length, 1)
  // One group: no heading (a Settings card).
  const one = html({ models: [grouped[0]!] }).out
  assert.ok(!one.includes('awr-dm__group-title'))
  assert.match(html({ models: [grouped[0]!], showGroupTitles: true }).out, /awr-dm__group-title/)
})

test('a group’s note: under its heading, only for the groups the host gives one', () => {
  const grouped: DeviceModelInfo[] = [
    { ...MODELS[0]!, group: 'chat' },
    { id: 'e5', name: 'multilingual-e5-small', bytes: 129 * MB, group: 'embeddings' },
  ]
  const out = html({
    models: grouped,
    renderGroupNote: (g) => (g === 'chat' ? createElement('p', null, 'Chat only.') : null),
  }).out
  assert.equal(out.match(/data-testid="device-group-note"/g)?.length, 1)
  const chat = out.slice(out.indexOf('device-group-chat'), out.indexOf('device-group-embeddings'))
  assert.ok(chat.indexOf('awr-dm__group-title') < chat.indexOf('Chat only.'))
  assert.ok(chat.indexOf('Chat only.') < chat.indexOf('device-shortlist'))
  assert.ok(!html({ models: grouped }).out.includes('device-group-note'))
})

test('a row’s own consent note (the host’s words) is data, and its text', () => {
  const src = readFileSync(new URL('../src/components/DeviceModels.tsx', import.meta.url), 'utf8')
  assert.match(
    src,
    /m\.consentNote \? <p data-testid="device-consent-note">\{m\.consentNote\}<\/p>/,
  )
})

// A host's picker asks for a model's consent (the person chose a model that is not on the device):
// the same consent opens at once - and still downloads nothing; a model on the device, or one that
// cannot be downloaded, opens none. Cancel tells the host.
test('consentFor: the consent opens without Download pressed, and downloads nothing', () => {
  const { out, calls } = html({ consentFor: 'qwen' })
  const row = rowOf(out, 'qwen')
  assert.match(row, /data-testid="device-consent"/)
  assert.match(row, /data-testid="device-consent-ok"/)
  assert.deepEqual(calls, [], 'opening the question is not a yes')
  for (const id of ['big', 'missing-id']) {
    assert.doesNotMatch(html({ consentFor: id }).out, /data-testid="device-consent"/, id)
  }
  const ready = html({ consentFor: 'qwen', statuses: { qwen: { phase: 'ready' } } })
  assert.doesNotMatch(ready.out, /data-testid="device-consent"/, 'on the device: nothing to ask')
})

test('guard: onConsentCancel only from the consent’s Cancel and the dialog’s Esc', () => {
  const src = readFileSync(new URL('../src/components/DeviceModels.tsx', import.meta.url), 'utf8')
  assert.equal(src.match(/\bonConsentCancel\?\.\(/g)?.length, 1, 'one call, in `cancel`')
  assert.equal(src.match(/\bcancel\(\)/g)?.length, 1, 'Esc calls it')
  assert.match(src, /data-awr-cancel="" onClick=\{cancel\}/)
})
