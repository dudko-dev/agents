import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { generateSpeech, transcribe, type SpeechModel, type TranscriptionModel } from 'ai'
import { buildMediaModelFromSpec, MemoryCredentialStore } from '../dist/index.js'

// An OpenAI-compatible server's speech and transcription, built from a spec: OpenAI's routes at
// the server's baseURL, the key (from the CredentialStore) in the Authorization header only, and
// no header at all without a key. A loopback server stands in for the server; no real provider is called.

const KEY = 'placeholder-key-not-real'

interface ISeen {
  path: string
  headers: IncomingMessage['headers']
  body: Buffer
}

const serve = async (): Promise<{ url: string; seen: ISeen[]; close: () => Promise<void> }> => {
  const seen: ISeen[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      seen.push({ path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) })
      if (req.url?.endsWith('/audio/speech')) {
        res.writeHead(200, { 'content-type': 'audio/mpeg' })
        res.end(Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]))
      } else {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ text: 'heard you', language: 'en', duration: 2.5 }))
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/v1`,
    seen,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

const mp3 = new Uint8Array([
  0x49,
  0x44,
  0x33,
  3,
  0,
  0,
  0,
  0,
  0,
  0,
  0xff,
  0xfb,
  0x90,
  0,
  ...new Array(64).fill(0),
])

// The key from the CredentialStore (the vault's place), as a host gives it.
const credentials = new MemoryCredentialStore({ serverKey: KEY })

const stage = (baseURL: string | undefined, apiKey?: string) => ({
  providerType: 'openai-compatible' as const,
  model: 'kokoro',
  baseURL,
  ...(apiKey ? { credentialRef: 'serverKey' } : {}),
})

test('openai-compatible speech and transcription go to the server, the key in the header only', async () => {
  const server = await serve()
  try {
    const tts = (await buildMediaModelFromSpec(
      stage(server.url, KEY),
      'speech',
      credentials,
    )) as SpeechModel
    const stt = (await buildMediaModelFromSpec(
      stage(server.url, KEY),
      'transcription',
      credentials,
    )) as TranscriptionModel
    assert.equal((tts as { provider: string }).provider, 'openai-compatible.speech')
    assert.equal((stt as { provider: string }).provider, 'openai-compatible.transcription')
    const speech = await generateSpeech({
      model: tts,
      text: 'hello',
      voice: 'af_sky',
      maxRetries: 0,
    })
    assert.equal(speech.audio.uint8Array[0], 0x49)
    const heard = await transcribe({ model: stt, audio: mp3, maxRetries: 0 })
    assert.equal(heard.text, 'heard you')
    assert.deepEqual(
      server.seen.map((s) => s.path),
      ['/v1/audio/speech', '/v1/audio/transcriptions'],
    )
    const body = JSON.parse(server.seen[0].body.toString('utf8'))
    assert.equal(body.model, 'kokoro')
    assert.equal(body.input, 'hello')
    assert.equal(body.voice, 'af_sky')
    assert.match(server.seen[1].body.toString('latin1'), /name="model"\r\n\r\nkokoro/)
    for (const s of server.seen) {
      assert.equal(s.headers.authorization, `Bearer ${KEY}`)
      assert.ok(!s.path.includes(KEY), 'the key is never in the URL')
    }
    assert.ok(!server.seen[0].body.toString('utf8').includes(KEY), 'nor in the body')
  } finally {
    await server.close()
  }
})

test('guard: without a key no Authorization header is sent, and none is read from the environment', async () => {
  const server = await serve()
  const before = process.env.OPENAI_API_KEY
  try {
    // With OPENAI_API_KEY set it is not sent; without it the call still goes (a local server).
    for (const env of [KEY, undefined]) {
      if (env === undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY = env
      const tts = (await buildMediaModelFromSpec(
        stage(server.url),
        'speech',
        credentials,
      )) as SpeechModel
      const stt = (await buildMediaModelFromSpec(
        stage(server.url),
        'transcription',
        credentials,
      )) as TranscriptionModel
      await generateSpeech({ model: tts, text: 'hello', maxRetries: 0 })
      await transcribe({ model: stt, audio: mp3, maxRetries: 0 })
    }
    assert.equal(server.seen.length, 4)
    for (const s of server.seen) assert.equal(s.headers.authorization, undefined)
  } finally {
    if (before === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = before
    await server.close()
  }
})

test('openai-compatible speech without a baseURL is refused when it is built', async () => {
  await assert.rejects(
    buildMediaModelFromSpec(stage(undefined, KEY), 'speech', credentials),
    /requires a baseURL/,
  )
  await assert.rejects(
    buildMediaModelFromSpec(stage(undefined, KEY), 'transcription', credentials),
    /requires a baseURL/,
  )
})
