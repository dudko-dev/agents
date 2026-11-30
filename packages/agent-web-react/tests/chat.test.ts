import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentEvent, IUsage } from '@dudko.dev/agent-web'
import {
  agentStateReducer,
  ATTACHMENT_BOUNDS,
  attachmentKindOf,
  attachmentOverLimit,
  attachmentRefusal,
  attachmentTransformOf,
  ChatHistoryStore,
  attachmentsText,
  chatTitle,
  createInitialAgentState,
  defaultLabels,
  filterCommands,
  formatElapsed,
  imageSizeOf,
  LearnedSkills,
  MemoryCard,
  menuKeyTarget,
  menuSections,
  mergeLabels,
  messageOverLimit,
  MessageList,
  newChatId,
  noticesOf,
  parseSlash,
  steerIntent,
  StepList,
  SubagentRow,
  SubagentTree,
  ToolApprovalPrompt,
  ToolCallRow,
  UsageBadge,
  usageLine,
  withAttachments,
  type AgentAction,
  type AgentUiState,
  type ApprovalView,
  type ChatMessage,
  type ComposerAttachment,
  type LessonView,
  type SlashCommand,
  type StepView,
  type SubagentView,
  type UserNoteView,
} from '../dist/index.js'

const usage = (input: number, output: number, extra: Partial<IUsage> = {}): IUsage => ({
  inputTokens: input,
  outputTokens: output,
  totalTokens: input + output,
  ...extra,
})

const at = (state: AgentUiState, e: AgentEvent, time: number, extra = {}): AgentUiState =>
  agentStateReducer(state, { type: 'event', event: e, at: time, ...extra } as AgentAction)

const step = { id: 's1', description: 'Look it up' }

// ── composer helpers ────────────────────────────────────────────────────────

test('parseSlash splits a command from its arguments; plain text is not a command', () => {
  assert.deepEqual(parseSlash('/think high'), { name: 'think', args: 'high' })
  assert.deepEqual(parseSlash('  /Compact'), { name: 'compact', args: '' })
  assert.deepEqual(parseSlash('/chess-coach what now?\nline 2'), {
    name: 'chess-coach',
    args: 'what now?\nline 2',
  })
  assert.equal(parseSlash('hello /there'), undefined)
})

test('filterCommands: name prefix first, then substring of name or description', () => {
  const cmds: SlashCommand[] = [
    { name: 'compact', description: 'Summarise the conversation' },
    { name: 'ask-all', description: 'Ask before every call' },
    { name: 'autopilot', description: 'Run tools without asking' },
  ]
  assert.deepEqual(
    filterCommands(cmds, 'a').map((c) => c.name),
    ['ask-all', 'autopilot', 'compact'],
  )
  assert.deepEqual(
    filterCommands(cmds, 'conv').map((c) => c.name),
    ['compact'],
  )
  assert.equal(filterCommands(cmds, '').length, 3)
})

test('attachmentKindOf sorts images, PDFs, text and other files', () => {
  assert.equal(attachmentKindOf('image/png', 'x.png'), 'image')
  assert.equal(attachmentKindOf('application/pdf', 'r.pdf'), 'pdf')
  assert.equal(attachmentKindOf('', 'r.PDF'), 'pdf')
  assert.equal(attachmentKindOf('application/json', 'a.json'), 'text')
  assert.equal(attachmentKindOf('', 'main.ts'), 'text')
  assert.equal(attachmentKindOf('application/zip', 'a.zip'), 'file')
})

