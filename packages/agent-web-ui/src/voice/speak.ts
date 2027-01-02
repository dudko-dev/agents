/**
 * Reading answers aloud: the text an answer is read as (`speakableText`), and two engines behind
 * one shape (`SpeakText`) - the browser's own `speechSynthesis` (on the device, free, offline
 * where the voice is local) and any engine that makes audio (`createAudioSpeaker`: a provider's
 * text-to-speech model, played from a `blob:` URL). No React; `useReadAloud` and the message
 * list's Listen button are built on it.
 */

import { rampDown } from './fade.js'

/** Where a reading is: making its audio, playing, paused. */
export type ReadAloudState = 'loading' | 'playing' | 'paused'

/** A reading under way. */
export interface SpeechPlayback {
  pause(): void
  resume(): void
  /** End it now; `done` then resolves. */
  stop(): void
  /**
   * End it with the sound dying away over `ms`: nothing more of the text is said, and what sounds is
   * turned down. Gives a promise that resolves once it is silent, and nothing when it stopped at
   * once. An engine that cannot fade has none (the browser's voices): `stop` is all it has.
   */
  fadeOut?(ms: number): Promise<void> | undefined
  /** Resolves when the reading ends - read to the end, or stopped; rejects when it failed. */
  readonly done: Promise<void>
}

/** Start reading a text. `onState` hears every change of state until `done` settles. */
export type SpeakText = (
  text: string,
  options: { lang?: string; onState: (state: ReadAloudState) => void },
) => SpeechPlayback

/**
 * A reading that failed in the engine itself (the browser's voice, the audio element) - a code,
 * not words for the person: the Listen button says its own label. An error a host's
 * `synthesize` throws is shown with its message.
 */
export class SpeechOutputError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.name = 'SpeechOutputError'
    this.code = code
  }
}

const asOutputError = (err: unknown): SpeechOutputError =>
  err instanceof SpeechOutputError
    ? err
    : new SpeechOutputError(
        err && typeof err === 'object' && 'name' in err ? String(err.name) : 'playback-failed',
      )

// ── the text that is read ───────────────────────────────────────────────────

export interface SpeakableOptions {
  /** Said in place of a code block (default: nothing - the block is skipped). */
  code?: string
}

/**
 * An answer's Markdown as the words to say: no markers (`#`, `*`, `_`, backticks, `>`, list
 * bullets, table rules), a link as its text, a picture as its alt text, a bare URL as its host, a
 * code block NOT read symbol by symbol (left out, or said as `options.code`), inline code as its
 * text, a table's cells one after another. Blocks end in a stop so the voice pauses between them.
 */
export const speakableText = (markdown: string, options: SpeakableOptions = {}): string => {
  const out: string[] = []
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let fence: string | undefined
  let fenceSaid = false
  for (const raw of lines) {
    const line = raw.trimEnd()
    const opener = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fence !== undefined) {
      if (opener && opener[1][0] === fence[0] && opener[1].length >= fence.length) fence = undefined
      continue
    }
    if (opener) {
      fence = opener[1]
      if (options.code && !fenceSaid) out.push(options.code)
      fenceSaid = true
      continue
    }
    fenceSaid = false
    // A table's rule line, a thematic break: nothing to say.
    if (/^\s*(?:\|\s*)?:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*(?:\|\s*)?$/.test(line)) continue
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) continue
    let text = line
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '')
    // A table row: its cells, one after another.
    if (/^\s*\|.*\|\s*$/.test(text))
      text = text
        .replace(/^\s*\||\|\s*$/g, '')
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean)
        .join(', ')
    text = angleHosts(linkWords(linkWords(text, '!['), '['))
      .replace(/\bhttps?:\/\/[^\s)]+/g, (url) => hostOf(url))
      .replace(/`+([^`]*)`+/g, '$1')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/(^|[^\w*])[*_]([^*_\s][^*_]*?)[*_](?=[^\w*]|$)/g, '$1$2')
      .replace(/~~(.+?)~~/g, '$1')
    text = dropTags(text)
      .replace(/[*_#`~|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text) continue
    out.push(/[.!?…:;。！？]$/.test(text) ? text : `${text}.`)
  }
  return out.join(' ').trim()
}

