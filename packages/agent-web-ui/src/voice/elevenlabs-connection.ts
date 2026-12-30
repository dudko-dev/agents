/**
 * The calls to ElevenLabs: speech to text over a WebSocket while somebody speaks and over HTTP for
 * a finished recording, text to speech over a WebSocket. Written against
 * https://elevenlabs.io/docs/api-reference (December 2026).
 *
 * THE CREDENTIAL is a security boundary. It goes only to the hosts in `HOSTS`, never along a
 * redirect. A socket's address, a failed constructor's message and the service's own words may
 * quote it, so none of them leaves this file: an error has the service's CODE, never its text.
 */
import { encodePcm } from './gemini-live-connection.js'
import { audioExtensionOf, type RecordedAudio } from './record.js'

/** An API key, or a single-use token a server of yours made (`POST /v1/single-use-token/{use}`). */
export type ElevenLabsCredential = { apiKey: string } | { token: string }

/** What a credential is asked for: the `token_type` of the token that call needs. */
export type ElevenLabsUse = 'realtime_scribe' | 'batch_scribe' | 'tts_websocket'

/** Where the account's data lives; a key of one region does not work in another. */
export type ElevenLabsRegion = 'us' | 'eu' | 'in' | 'sg'

const HOSTS: Record<'default' | ElevenLabsRegion, string> = {
  default: 'api.elevenlabs.io',
  us: 'api.us.elevenlabs.io',
  eu: 'api.eu.residency.elevenlabs.io',
  in: 'api.in.residency.elevenlabs.io',
  sg: 'api.sg.residency.elevenlabs.io',
}

/** What ElevenLabs hears here: 16-bit PCM, mono, at this rate. */
export const ELEVENLABS_INPUT_RATE = 16_000

/** The slice of a browser's `WebSocket` this uses. */
export interface ElevenLabsSocket {
  onopen: ((event: never) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: never) => void) | null
  onclose: ((event: { code: number; reason: string }) => void) | null
  send(data: string): void
  close(code?: number): void
}

/** A call ElevenLabs refused, or that failed; never holds the credential or an address. */
export class ElevenLabsError extends Error {
  override readonly name = 'ElevenLabsError'
  /** ElevenLabs' code (`quota_exceeded`), the HTTP status or the WebSocket's close code. */
  readonly code?: string | number
  constructor(message: string, code?: string | number) {
    super(code === undefined ? message : `${message} (${code})`)
    if (code !== undefined) this.code = code
  }
}

export interface ElevenLabsDeps {
  credentials: (use: ElevenLabsUse) => ElevenLabsCredential | Promise<ElevenLabsCredential>
  region?: ElevenLabsRegion
  /** False: `enable_logging=false`, zero retention. */
  logging?: boolean
  fetch: typeof globalThis.fetch
  WebSocket: new (url: string) => ElevenLabsSocket
  setTimer: (run: () => void, ms: number) => () => void
}

/** The words of an utterance, recognized while it is spoken. */
export interface ScribeStream {
  /** Sound at `ELEVENLABS_INPUT_RATE`; kept until the connection is there. */
  push(pcm: Int16Array): void
  /** End a segment. ElevenLabs ends one itself after some 36 s, which `finish` could not count. */
  commit(): void
  /** No more sound: every word of it, or an error - never a part. */
  finish(): Promise<string>
  /** Let it go; `finish` then rejects. */
  close(): void
}

/** From `finish` to the last words; then the recording is sent instead. */
const FINISH_MS = 5000
const REQUEST_MS = 30_000
/** The least sound a segment is ended with, in samples (half a second). */
const LEAST_SEGMENT = ELEVENLABS_INPUT_RATE / 2
/** A voice that sends nothing for this long is not coming. */
const SILENT_MS = 10_000
/** MP3: every browser's audio element plays it, and every plan has it. */
const OUTPUT_FORMAT = 'mp3_44100_128'