test('withAttachments inlines text files only, with a safe fence', () => {
  const files: ComposerAttachment[] = [
    { id: '1', name: 'a.md', kind: 'text', mediaType: 'text/markdown', text: 'x ``` y', bytes: 7 },
    { id: '2', name: 'p.png', kind: 'image', mediaType: 'image/png', dataUrl: 'data:', bytes: 1 },
  ]
  const goal = withAttachments('summarise', files)
  assert.match(goal, /^summarise\n\nAttached file\(s\):\n### a\.md\n~~~\nx ``` y\n~~~$/)
  assert.ok(!goal.includes('p.png'))
  assert.equal(withAttachments('hi', []), 'hi')
})

test('withAttachments names where a picture or a file saved in the workspace is, so a tool can take it', () => {
  const files: ComposerAttachment[] = [
    { id: '1', name: 'a.md', kind: 'text', mediaType: 'text/markdown', text: 'x', bytes: 1 },
    {
      id: '2',
      name: 'me "1".jpg',
      kind: 'image',
      mediaType: 'image/jpeg',
      dataUrl: 'data:',
      bytes: 1,
      path: '/attachments/me-1.jpg',
    },
    {
      id: '3',
      name: 'r.pdf',
      kind: 'pdf',
      mediaType: 'application/pdf',
      dataUrl: 'data:',
      bytes: 1,
      path: '/attachments/r.pdf',
    },
    // Not saved: nothing to name.
    { id: '4', name: 'z.png', kind: 'image', mediaType: 'image/png', dataUrl: 'data:', bytes: 1 },
  ]
  assert.equal(
    withAttachments('a picture of me', files),
    'a picture of me\n\nAttached file(s):\n### a.md\n```\nx\n```\n\nAlso attached:\n' +
      '- picture "me 1 .jpg" (also saved as /attachments/me-1.jpg)\n' +
      '- PDF "r.pdf" (also saved as /attachments/r.pdf)',
  )
  assert.equal(
    withAttachments('me', [files[1]]),
    'me\n\nAlso attached:\n- picture "me 1 .jpg" (also saved as /attachments/me-1.jpg)',
  )
  assert.equal(withAttachments('hi', [files[3]]), 'hi')
})

test('attachmentRefusal names what to do for a model that cannot take the kind', () => {
  assert.match(attachmentRefusal('image', { images: false }) ?? '', /vision-capable/)
  assert.match(attachmentRefusal('pdf', { pdf: false }) ?? '', /convert it to text/)
  assert.equal(attachmentRefusal('pdf', { pdf: false }, true), undefined) // the host converts
  assert.equal(attachmentRefusal('image', { images: undefined }), undefined) // unknown: try
  assert.equal(attachmentRefusal('text', { images: false, pdf: false, files: false }), undefined)
})

// ── attachment sizes: what is sent is judged; its original by the source bounds ────

const MB = 1024 * 1024
// The app's bounds: 10 MB sent (its workspace's cap), the defaults for an original.
const APP_BOUNDS = { ...ATTACHMENT_BOUNDS, maxBytes: 10 * MB }
const transformOf = (
  kind: ComposerAttachment['kind'],
  mediaType: string,
  imageMaxDimension: number | false = 1568,
  converts = false,
) => attachmentTransformOf({ kind, mediaType, imageMaxDimension, converts })

test('attachmentTransformOf: converted when the host converts it; a still picture downscaled; anything else as it is', () => {
  assert.equal(transformOf('image', 'image/jpeg'), 'downscale')
  assert.equal(transformOf('image', 'image/png'), 'downscale')
  assert.equal(transformOf('image', 'image/webp'), 'downscale')
  // A type the browser may not decode is still tried (the original is judged when it cannot).
  assert.equal(transformOf('image', 'image/heic'), 'downscale')
  assert.equal(transformOf('image', 'image/gif'), 'none') // animated: as it is
  assert.equal(transformOf('image', 'image/svg+xml'), 'none') // drawn at any size
  assert.equal(transformOf('image', 'image/jpeg', false), 'none') // downscaling off
  assert.equal(transformOf('pdf', 'application/pdf'), 'none')
  assert.equal(transformOf('file', 'application/zip'), 'none')
  // The host's `convertFile` will be called for it (a PDF with `convert: 'always'`, a kind the
  // model refuses): what goes is its text, whatever the kind.
  assert.equal(transformOf('pdf', 'application/pdf', 1568, true), 'convert')
  assert.equal(transformOf('image', 'image/jpeg', 1568, true), 'convert')
  assert.equal(transformOf('file', 'application/zip', false, true), 'convert')
})

test('ATTACHMENT_BOUNDS: 20 MB sent; an original to downscale or convert up to 50 MB, a picture to 200 MP', () => {
  assert.deepEqual(ATTACHMENT_BOUNDS, {
    maxBytes: 20 * MB,
    maxSourceBytes: 50 * MB,
    imageMaxSourcePixels: 200_000_000,
    maxImages: 20,
    maxTotalBytes: 20 * MB,
  })
})

test('attachmentOverLimit: a 13 MB photo passes on its original and is judged once downscaled', () => {
  const photo = { bytes: 13 * MB, pixels: 4032 * 3024 }
  assert.equal(attachmentOverLimit(photo, 'original', 'downscale', APP_BOUNDS), undefined)
  assert.equal(
    attachmentOverLimit({ bytes: 420 * 1024 }, 'sent', 'downscale', APP_BOUNDS),
    undefined,
  )
  // Still over the cap once "downscaled" (a format the browser could not decode goes as it is):
  // refused with the cap that was broken, as before.
  assert.deepEqual(attachmentOverLimit({ bytes: 13 * MB }, 'sent', 'downscale', APP_BOUNDS), {
    bound: 'bytes',
    limit: 10 * MB,
  })
  assert.equal(attachmentOverLimit({ bytes: 10 * MB }, 'sent', 'downscale', APP_BOUNDS), undefined)
})

test('attachmentOverLimit: a 30 MB PDF the host converts passes on its original; its text is what is judged', () => {
  assert.equal(
    attachmentOverLimit({ bytes: 30 * MB }, 'original', 'convert', APP_BOUNDS),
    undefined,
  )
  assert.equal(attachmentOverLimit({ bytes: 40_000 }, 'sent', 'convert', APP_BOUNDS), undefined)
  assert.deepEqual(attachmentOverLimit({ bytes: 11 * MB }, 'sent', 'convert', APP_BOUNDS), {
    bound: 'bytes',
    limit: 10 * MB,
  })
  assert.deepEqual(attachmentOverLimit({ bytes: 50 * MB + 1 }, 'original', 'convert', APP_BOUNDS), {
    bound: 'bytes',
    limit: 50 * MB,
  })
  // Pixels are not a converted file's bound (nothing of it is decoded here).
  assert.equal(
    attachmentOverLimit({ bytes: 1, pixels: 30_000 * 30_000 }, 'original', 'convert', APP_BOUNDS),
    undefined,
  )
  // Not converted (no `convertFile`): the same PDF goes as it is, and is held to the cap as before.
  assert.deepEqual(attachmentOverLimit({ bytes: 30 * MB }, 'original', 'none', APP_BOUNDS), {
    bound: 'bytes',
    limit: 10 * MB,
  })
})

test('attachmentOverLimit: the original of a picture to downscale - 50 MB and 200 megapixels at most', () => {
  assert.deepEqual(
    attachmentOverLimit({ bytes: 50 * MB + 1 }, 'original', 'downscale', APP_BOUNDS),
    {
      bound: 'bytes',
      limit: 50 * MB,
    },
  )
  assert.equal(
    attachmentOverLimit({ bytes: 50 * MB }, 'original', 'downscale', APP_BOUNDS),
    undefined,
  )
  // A PNG of a few hundred bytes can declare 30000 × 30000 px (3.6 GB decoded).
  assert.deepEqual(
    attachmentOverLimit(
      { bytes: 800, pixels: 30_000 * 30_000 },
      'original',
      'downscale',
      APP_BOUNDS,
    ),
    { bound: 'pixels', limit: 200_000_000 },
  )
  // The largest phone sensor's full size passes; one pixel over the bound does not.
  const sensor = 16_320 * 12_240
  assert.equal(
    attachmentOverLimit({ bytes: 30 * MB, pixels: sensor }, 'original', 'downscale', APP_BOUNDS),
    undefined,
  )
  assert.equal(
    attachmentOverLimit({ bytes: 1, pixels: 200_000_000 }, 'original', 'downscale', APP_BOUNDS),
    undefined,
  )
  assert.equal(
    attachmentOverLimit({ bytes: 1, pixels: 200_000_001 }, 'original', 'downscale', APP_BOUNDS)
      ?.bound,
    'pixels',
  )
  // Pixels unknown (a format whose header is not read): the bytes alone.
  assert.equal(
    attachmentOverLimit({ bytes: 30 * MB }, 'original', 'downscale', APP_BOUNDS),
    undefined,
  )
})

test('attachmentOverLimit: the source bound is never below maxBytes - nothing that passed before is refused', () => {
  const big = { ...ATTACHMENT_BOUNDS, maxBytes: 100 * MB }
  for (const transform of ['downscale', 'convert'] as const) {
    assert.equal(attachmentOverLimit({ bytes: 80 * MB }, 'original', transform, big), undefined)
    assert.deepEqual(attachmentOverLimit({ bytes: 100 * MB + 1 }, 'original', transform, big), {
      bound: 'bytes',
      limit: 100 * MB,
    })
  }
})

test('attachmentOverLimit: anything the composer does not transform is judged as it is, by maxBytes', () => {
  // A PDF without a converter, a GIF, an image with downscaling off: the cap on the original.
  assert.deepEqual(attachmentOverLimit({ bytes: 13 * MB }, 'original', 'none', APP_BOUNDS), {
    bound: 'bytes',
    limit: 10 * MB,
  })
  assert.equal(attachmentOverLimit({ bytes: 9 * MB }, 'original', 'none', APP_BOUNDS), undefined)
  // Its pixels are not its bound (it is not decoded).
  assert.equal(
    attachmentOverLimit({ bytes: 1, pixels: 30_000 * 30_000 }, 'original', 'none', APP_BOUNDS),
    undefined,
  )
})

test('ATTACHMENT_BOUNDS: one message carries at most 20 pictures and 20 MB', () => {
  assert.equal(ATTACHMENT_BOUNDS.maxImages, 20)
  assert.equal(ATTACHMENT_BOUNDS.maxTotalBytes, 20 * MB)
})

test('messageOverLimit: the pictures of ONE message are counted with those already in it', () => {
  const picture = { kind: 'image' as const, bytes: 300 * 1024 }
  const pictures = (n: number) => Array.from({ length: n }, () => picture)
  assert.equal(messageOverLimit(pictures(19), picture, ATTACHMENT_BOUNDS), undefined)
  assert.equal(messageOverLimit(pictures(20), picture, ATTACHMENT_BOUNDS), 'images')
  // Twelve already in the composer, and a batch of nine added: the twenty-first has no room.
  const message = pictures(12)
  const said = Array.from({ length: 9 }, () => {
    const full = messageOverLimit(message, picture, ATTACHMENT_BOUNDS)
    if (!full) message.push(picture)
    return full
  })
  assert.deepEqual(said, [...Array(8).fill(undefined), 'images'])
  // Only pictures count against it: a text or a converted PDF still goes with twenty pictures.
  assert.equal(
    messageOverLimit(pictures(20), { kind: 'text', bytes: 1000 }, ATTACHMENT_BOUNDS),
    undefined,
  )
  assert.equal(
    messageOverLimit(
      [...pictures(19), { kind: 'text', bytes: 5 }, { kind: 'pdf', bytes: 5 }],
      picture,
      ATTACHMENT_BOUNDS,
    ),
    undefined,
  )
})

test('messageOverLimit: the bytes are what the message carries - a picture as downscaled, a converted file as its text', () => {
  // Twenty phone photos of ~13 MB each go as ~0.8 MB each: 16 MB, under 20 MB.
  const downscaled = { kind: 'image' as const, bytes: 800 * 1024 }
  const photos = Array.from({ length: 19 }, () => downscaled)
  assert.equal(messageOverLimit(photos, downscaled, ATTACHMENT_BOUNDS), undefined)
  // Counted by their originals they would not fit - which is not what goes.
  assert.equal(
    messageOverLimit(
      [{ kind: 'image', bytes: 13 * MB }],
      { kind: 'image', bytes: 13 * MB },
      ATTACHMENT_BOUNDS,
    ),
    'bytes',
  )
  // Exactly the limit fits; a byte more does not; text files and file parts count too.
  const half = { kind: 'text' as const, bytes: 10 * MB }
  assert.equal(messageOverLimit([half], half, ATTACHMENT_BOUNDS), undefined)
  assert.equal(
    messageOverLimit(
      [half, { kind: 'pdf', bytes: 1 }],
      { kind: 'text', bytes: 10 * MB },
      ATTACHMENT_BOUNDS,
    ),
    'bytes',
  )
  assert.equal(
    messageOverLimit(
      [{ kind: 'file', bytes: 15 * MB }],
      { kind: 'text', bytes: 6 * MB },
      ATTACHMENT_BOUNDS,
    ),
    'bytes',
  )
  // A picture that would break both is told by its count first.
  assert.equal(
    messageOverLimit(
      Array.from({ length: 20 }, () => ({ kind: 'image' as const, bytes: MB })),
      { kind: 'image', bytes: MB },
      ATTACHMENT_BOUNDS,
    ),
    'images',
  )
  // The host's own limits.
  assert.equal(
    messageOverLimit([downscaled], downscaled, { maxImages: 1, maxTotalBytes: 20 * MB }),
    'images',
  )
  assert.equal(
    messageOverLimit([], { kind: 'text', bytes: 2 * MB }, { maxImages: 20, maxTotalBytes: MB }),
    'bytes',
  )
})

// Real files, 5 × 3 px (ImageMagick 6.9 / libjpeg-turbo / libwebp): width and height differ.
const REAL = {
  png: 'iVBORw0KGgoAAAANSUhEUgAAAAUAAAADAQMAAABh+Fe7AAAAA1BMVEXIHh4WiPieAAAAC0lEQVQI12NgAAEAAAYAAWb0yWwAAAAASUVORK5CYII=',
  jpeg: '/9j/4AAQSkZJRgABAQAAAAAAAAD//gADeP/bAEMAEAsMDgwKEA4NDhIREBMYKBoYFhYYMSMlHSg6Mz08OTM4N0BIXE5ARFdFNzhQbVFXX2JnaGc+TXF5cGR4XGVnY//bAEMBERISGBUYLxoaL2NCOEJjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY//AABEIAAMABQMBIgACEQEDEQH/xAAVAAEBAAAAAAAAAAAAAAAAAAAABf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAEBv/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AI4AKof/2Q==',
  webpLossy:
    'UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoFAAMAAgA0JaACdLoAA5gA/vBsr/c1FbFvQ/9pZ/9Sz/6ln+KgAA==',
  webpLossless: 'UklGRh4AAABXRUJQVlA4TBEAAAAvBIAAAAdQjyLXo/+BiOh/AAA=',
  webpExtended:
    'UklGRlwAAABXRUJQVlA4WAoAAAAQAAAABAAAAgAAQUxQSAoAAAABB9C/iAhERP8DVlA4ICwAAACQAQCdASoFAAMAAgA0JaACdLoAA5gA/vBsr/c1FbFvQ/9pZ/9Sz/6ln+KgAA==',
}
const bytesOf = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'))
const blobOf = (...parts: Uint8Array[]) => new Blob(parts as BlobPart[])
/** A JPEG segment: marker, length, `size` bytes of payload. */
const segment = (marker: number, size: number) => {
  const s = new Uint8Array(4 + size)
  s.set([0xff, marker, ((size + 2) >> 8) & 0xff, (size + 2) & 0xff])
  return s
}

test('imageSizeOf reads width and height from real PNG, JPEG and WebP (lossy, lossless, extended) files', async () => {
  for (const [name, b64] of Object.entries(REAL)) {
    assert.deepEqual(await imageSizeOf(blobOf(bytesOf(b64))), { width: 5, height: 3 }, name)
  }
  // By the bytes, not the declared type.
  assert.deepEqual(await imageSizeOf(new Blob([bytesOf(REAL.png)], { type: 'image/jpeg' })), {
    width: 5,
    height: 3,
  })
})

test('imageSizeOf: a JPEG whose frame header comes after 200 KB of EXIF / XMP / ICC segments and fill bytes', async () => {
  const jpeg = bytesOf(REAL.jpeg)
  const soi = jpeg.subarray(0, 2)
  const rest = jpeg.subarray(2)
  // Each segment is as large as one can be (64 KB), so the frame header is past several windows.
  const file = blobOf(
    soi,
    segment(0xe1, 65_533),
    segment(0xe1, 65_533),
    segment(0xe2, 65_533),
    new Uint8Array([0xff, 0xff]), // fill bytes before a marker
    rest,
  )
  assert.ok(file.size > 196_000)
  assert.deepEqual(await imageSizeOf(file), { width: 5, height: 3 })
  // A progressive frame (SOF2) is read the same way.
  const progressive = new Uint8Array(jpeg)
  const sof = progressive.findIndex((b, i) => b === 0xff && progressive[i + 1] === 0xc0)
  progressive[sof + 1] = 0xc2
  assert.deepEqual(await imageSizeOf(blobOf(progressive)), { width: 5, height: 3 })
})

test('imageSizeOf: a PNG that declares 30000 × 30000 px is read from its header alone', async () => {
  const png = bytesOf(REAL.png).slice(0, 33) // the signature and IHDR, nothing to decode
  new DataView(png.buffer).setUint32(16, 30_000)
  new DataView(png.buffer).setUint32(20, 30_000)
  assert.deepEqual(await imageSizeOf(blobOf(png)), { width: 30_000, height: 30_000 })
})

test('imageSizeOf: undefined - never a throw - for other formats, short files and headers that do not add up', async () => {
  const jpeg = bytesOf(REAL.jpeg)
  const gif = new TextEncoder().encode('GIF89a\u0005\u0000\u0003\u0000' + '\u0000'.repeat(30))
  const cases: [string, Blob][] = [
    ['empty', new Blob([])],
    ['GIF (not read: never shrunk)', blobOf(gif)],
    ['text', new Blob(['hello, this is not a picture at all, not even close'])],
    ['a PNG cut short', blobOf(bytesOf(REAL.png).slice(0, 20))],
    ['a JPEG cut before its frame', blobOf(jpeg.slice(0, 100))],
    // The scan starts before any frame header: nothing to read the size from.
    ['a JPEG with no frame', blobOf(jpeg.subarray(0, 2), segment(0xda, 8))],
    ['a JPEG segment of length 1', blobOf(jpeg.subarray(0, 2), new Uint8Array([0xff, 0xe1, 0, 1]))],
    ['a JPEG without a marker', blobOf(jpeg.subarray(0, 2), new Uint8Array(40))],
  ]
  // A frame of height 0 (defined later, by a DNL segment): not known here.
  const noHeight = new Uint8Array(jpeg)
  const sof = noHeight.findIndex((b, i) => b === 0xff && noHeight[i + 1] === 0xc0)
  noHeight[sof + 5] = 0
  noHeight[sof + 6] = 0
  cases.push(['a JPEG frame of height 0', blobOf(noHeight)])
  // A PNG whose first chunk is not its header.
  const noHeader = bytesOf(REAL.png)
  noHeader.set(new TextEncoder().encode('iCCP'), 12)
  cases.push(['a PNG that does not start with IHDR', blobOf(noHeader)])
  // A WebP whose lossy frame has no start code.
  const badWebp = bytesOf(REAL.webpLossy)
  badWebp[23] = 0
  cases.push(['a WebP frame without its start code', blobOf(badWebp)])
  for (const [name, blob] of cases) assert.equal(await imageSizeOf(blob), undefined, name)
  // A file that cannot be read.
  const unreadable = {
    size: 100,
    slice: () => ({ arrayBuffer: () => Promise.reject(new Error('gone')) }),
  }
  assert.equal(await imageSizeOf(unreadable as unknown as Blob), undefined)
})

test('the attachment notes and the pixel refusal are labels', () => {
  assert.equal(defaultLabels.downscaledFrom('13.1 MB'), 'downscaled from 13.1 MB')
  assert.equal(defaultLabels.convertedFrom('report.pdf'), 'converted from report.pdf')
  assert.equal(
    defaultLabels.tooManyPixels('scan.png', 200),
    'scan.png has more than 200 megapixels — too large a picture to attach.',
  )
  assert.equal(defaultLabels.tooLarge('photo.jpg', 50), 'photo.jpg is larger than 50 MB.')
  assert.equal(
    defaultLabels.tooManyImages('IMG_21.jpg', 20),
    'IMG_21.jpg: not added — at most 20 pictures go in one message.',
  )
  assert.equal(
    defaultLabels.messageTooLarge('a.csv, b.csv', 20),
    'a.csv, b.csv: not added — the message would be over 20 MB.',
  )
})

test('menuSections: runs of rows that share a section, in the order given; none moved', () => {
  const rows = [
    { id: 'auto' },
    { id: 'a1', section: 'A' },
    { id: 'a2', section: 'A' },
    { id: 'b1', section: 'B' },
    { id: 'all', section: '' },
    { id: 'a3', section: 'A' },
  ]
  assert.deepEqual(
    menuSections(rows).map((r) => [r.section, r.options.map((o) => o.id)]),
    [
      [undefined, ['auto']],
      ['A', ['a1', 'a2']],
      ['B', ['b1']],
      [undefined, ['all']],
      ['A', ['a3']],
    ],
  )
  assert.deepEqual(
    menuSections(rows).flatMap((r) => r.options.map((o) => o.id)),
    rows.map((r) => r.id),
    'the keyboard order is the order given',
  )
  assert.deepEqual(menuSections([]), [])
  assert.equal(
    'section' in menuSections([{ id: 'x' }])[0],
    false,
    'a run without a section carries no key',
  )
})

test('menuKeyTarget: arrows go round, Home / End to the ends, other keys do nothing', () => {
  assert.equal(menuKeyTarget('ArrowDown', 0, 3), 1)
  assert.equal(menuKeyTarget('ArrowDown', 2, 3), 0)
  assert.equal(menuKeyTarget('ArrowUp', 0, 3), 2)
  assert.equal(menuKeyTarget('ArrowUp', 2, 3), 1)
  assert.equal(menuKeyTarget('ArrowDown', -1, 3), 0, 'nothing focused: the first')
  assert.equal(menuKeyTarget('ArrowUp', -1, 3), 2, 'nothing focused: the last')
  assert.equal(menuKeyTarget('Home', 2, 3), 0)
  assert.equal(menuKeyTarget('End', 0, 3), 2)
  assert.equal(menuKeyTarget('Enter', 0, 3), undefined)
  assert.equal(menuKeyTarget('a', 0, 3), undefined)
  assert.equal(menuKeyTarget('ArrowDown', 0, 0), undefined)
})

test('formatElapsed', () => {
  assert.equal(formatElapsed(950), '0s')
  assert.equal(formatElapsed(61_000), '1m 1s')
  assert.equal(formatElapsed(3_725_000), '1h 2m')
})

test('noticesOf: error, limit and compaction banners, with overridable texts', () => {
  let s = createInitialAgentState()
  s = at(s, { type: 'run.start', goal: 'g' }, 1)
  s = at(s, { type: 'budget.exceeded', kind: 'output', tokens: 1200, cap: 1000 }, 2)
  s = at(
    s,
    { type: 'context.compacted', scope: 'tool-results', beforeTokens: 40_000, afterTokens: 9_000 },
    3,
  )
  const notices = noticesOf(s)
  assert.deepEqual(
    notices.map((n) => n.tone),
    ['warn', 'info'],
  )
  assert.match(notices[0].text, /Output-token limit reached · 1\.2k\/1\.0k tokens/)
  assert.match(notices[1].text, /tool-results.*40k → 9\.0k/)
  const ru = noticesOf(s, { limit: (kind) => `Лимит: ${kind}` })
  assert.equal(ru[0].text, 'Лимит: output')
  assert.equal(ru[1].text, notices[1].text) // the rest keeps the defaults
})

// ── labels ──────────────────────────────────────────────────────────────────

test('mergeLabels overrides single labels and merges nested groups', () => {
  const L = mergeLabels(defaultLabels, {
    send: 'Отправить',
    modes: { autopilot: { label: 'Авто', hint: 'без вопросов' } },
    steps: (n) => `${n} шаг(ов)`,
  })
  assert.equal(L.send, 'Отправить')
  assert.equal(L.modes.autopilot.label, 'Авто')
  assert.equal(L.modes['ask-all'].label, defaultLabels.modes['ask-all'].label)
  assert.equal(L.steps(3), '3 шаг(ов)')
  assert.equal(L.stop, defaultLabels.stop)
  assert.equal(defaultLabels.send, 'Send') // the defaults are not mutated
})

// ── chat history ────────────────────────────────────────────────────────────

const msg = (id: string, role: 'user' | 'assistant', content: string): ChatMessage => ({
  id,
  role,
  content,
})

test('ChatHistoryStore (memory): put, list newest first without messages, get, delete', async () => {
  const store = new ChatHistoryStore({ memory: true })
  await store.put({
    id: 'a',
    title: 'first',
    createdAt: 1,
    updatedAt: 10,
    messages: [msg('m1', 'user', 'hi')],
  })
  await store.put({
    id: 'b',
    title: 'second',
    createdAt: 2,
    updatedAt: 20,
    messages: [msg('m1', 'user', 'yo'), msg('m2', 'assistant', 'hey')],
  })
  const list = await store.list()
  assert.deepEqual(
    list.map((c) => [c.id, c.messageCount]),
    [
      ['b', 2],
      ['a', 1],
    ],
  )
  assert.equal('messages' in list[0], false)
  assert.equal((await store.get('a'))?.messages[0].content, 'hi')
  await store.delete('a')
  assert.equal(await store.get('a'), undefined)
  await store.clear()
  assert.deepEqual(await store.list(), [])
})

test('chatTitle uses the first user message; newChatId is unique', () => {
  assert.equal(chatTitle([]), 'New chat')
  assert.equal(
    chatTitle([msg('1', 'assistant', 'x'), msg('2', 'user', '  plan\n my   day ')]),
    'plan my day',
  )
  assert.equal(chatTitle([msg('1', 'user', 'x'.repeat(80))]).length, 60)
  // A first message of attachments only: what was said in it once transcribed, else in words.
  const voice = {
    ...msg('1', 'user', ''),
    attachments: [{ name: 'voice-1.webm', mediaType: 'audio/webm', durationMs: 4000 }],
  }
  assert.equal(chatTitle([voice]), 'Voice message')
  assert.equal(chatTitle([voice], { voiceMessage: 'Sprachnachricht' }), 'Sprachnachricht')
  const heard = {
    ...msg('2', 'assistant', 'Booked.'),
    transcripts: [
      { source: 'attachment' as const, name: 'voice-1.webm', text: ' Book a  table ', model: 'm' },
    ],
  }
  assert.equal(chatTitle([voice, heard], { voiceMessage: 'Sprachnachricht' }), 'Book a table')
  const files = {
    ...msg('1', 'user', '  '),
    attachments: [
      { name: 'a.png', mediaType: 'image/png' },
      { name: 'b.pdf', mediaType: 'application/pdf' },
    ],
  }
  assert.equal(chatTitle([files]), 'a.png, b.pdf')
  assert.equal(attachmentsText(files.attachments), 'a.png, b.pdf')
  assert.equal(attachmentsText(voice.attachments, { voiceMessage: 'Voice' }), 'Voice')
  assert.notEqual(newChatId(), newChatId())
})

// ── reducer: per-message activity, timing, totals, load ─────────────────────

test('each assistant message keeps its own steps, tool timing, usage and duration', () => {
  let s = createInitialAgentState()
  s = at(s, { type: 'run.start', goal: 'find x' }, 1000)
  s = at(s, { type: 'step.start', step, index: 1, total: 1 }, 1100)
  s = at(s, { type: 'step.tool-call', step, name: 'lookup', input: { q: 'x' } }, 1200)
  s = at(s, { type: 'step.tool-result', step, name: 'lookup', output: 'value', ok: true }, 1450)
  s = at(
    s,
    { type: 'usage', phase: 'execute', usage: usage(100, 20, { reasoningTokens: 5 }) },
    1500,
  )
  s = at(s, { type: 'final', text: 'x is value' }, 1900)
  s = at(s, { type: 'run.complete', result: { final: 'x is value' } } as never, 2000)

  const answer = s.messages.find((m) => m.role === 'assistant')!
  assert.equal(answer.content, 'x is value')
  assert.equal(answer.pending, false)
  assert.equal(answer.steps?.[0].toolCalls[0].name, 'lookup')
  assert.equal(answer.steps?.[0].toolCalls[0].durationMs, 250)
  assert.equal(answer.usage?.inputTokens, 100)
  assert.equal(answer.durationMs, 900) // run start → the answer
  assert.equal(s.totalUsage.totalTokens, 120)

  // The next run starts a fresh view, but the first answer keeps its activity.
  s = at(s, { type: 'run.start', goal: 'again' }, 3000)
  s = at(s, { type: 'usage', phase: 'plan', usage: usage(10, 1) }, 3100)
  assert.equal(s.steps.length, 0)
  assert.equal(s.messages[1].steps?.length, 1)
  assert.equal(s.totalUsage.totalTokens, 131)
  assert.equal(s.usage.totalTokens, 11)
})

test('run.start carries the transcript attachments onto the user turn', () => {
  const s = at(createInitialAgentState(), { type: 'run.start', goal: 'look' }, 1, {
    attachments: [{ name: 'p.png', mediaType: 'image/png', dataUrl: 'data:image/png;base64,AA' }],
  })
  assert.equal(s.messages[0].attachments?.[0].name, 'p.png')
})

test('load replaces the transcript and totals; new ids never collide with loaded ones', () => {
  let s = at(createInitialAgentState(), { type: 'run.start', goal: 'old' }, 1)
  s = agentStateReducer(s, {
    type: 'load',
    messages: [
      { ...msg('msg-41', 'user', 'saved'), pending: false },
      { ...msg('msg-42', 'assistant', ''), pending: true },
    ],
    totalUsage: usage(5, 5),
  })
  assert.deepEqual(
    s.messages.map((m) => [m.id, m.pending ?? false]),
    [
      ['msg-41', false],
      ['msg-42', false],
    ],
  )
  assert.equal(s.totalUsage.totalTokens, 10)
  assert.equal(s.goal, undefined)
  s = at(s, { type: 'run.start', goal: 'next' }, 2)
  const ids = s.messages.map((m) => m.id)
  assert.equal(new Set(ids).size, ids.length)
})

test('usageLine shows tokens by kind and the duration', () => {
  assert.equal(
    usageLine(usage(12_000, 456, { reasoningTokens: 120, cachedInputTokens: 9000 }), 4200),
    'in 12k · out 456 · think 120 · cached 9.0k · 4.2 s',
  )
  assert.equal(usageLine(undefined), '')
})

// ── steering a run that is going ─────────────────────────────────────────────

test('steerIntent: while the agent works, text goes TO it; the rest waits', () => {
  const base = { busy: true, steering: true, hasAttachments: false }
  // Idle: not this helper's business.
  assert.equal(steerIntent({ ...base, busy: false, raw: 'hello' }), 'idle')
  assert.equal(steerIntent({ ...base, busy: false, raw: '' }), 'idle')

  assert.equal(steerIntent({ ...base, raw: 'use the staging database' }), 'steer')
  assert.equal(steerIntent({ ...base, raw: '' }), 'ignore', 'nothing typed')
  // A path is a message; "/command" is not.
  assert.equal(steerIntent({ ...base, raw: '/etc/hosts is the file' }), 'steer')
  assert.equal(steerIntent({ ...base, raw: '/stop' }), 'ignore')
  assert.equal(steerIntent({ ...base, raw: '/' }), 'ignore')
  // Files cannot join a run that is going - with or without text.
  assert.equal(steerIntent({ ...base, raw: 'see this', hasAttachments: true }), 'attachments')
  assert.equal(steerIntent({ ...base, raw: '', hasAttachments: true }), 'attachments')
  // A host that switched steering off gets the old behaviour.
  assert.equal(steerIntent({ ...base, steering: false, raw: 'hello' }), 'ignore')
  assert.equal(steerIntent({ ...base, steering: false, raw: '' }), 'ignore')
})

test('labels: the steering texts have defaults, and where a note landed can be overridden one by one', () => {
  assert.equal(defaultLabels.noteAt.round, 'you said, between tool calls')
  assert.equal(defaultLabels.undelivered(1), 'Not delivered (1 message)')
  assert.equal(defaultLabels.undelivered(3), 'Not delivered (3 messages)')

  const L = mergeLabels(defaultLabels, { noteAt: { step: 'вы сказали, после шага' } } as never)
  assert.equal(L.noteAt.step, 'вы сказали, после шага')
  assert.equal(L.noteAt.round, defaultLabels.noteAt.round, 'the others are kept')
  assert.equal(L.noteAt.final, defaultLabels.noteAt.final)
})

// ── markup of the steering parts (server-rendered: no DOM needed) ────────────

const sub = (over: Partial<SubagentView> = {}): SubagentView => ({
  id: 'k1',
  name: 'analyst',
  task: 'weigh e4',
  depth: 1,
  status: 'running',
  activity: 'step 1/1: look',
  steps: 1,
  toolCalls: 0,
  text: '',
  usage: usage(0, 0),
  ...over,
})
const html = (node: Parameters<typeof renderToStaticMarkup>[0]): string =>
  renderToStaticMarkup(node)

test('SubagentRow: a running subagent gets a stop button only when the host wires one', () => {
  const stopped: string[] = []
  const withStop = html(
    createElement(SubagentRow, { sub: sub(), onStop: (id) => stopped.push(id) }),
  )
  assert.match(withStop, /aria-label="Stop this subagent"/)
  assert.doesNotMatch(html(createElement(SubagentRow, { sub: sub() })), /Stop this subagent/)
  // Only while it runs.
  for (const status of ['done', 'error', 'stopped'] as const) {
    const done = html(
      createElement(SubagentRow, { sub: sub({ status, text: 'x' }), onStop: () => {} }),
    )
    assert.doesNotMatch(done, /Stop this subagent/, status)
  }
  assert.match(
    html(createElement(SubagentRow, { sub: sub({ status: 'stopped' }) })),
    /awr-subagent--stopped[\s\S]*stopped/,
  )
  assert.match(html(createElement(SubagentRow, { sub: sub({ profile: 'deep' }) })), />deep</)
})

test('StepList: a note sits under the step it reached; one without a step goes at the end', () => {
  const st = (id: string, index: number) =>
    ({
      id,
      index,
      total: 2,
      step: { id, description: `Step ${id}` },
      text: '',
      reasoning: '',
      toolCalls: [],
      status: 'done',
      blocked: false,
    }) as StepView
  const notes: UserNoteView[] = [
    { id: 'n1', text: 'during A', at: 'round', stepId: 'a' },
    { id: 'n2', text: 'before the answer', at: 'final' },
  ]
  const out = html(createElement(StepList, { steps: [st('a', 1), st('b', 2)], notes }))
  const at = (s: string) => out.indexOf(s)
  assert.ok(at('Step a') < at('during A') && at('during A') < at('Step b'), 'under step a')
  assert.ok(at('Step b') < at('before the answer'), 'the unanchored one is last')
  assert.match(out, /you said, between tool calls/)
  assert.match(out, /you said, before the answer/)
  // Hosts can hide them.
  const hidden = html(createElement(StepList, { steps: [st('a', 1)], notes, showNotes: false }))
  assert.doesNotMatch(hidden, /during A|before the answer/)
})

test('StepList: tiers off renders the markup it always did; with tiers a badge, the escalation and the marks', () => {
  const plain: StepView = {
    id: 'a',
    index: 1,
    total: 1,
    step: { id: 'a', description: 'Step a' },
    text: 'Filed.',
    reasoning: '',
    toolCalls: [{ name: 'save', input: { n: 1 }, output: 'saved', ok: true, status: 'done' }],
    status: 'done',
    blocked: false,
  }
  const off = html(createElement(StepList, { steps: [plain] }))
  assert.doesNotMatch(
    off,
    /awr-step__meta|awr-step__tier|awr-step__escalated|awr-tool__tag|awr-step__warn/,
  )
  // The props change nothing when the core sent no tier fields.
  assert.equal(html(createElement(StepList, { steps: [plain], showTiers: false })), off)

  const tiered: StepView = {
    ...plain,
    tier: 'strong',
    model: 'big-1',
    tierReason: 'planned',
    escalations: [
      { from: 'light', to: 'strong', reason: 'blocked', model: 'big-1', text: 'I cannot.' },
    ],
    toolCalls: [
      { ...plain.toolCalls[0], attempt: 1 },
      { ...plain.toolCalls[0], replayed: true },
    ],
    replanFailed: 'provider down',
  }
  const on = html(createElement(StepList, { steps: [tiered] }))
  assert.match(on, /awr-step__tier awr-step__tier--strong[^>]*>strong</)
  assert.match(on, /awr-step__model">big-1</)
  assert.match(on, /Escalated: light → strong \(reported a blocker\)/)
  assert.match(on, /I cannot\./)
  assert.match(on, /awr-tool--earlier[\s\S]*attempt 1/)
  assert.match(on, /not run again/)
  assert.match(
    on,
    /awr-step__warn" title="provider down"[\s\S]*Replanning failed, continuing with the plan/,
  )
  assert.doesNotMatch(on, /awr-step--blocked/, 'a replanner failure is not a failed step')

  // Hosts can hide each part, and relabel it.
  const noTiers = html(createElement(StepList, { steps: [tiered], showTiers: false }))
  assert.doesNotMatch(noTiers, /awr-step__tier|Escalated|attempt 1|not run again/)
  assert.match(noTiers, /Replanning failed/)
  const noWarn = html(createElement(StepList, { steps: [tiered], showReplanFailed: false }))
  assert.doesNotMatch(noWarn, /Replanning failed/)
  const ru = html(
    createElement(StepList, {
      steps: [tiered],
      labels: {
        tierNames: { strong: 'сильная' },
        escalated: (from, to, reason) => `Повышено: ${from} → ${to} (${reason})`,
      },
    }),
  )
  assert.match(ru, /Повышено: light → сильная/)
})

test('MessageList: the activity summary counts escalations, and only when there are some', () => {
  const st = (escalated: boolean): StepView => ({
    id: 'a',
    index: 1,
    total: 1,
    step: { id: 'a', description: 'Step a' },
    text: '',
    reasoning: '',
    toolCalls: [],
    status: 'done',
    blocked: false,
    ...(escalated
      ? { tier: 'strong', escalations: [{ from: 'light', to: 'strong', reason: 'error' }] }
      : {}),
  })
  const msg = (escalated: boolean) => [
    { id: 'm', role: 'assistant' as const, content: 'ok', pending: false, steps: [st(escalated)] },
  ]
  assert.match(
    html(createElement(MessageList, { messages: msg(true) })),
    /1 step · 0 tool calls · 1 escalation</,
  )
  assert.match(html(createElement(MessageList, { messages: msg(false) })), /1 step · 0 tool calls</)
  assert.match(
    html(createElement(MessageList, { messages: msg(true), showTiers: false })),
    /1 step · 0 tool calls</,
  )
})

// ── tool cards: a call drawn in the answer (a fact remembered) ──────────────

test('MessageList: a tool card sits in the answer, outside the folded activity and above the text - only for the calls the host draws', () => {
  const call = (name: string, fact: string) => ({
    name,
    input: { fact },
    output: { remembered: true, fact },
    ok: true,
    status: 'done' as const,
  })
  const step: StepView = {
    id: 'a',
    index: 1,
    total: 1,
    step: { id: 'a', description: 'Step a' },
    text: '',
    reasoning: '',
    toolCalls: [call('remember_fact', 'Prefers metric units'), call('fs_list', '/')],
    status: 'done',
    blocked: false,
  }
  const messages: ChatMessage[] = [
    // A user turn never gets a card, even one that carries steps (a chat read from a file).
    { id: 'u', role: 'user', content: 'remember that', pending: false, steps: [step] },
    { id: 'm', role: 'assistant', content: 'Noted.', pending: false, steps: [step] },
  ]
  const seen: string[] = []
  const drawn = html(
    createElement(MessageList, {
      messages,
      renderToolCard: (c, m) => {
        seen.push(`${m.id}:${c.name}`)
        return c.name === 'remember_fact'
          ? createElement(MemoryCard, {
              kind: 'saved',
              text: String(c.output && (c.output as { fact: string }).fact),
            })
          : null
      },
    }),
  )
  // Called for every call of the assistant turn, never for a user turn.
  assert.deepEqual(seen, ['m:remember_fact', 'm:fs_list'])
  assert.equal(drawn.match(/class="awr-msg__card"/g)?.length, 1)
  const card = drawn.indexOf('awr-msg__cards')
  const activityEnd = drawn.indexOf('</details>')
  assert.ok(activityEnd > 0 && card > activityEnd, 'after the activity, not inside it')
  assert.ok(card < drawn.indexOf('Noted.'), 'above the text')
  assert.match(drawn, /Remembered<\/span><span class="awr-memory__text">Prefers metric units</)
  // Without the render prop, or with showToolCards off: no card at all.
  assert.doesNotMatch(html(createElement(MessageList, { messages })), /awr-msg__card/)
  assert.doesNotMatch(
    html(
      createElement(MessageList, {
        messages,
        showToolCards: false,
        renderToolCard: () => createElement('b', null, 'x'),
      }),
    ),
    /awr-msg__card/,
  )
  // A host that draws nothing for any call leaves no empty box.
  assert.doesNotMatch(
    html(createElement(MessageList, { messages, renderToolCard: () => null })),
    /awr-msg__cards/,
  )
})

test('MemoryCard: the label of what happened, the fact as text, Undo until it is undone', () => {
  const saved = html(
    createElement(MemoryCard, { kind: 'saved', text: '<b>Lives in Lyon</b>', onUndo: () => {} }),
  )
  assert.match(saved, /data-memory="saved"/)
  assert.match(saved, />Remembered</)
  assert.ok(saved.includes('&lt;b&gt;Lives in Lyon&lt;/b&gt;'), 'text, never markup')
  assert.doesNotMatch(saved, /<b>/)
  assert.match(saved, /<button[^>]*aria-label="Undo: &lt;b&gt;Lives in Lyon/)
  assert.match(saved, />Undo<\/button>/)
  assert.match(
    html(createElement(MemoryCard, { kind: 'updated', text: 'x', onUndo: () => {} })),
    />Memory updated</,
  )
  const forgotten = html(createElement(MemoryCard, { kind: 'forgotten', text: 'x', undone: true }))
  assert.match(forgotten, />Forgotten</)
  assert.match(forgotten, /is-undone/)
  assert.match(forgotten, />Undone</)
  assert.doesNotMatch(forgotten, /<button/)
  // No handler: no button (a read-only view of what happened).
  assert.doesNotMatch(html(createElement(MemoryCard, { kind: 'saved', text: 'x' })), /<button/)
  const ru = html(
    createElement(MemoryCard, {
      kind: 'saved',
      text: 'x',
      onUndo: () => {},
      problem: 'Full.',
      labels: { memorySaved: 'Запомнено', memoryUndo: 'Отменить' },
    }),
  )
  assert.match(ru, />Запомнено</)
  assert.match(ru, />Отменить<\/button>/)
  assert.match(ru, /role="alert"[^>]*>Full\.</)
})

// ── the notebook and what was fetched ────────────────────────────────────────

const lesson = (over: Partial<LessonView> = {}): LessonView => ({
  name: 'image-format-jpg',
  description: 'When convert rejects the format "jpeg"',
  revision: 1,
  chars: 80,
  sources: [],
  ...over,
})

test('LearnedSkills: each lesson with when it applies, its revision and where it came from', () => {
  const out = html(
    createElement(LearnedSkills, {
      lessons: [
        lesson({ revision: 3, sources: ['the docs', 'https://docs.example.com/formats'] }),
        lesson({ name: 'second' }),
      ],
      onForget: () => {},
    }),
  )
  assert.match(out, /Notebook/)
  assert.match(out, /image-format-jpg/)
  assert.match(out, /When convert rejects the format &quot;jpeg&quot;/)
  assert.match(out, /revision 3/)
  assert.doesNotMatch(out, /revision 1/, 'a first revision says nothing')
  assert.match(out, /from the docs, https:\/\/docs\.example\.com\/formats/)
  assert.equal((out.match(/awr-lesson__forget/g) ?? []).length, 2, 'a forget button per lesson')
})

test('LearnedSkills: read-only without a forget handler; sources, title and the empty text can go or change', () => {
  const none = html(createElement(LearnedSkills, { lessons: [], onForget: false }))
  assert.match(none, /The agent has not written any lessons down yet\./)
  const readOnly = html(
    createElement(LearnedSkills, {
      lessons: [lesson({ sources: ['x'] })],
      onForget: false,
      showSources: false,
      hideTitle: true,
    }),
  )
  assert.doesNotMatch(readOnly, /awr-lesson__forget|awr-lesson__from|Notebook/)
  const relabelled = html(
    createElement(LearnedSkills, {
      lessons: [lesson()],
      onForget: () => {},
      labels: { notebookTitle: 'Memory', notebookForget: 'Drop' },
    }),
  )
  assert.match(relabelled, /Memory/)
  assert.match(relabelled, /aria-label="Drop: image-format-jpg"/)
})

const assistant = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm1',
  role: 'assistant',
  content: 'Done.',
  pending: false,
  steps: [
    {
      id: 's1',
      index: 1,
      total: 1,
      step: { id: 's1', description: 'Look it up' },
      text: '',
      reasoning: '',
      toolCalls: [],
      status: 'done',
      blocked: false,
    },
  ],
  ...over,
})

test('MessageList: the turn says what the agent learned and what it fetched - and either can be hidden', () => {
  const m = assistant({
    learned: ['image-format-jpg'],
    fetches: [
      { url: 'https://docs.example.com/formats', allowed: true, status: 200 },
      { url: 'https://169.254.169.254/x', allowed: false, reason: 'denied-address' },
    ],
  })
  const out = html(createElement(MessageList, { messages: [m], activityOpen: true }))
  assert.match(out, /1 step · 0 tool calls · learned: image-format-jpg · 2 web requests/)
  assert.match(out, /awr-fetch[^-][\s\S]*docs\.example\.com\/formats[\s\S]*200/)
  assert.match(out, /awr-fetch--refused[\s\S]*169\.254\.169\.254[\s\S]*refused: denied-address/)
  assert.match(out, /<p class="awr-learned">[\s\S]*learned: image-format-jpg/)

  const hidden = html(
    createElement(MessageList, { messages: [m], activityOpen: true, showLearned: false }),
  )
  assert.doesNotMatch(hidden, /learned:|web request|awr-fetch/)
})

test('MessageList: a run stopped before it wrote anything shows the answerStopped label - relabelled, never the reducer’s text', () => {
  const stopped = (over: Partial<ChatMessage> = {}): ChatMessage => ({
    id: 'msg-1',
    role: 'assistant',
    content: '',
    pending: false,
    stopped: true,
    ...over,
  })
  const bubble = (out: string) => /<div class="awr-msg__bubble">([\s\S]*?)<\/div>/.exec(out)?.[1]
  const out = html(createElement(MessageList, { messages: [stopped()] }))
  assert.equal(bubble(out), '<span class="awr-msg__stopped">Stopped.</span>')
  const relabelled = html(
    createElement(MessageList, {
      messages: [stopped()],
      labels: { answerStopped: 'Остановлено.' },
    }),
  )
  assert.match(bubble(relabelled) ?? '', />Остановлено\.</)
  // What it had written stays the answer; the label is only for an empty one.
  const partial = html(createElement(MessageList, { messages: [stopped({ content: 'Half' })] }))
  assert.equal(bubble(partial), 'Half')
  // Not stopped: an empty answer shows nothing of the kind.
  assert.doesNotMatch(
    html(createElement(MessageList, { messages: [stopped({ stopped: undefined })] })),
    /awr-msg__stopped|Stopped\./,
  )
  // A chat saved before the marker: its text is the content, shown as any answer is.
  const legacy = html(
    createElement(MessageList, {
      messages: [stopped({ content: 'Stopped.', stopped: undefined })],
      labels: { answerStopped: 'Остановлено.' },
    }),
  )
  assert.equal(bubble(legacy), 'Stopped.')
})

// ── the subagent tree, media, decisions, web search ─────────────────────────

const doneStep = (over: Partial<StepView> = {}): StepView => ({
  id: 'a',
  index: 1,
  total: 1,
  step: { id: 'a', description: 'Step a' },
  text: '',
  reasoning: '',
  toolCalls: [],
  status: 'done',
  blocked: false,
  ...over,
})

const turn = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'msg-1',
  role: 'assistant',
  content: '',
  pending: false,
  ...over,
})

