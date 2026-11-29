import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import sharp from 'sharp'
import {
  applyFitReference,
  describeFitReference,
  FIT_JPEG_QUALITIES,
  loadSharp,
  parseFitReferenceMode,
  sharpFitReference,
  type SharpFactory,
  type SharpLoad,
} from '../src/cli/fit-reference.ts'
import { parseMedia } from '../src/cli/config.ts'
import {
  acceptReference,
  imageDimensions,
  MEDIA_MAX_REFERENCE_SOURCE_PIXELS,
  sniffMediaType,
  type IReferencePicture,
} from '../src/media-shared.ts'
import type { IMediaConfig } from '../src/media.ts'

// The REPL's `media.fitReference` on sharp (src/cli/fit-reference.ts): an optional peer, loaded
// only with an image model and only if it resolves. sharp is a dev dependency here, so the fitter
// runs on the real codec; what it makes is checked by the agent's own guards.

const signal = () => new AbortController().signal
const pictureOf = async (bytes: Uint8Array, path = '/run/me'): Promise<IReferencePicture> => {
  const mediaType = sniffMediaType(bytes)!
  const size = imageDimensions(bytes)!
  return { bytes, mediaType, width: size.width, height: size.height, path }
}
const noise = (width: number, height: number, channels: 3 | 4) => {
  const raw = Buffer.alloc(width * height * channels)
  // A fixed sequence, not Math.random: the same bytes on every run.
  let x = 0x2545f491
  for (let i = 0; i < raw.length; i++) {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    raw[i] = x & 0xff
  }
  return sharp(raw, { raw: { width, height, channels } })
}

describe('AGENT_MEDIA_FIT_REFERENCE', () => {
  test('auto by default; on / off and their spellings; anything else refused', () => {
    assert.equal(parseFitReferenceMode(undefined), 'auto')
    assert.equal(parseFitReferenceMode(' '), 'auto')
    assert.equal(parseFitReferenceMode('AUTO'), 'auto')
    for (const v of ['on', 'true', '1', 'yes', 'sharp'])
      assert.equal(parseFitReferenceMode(v), 'on')
    for (const v of ['off', 'false', '0', 'no']) assert.equal(parseFitReferenceMode(v), 'off')
    assert.throws(() => parseFitReferenceMode('maybe'), /auto \| on \| off/)
  })
  test('only with an image model: without one it is an error, not a silent no-op', () => {
    assert.throws(
      () => parseMedia({ AGENT_MEDIA_FIT_REFERENCE: 'on' }),
      /AGENT_MEDIA_FIT_REFERENCE set but no media model is/,
    )
    assert.throws(
      () => parseMedia({ AGENT_SPEECH_MODEL: 'tts', AGENT_MEDIA_FIT_REFERENCE: 'off' }),
      /AGENT_MEDIA_FIT_REFERENCE set but AGENT_IMAGE_MODEL is not/,
    )
    assert.throws(
      () => parseMedia({ AGENT_IMAGE_MODEL: 'img', AGENT_MEDIA_FIT_REFERENCE: 'maybe' }),
      /auto \| on \| off/,
    )
    assert.ok(parseMedia({ AGENT_IMAGE_MODEL: 'img', AGENT_MEDIA_FIT_REFERENCE: 'off' }))
    // The parse never sets the hook itself: the REPL does, once sharp is loaded.
    assert.equal(parseMedia({ AGENT_IMAGE_MODEL: 'img' })?.fitReference, undefined)
  })
})

describe('loading sharp', () => {
  test('installed: the real module', async () => {
    const loaded = await loadSharp()
    assert.equal(loaded.ok, true)
  })
  test('not installed is told apart from installed but broken', async () => {
    const missing = Object.assign(new Error("Cannot find package 'sharp' imported from /x"), {
      code: 'ERR_MODULE_NOT_FOUND',
    })
    assert.deepEqual(await loadSharp(() => Promise.reject(missing)), {
      ok: false,
      reason: 'missing',
      message: 'sharp is not installed',
    })
    // A dependency of sharp missing is NOT "sharp is not installed".
    const inner = Object.assign(new Error("Cannot find package '@img/sharp-libvips-x' imported"), {
      code: 'ERR_MODULE_NOT_FOUND',
    })
    const broken = await loadSharp(() => Promise.reject(inner))
    assert.equal(broken.ok, false)
    assert.equal(broken.ok === false && broken.reason, 'broken')
    const native = await loadSharp(() =>
      Promise.reject(
        new Error('Could not load the "sharp" module using the linux-x64 runtime\nmore'),
      ),
    )
    assert.deepEqual(native, {
      ok: false,
      reason: 'broken',
      message: 'Could not load the "sharp" module using the linux-x64 runtime',
    })
    const odd = await loadSharp(() => Promise.resolve({ default: 42 }))
    assert.equal(odd.ok, false)
  })
})

