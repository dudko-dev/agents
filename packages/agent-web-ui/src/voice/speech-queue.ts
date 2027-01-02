import type { VoiceFrame } from './endpointer.js'
import { rampTo, settable, VOICE_FADE_OUT_MS } from './fade.js'
import {
  createAudioSpeaker,
  type AudioLike,
  type AudioSpeakerOptions,
  type SpeakText,
  type SpeechPlayback,
  type SynthesizeSpeech,
} from './speak.js'

/**
 * What the agent says, sentence by sentence: one plays while the next is being made, and it all
 * stops when the person speaks over it (barge-in). Each sentence says afterwards how much of it
 * was heard.
 */

export type SpeechItemStatus =
  | 'waiting'
  | 'playing'
  /** Said to its end. */
  | 'spoken'
  /** Stopped while it played. */
  | 'cut'
  /** Never started. */
  | 'dropped'
  /** Its audio could not be made or played. */
  | 'failed'

export interface SpeechItem {
  readonly text: string
  readonly status: SpeechItemStatus
  /**
   * The part of `text` that was said: all of it, nothing, or - when it was cut - up to the word
   * the audio had reached. A player that does not tell its position gives '' for a cut sentence:
   * never more than was heard.
   */
  readonly heard: string
  /** Settles (never rejects) when the item is over, whichever way. */
  readonly done: Promise<void>
}

export interface EnqueueOptions {
  /** What is read aloud for `text` (default: `text`). Blank: nothing is, the item passes. */
  speech?: string
  lang?: string
  /** Before everything that waits and is not urgent. The sentence playing now is finished. */
  urgent?: boolean
  /** False: the person speaking does not stop it (default true). */
  interruptible?: boolean
  /** Called when it starts to play. */
  onStart?: () => void
}

/** The slice of an audio element the queue drives; with a position, a cut sentence is exact. */
export interface QueueAudioLike extends AudioLike {
  currentTime?: number
  duration?: number
}

export interface SpeechQueueOptions {
  /** Make the audio of a sentence: a provider's text-to-speech model. This or `speak`. */
  synthesize?: SynthesizeSpeech
  /** Read with an engine that plays by itself (`createBrowserSpeaker()`). */
  speak?: SpeakText
  /** With `synthesize`: the ONE element every sentence plays on (default `new Audio()`). */
  createAudio?: () => QueueAudioLike
  /** With `synthesize`: default `URL.createObjectURL` / `URL.revokeObjectURL`. */
  objectUrl?: AudioSpeakerOptions['objectUrl']
  /** The person speaking this long over the agent stops it (default 300). */
  bargeInMs?: number
  /**
   * With a detector that tells a voice from noise (`VoiceFrame.voiced`): of that, this much must
   * sound like a voice (default 100), so that a breath does not stop the agent. 0: loudness alone.
   */
  bargeInVoicedMs?: number
  /**
   * The sentence the person speaks over dies away over this long instead of stopping mid-syllable
   * (default `VOICE_FADE_OUT_MS`, 150; 0: at once). Only a voice that can be turned down fades:
   * `synthesize` on an element whose `volume` can be set (not on iOS), or a `speak` with `fadeOut`;
   * the browser's own voices stop at once. `interrupt()` and `remove` always do.
   */
  fadeOutMs?: number
  /** The timers of the fade (tests). */
  setTimer?: (run: () => void, ms: number) => () => void
  /** A monotonic clock in ms (tests): how long a player's position has stood still. */
  now?: () => number
  /** Asked before an item starts; call `kick()` when the answer may have changed. */
  canStart?: (item: { urgent: boolean }) => boolean
  /** The agent began or stopped making sound. */
  onSpeaking?: (speaking: boolean) => void
  /** The person spoke over it: called after everything that may be stopped was. */
  onBargeIn?: () => void
  /** An item failed; called before the next one starts. */
  onFailed?: (item: SpeechItem, err: unknown) => void
}