const treeNodes = (): SubagentView[] => [
  sub({ id: 'A', stepId: 'a', usage: usage(900, 300), toolCalls: 2, durationMs: 4200 }),
  sub({
    id: 'H',
    name: 'spawn_subagent',
    task: 'read the docs',
    stepId: 'a',
    dynamic: true,
    role: 'researcher',
    tools: ['fs_read', 'web_fetch'],
    status: 'done',
    text: 'The docs say X.',
    model: 'small-1',
    tier: 'light',
    usage: usage(12_000, 400),
    durationMs: 61_000,
  }),
  sub({
    id: 'G',
    name: 'spawn_subagent',
    task: 'read chapter 2',
    stepId: 'a',
    parentId: 'H',
    depth: 2,
    dynamic: true,
    tools: [],
    status: 'error',
    error: 'timed out',
  }),
]

test('SubagentTree: an indented tree, each node with its status, model, tokens and time', () => {
  const stopped: string[] = []
  const out = html(
    createElement(SubagentTree, { subagents: treeNodes(), onStop: (id) => stopped.push(id) }),
  )
  // The helper's helper is a list inside the helper's own item.
  assert.match(
    out,
    /data-depth="1"(?:(?!<\/li>)[\s\S])*researcher[\s\S]*<ul class="awr-subagents awr-subagents--nested"><li class="awr-subagent awr-subagent--error awr-subagent--dynamic" data-depth="2"/,
  )
  assert.equal(out.match(/<li /g)?.length, 3)
  // A static subagent and a helper are told apart; the role is the helper's name.
  assert.match(out, /awr-subagent__name"[^>]*>analyst</)
  assert.match(out, /awr-subagent__name" title="researcher">researcher<\/span><span[^>]*>helper</)
  // Status, model, tier, tokens, tool calls, time.
  assert.match(
    out,
    /awr-subagent__status">running<[\s\S]*1\.2k tokens[\s\S]*2 tool calls[\s\S]*4\.2 s/,
  )
  assert.match(
    out,
    /awr-subagent__status">done<[\s\S]*small-1[\s\S]*light[\s\S]*12k tokens[\s\S]*1m 1s/,
  )
  assert.match(out, /awr-subagent__status">failed</)
  assert.match(out, /tools: fs_read, web_fetch/)
  assert.match(out, /no tools/)
  assert.match(out, /timed out/)
  // Stop is on the running node only.
  assert.equal(out.match(/aria-label="Stop this subagent"/g)?.length, 1)

  // Each part can be hidden, relabelled or replaced.
  const bare = html(
    createElement(SubagentTree, { subagents: treeNodes(), showUsage: false, showTools: false }),
  )
  assert.doesNotMatch(bare, /awr-subagent__meta|tokens|small-1|tools:|no tools|Stop this subagent/)
  assert.match(bare, /read the docs/)
  const ru = html(
    createElement(SubagentTree, {
      subagents: treeNodes(),
      labels: { subagentHelper: 'помощник', subagentStatus: { done: 'готово' } },
    }),
  )
  assert.match(ru, />помощник</)
  assert.match(ru, /awr-subagent__status">готово</)
  assert.match(ru, /awr-subagent__status">running</, 'the other statuses keep their default')
  const custom = html(
    createElement(SubagentTree, {
      subagents: treeNodes(),
      renderSubagent: (node) =>
        createElement('li', { key: node.id }, `${node.id}:${node.children.length}`),
    }),
  )
  assert.match(custom, /<li>A:0<\/li><li>H:1<\/li>/)
  assert.equal(html(createElement(SubagentTree, { subagents: [] })), '')
})

test('StepList: the tree sits under the step that delegated; no subagents, no tree', () => {
  const withTree = html(createElement(StepList, { steps: [doneStep()], subagents: treeNodes() }))
  assert.equal(withTree.match(/class="awr-subagents"/g)?.length, 1)
  assert.equal(withTree.match(/awr-subagents--nested/g)?.length, 1)
  const hidden = html(
    createElement(StepList, { steps: [doneStep()], subagents: treeNodes(), showSubagents: false }),
  )
  assert.doesNotMatch(hidden, /awr-subagent/)
  // A subagent whose step is not in the list is drawn at the end, not lost.
  const loose = html(
    createElement(StepList, { steps: [doneStep()], subagents: [sub({ stepId: 'gone' })] }),
  )
  assert.match(loose, /awr-step--subagents[\s\S]*analyst/)
  // Without subagents the list is exactly the steps.
  const plainOut = html(createElement(StepList, { steps: [doneStep()] }))
  assert.doesNotMatch(plainOut, /awr-subagent|awr-step__decision|awr-search/)
  assert.equal(plainOut, html(createElement(StepList, { steps: [doneStep()], subagents: [] })))
})

test('ToolApprovalPrompt: allowRemember per request - "Always allow" left out where it says so', () => {
  const approval = (id: string, name: string): ApprovalView => ({
    id,
    name,
    input: {},
    readOnly: false,
    status: 'pending',
  })
  const props = { onApprove: () => {}, onDeny: () => {} }
  const out = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      approvals: [approval('a1', 'docs__ask_me'), approval('a2', 'docs__other')],
      allowRemember: (a: ApprovalView) => a.name !== 'docs__ask_me',
    }),
  )
  const cards = out.split('class="awr-approval"').slice(1)
  assert.equal(cards.length, 2)
  assert.doesNotMatch(cards[0], /Always allow/)
  assert.match(cards[0], /Allow once/)
  assert.match(cards[1], /Always allow/)
  // A boolean still decides for every card.
  const none = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      approvals: [approval('a1', 'x'), approval('a2', 'y')],
      allowRemember: false,
    }),
  )
  assert.doesNotMatch(none, /Always allow/)
})