describe('applyFitReference: when the REPL sets the hook', () => {
  const ok: () => Promise<SharpLoad> = async () => ({
    ok: true,
    sharp: sharp as unknown as SharpFactory,
  })
  const missing: () => Promise<SharpLoad> = async () => ({
    ok: false,
    reason: 'missing',
    message: 'sharp is not installed',
  })
  const broken: () => Promise<SharpLoad> = async () => ({
    ok: false,
    reason: 'broken',
    message: 'wrong platform',
  })
  const media = (): IMediaConfig => ({ imageModel: { model: 'img' }, dir: './m' })

  test('an image model and sharp: set; the start line says so', async () => {
    const m = media()
    assert.deepEqual(await applyFitReference(m, 'auto', ok), { status: 'sharp' })
    assert.equal(typeof m.fitReference, 'function')
    assert.match(describeFitReference('sharp')!, /smaller copy \(sharp\)/)
  })
  test('no image model: nothing loaded, nothing set, no line', async () => {
    let loads = 0
    const m: IMediaConfig = { speechModel: { model: 'tts' }, dir: './m' }
    const out = await applyFitReference(m, 'on', async () => (loads++, ok()))
    assert.deepEqual(out, { status: 'no-image-model' })
    assert.equal(loads, 0)
    assert.equal(m.fitReference, undefined)
    assert.equal(
      await applyFitReference(undefined, 'auto', ok).then((r) => r.status),
      'no-image-model',
    )
    assert.equal(describeFitReference('no-image-model'), undefined)
  })
  test('off: sharp is never even imported', async () => {
    let loads = 0
    const m = media()
    assert.deepEqual(await applyFitReference(m, 'off', async () => (loads++, ok())), {
      status: 'off',
    })
    assert.equal(loads, 0)
    assert.equal(m.fitReference, undefined)
  })
  test('auto without sharp: the REPL starts, such a picture is refused, the line says how to fix it', async () => {
    const m = media()
    assert.deepEqual(await applyFitReference(m, 'auto', missing), {
      status: 'missing',
      message: 'sharp is not installed',
    })
    assert.equal(m.fitReference, undefined)
    assert.match(describeFitReference('missing')!, /refused - npm install sharp/)
    const b = media()
    assert.equal((await applyFitReference(b, 'auto', broken)).status, 'broken')
    assert.equal(b.fitReference, undefined)
    assert.match(describeFitReference('broken', 'wrong platform')!, /does not load: wrong platform/)
  })
  test('on without a working sharp: the REPL does not start', async () => {
    await assert.rejects(applyFitReference(media(), 'on', missing), /npm install sharp/)
    await assert.rejects(applyFitReference(media(), 'on', broken), /does not load: wrong platform/)
  })
  test("a host's own fitReference is kept", async () => {
    const own = async () => undefined
    const m = { ...media(), fitReference: own }
    await applyFitReference(m, 'auto', ok)
    assert.equal(m.fitReference, own)
  })
})

