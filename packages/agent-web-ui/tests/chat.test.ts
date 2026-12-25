import assert from 'node:assert/strict'
import { test } from 'node:test'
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
  byRecency,
  chatTitle,
  commandExampleTitle,
  commandNeedsText,
  commandNeedsTextNotice,
  attachmentFileName,
  commandWithExample,
  commandPickAction,
  commandSubmitIntent,
  createInitialAgentState,
  defaultLabels,
  filterCommands,
  formatElapsed,
  imageSizeOf,
  menuKeyTarget,
  menuSections,
  mergeLabels,
  messageOverLimit,
  newChatId,
  noticesOf,
  notReadyIntent,
  notReadyReason,
  parseSlash,
  steerIntent,
  waitingSendStep,
  withAttachments,
  type AgentAction,
  type AgentUiState,
  type ChatMessage,
  type ComposerAttachment,
  type SlashCommand,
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

test('a command that needs text: picked, it is put in the box; an empty Enter says so, never runs', () => {
  const plain: SlashCommand = { name: 'compact', description: 'Summarise' }
  const optional: SlashCommand = { name: 'think', description: 'Think', args: 'optional' }
  const required: SlashCommand = {
    name: 'orchestrate',
    description: 'Graph of agents',
    kind: 'action',
    args: 'required',
    argsHint: 'Describe the task for the graph of agents.',
  }
  const prefix: SlashCommand = { name: 'chess-coach', description: 'Chess', kind: 'prefix' }
  // Which commands take text.
  assert.equal(commandNeedsText(plain), false)
  assert.equal(commandNeedsText(optional), false)
  assert.equal(commandNeedsText(required), true)
  assert.equal(commandNeedsText(prefix), true)
  // Picked from the "/" menu: an action that needs text is NOT run with nothing - it goes in the box.
  assert.equal(commandPickAction(plain), 'run')
  assert.equal(commandPickAction(optional), 'run')
  assert.equal(commandPickAction(required), 'prefill')
  assert.equal(commandPickAction(prefix), 'prefill')
  // Enter.
  const enter = (command: SlashCommand | undefined, args: string, hasAttachments = false) =>
    commandSubmitIntent({ command, args, hasAttachments })
  assert.equal(enter(plain, ''), 'run')
  assert.equal(enter(optional, ''), 'run')
  assert.equal(enter(optional, 'high'), 'run')
  assert.equal(enter(required, ''), 'needs-text')
  // An attachment is not the text an action needs: it still says what to type.
  assert.equal(enter(required, '', true), 'needs-text')
  assert.equal(enter(required, 'plan a trip'), 'run')
  // Text the command cannot take is never dropped in silence: the box stays, the notice says what.
  const level: SlashCommand = { ...required, accepts: (args) => args === 'high' }
  assert.equal(enter(level, 'high'), 'run')
  assert.equal(enter(level, 'banana'), 'needs-text')
  assert.equal(enter(prefix, ''), 'needs-text')
  assert.equal(enter(prefix, '', true), 'send')
  assert.equal(enter(prefix, 'e4 or d4?'), 'send')
  assert.equal(enter(undefined, 'x'), 'unknown')
  // The words: the label, then the host's hint (else the description).
  assert.equal(
    commandNeedsTextNotice(required, defaultLabels),
    'Type your text after /orchestrate, then press Enter. Describe the task for the graph of agents.',
  )
  assert.equal(
    commandNeedsTextNotice(prefix, defaultLabels),
    'Type your text after /chess-coach, then press Enter. Chess',
  )
  assert.equal(
    commandNeedsTextNotice({ name: 'x', description: '  ' }, defaultLabels),
    'Type your text after /x, then press Enter.',
  )
  // Translated: the label is the language's, the hint is the host's own words.
  const ru = mergeLabels(defaultLabels, {
    commandNeedsText: (n: string) => `Напишите текст после /${n}.`,
  })
  assert.equal(
    commandNeedsTextNotice(required, ru),
    'Напишите текст после /orchestrate. Describe the task for the graph of agents.',
  )
})