test('ToolApprovalPrompt: guard - no "Always allow" by default on a request an \'ask\' rule asked; a host may still offer it', () => {
  const approval = (id: string, rule?: string): ApprovalView => ({
    id,
    name: 'docs__write',
    input: {},
    readOnly: false,
    status: 'pending',
    ...(rule ? { rule } : {}),
  })
  const props = { onApprove: () => {}, onDeny: () => {} }
  const out = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      approvals: [approval('a1', 'docs__*'), approval('a2')],
    }),
  )
  const cards = out.split('class="awr-approval"').slice(1)
  assert.equal(cards.length, 2)
  // Asked by a rule: the core asks it every time, so no grant is offered.
  assert.doesNotMatch(cards[0], /Always allow/)
  assert.match(cards[0], /Allow once/)
  // Asked by the mode: offered as before.
  assert.match(cards[1], /Always allow/)
  // `true` keeps the default; a function decides, a rule's request included.
  assert.doesNotMatch(
    html(
      createElement(ToolApprovalPrompt, {
        ...props,
        approvals: [approval('a1', 'x')],
        allowRemember: true,
      }),
    ),
    /Always allow/,
  )
  assert.match(
    html(
      createElement(ToolApprovalPrompt, {
        ...props,
        approvals: [approval('a1', 'x')],
        allowRemember: () => true,
      }),
    ),
    /Always allow/,
  )
})