describe('sharpFitReference on the real codec', () => {
  const fit = sharpFitReference(sharp as unknown as SharpFactory)
  const bounds = { maxSide: 4096, maxBytes: 8 * 1024 * 1024 }

  test('a 6000 x 4000 photo: a JPEG within 4096 px and the bytes, that passes the agent’s guards', async () => {
    const photo = await noise(600, 400, 3)
      .resize(6000, 4000, { kernel: 'nearest' })
      .jpeg({ quality: 90 })
      .toBuffer()
    const out = await fit(await pictureOf(photo), bounds, { signal: signal() })
    assert.ok(out)
    acceptReference(out.bytes, 'the copy') // throws when it is not a PNG / JPEG / WebP by its bytes
    assert.equal(sniffMediaType(out.bytes), 'image/jpeg')
    assert.deepEqual(imageDimensions(out.bytes), { width: 4096, height: 2731 })
    assert.ok(out.bytes.byteLength <= bounds.maxBytes)
  })

  test('a PNG stays a PNG (with its transparency) when its smaller copy fits', async () => {
    const shot = await sharp({
      create: {
        width: 5000,
        height: 3000,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer()
    const out = await fit(await pictureOf(shot), bounds, { signal: signal() })
    assert.ok(out)
    assert.equal(sniffMediaType(out.bytes), 'image/png')
    assert.deepEqual(imageDimensions(out.bytes), { width: 4096, height: 2458 })
    const meta = await sharp(out.bytes).metadata()
    assert.equal(meta.hasAlpha, true)
  })

  test('a PNG whose copy does not fit becomes a JPEG on white (not black)', async () => {
    const png = await noise(1500, 1500, 4).png().toBuffer()
    const maxBytes = 4 * 1024 * 1024
    assert.ok(png.byteLength > maxBytes, 'the PNG itself is over')
    const out = await fit(await pictureOf(png), { maxSide: 4096, maxBytes }, { signal: signal() })
    assert.ok(out)
    assert.equal(sniffMediaType(out.bytes), 'image/jpeg')
    assert.ok(out.bytes.byteLength <= maxBytes)
    // Its transparent part flattened: white, not black. Left half transparent (black under alpha
    // 0), right half opaque noise: the PNG (~280 KB) is over 100 KB, the JPEG (~60 KB) is not.
    const w = 400
    const half = Buffer.alloc(w * w * 4)
    const opaque = await noise(w / 2, w, 4)
      .raw()
      .toBuffer()
    for (let y = 0; y < w; y++) {
      opaque.copy(half, (y * w + w / 2) * 4, y * (w / 2) * 4, (y + 1) * (w / 2) * 4)
      for (let c = w / 2; c < w; c++) half[(y * w + c) * 4 + 3] = 255
    }
    const halfPng = await sharp(half, { raw: { width: w, height: w, channels: 4 } })
      .png()
      .toBuffer()
    assert.ok(halfPng.byteLength > 100_000, `the PNG is over: ${halfPng.byteLength}`)
    const flat = await fit(
      await pictureOf(halfPng),
      { maxSide: 4096, maxBytes: 100_000 },
      { signal: signal() },
    )
    assert.ok(flat)
    assert.equal(sniffMediaType(flat.bytes), 'image/jpeg')
    const { data } = await sharp(flat.bytes).raw().toBuffer({ resolveWithObject: true })
    assert.ok(
      data[0] > 240 && data[1] > 240 && data[2] > 240,
      `white, got ${data[0]},${data[1]},${data[2]}`,
    )
  })

  test("a phone's portrait photo goes upright (EXIF orientation applied)", async () => {
    // Stored 400 x 200 with orientation 6: shown 200 x 400.
    const stored = await noise(400, 200, 3).jpeg().withMetadata({ orientation: 6 }).toBuffer()
    const out = await fit(await pictureOf(stored), bounds, { signal: signal() })
    assert.ok(out)
    assert.deepEqual(imageDimensions(out.bytes), { width: 200, height: 400 })
  })

  test('nothing small enough: undefined - the agent refuses the picture', async () => {
    const photo = await noise(800, 800, 3).jpeg({ quality: 95 }).toBuffer()
    const out = await fit(
      await pictureOf(photo),
      { maxSide: 4096, maxBytes: 1000 },
      { signal: signal() },
    )
    assert.equal(out, undefined)
  })

  test('a stopped run stops it between attempts', async () => {
    const photo = await noise(200, 200, 3).jpeg().toBuffer()
    const stop = new AbortController()
    stop.abort(new Error('stopped'))
    await assert.rejects(fit(await pictureOf(photo), bounds, { signal: stop.signal }), /stopped/)
  })
})

describe('sharpFitReference: what it asks of sharp', () => {
  // A recording stand-in: the calls and their options, the answer a buffer of the given sizes.
  const recorder = (sizes: number[]) => {
    const calls: { input: Record<string, unknown>; steps: string[] }[] = []
    let n = 0
    const factory: SharpFactory = (_bytes, input) => {
      const call = { input: input as Record<string, unknown>, steps: [] as string[] }
      calls.push(call)
      const p = {
        rotate: () => (call.steps.push('rotate'), p),
        resize: (w: number, h: number, o: object) => (
          call.steps.push(`resize ${w}x${h} ${JSON.stringify(o)}`),
          p
        ),
        flatten: (o: { background: string }) => (call.steps.push(`flatten ${o.background}`), p),
        png: () => (call.steps.push('png'), p),
        jpeg: (o: { quality: number }) => (call.steps.push(`jpeg ${o.quality}`), p),
        toBuffer: async () => new Uint8Array(sizes[n++] ?? 1),
      }
      return p
    }
    return { factory, calls }
  }
  const jpegPicture: IReferencePicture = {
    bytes: new Uint8Array(1),
    mediaType: 'image/jpeg',
    width: 6000,
    height: 4000,
    path: '/run/me.jpg',
  }

  test('the source bound the agent checked from the header, again for the decoder', async () => {
    const { factory, calls } = recorder([10])
    await sharpFitReference(factory)(
      jpegPicture,
      { maxSide: 4096, maxBytes: 100 },
      { signal: signal() },
    )
    assert.equal(calls[0].input.limitInputPixels, MEDIA_MAX_REFERENCE_SOURCE_PIXELS)
    assert.deepEqual(calls[0].steps, [
      'rotate',
      'resize 4096x4096 {"fit":"inside","withoutEnlargement":true}',
      'flatten #ffffff',
      'jpeg 85',
    ])
  })
  test('the qualities in turn, the first that fits wins', async () => {
    const { factory, calls } = recorder([500, 300, 90])
    const out = await sharpFitReference(factory)(
      jpegPicture,
      { maxSide: 4096, maxBytes: 100 },
      { signal: signal() },
    )
    assert.equal(out?.bytes.byteLength, 90)
    assert.deepEqual(
      calls.map((c) => c.steps.at(-1)),
      FIT_JPEG_QUALITIES.map((q) => `jpeg ${q}`),
    )
  })
  test('a JPEG is never re-encoded as a PNG', async () => {
    const { factory, calls } = recorder([10])
    await sharpFitReference(factory)(
      jpegPicture,
      { maxSide: 4096, maxBytes: 100 },
      { signal: signal() },
    )
    assert.ok(calls.every((c) => !c.steps.includes('png')))
  })
})

// The built REPL: sharp stays a separate package (never bundled), and the dynamic import resolves
// from dist/ - the start line says the copy is made with sharp. Skipped when dist is not built.
const CLI = './dist/cli.js'
test(
  'dist/cli.js: sharp is not bundled, and the built REPL finds it',
  { skip: !existsSync(CLI) },
  async () => {
    const src = readFileSync(CLI, 'utf8')
    assert.doesNotMatch(
      src,
      /libvips|sharp-linux|pixelplumbing/,
      'sharp itself is not in the bundle',
    )
    const startLine = async (extra: Record<string, string>): Promise<string> => {
      const child = spawn(process.execPath, [CLI], {
        env: {
          PATH: process.env.PATH ?? '',
          AGENT_PROVIDER_TYPE: 'openai-compatible',
          AGENT_BASE_URL: 'http://127.0.0.1:9/v1',
          AGENT_API_KEY: 'not-a-real-key',
          AGENT_MODEL: 'scripted',
          AGENT_LOG_LEVEL: 'none',
          AGENT_IMAGE_MODEL: 'not-a-real-image-model',
          ...extra,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let out = ''
      child.stdout.on('data', (d: Buffer) => (out += d.toString()))
      child.stderr.on('data', (d: Buffer) => (out += d.toString()))
      const exited = new Promise((resolve) => child.on('exit', resolve))
      const t0 = Date.now()
      while (!/\[hint\]/.test(out) && Date.now() - t0 < 30_000 && child.exitCode === null) {
        await new Promise((r) => setTimeout(r, 25))
      }
      child.stdin.write('/exit\n')
      child.stdin.end()
      await exited
      return out
    }
    assert.match(
      await startLine({}),
      /\[media\] +a reference picture over 4096 px \/ 8 MiB is sent as a smaller copy \(sharp\)/,
    )
    assert.match(
      await startLine({ AGENT_MEDIA_FIT_REFERENCE: 'off' }),
      /is refused \(AGENT_MEDIA_FIT_REFERENCE=off\)/,
    )
  },
)