/**
 * Tags out, and every < and > that is left becomes a space: a scan, not a replace, so nothing one
 * pass removes can join into a new tag. The text is spoken, never put into a page.
 */
const dropTags = (text: string): string => {
  let out = ''
  let end = 0 // the next `>` (looked for once: none left is none for every `<` after)
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '<') {
      const next = text[i + 1] === '/' ? text[i + 2] : text[i + 1]
      if (end >= 0 && end <= i) end = text.indexOf('>', i + 1)
      if (next && /[a-z]/i.test(next) && end > i) {
        i = end
        continue
      }
      out += ' '
    } else out += c === '>' ? ' ' : c
  }
  return out
}

/**
 * `[words](address)` (`open` `[`) or `![alt](address)` (`![`) as its words: what
 * `/\[([^\]]+)\]\([^)]*\)/g` finds, in one pass - the next `]` and `)` are each looked for once,
 * so a long text of brackets takes time that grows with its length only.
 */
const linkWords = (text: string, open: '[' | '!['): string => {
  let out = ''
  let copied = 0
  let close = -1
  let end = -1
  for (let at = text.indexOf(open); at >= 0; at = text.indexOf(open, at)) {
    const from = at + open.length
    if (close < from) close = text.indexOf(']', from)
    if (close < 0) break
    // A link has words; a picture's text may be empty.
    if ((open === '[' && close === from) || text[close + 1] !== '(') {
      at++
      continue
    }
    if (end < close + 2) end = text.indexOf(')', close + 2)
    if (end < 0) break
    out += text.slice(copied, at) + text.slice(from, close)
    copied = at = end + 1
  }
  return out + text.slice(copied)
}