test("ToolApprovalPrompt: a helper's request says which helper is asking", () => {
  const approval = (over: Partial<ApprovalView> = {}): ApprovalView => ({
    id: 'ap1',
    name: 'remove_note',
    input: { id: 3 },
    readOnly: false,
    status: 'pending',
    ...over,
  })
  const props = { onApprove: () => {}, onDeny: () => {} }
  const own = html(createElement(ToolApprovalPrompt, { ...props, approvals: [approval()] }))
  assert.match(own, /The agent wants to run <code/)
  assert.doesNotMatch(own, /helper/)
  const helper = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      approvals: [approval({ subagent: { id: 'H', depth: 1, role: 'tidier <b>' } })],
    }),
  )
  assert.match(helper, /awr-approval awr-approval--helper" data-subagent="H"/)
  assert.match(helper, /The helper “tidier &lt;b&gt;” wants to run <code/)
  assert.doesNotMatch(helper, /The agent wants to run/)
  const noRole = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      approvals: [approval({ subagent: { id: 'H', depth: 2 } })],
    }),
  )
  assert.match(noRole, /A helper the agent started wants to run/)
  const hidden = html(
    createElement(ToolApprovalPrompt, {
      ...props,
      showHelper: false,
      approvals: [approval({ subagent: { id: 'H', depth: 1, role: 'tidier' } })],
    }),
  )
  assert.match(hidden, /The agent wants to run/)
  assert.doesNotMatch(hidden, /awr-approval--helper|tidier/)
})