export interface SpeechQueue {
  enqueue(text: string, options?: EnqueueOptions): SpeechItem
  /** The next frame of the person's microphone. True: it stopped the agent. */
  hear(frame: VoiceFrame): boolean
  /** Sound long enough to stop the agent, but not of a voice: words alone could tell. */
  readonly doubted: boolean
  /** Stop it as `hear` does: what was heard turned out to be words. */
  bargeIn(): void
  /**
   * Stop the sentence playing and drop those that wait - all but the uninterruptible. `fade`: it
   * dies away, as when spoken over.
   */
  interrupt(fade?: boolean): void
  /** Take items out: cut when it plays, dropped when it waits. */
  remove(...items: readonly SpeechItem[]): void
  /** Look again whether the next item may start. */
  kick(): void
  /**
   * With `synthesize`: turn what is said down to this part of its volume over `fadeOutMs` (1: back
   * up). It lasts until the agent is silent; nothing where a volume cannot be set (iOS).
   */
  duck(to: number): void
  /**
   * Whether what is said can be turned down (iOS keeps an element's volume at 1 whatever is
   * written); undefined: there is no audio element yet.
   */
  readonly duckable: boolean | undefined
  /**
   * With `synthesize`: the audio heard now, how far into it (undefined: the element has stopped
   * telling), and the element's volume.
   */
  readonly sounding: { audio: Blob; ms: number | undefined; volume: number } | undefined
  /** Call inside the person's tap: iOS lets an element play later only then. */
  unlock(): void
  readonly speaking: boolean
  /** The item playing now. */
  readonly current: SpeechItem | undefined
  /** The item playing now may be spoken over. */
  readonly interruptible: boolean
  /** Something that may be spoken over plays or waits. */
  readonly pending: boolean
  /** Stop and drop everything; nothing plays any more. */
  dispose(): void
}

export const BARGE_IN_MS = 300
/** A position that has stood still this long is no longer known: the player is stuck, or silent. */
const STALL_MS = 250
export const BARGE_IN_VOICED_MS = 100

/** The text up to the word a playback at `part` (0-1) of it had reached. */
const heardOf = (text: string, part: number | undefined): string => {
  if (part === undefined || !(part > 0)) return ''
  if (part >= 1) return text
  let end = Math.floor(text.length * part)
  // Back to the end of a whole word; a letter of a script without blanks is one.
  while (end > 0 && !/\s/.test(text[end]) && !/[\u3040-\u30ff\u3400-\u9fff]/.test(text[end - 1]))
    end--
  return text.slice(0, end)
}

interface Item extends SpeechItem {
  status: SpeechItemStatus
  heard: string
  speech: string
  options: EnqueueOptions
  controller: AbortController
  audio?: Promise<Blob>
  blob?: Blob
  ready: boolean
  /** Its audio could not be made: told when its turn comes, not while another one plays. */
  failure?: { err: unknown }
  settle: () => void
}