test("a command's examples: named by the first line, put in the box whole, lines kept", () => {
  const example = 'Compare three languages:\n1. Collect the top ones\n2. Score them in parallel'
  assert.equal(commandExampleTitle(example), 'Compare three languages')
  assert.equal(commandExampleTitle('  One line only.  '), 'One line only.')
  assert.equal(commandExampleTitle('Сравни три языка：\r\n1. …'), 'Сравни три языка')
  const long = 'x'.repeat(200)
  assert.equal(commandExampleTitle(long).length, 80)
  assert.ok(commandExampleTitle(long).endsWith('…'))
  assert.equal(
    commandWithExample({ name: 'orchestrate' }, `\n${example}\n`),
    `/orchestrate ${example}`,
  )
  // What the box then holds is the command with its text: Enter runs it.
  assert.deepEqual(parseSlash(commandWithExample({ name: 'orchestrate' }, example)), {
    name: 'orchestrate',
    args: example,
  })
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

test('chatTitle leaves no control character in a title', () => {
  // The escape codes of pasted terminal output, the stray bytes of a PDF's text.
  const pasted = '\u001b[31mERROR\u001b[0m\u0002 in\u0008 the\u0000 build\u007f'
  assert.equal(chatTitle([msg('1', 'user', pasted)]), '[31mERROR[0m in the build')
  assert.equal(chatTitle([msg('1', 'user', '\u0002\u0003')]), 'New chat')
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

test('newChatId is a lower-case UUID - from randomUUID, or getRandomValues where there is none', () => {
  const ids = new Set<string>()
  for (let i = 0; i < 500; i++) {
    const id = newChatId()
    assert.match(id, UUID)
    ids.add(id)
  }
  assert.equal(ids.size, 500)
  // A page that is not a secure context has getRandomValues but no randomUUID: the same shape,
  // still from the platform's random source (never Math.random).
  const real = globalThis.crypto
  const getRandomValues = real.getRandomValues.bind(real)
  let drawn = 0
  const insecure = {
    getRandomValues: <T extends ArrayBufferView | null>(a: T): T => {
      drawn += 1
      return getRandomValues(a as never) as T
    },
  }
  const random = Math.random
  Object.defineProperty(globalThis, 'crypto', { value: insecure, configurable: true })
  Math.random = () => {
    throw new Error('Math.random used')
  }
  try {
    const seen = new Set<string>()
    for (let i = 0; i < 500; i++) {
      const id = newChatId()
      assert.match(id, UUID)
      seen.add(id)
    }
    assert.equal(seen.size, 500)
    assert.equal(drawn, 500)
    // Every bit but the version and the variant comes from the source: all zeros and all ones.
    for (const fill of [0x00, 0xff]) {
      insecure.getRandomValues = <T extends ArrayBufferView | null>(a: T): T => {
        ;(a as unknown as Uint8Array).fill(fill)
        return a
      }
      assert.equal(
        newChatId(),
        fill ? 'ffffffff-ffff-4fff-bfff-ffffffffffff' : '00000000-0000-4000-8000-000000000000',
      )
    }
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: real, configurable: true })
    Math.random = random
  }
  // A platform whose randomUUID answered in capitals still gives a lower-case id.
  const upper = { randomUUID: () => '3F2C1B0A-9E8D-4C7B-A6F5-E4D3C2B1A098', getRandomValues }
  Object.defineProperty(globalThis, 'crypto', { value: upper, configurable: true })
  try {
    assert.equal(newChatId(), '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098')
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: real, configurable: true })
  }
})