/** A code of the service's as it is written in the docs; anything else is not repeated. */
const codeOf = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[a-z][a-z_]{1,48}$/.test(value) ? value : undefined

/** The language of a BCP-47 tag as ElevenLabs names it. */
export const elevenLabsLanguage = (tag: string | undefined): string | undefined => {
  const base = (tag ?? '').toLowerCase().split(/[-_]/)[0]
  if (!/^[a-z]{2,3}$/.test(base)) return undefined
  return base === 'nb' || base === 'nn' ? 'no' : base
}

export const createElevenLabsApi = (deps: ElevenLabsDeps) => {
  const region = deps.region ?? 'default'
  // A host that is not theirs would be given the key.
  if (!Object.hasOwn(HOSTS, region))
    throw new TypeError('ElevenLabs: region is one of us, eu, in, sg')
  const host = HOSTS[region]

  const query = (params: Record<string, string | undefined>) => {
    const search = new URLSearchParams()
    for (const [name, value] of Object.entries(params))
      if (value !== undefined) search.set(name, value)
    return search.size ? `?${search}` : ''
  }
  const logging = deps.logging === false ? 'false' : undefined

  /** The host's credential, of either kind; a key by itself would end up in an error's message. */
  const credentialFor = async (use: ElevenLabsUse): Promise<ElevenLabsCredential> => {
    const given = (await deps.credentials(use)) as { apiKey?: unknown; token?: unknown } | undefined
    if (typeof given?.apiKey === 'string') return { apiKey: given.apiKey }
    if (typeof given?.token === 'string') return { token: given.token }
    throw new TypeError('ElevenLabs: credentials must give { apiKey } or { token }')
  }

  /** `run`, until `signal` or `REQUEST_MS` ends it, whatever it is waiting for then. */
  const bounded = <T>(signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason)
      const controller = new AbortController()
      const abort = () => stop(signal.reason)
      const stopTimer = deps.setTimer(
        () => stop(new ElevenLabsError('ElevenLabs did not answer in time')),
        REQUEST_MS,
      )
      const done = () => {
        stopTimer()
        signal.removeEventListener('abort', abort)
      }
      const stop = (reason: unknown) => {
        done()
        reject(reason)
        controller.abort()
      }
      signal.addEventListener('abort', abort, { once: true })
      run(controller.signal).then(resolve, reject).finally(done)
    })

  const post = async (
    path: string,
    credential: ElevenLabsCredential,
    body: FormData | undefined,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> => {
    signal.throwIfAborted()
    try {
      const { fetch } = deps
      const response = await fetch(`https://${host}${path}`, {
        method: 'POST',
        headers: 'apiKey' in credential ? { 'xi-api-key': credential.apiKey } : {},
        body,
        // A header of our own would follow a redirect to any host.
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal,
      })
      const answer = (await response.json().catch(() => ({}))) as Record<string, unknown>
      if (response.ok) return answer
      const detail = answer?.detail as { status?: unknown; code?: unknown } | undefined
      throw new ElevenLabsError(
        'ElevenLabs refused the request',
        codeOf(detail?.code) ?? codeOf(detail?.status) ?? response.status,
      )
    } catch (err) {
      // The message of a failed `fetch` may quote the address or the header.
      throw err instanceof ElevenLabsError
        ? err
        : new ElevenLabsError('ElevenLabs could not be reached')
    }
  }

  /** One socket; `on.closed` once, for any end but `close()`. */
  const connect = (
    address: (signal: AbortSignal) => Promise<string>,
    on: {
      open?: () => void
      message: (message: Record<string, unknown>) => void
      closed: (error: unknown) => void
    },
  ) => {
    let socket: ElevenLabsSocket | undefined
    let over = false
    const addressing = new AbortController()
    const close = () => {
      if (over) return
      over = true
      addressing.abort()
      const old = socket
      socket = undefined
      if (!old) return
      old.onopen = old.onmessage = old.onerror = old.onclose = null
      try {
        old.close(1000)
      } catch {
        // It was never open.
      }
    }
    const fail = (error: unknown) => {
      if (over) return
      close()
      on.closed(error)
    }
    void (async () => {
      let url: string
      try {
        url = await address(addressing.signal)
      } catch (err) {
        return fail(err)
      }
      if (over) return
      try {
        socket = new deps.WebSocket(url)
      } catch {
        // Its message quotes the address.
        return fail(new ElevenLabsError('The connection to ElevenLabs could not be made'))
      }
      socket.onopen = () => on.open?.()
      socket.onmessage = ({ data }) => {
        let message: Record<string, unknown> | undefined
        try {
          message = JSON.parse(String(data))
        } catch {
          return
        }
        if (!over && message && typeof message === 'object') on.message(message)
      }
      socket.onerror = () => {}
      socket.onclose = ({ code }) =>
        fail(new ElevenLabsError('ElevenLabs closed the connection', code))
    })()
    return {
      send: (message: object) => socket?.send(JSON.stringify(message)),
      fail,
      close,
    }
  }

  return {
    /** Recognize while it is spoken; nothing is sent before the session started. */
    openScribe(model: string, lang: string | undefined): ScribeStream {
      let started = false
      let waiting: object[] = []
      let commits = 0
      let finished = false
      let over = false
      /** Of the segment under way. */
      let samples = 0
      const words: string[] = []
      let resolve!: (text: string) => void
      let reject!: (error: unknown) => void
      const result = new Promise<string>((res, rej) => {
        resolve = res
        reject = rej
      })
      // It may fail before anybody asks.
      result.catch(() => {})
      let stopTimer = () => {}

      const send = (message: object) => {
        if (started) socket.send(message)
        else waiting.push(message)
      }
      const chunk = (audio: string, commit: boolean) => {
        if (over) return
        send({
          message_type: 'input_audio_chunk',
          audio_base_64: audio,
          commit,
          sample_rate: ELEVENLABS_INPUT_RATE,
        })
      }
      const push = (pcm: Int16Array) => {
        samples += pcm.length
        chunk(encodePcm(pcm), false)
      }
      const commit = () => {
        const missing = LEAST_SEGMENT - samples
        // One that is too short is refused: it is made up with quiet.
        if (missing > 0) push(new Int16Array(missing))
        samples = 0
        commits++
        chunk('', true)
      }
      const end = () => {
        over = true
        stopTimer()
        waiting = []
        socket.close()
      }
      const socket = connect(
        async (signal) => {
          let credential = await credentialFor('realtime_scribe')
          // A browser's WebSocket has no headers, and this address takes no key.
          if ('apiKey' in credential) {
            const key = credential
            const { token } = await bounded(signal, (s) =>
              post('/v1/single-use-token/realtime_scribe', key, undefined, s),
            )
            if (typeof token !== 'string') throw new ElevenLabsError('ElevenLabs gave no token')
            credential = { token }
          }
          return `wss://${host}/v1/speech-to-text/realtime${query({
            model_id: model,
            audio_format: `pcm_${ELEVENLABS_INPUT_RATE}`,
            commit_strategy: 'manual',
            language_code: elevenLabsLanguage(lang),
            enable_logging: logging,
            token: credential.token,
          })}`
        },
        {
          message(message) {
            const type = message.message_type
            if (type === 'session_started' && !started) {
              started = true
              for (const m of waiting) socket.send(m)
              waiting = []
            } else if (type === 'committed_transcript') {
              words.push(String(message.text ?? '').trim())
              // Not one we asked for: which one is the last cannot be known any more.
              if (words.length > commits)
                socket.fail(new ElevenLabsError('ElevenLabs ended a segment by itself'))
              else if (finished && words.length === commits) {
                end()
                resolve(words.filter(Boolean).join(' '))
              }
            } else if (typeof message.error === 'string')
              socket.fail(new ElevenLabsError('ElevenLabs stopped the recognition', codeOf(type)))
          },
          closed(error) {
            end()
            reject(error)
          },
        },
      )
      return {
        push(pcm) {
          if (!finished) push(pcm)
        },
        commit() {
          if (!finished) commit()
        },
        finish() {
          if (!finished) {
            commit()
            finished = true
            if (over) return result
            stopTimer = deps.setTimer(
              () => socket.fail(new ElevenLabsError('ElevenLabs did not answer in time')),
              FINISH_MS,
            )
          }
          return result
        },
        close() {
          end()
          reject(new ElevenLabsError('The recognition was cancelled'))
        },
      }
    },

    /** Recognize a finished recording. */
    transcribe(
      audio: RecordedAudio,
      model: string,
      lang: string | undefined,
      signal: AbortSignal,
    ): Promise<string> {
      return bounded(signal, async (s) => {
        const credential = await credentialFor('batch_scribe')
        const form = new FormData()
        form.set('model_id', model)
        form.set('file', audio.blob, `audio.${audioExtensionOf(audio.mediaType)}`)
        // "(laughter)" is not something the person said.
        form.set('tag_audio_events', 'false')
        const language = elevenLabsLanguage(lang)
        if (language) form.set('language_code', language)
        const token = 'token' in credential ? credential.token : undefined
        const path = `/v1/speech-to-text${query({ enable_logging: logging, token })}`
        const { text } = await post(path, credential, form, s)
        if (typeof text !== 'string') throw new ElevenLabsError('ElevenLabs gave no transcript')
        return text.trim()
      })
    },

    /** Read a text aloud: the whole of it as one MP3, or an error - never a part. */
    synthesize(
      text: string,
      voice: { id: string; model: string; settings?: object; lang?: string },
      signal: AbortSignal,
    ): Promise<Blob> {
      return new Promise<Blob>((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason)
        const audio: Uint8Array<ArrayBuffer>[] = []
        let apiKey: string | undefined
        let stopTimer = () => {}
        const wait = () => {
          stopTimer()
          stopTimer = deps.setTimer(
            () => socket.fail(new ElevenLabsError('ElevenLabs did not answer in time')),
            SILENT_MS,
          )
        }
        const end = () => {
          stopTimer()
          signal.removeEventListener('abort', abort)
          socket.close()
        }
        const abort = () => {
          end()
          reject(signal.reason)
        }
        signal.addEventListener('abort', abort, { once: true })
        const socket = connect(
          async () => {
            const credential = await credentialFor('tts_websocket')
            if ('apiKey' in credential) apiKey = credential.apiKey
            return `wss://${host}/v1/text-to-speech/${encodeURIComponent(voice.id)}/stream-input${query(
              {
                model_id: voice.model,
                output_format: OUTPUT_FORMAT,
                // Whole sentences come: nothing to wait for.
                auto_mode: 'true',
                language_code: elevenLabsLanguage(voice.lang),
                enable_logging: logging,
                single_use_token: 'token' in credential ? credential.token : undefined,
              },
            )}`
          },
          {
            open() {
              socket.send({
                text: ' ',
                ...(voice.settings ? { voice_settings: voice.settings } : {}),
                ...(apiKey ? { 'xi-api-key': apiKey } : {}),
              })
              socket.send({ text: `${text} ` })
              socket.send({ text: '' })
            },
            message(message) {
              wait()
              if (typeof message.audio === 'string')
                audio.push(Uint8Array.from(atob(message.audio), (c) => c.charCodeAt(0)))
              if (message.isFinal === true) {
                end()
                if (audio.length) resolve(new Blob(audio, { type: 'audio/mpeg' }))
                else reject(new ElevenLabsError('ElevenLabs gave no audio'))
              } else if (message.error)
                socket.fail(
                  new ElevenLabsError('ElevenLabs did not read the text', codeOf(message.error)),
                )
            },
            closed(error) {
              end()
              reject(error)
            },
          },
        )
        wait()
      })
    },
  }
}

export type ElevenLabsApi = ReturnType<typeof createElevenLabsApi>