export const createSpeechQueue = (options: SpeechQueueOptions): SpeechQueue => {
  const { synthesize, speak } = options
  if (!synthesize && !speak) throw new TypeError('createSpeechQueue needs synthesize or speak')
  const bargeInMs = options.bargeInMs ?? BARGE_IN_MS
  const bargeInVoicedMs = options.bargeInVoicedMs ?? BARGE_IN_VOICED_MS
  const fadeOutMs = options.fadeOutMs ?? VOICE_FADE_OUT_MS
  const now = options.now ?? (() => performance.now())
  /** The element's position as last read, and when it last moved. */
  let position = -1
  let movedAt = 0
  /** A cut sentence still dying away: nothing starts, and the agent still sounds, until it has. */
  let dying: SpeechPlayback | undefined
  /** The sentence that dies away, and whether the one playing has begun to sound. */
  let fading: Item | undefined
  let started = false
  /** The part of its volume the reading is at, and the element's own. */
  let ducked = 1
  /** Looked at once: the look writes the volume. */
  let duckable: boolean | undefined
  let own: number | undefined
  let stopRamp: (() => void) | undefined
  const setTimer =
    options.setTimer ??
    ((run: () => void, ms: number) => {
      const id = setTimeout(run, ms)
      return () => clearTimeout(id)
    })
  let voiced = 0
  let doubted = false
  let waiting: Item[] = []
  let playing: Item | undefined
  let playback: { handle: SpeechPlayback; part: () => number | undefined } | undefined
  let speaking = false
  let over = 0
  let disposed = false
  let pumping = false

  let element: QueueAudioLike | undefined
  let unlocking: SpeechPlayback | undefined
  const audioSpeaker = (audio: () => Promise<Blob>, unlock: boolean) =>
    createAudioSpeaker({
      synthesize: audio,
      maxChars: Infinity,
      createAudio: () =>
        (element ??= options.createAudio?.() ?? (new Audio() as unknown as QueueAudioLike)),
      objectUrl: options.objectUrl,
      setTimer: options.setTimer,
      unlock,
    })

  const settle = (item: Item, status: SpeechItemStatus, heard: string) => {
    item.status = status
    item.heard = heard
    item.controller.abort()
    item.settle()
  }

  const setSpeaking = (next: boolean) => {
    if (speaking === next) return
    speaking = next
    options.onSpeaking?.(next)
  }

  const fail = (item: Item, err: unknown) => {
    settle(item, 'failed', '')
    options.onFailed?.(item, err)
  }

  /** Have the item's audio made (once). */
  const prepare = (item: Item) => {
    if (!synthesize || item.audio || !item.speech) return
    item.audio = (async () =>
      synthesize(item.speech, { lang: item.options.lang, signal: item.controller.signal }))()
    item.audio.then(
      (blob) => {
        item.blob = blob
        item.ready = true
        pump()
      },
      (err) => {
        item.failure = { err }
        pump()
      },
    )
  }

  const play = (item: Item) => {
    waiting.shift()
    playing = item
    item.status = 'playing'
    if (!speaking) over = 0
    setSpeaking(true)
    item.options.onStart?.()
    // A listener may have stopped it already.
    if (playing !== item) return
    unlocking?.stop()
    unlocking = undefined
    started = false
    let handle: SpeechPlayback
    try {
      const say = item.audio ? audioSpeaker(() => item.audio!, false) : speak!
      handle = say(item.speech, {
        lang: item.options.lang,
        onState: (state) => {
          if (state === 'playing') started = true
        },
      })
    } catch (err) {
      return finish(item, () => fail(item, err))
    }
    playback = {
      handle,
      part: () => {
        const { currentTime, duration } = item.audio && started && element ? element : {}
        return duration && Number.isFinite(duration) ? (currentTime ?? 0) / duration : undefined
      },
    }
    handle.done.then(
      () => finish(item, () => settle(item, 'spoken', item.text)),
      (err) => finish(item, () => fail(item, err)),
    )
  }

  const finish = (item: Item, end: () => void) => {
    if (playing !== item) return
    playing = undefined
    playback = undefined
    end()
    pump()
  }

  /** Start what may start; have the next one's audio made. */
  const pump = () => {
    if (pumping || disposed) return
    pumping = true
    try {
      while (!playing && !dying) {
        const next = waiting[0]
        if (!next || !(options.canStart?.({ urgent: !!next.options.urgent }) ?? true)) break
        if (!next.speech) {
          waiting.shift()
          settle(next, 'spoken', next.text)
          continue
        }
        prepare(next)
        if (next.failure) {
          waiting.shift()
          fail(next, next.failure.err)
          continue
        }
        if (synthesize && !next.ready) break
        play(next)
      }
    } finally {
      pumping = false
    }
    const next = waiting.find((i) => i.speech)
    if (next) prepare(next)
    if (!playing && !dying) {
      unduck()
      setSpeaking(false)
    }
  }

  /** The reading's volume is its own again, at once. */
  const unduck = () => {
    stopRamp?.()
    stopRamp = undefined
    if (own !== undefined && element) element.volume = own
    own = undefined
    ducked = 1
  }

  const stopPlaying = (fade = false) => {
    const item = playing
    if (!item) return
    const part = playback?.part()
    const handle = playback?.handle
    playing = undefined
    playback = undefined
    settle(item, 'cut', heardOf(item.text, part))
    if (!handle) return
    // The fade starts from where the volume is now.
    stopRamp?.()
    stopRamp = undefined
    const silent = fade && fadeOutMs > 0 ? handle.fadeOut?.(fadeOutMs) : undefined
    // `stop` of one that faded at once does nothing.
    if (!silent) return handle.stop()
    dying = handle
    fading = item
    void silent.then(() => {
      if (dying !== handle) return
      dying = undefined
      fading = undefined
      pump()
    })
  }

  /** What still dies away is silent now. */
  const hush = () => {
    const handle = dying
    dying = undefined
    fading = undefined
    handle?.stop()
  }

  const interrupt = (fade = false) => {
    const stays = (i: Item) => i.options.interruptible === false
    const dropped = waiting.filter((i) => !stays(i))
    waiting = waiting.filter(stays)
    if (!fade) hush()
    if (playing && !stays(playing)) stopPlaying(fade)
    for (const item of dropped) settle(item, 'dropped', '')
    over = 0
    voiced = 0
    doubted = false
    pump()
  }
  const bargeIn = () => {
    interrupt(true)
    options.onBargeIn?.()
  }

  return {
    enqueue(text, enqueueOptions = {}) {
      let done!: () => void
      const item: Item = {
        text,
        status: 'waiting',
        heard: '',
        speech: (enqueueOptions.speech ?? text).trim(),
        options: enqueueOptions,
        controller: new AbortController(),
        ready: false,
        done: new Promise<void>((resolve) => (done = resolve)),
        settle: () => done(),
      }
      if (disposed) {
        settle(item, 'dropped', '')
        return item
      }
      const at = enqueueOptions.urgent ? waiting.findIndex((i) => !i.options.urgent) : -1
      waiting.splice(at < 0 ? waiting.length : at, 0, item)
      pump()
      return item
    },
    hear(frame) {
      doubted = false
      if (!playing || playing.options.interruptible === false || !(frame.ms > 0)) return false
      // A frame of silence inside a word takes back its own length only. Never more than it takes
      // is kept: a long noise is not speech that waits for a voice.
      over = frame.speech ? Math.min(over + frame.ms, bargeInMs) : Math.max(0, over - frame.ms)
      // What has no voice takes back: now and then a noise sounds like it for a moment.
      voiced = frame.speech && frame.voiced ? voiced + frame.ms : Math.max(0, voiced - frame.ms)
      if (over < bargeInMs) return false
      if (frame.voiced !== undefined && voiced < bargeInVoicedMs) {
        doubted = true
        return false
      }
      bargeIn()
      return true
    },
    get doubted() {
      return doubted
    },
    bargeIn() {
      if (playing && playing.options.interruptible !== false) bargeIn()
    },
    interrupt: (fade) => interrupt(fade),
    remove(...items) {
      const dropped = waiting.filter((i) => items.includes(i))
      waiting = waiting.filter((i) => !items.includes(i))
      if (playing && items.includes(playing)) stopPlaying()
      for (const item of dropped) settle(item, 'dropped', '')
      pump()
    },
    kick: pump,
    duck(to) {
      const target = Math.min(1, Math.max(0, to))
      // What dies away is the fade's to turn.
      if (disposed || dying || target === ducked || element?.volume === undefined) return
      own ??= element.volume
      stopRamp?.()
      const mine = rampTo(element, own * target, fadeOutMs, setTimer, () => {
        stopRamp = undefined
        if (target === 1) own = undefined
      })
      if (!mine) {
        own = undefined
        return
      }
      ducked = target
      // A ramp that was over at once has nothing to stop.
      if (own !== undefined) stopRamp = mine
    },
    get duckable() {
      if (duckable === undefined && element && own === undefined && !dying)
        duckable = settable(element)
      return duckable
    },
    get sounding() {
      const item = playing ?? fading
      if (!item?.blob || !element || element.paused || (playing && !started)) return undefined
      const at = (element.currentTime ?? 0) * 1000
      if (at !== position) {
        position = at
        movedAt = now()
      }
      return {
        audio: item.blob,
        ms: now() - movedAt > STALL_MS ? undefined : at,
        volume: element.volume ?? 1,
      }
    },
    unlock() {
      if (!synthesize || disposed || playing || dying || unlocking) return
      unlocking = audioSpeaker(() => new Promise<Blob>(() => {}), true)('.', { onState: () => {} })
      unlocking.done.catch(() => {})
    },
    get speaking() {
      return speaking
    },
    get current() {
      return playing
    },
    get interruptible() {
      return !!playing && playing.options.interruptible !== false
    },
    get pending() {
      return [playing, ...waiting].some((i) => i && i.options.interruptible !== false)
    },
    dispose() {
      if (disposed) return
      disposed = true
      unlocking?.stop()
      unlocking = undefined
      const dropped = waiting
      waiting = []
      hush()
      stopPlaying()
      unduck()
      for (const item of dropped) settle(item, 'dropped', '')
      setSpeaking(false)
    },
  }
}