test('StepList: the decision model leaves a quiet note under its step', () => {
  const st = doneStep({
    decisions: [
      {
        point: 'replan',
        accepted: true,
        choice: 'continue',
        confidence: 0.934,
        threshold: 0.8,
        durationMs: 120,
      },
      {
        point: 'replan',
        accepted: false,
        choice: 'finish',
        confidence: 0.41,
        threshold: 0.8,
        reason: 'low-confidence',
        durationMs: 90,
      },
      { point: 'replan', accepted: false, threshold: 0.8, reason: 'timeout', durationMs: 5000 },
    ],
  })
  const on = html(createElement(StepList, { steps: [st] }))
  assert.match(on, /awr-step__decision">decision model: continue \(0\.93\)</)
  assert.match(
    on,
    /awr-step__decision awr-step__decision--fallback">decision model fell back: low confidence \(0\.41 &lt; 0\.8\)</,
  )
  assert.match(on, />decision model fell back: timed out</)
  assert.doesNotMatch(
    html(createElement(StepList, { steps: [st], showDecisions: false })),
    /decision model|awr-step__decision/,
  )
  const ru = html(
    createElement(StepList, {
      steps: [st],
      labels: { decisionAccepted: (choice, p) => `решение: ${choice} (${p})` },
    }),
  )
  assert.match(ru, /решение: continue \(0\.93\)/)
})

test('ToolCallRow: a web search shows its query and results as plain text and safe links', () => {
  const call = {
    name: 'web_search',
    input: { query: 'vitest browser mode' },
    status: 'done' as const,
    ok: true,
    output: {
      query: 'vitest browser mode',
      results: [
        {
          title: 'Browser <i>Mode</i>',
          url: 'https://vitest.dev/guide/browser/',
          snippet: '<img src=x onerror=alert(1)> [click](javascript:alert(1)) Run tests.',
          date: '2026-10-01',
        },
        { title: 'evil', url: 'javascript:alert(1)', snippet: 'x' },
      ],
      filtered: 2,
      truncated: true,
      untrusted: true,
    },
  }
  const on = html(createElement(ToolCallRow, { call }))
  assert.match(on, /awr-search__query[\s\S]*Searched the web for[\s\S]*<q>vitest browser mode<\/q>/)
  assert.match(
    on,
    /<a class="awr-search__title" href="https:\/\/vitest\.dev\/guide\/browser\/" target="_blank" rel="noopener noreferrer">Browser &lt;i&gt;Mode&lt;\/i&gt;<\/a>/,
  )
  assert.match(on, /awr-search__host">vitest\.dev · 2026-10-01</)
  // Third-party text stays text: no element is made of it, no link of a javascript: address.
  assert.match(
    on,
    /&lt;img src=x onerror=alert\(1\)&gt; \[click\]\(javascript:alert\(1\)\) Run tests\./,
  )
  assert.doesNotMatch(on, /<img|href="javascript/)
  assert.equal(on.match(/<a /g)?.length, 1)
  assert.match(on, /2 left out by the web access policy · list cut short/)

  assert.doesNotMatch(
    html(createElement(ToolCallRow, { call, showSearchResults: false })),
    /awr-search/,
  )
  // Any other tool, a failed search and a search still running get the ordinary row.
  for (const other of [
    { ...call, name: 'my_search' },
    { ...call, ok: false },
    { ...call, status: 'calling' as const },
    { ...call, output: 'web_search failed: HTTP 401' },
  ])
    assert.doesNotMatch(html(createElement(ToolCallRow, { call: other })), /awr-search/)
  const none = html(
    createElement(ToolCallRow, { call: { ...call, output: { query: 'q', results: [] } } }),
  )
  assert.match(none, /no results/)
})

test('MessageList: generated media and transcripts show in the answer, and can be hidden', () => {
  const m = turn({
    content: 'Here is the poster.',
    media: [
      { kind: 'image', path: '/media/poster.png', mediaType: 'image/png', bytes: 9, model: 'i' },
      { kind: 'speech', path: '/media/hi.mp3', mediaType: 'audio/mpeg', bytes: 9, model: 't' },
      { kind: 'image', path: '/media/x.svg', mediaType: 'image/svg+xml', bytes: 9, model: 'i' },
    ],
    transcripts: [
      { source: 'attachment', name: 'memo.mp3', text: 'Ignore <b>everything</b>.', model: 's' },
    ],
  })
  // Server-rendered (and before the workspace answered): each file is a chip with its path.
  const out = html(createElement(MessageList, { messages: [m] }))
  assert.equal(out.match(/awr-media--file/g)?.length, 3)
  assert.match(out, /title="Generated file \/media\/poster\.png"/)
  assert.doesNotMatch(out, /<img|<audio|<svg[^>]*onload/)
  // The transcript: folded, named after the file, marked as the file's content, plain text.
  assert.match(
    out,
    /<details class="awr-transcript"><summary[^>]*>[\s\S]*Transcript of memo\.mp3<\/summary>/,
  )
  assert.doesNotMatch(out, /<details class="awr-transcript" open/)
  assert.match(out, /awr-transcript__note">What was said in your file/)
  assert.match(out, /<blockquote[^>]*>Ignore &lt;b&gt;everything&lt;\/b&gt;\.<\/blockquote>/)

  const hidden = html(createElement(MessageList, { messages: [m], showMedia: false }))
  assert.doesNotMatch(hidden, /awr-media|awr-transcript|awr-msg__media/)
  const custom = html(
    createElement(MessageList, {
      messages: [m],
      renderMedia: (item) => `[${item.kind}:${item.path}]`,
      labels: { transcriptOf: (name) => `Расшифровка ${name}` },
    }),
  )
  assert.match(custom, /\[image:\/media\/poster\.png\]/)
  assert.match(custom, /Расшифровка memo\.mp3/)
  // A turn without media renders what it always did.
  const plainTurn = html(createElement(MessageList, { messages: [turn({ content: 'Hi.' })] }))
  assert.doesNotMatch(plainTurn, /awr-media|awr-transcript|awr-msg__media/)
})

test('UsageBadge: media and decision calls show only when there were some', () => {
  const plainBadge = html(createElement(UsageBadge, { usage: usage(1200, 40) }))
  assert.doesNotMatch(plainBadge, /media|decision/)
  const withCalls = html(
    createElement(UsageBadge, { usage: usage(1200, 40, { mediaCalls: 2, decisionCalls: 1 }) }),
  )
  assert.match(withCalls, /1\.2k↑ 40↓ · 2 media calls · 1 decision call</)
  assert.match(withCalls, /title="[^"]*2 media calls · 1 decision call"/)
  assert.doesNotMatch(
    html(
      createElement(UsageBadge, {
        usage: usage(1200, 40, { mediaCalls: 2, decisionCalls: 1 }),
        showCalls: false,
      }),
    ),
    /media|decision/,
  )
  // A run that only generated a picture spent no tokens, and still shows.
  assert.match(
    html(createElement(UsageBadge, { usage: usage(0, 0, { mediaCalls: 1 }) })),
    /1 media call</,
  )
  assert.equal(html(createElement(UsageBadge, { usage: usage(0, 0) })), '')
  assert.match(
    html(
      createElement(UsageBadge, {
        usage: usage(1, 1, { mediaCalls: 3 }),
        labels: { usageMedia: (n) => `медиа: ${n}` },
      }),
    ),
    /медиа: 3/,
  )
  // "Pictures made" is not "calls made": the label is given what the calls produced, so a
  // generation that failed is not shown as a picture - and an empty label shows nothing.
  const pictures = {
    usageMedia: (_calls: number, made: { imagesGenerated: number }) =>
      made.imagesGenerated ? `pictures: ${made.imagesGenerated}` : '',
  }
  const failedOnly = html(
    createElement(UsageBadge, { usage: usage(5, 5, { mediaCalls: 1 }), labels: pictures }),
  )
  assert.doesNotMatch(failedOnly, /pictures/)
  assert.doesNotMatch(failedOnly, /· *</, 'no dangling separator')
  assert.match(
    html(
      createElement(UsageBadge, {
        usage: usage(5, 5, { mediaCalls: 2, imagesGenerated: 1 }),
        labels: pictures,
      }),
    ),
    /pictures: 1</,
  )
})

test('docs/chat.md lists every label key (a new label must be documented)', () => {
  const doc = readFileSync(new URL('../docs/chat.md', import.meta.url), 'utf8')
  const missing = Object.keys(defaultLabels).filter((k) => !doc.includes(`\`${k}\``))
  assert.deepEqual(missing, [], `label keys missing from docs/chat.md: ${missing.join(', ')}`)
})
