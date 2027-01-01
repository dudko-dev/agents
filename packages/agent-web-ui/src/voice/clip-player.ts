import type { RealtimeAudio } from './realtime-audio.js'

/**
 * What a realtime transport plays, and how much of it was HEARD. A model sends its voice faster
 * than it is said, so an answer is a clip that fills while it plays; one clip plays at a time, and
 * the transport says which is next.
 */

/** Samples in a ms of the models' voices (24 kHz). */
export const OUT = 24
/** Samples a written character takes, about. */
export const CHARACTER = 70 * OUT
/** No sound for this long: the agent is not heard any more, though more may come. */
const DRAINED_MS = 300
/** Held up, the voice stops at its next pause within this. */
const PAUSE_WITHIN_MS = 2000

/** Sound in the order it is said. */
export interface Clip {
  pcm: Int16Array[]
  samples: number
  /** Heard before it was held up. */
  heard: number
  /** No more will come. */
  complete: boolean
  onStart?: () => void
  /** Heard to its end. */
  onHeard: () => void
}

export const newClip = (onHeard: () => void): Clip => ({
  pcm: [],
  samples: 0,
  heard: 0,
  complete: false,
  onHeard,
})

/** `text` up to the last whole word before `part` (0-1) of it. */
export const wordsUpTo = (text: string, part: number): string => {
  if (part >= 1) return text
  let end = Math.floor(text.length * Math.max(0, part))
  while (end > 0 && !/\s/.test(text[end]) && !/[\u3040-\u30ff\u3400-\u9fff]/.test(text[end - 1]))
    end--
  return text.slice(0, end)
}

/**
 * The sample of the first pause in the voice after `from`, or of the latest moment to stop;
 * `Infinity` while the sound that has come shows neither.
 */
const pauseAfter = (clip: Clip, from: number): number => {
  const window = 80 * OUT
  const last = from + PAUSE_WITHIN_MS * OUT
  let at = 0
  let quiet = 0
  for (const pcm of clip.pcm) {
    if (at + pcm.length > from)
      for (let i = Math.max(0, from - at); i < pcm.length; i++) {
        quiet = Math.abs(pcm[i]) < 400 ? quiet + 1 : 0
        if (quiet >= window || at + i >= last) return at + i
      }
    at += pcm.length
  }
  return Infinity
}

export interface ClipPlayer {
  /** The clip being played. */
  readonly clip: Clip | undefined
  /** Something of it comes out of the loudspeaker now. */
  readonly sounding: boolean
  /** Samples of it that were heard. */
  heardOf(clip: Clip): number
  push(clip: Clip, pcm: Int16Array): void
  /** No more of it will come. */
  complete(clip: Clip): void
  /** Say what may be said next. */
  pump(): void
  /**
   * Stop what plays, to go on from there or not at all. With `fadeMs` what sounds dies away over
   * that long (where the audio can do it) and counts as `sounding` until then.
   */
  halt(fadeMs?: number): void
  /** Stop at the next pause in the voice, to go on from there later; `false`: do not. */
  pauseSoon(on: boolean): void
  setSpeaking(on: boolean): void
  /** The end: `clips` keep how much of them was heard, and nothing plays. */
  end(clips: Clip[]): void
}

export const createClipPlayer = (deps: {
  audio: RealtimeAudio
  /** A timer the transport's `close` takes with it. */
  timer: (run: () => void, ms: number) => () => void
  closed: () => boolean
  /** What may be heard now, if anything: a clip with sound that was not heard yet. */
  next: () => Clip | undefined
  onSpeaking: (speaking: boolean) => void
}): ClipPlayer => {
  const { audio, timer } = deps
  /** The clip being played, `base` samples into it. */
  let playing: { clip: Clip; base: number; pauseFrom?: number } | undefined
  let speaking = false
  let stopTick: (() => void) | undefined
  /** What was halted still dies away: this ends its count. */
  let fading: (() => void) | undefined

  const setSpeaking = (on: boolean) => {
    if (speaking === on) return
    speaking = on
    deps.onSpeaking(on)
  }
  const heardOf = (clip: Clip) =>
    playing?.clip === clip
      ? Math.min(clip.samples, playing.base + Math.round(audio.playedMs() * OUT))
      : clip.heard

  const halt = (fadeMs = 0) => {
    if (!playing) return
    stopTick?.()
    const { clip } = playing
    clip.heard = heardOf(clip)
    playing = undefined
    if (!(fadeMs > 0 && clip.heard < clip.samples && audio.fadeOut)) return audio.silence()
    audio.fadeOut(fadeMs)
    fading?.()
    const cancel = timer(() => (fading = undefined), fadeMs)
    fading = () => {
      cancel()
      fading = undefined
    }
  }

  const start = (clip: Clip) => {
    playing = { clip, base: clip.heard }
    setSpeaking(true)
    const begin = clip.onStart
    clip.onStart = undefined
    begin?.()
    // A listener may have stopped it.
    if (playing?.clip !== clip) return
    let at = 0
    for (const pcm of clip.pcm) {
      if (at + pcm.length > clip.heard) audio.play(pcm.subarray(Math.max(0, clip.heard - at)))
      at += pcm.length
    }
    tick()
  }

  /** Look at the clip that plays again when something is due. */
  const tick = () => {
    stopTick?.()
    stopTick = undefined
    if (!playing) return
    const { clip, pauseFrom } = playing
    const heard = heardOf(clip)
    const pauseAt = pauseFrom === undefined ? Infinity : pauseAfter(clip, pauseFrom)
    if (heard >= pauseAt || (pauseFrom !== undefined && heard >= clip.samples && !clip.complete)) {
      halt()
      return pump()
    }
    const left = (Math.min(clip.samples, pauseAt) - heard) / OUT
    if (left > 0) stopTick = timer(tick, Math.max(5, Math.ceil(left)))
    else if (clip.complete) {
      halt()
      clip.onHeard()
      pump()
    } else stopTick = timer(() => setSpeaking(false), DRAINED_MS)
  }

  const pump = () => {
    if (deps.closed() || playing) return
    const clip = deps.next()
    if (clip) start(clip)
    else setSpeaking(false)
  }

  return {
    get clip() {
      return playing?.clip
    },
    get sounding() {
      return !!fading || (!!playing && heardOf(playing.clip) < playing.clip.samples)
    },
    heardOf,
    push(clip, pcm) {
      clip.pcm.push(pcm)
      clip.samples += pcm.length
      if (playing?.clip !== clip) return pump()
      audio.play(pcm)
      setSpeaking(true)
      tick()
    },
    complete(clip) {
      if (clip.complete) return
      clip.complete = true
      if (playing?.clip === clip) return tick()
      // Stopped after its last sound: there is nothing left to play that would tell its end.
      if (clip.heard >= clip.samples) clip.onHeard()
      pump()
    },
    pump,
    halt,
    pauseSoon(on) {
      if (!playing) return
      if (on) playing.pauseFrom ??= heardOf(playing.clip)
      else playing.pauseFrom = undefined
      tick()
    },
    setSpeaking,
    end(clips) {
      for (const clip of clips) clip.heard = heardOf(clip)
      stopTick?.()
      fading?.()
      playing = undefined
    },
  }
}