test("the chats list is ordered by the records' own times, never by their ids", async () => {
  // Ids of both shapes, in an order where id order and time order disagree.
  const store = new ChatHistoryStore({ memory: true })
  const rec = (id: string, createdAt: number, updatedAt: number) => ({
    id,
    title: id,
    createdAt,
    updatedAt,
    messages: [msg('m1', 'user', id)],
  })
  await store.put(rec('chat-mgx3k2a1-0a1b2c3d4e5f', 1, 50)) // old shape, updated last
  await store.put(rec('00000000-0000-4000-8000-000000000000', 10, 30)) // same update, older
  await store.put(rec('ffffffff-ffff-4fff-bfff-ffffffffffff', 30, 30)) // same update, newer
  await store.put(rec('chat-lz9q0b2-k3f9x', 5, 40))
  await store.put(rec('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', 20, 20))
  assert.deepEqual(
    (await store.list()).map((c) => c.id),
    [
      'chat-mgx3k2a1-0a1b2c3d4e5f',
      'chat-lz9q0b2-k3f9x',
      'ffffffff-ffff-4fff-bfff-ffffffffffff',
      '00000000-0000-4000-8000-000000000000',
      'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
    ],
  )
  // Every time equal: the id, only so that every tab shows the same order.
  const x = { id: 'b', createdAt: 1, updatedAt: 1 }
  const y = { id: 'a', createdAt: 1, updatedAt: 1 }
  assert.equal([x, y].sort(byRecency)[0].id, 'a')
  assert.equal([y, x].sort(byRecency)[0].id, 'a')
  assert.equal(byRecency(x, x), 0)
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

// ── a send before the agent is ready ─────────────────────────────────────────

test('notReadyIntent: ready sends, starting waits, everything else refuses out loud', () => {
  const statuses = ['idle', 'initializing', 'ready', 'error'] as const
  // [status, ready, disabled, hasContent] → intent: every combination the composer can meet.
  const table: [(typeof statuses)[number], boolean, boolean, boolean, string][] = [
    ['ready', true, false, true, 'send'],
    ['ready', true, false, false, 'ignore'],
    ['ready', true, true, true, 'refuse'],
    ['initializing', false, false, true, 'wait'],
    ['initializing', false, false, false, 'ignore'],
    ['initializing', false, true, true, 'refuse'],
    ['idle', false, false, true, 'refuse'],
    ['idle', false, false, false, 'ignore'],
    ['idle', false, true, true, 'refuse'],
    ['error', false, false, true, 'refuse'],
    ['error', false, false, false, 'ignore'],
    ['error', false, true, true, 'refuse'],
    // Another tab's run holds the conversation: not ready, not starting (steering is before this).
    ['ready', false, false, true, 'refuse'],
  ]
  for (const [status, ready, disabled, hasContent, want] of table)
    assert.equal(
      notReadyIntent({ status, ready, disabled, hasContent }),
      want,
      `${status} ready=${ready} disabled=${disabled} content=${hasContent}`,
    )
})

test('notReadyReason: what the refusal says', () => {
  assert.equal(notReadyReason({ status: 'error', disabled: false }), 'failed')
  assert.equal(notReadyReason({ status: 'idle', disabled: false }), 'unavailable')
  assert.equal(notReadyReason({ status: 'ready', disabled: false }), 'unavailable')
  // Turned off wins over everything (even a failed start).
  assert.equal(notReadyReason({ status: 'error', disabled: true }), 'disabled')
  assert.equal(notReadyReason({ status: 'initializing', disabled: true }), 'disabled')
})

test('waitingSendStep: a remembered send goes when ready, ends when it never can', () => {
  const table: [Parameters<typeof waitingSendStep>[0], string][] = [
    [{ status: 'initializing', ready: false, disabled: false }, 'wait'],
    [{ status: 'running', ready: false, disabled: false }, 'wait'],
    [{ status: 'ready', ready: true, disabled: false }, 'send'],
    [{ status: 'error', ready: false, disabled: false }, 'failed'],
    [{ status: 'idle', ready: false, disabled: false }, 'stop'],
    [{ status: 'ready', ready: true, disabled: true }, 'stop'],
    [{ status: 'initializing', ready: false, disabled: true }, 'stop'],
  ]
  for (const [input, want] of table)
    assert.equal(waitingSendStep(input), want, JSON.stringify(input))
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

test("an attachment's file name keeps letters of any script and its extension", () => {
  assert.equal(attachmentFileName('отчёт за декабрь.csv'), 'отчёт_за_декабрь.csv')
  assert.equal(attachmentFileName('契約 書.pdf'), '契約_書.pdf')
  assert.equal(attachmentFileName('a/b\\c?.txt'), 'a_b_c_.txt')
  const long = attachmentFileName(`${'ж'.repeat(200)}.xlsx`)
  assert.equal([...long].length, 80)
  assert.ok(long.endsWith('ж.xlsx'))
  assert.equal(attachmentFileName(''), 'file')
})