/** `<https://address>` as its host, in one pass. */
const angleHosts = (text: string): string => {
  const stops = /[>\s]/g
  let out = ''
  let copied = 0
  let stop = -1
  for (const m of text.matchAll(/<https?:\/\//g)) {
    const from = m.index + m[0].length
    if (stop < from) {
      stops.lastIndex = from
      stop = stops.exec(text)?.index ?? -1
    }
    if (stop < 0) break
    if (m.index < copied || stop === from || text[stop] !== '>') continue
    out += text.slice(copied, m.index) + hostOf(text.slice(m.index + 1, stop))
    copied = stop + 1
  }
  return out + text.slice(copied)
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * A text in pieces of at most `max` characters, cut after a sentence where one ends in time,
 * else after a word: engines read long text badly in one go (Chrome's voices stop after some
 * seconds; a provider takes a few thousand characters per call).
 */
export const splitForSpeech = (text: string, max = 220): string[] => {
  const pieces: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    const window = rest.slice(0, max + 1)
    let cut = -1
    for (const m of window.matchAll(/[.!?…。！？;:](\s|$)/g))
      if (m.index !== undefined && m.index + 1 <= max) cut = m.index + 1
    if (cut < max / 3) cut = window.lastIndexOf(' ')
    if (cut <= 0) cut = max
    pieces.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) pieces.push(rest)
  return pieces
}

// ── the language of a text ──────────────────────────────────────────────────

/** A writing system, as far as a voice needs to know: the letters it can read. */
export type SpeechScript =
  | 'latin'
  | 'cyrillic'
  | 'greek'
  | 'arabic'
  | 'hebrew'
  | 'han'
  | 'kana'
  | 'hangul'
  | 'devanagari'
  | 'thai'
  | 'georgian'
  | 'armenian'

const SCRIPT_RANGES: readonly (readonly [SpeechScript, RegExp])[] = [
  ['latin', /\p{Script=Latin}/u],
  ['cyrillic', /\p{Script=Cyrillic}/u],
  ['greek', /\p{Script=Greek}/u],
  ['arabic', /\p{Script=Arabic}/u],
  ['hebrew', /\p{Script=Hebrew}/u],
  ['kana', /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ['han', /\p{Script=Han}/u],
  ['hangul', /\p{Script=Hangul}/u],
  ['devanagari', /\p{Script=Devanagari}/u],
  ['thai', /\p{Script=Thai}/u],
  ['georgian', /\p{Script=Georgian}/u],
  ['armenian', /\p{Script=Armenian}/u],
]

/** The languages (BCP-47 base) written in a script other than Latin; any other is Latin. */
const LANGUAGE_SCRIPT: Readonly<Record<string, SpeechScript>> = {
  ru: 'cyrillic',
  uk: 'cyrillic',
  be: 'cyrillic',
  bg: 'cyrillic',
  sr: 'cyrillic',
  mk: 'cyrillic',
  kk: 'cyrillic',
  ky: 'cyrillic',
  tg: 'cyrillic',
  mn: 'cyrillic',
  el: 'greek',
  ar: 'arabic',
  fa: 'arabic',
  ur: 'arabic',
  he: 'hebrew',
  yi: 'hebrew',
  zh: 'han',
  ja: 'kana',
  ko: 'hangul',
  hi: 'devanagari',
  mr: 'devanagari',
  ne: 'devanagari',
  th: 'thai',
  ka: 'georgian',
  hy: 'armenian',
}

/** The language a script is read in when none of the person's languages is written in it. */
const SCRIPT_DEFAULT: Readonly<Record<SpeechScript, string>> = {
  latin: 'en',
  cyrillic: 'ru',
  greek: 'el',
  arabic: 'ar',
  hebrew: 'he',
  han: 'zh',
  kana: 'ja',
  hangul: 'ko',
  devanagari: 'hi',
  thai: 'th',
  georgian: 'ka',
  armenian: 'hy',
}

/** The script a language (BCP-47) is written in: `sr-Latn` is Latin, `zh-*` Han, `ja` kana. */
export const scriptOfLanguage = (lang: string): SpeechScript => {
  const parts = lang.toLowerCase().replace(/_/g, '-').split('-')
  if (parts.includes('latn')) return 'latin'
  if (parts.includes('cyrl')) return 'cyrillic'
  return LANGUAGE_SCRIPT[parts[0]] ?? 'latin'
}

/**
 * The script most of a text's letters are written in (digits, signs and spaces do not count);
 * a text with any kana is Japanese (it is mostly Han letters too). Undefined: no letters.
 */
export const scriptOfText = (text: string): SpeechScript | undefined => {
  const counts = new Map<SpeechScript, number>()
  for (const ch of text) {
    if (!/\p{L}/u.test(ch)) continue
    const found = SCRIPT_RANGES.find(([, re]) => re.test(ch))
    if (!found) continue
    counts.set(found[0], (counts.get(found[0]) ?? 0) + 1)
  }
  if (counts.has('kana')) {
    counts.set('kana', (counts.get('kana') ?? 0) + (counts.get('han') ?? 0))
    counts.delete('han')
  }
  let best: SpeechScript | undefined
  let most = 0
  for (const [script, n] of counts)
    if (n > most) {
      best = script
      most = n
    }
  return best
}

/** A language told once, or asked at each use (a chat's, which may change while a mode goes on). */
export type SpokenLang = string | (() => string | undefined)

export const spokenLang = (lang: SpokenLang | undefined): string | undefined =>
  typeof lang === 'function' ? lang() : lang

/**
 * What a voice mode of a chat speaks: the chat's own language where it has one (`chatLanguage`,
 * else `'app'`), else the mode's `lang`. A host's function is its own rule, and is asked as it is.
 */
export const langOfChat = (
  lang: SpokenLang | undefined,
  chatLanguage: () => string | undefined,
): SpokenLang =>
  typeof lang === 'function'
    ? lang
    : () => {
        const own = chatLanguage()
        return own && own !== 'app' ? own : lang
      }

/**
 * The language to read a text in: the first of `preferred` (the UI's language, then the
 * browser's, `navigator.languages`) written in the text's script - so a Russian answer in an
 * English interface is read in Russian, not spelled by an English voice -, else the script's
 * usual language. A text without letters: the first preferred. Which of the languages of ONE
 * script (English or French) cannot be told from the letters: the person's order decides.
 */
export const languageOfText = (
  text: string,
  preferred: readonly (string | undefined)[] = [],
): string | undefined => {
  const mine = preferred.filter((l): l is string => Boolean(l))
  const script = scriptOfText(text)
  if (!script) return mine[0]
  return mine.find((l) => scriptOfLanguage(l) === script) ?? SCRIPT_DEFAULT[script]
}

// ── the browser's voices ────────────────────────────────────────────────────

/** The slice of a `SpeechSynthesisVoice` used here. */
export interface SpeechVoiceLike {
  voiceURI: string
  name: string
  lang: string
  localService?: boolean
  default?: boolean
}

/**
 * The voice to read a language with: the person's (by `voiceURI`) while the browser has it and it
 * reads that language's script; else
 * one of exactly that language (`pt-BR`), then of its base (`pt`) - a voice on the device before a
 * network one, the browser's default of the language first. Undefined: none for the language (the
 * browser then reads with its own default).
 */
export const voiceFor = <V extends SpeechVoiceLike>(
  voices: readonly V[],
  lang: string | undefined,
  preferred?: string,
): V | undefined => {
  if (preferred) {
    // The person's voice - for a text it can read: a voice of another script spells it.
    const chosen = voices.find((v) => v.voiceURI === preferred)
    if (chosen && (!lang || scriptOfLanguage(chosen.lang) === scriptOfLanguage(lang))) return chosen
  }
  if (!lang) return undefined
  const norm = (l: string) => l.toLowerCase().replace(/_/g, '-')
  const want = norm(lang)
  const base = want.split('-')[0]
  const rank = (v: V) => [v.localService ? 1 : 0, v.default ? 1 : 0]
  const best = (list: V[]) =>
    [...list].sort((a, b) => {
      const ra = rank(a)
      const rb = rank(b)
      return rb[0] - ra[0] || rb[1] - ra[1] || a.name.localeCompare(b.name)
    })[0]
  const exact = voices.filter((v) => norm(v.lang) === want)
  if (exact.length) return best(exact)
  const same = voices.filter((v) => norm(v.lang).split('-')[0] === base)
  return same.length ? best(same) : undefined
}

/** The voices of a language (`voiceFor`'s matching), for a picker. */
export const voicesOf = <V extends SpeechVoiceLike>(
  voices: readonly V[],
  lang: string | undefined,
): V[] => {
  if (!lang) return [...voices]
  const base = lang.toLowerCase().split(/[-_]/)[0]
  return voices.filter((v) => v.lang.toLowerCase().split(/[-_]/)[0] === base)
}

/** The slice of `speechSynthesis` this module drives. */
export interface SpeechSynthesisLike {
  speak(utterance: SpeechUtteranceLike): void
  cancel(): void
  pause(): void
  resume(): void
  getVoices(): SpeechVoiceLike[]
  readonly speaking?: boolean
}

export interface SpeechUtteranceLike {
  text: string
  lang: string
  voice: SpeechVoiceLike | null
  rate: number
  onstart: (() => void) | null
  onend: (() => void) | null
  onerror: ((event: { error?: string }) => void) | null
}

/** Whether the browser can read aloud (it has `speechSynthesis`). */
export const speechSynthesisSupported = (): boolean =>
  typeof globalThis !== 'undefined' &&
  'speechSynthesis' in globalThis &&
  typeof (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance ===
    'function'

export interface BrowserSpeakerOptions {
  /** The person's voice (`voiceURI`); else one of the text's language (`voiceFor`). */
  voice?: string
  /** 0.1-10, default 1. */
  rate?: number
  /** Default: the page's `speechSynthesis` and `SpeechSynthesisUtterance` (tests hand in their own). */
  synth?: SpeechSynthesisLike
  createUtterance?: (text: string) => SpeechUtteranceLike
}

/**
 * Read with the browser's `speechSynthesis`: on the device (a local voice works offline), free.
 * The text goes in pieces (`splitForSpeech`); one reading at a time in the whole page - starting
 * one cancels any other.
 */
export const createBrowserSpeaker =
  (options: BrowserSpeakerOptions = {}): SpeakText =>
  (text, { lang, onState }) => {
    const synth =
      options.synth ??
      (globalThis as unknown as { speechSynthesis: SpeechSynthesisLike }).speechSynthesis
    const make =
      options.createUtterance ??
      ((t: string) =>
        new (
          globalThis as unknown as {
            SpeechSynthesisUtterance: new (t: string) => SpeechUtteranceLike
          }
        ).SpeechSynthesisUtterance(t))
    const voice = voiceFor(synth.getVoices(), lang, options.voice)
    let settle!: () => void
    let fail!: (err: Error) => void
    const done = new Promise<void>((resolve, reject) => {
      settle = resolve
      fail = reject
    })
    done.catch(() => {})
    let over = false
    const end = (err?: Error) => {
      if (over) return
      over = true
      if (err) fail(err)
      else settle()
    }
    const pieces = splitForSpeech(text)
    synth.cancel()
    if (pieces.length === 0) {
      end()
      return { pause() {}, resume() {}, stop() {}, done }
    }
    let started = false
    pieces.forEach((piece, i) => {
      const u = make(piece)
      u.lang = voice?.lang ?? lang ?? ''
      try {
        u.voice = voice ?? null
      } catch {
        // Not one of this browser's voice objects: the language picks one.
      }
      u.rate = options.rate ?? 1
      u.onstart = () => {
        if (!started && !over) onState('playing')
        started = true
      }
      u.onend = () => {
        if (i === pieces.length - 1) end()
      }
      u.onerror = (event) => {
        // `interrupted` / `canceled`: this reading was stopped (by us, or by another one).
        if (event.error === 'interrupted' || event.error === 'canceled') end()
        else end(new SpeechOutputError(event.error || 'synthesis-failed'))
      }
      synth.speak(u)
    })
    onState('loading')
    return {
      pause: () => {
        if (over) return
        synth.pause()
        onState('paused')
      },
      resume: () => {
        if (over) return
        synth.resume()
        onState('playing')
      },
      stop: () => {
        if (over) return
        synth.cancel()
        end()
      },
      done,
    }
  }

// ── an engine that makes audio ───────────────────────────────────────────────

/** Make the audio of a text: the host's call to a text-to-speech model. */
export type SynthesizeSpeech = (
  text: string,
  context: { lang?: string; signal: AbortSignal },
) => Promise<Blob>

/** The slice of an `HTMLAudioElement` this module drives. */
export interface AudioLike {
  src: string
  paused: boolean
  /** What `fadeOut` turns down; without it the sound stops at once. */
  volume?: number
  play(): Promise<void>
  pause(): void
  onended: (() => void) | null
  onerror: (() => void) | null
}

export interface AudioSpeakerOptions {
  synthesize: SynthesizeSpeech
  /** Characters per call (default 2000): a long answer is several calls, the next made while one plays. */
  maxChars?: number
  /** Default: `new Audio()`. */
  createAudio?: () => AudioLike
  /** Default: `URL.createObjectURL` / `URL.revokeObjectURL`. */
  objectUrl?: { create: (blob: Blob) => string; revoke: (url: string) => void }
  /**
   * Play a moment of silence on the element at once, inside the person's tap (default true): iOS
   * Safari plays an element later - after the audio was made - only if it was played inside the
   * gesture. Call `speak` from the click handler for it to count.
   */
  unlock?: boolean
  /** The timers of `fadeOut` (tests). */
  setTimer?: (run: () => void, ms: number) => () => void
}

/** A WAV of a few samples of silence: what unlocks an audio element inside a tap. */
const silence = (): Blob => {
  const samples = 16
  const view = new DataView(new ArrayBuffer(44 + samples * 2))
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 8000, true)
  view.setUint32(28, 16000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples * 2, true)
  return new Blob([view.buffer], { type: 'audio/wav' })
}

/**
 * Read with an engine that makes audio - a provider's text-to-speech model: each piece of the text
 * (`maxChars`) is made by `synthesize` and played from a `blob:` URL, revoked when it has played
 * or the reading stops. Stopping aborts a call in flight (`signal`). Nothing is stored.
 */
export const createAudioSpeaker =
  (options: AudioSpeakerOptions): SpeakText =>
  (text, { lang, onState }) => {
    const urls = options.objectUrl ?? {
      create: (b: Blob) => URL.createObjectURL(b),
      revoke: (u: string) => URL.revokeObjectURL(u),
    }
    const audio = options.createAudio?.() ?? (new Audio() as unknown as AudioLike)
    const setTimer =
      options.setTimer ??
      ((run: () => void, ms: number) => {
        const id = setTimeout(run, ms)
        return () => clearTimeout(id)
      })
    let fading: { end: () => void; silent: Promise<void> } | undefined
    const controller = new AbortController()
    const pieces = splitForSpeech(text, options.maxChars ?? 2000)
    let settle!: () => void
    let fail!: (err: Error) => void
    const done = new Promise<void>((resolve, reject) => {
      settle = resolve
      fail = reject
    })
    done.catch(() => {})
    let over = false
    let paused = false
    let current: string | undefined
    const made = new Map<number, Promise<Blob>>()
    const make = (i: number) => {
      if (!made.has(i)) {
        const p = options.synthesize(pieces[i], { lang, signal: controller.signal })
        p.catch(() => {})
        made.set(i, p)
      }
      return made.get(i)!
    }
    const release = () => {
      if (current) urls.revoke(current)
      current = undefined
    }
    const end = (err?: Error) => {
      if (over) return
      over = true
      controller.abort()
      audio.pause()
      audio.onended = null
      audio.onerror = null
      release()
      if (err) fail(err)
      else settle()
    }
    const playFrom = async (i: number) => {
      if (over || fading) return
      if (i >= pieces.length) return end()
      onState(i === 0 || !current ? 'loading' : 'playing')
      let blob: Blob
      try {
        blob = await make(i)
      } catch (err) {
        return end(err instanceof Error ? err : new Error(String(err)))
      }
      if (over || fading) return
      // The next piece is made while this one plays.
      if (i + 1 < pieces.length) make(i + 1)
      release()
      current = urls.create(blob)
      audio.src = current
      audio.onended = () => void playFrom(i + 1)
      audio.onerror = () => end(new SpeechOutputError('playback-failed'))
      if (paused) return onState('paused')
      try {
        await audio.play()
        if (!over) onState('playing')
      } catch (err) {
        end(asOutputError(err))
      }
    }
    if (pieces.length === 0) end()
    else {
      if (options.unlock !== false) {
        // Inside the tap: a moment of silence, so that the element may play once the audio is made.
        current = urls.create(silence())
        audio.src = current
        audio.play().catch(() => {})
      }
      void playFrom(0)
    }
    return {
      pause: () => {
        if (over || fading) return
        paused = true
        audio.pause()
        onState('paused')
      },
      resume: () => {
        if (over || fading || !paused) return
        paused = false
        if (current)
          audio.play().then(
            () => !over && onState('playing'),
            (err) => end(asOutputError(err)),
          )
        else onState('loading')
      },
      stop: () => (fading ? fading.end() : end()),
      fadeOut: (ms) => {
        if (fading || over) return fading?.silent
        let silenced!: () => void
        const silent = new Promise<void>((resolve) => (silenced = resolve))
        const ramp = audio.paused
          ? undefined
          : rampDown(audio, ms, setTimer, () => {
              fading = undefined
              end()
              silenced()
            })
        if (!ramp) return void end()
        // Nothing of it is made or begun any more.
        fading = { end: ramp, silent }
        controller.abort()
        audio.onended = null
        audio.onerror = null
        return silent
      },
      done,
    }
  }
