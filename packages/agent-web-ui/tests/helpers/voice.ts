import type { QueueAudioLike, VoiceFrame } from '../../dist/voice-session.js'

/** Let every promise that can settle do so. */
export const settled = async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve))
}

/** A clock moved by hand, with its timers. */
export const fakeClock = () => {
  let time = 1000
  let timers: { at: number; run: () => void }[] = []
  return {
    now: () => time,
    setTimer: (run: () => void, ms: number) => {
      const timer = { at: time + ms, run }
      timers.push(timer)
      return () => {
        timers = timers.filter((t) => t !== timer)
      }
    },
    /** Timers still set: a session that ended must have none. */
    pending: () => timers.length,
    async advance(ms: number) {
      const to = time + ms
      for (;;) {
        await settled()
        const due = timers.filter((t) => t.at <= to).sort((a, b) => a.at - b.at)[0]
        if (!due) break
        timers = timers.filter((t) => t !== due)
        time = Math.max(time, due.at)
        due.run()
      }
      time = to
      await settled()
    },
  }
}

/** The one audio element: what was put on it, and a way to end or place its playback. */
export const fakeAudio = () => {
  const sources: string[] = []
  const element: QueueAudioLike & { play(): Promise<void> } = {
    paused: true,
    currentTime: 0,
    duration: NaN,
    onended: null,
    onerror: null,
    get src() {
      return sources.at(-1) ?? ''
    },
    set src(url: string) {
      sources.push(url)
      element.currentTime = 0
      element.duration = 10
    },
    play: async () => {
      element.paused = false
    },
    pause: () => {
      element.paused = true
    },
  }
  let urls = 0
  const live = new Set<string>()
  return {
    element,
    sources,
    liveUrls: () => live.size,
    objectUrl: {
      create: () => {
        const url = `blob:${++urls}`
        live.add(url)
        return url
      },
      revoke: (url: string) => void live.delete(url),
    },
    /** The sentence playing now has been said. */
    async end() {
      element.onended?.()
      await settled()
    },
  }
}

export const speech = (ms: number): VoiceFrame => ({ speech: true, ms })
export const quiet = (ms: number): VoiceFrame => ({ speech: false, ms })
/** `ms` of the same thing in frames of 50 ms. */
export const frames = (isSpeech: boolean, ms: number): VoiceFrame[] =>
  Array.from({ length: Math.round(ms / 50) }, () => ({ speech: isSpeech, ms: 50 }))
