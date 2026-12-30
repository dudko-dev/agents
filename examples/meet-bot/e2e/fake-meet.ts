import type { BrowserContext, Page } from 'playwright'

/**
 * A stand-in for Meet's page at Meet's own address (the requests are answered here, nothing leaves
 * the machine): the lobby with a name and a button, the waiting, the call with a peer that sends a
 * tone and measures what it hears - under a strict Content-Security-Policy, like the real one. Its
 * words are what this project KNOWS of the real page, no more: it proves the bot, not Meet.
 */
const APP = `
const show = (html) => {
  document.body.replaceChildren(...html.map(([tag, text, label]) => {
    const el = document.createElement(tag)
    if (tag === 'input') el.setAttribute('aria-label', 'Your name')
    else el.textContent = text
    if (label) el.setAttribute('aria-label', label)
    return el
  }))
}
const query = new URLSearchParams(location.search)
const context = new AudioContext()
const heard = context.createAnalyser()
heard.fftSize = 8192
const join = async () => {
  show([['p', 'Fake call'], ['button', '', 'Leave call']])
  document.querySelector('button').onclick = () => show([['p', 'You left the meeting']])
  const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
  const me = new RTCPeerConnection()
  const them = new RTCPeerConnection()
  me.onicecandidate = (e) => e.candidate && them.addIceCandidate(e.candidate)
  them.onicecandidate = (e) => e.candidate && me.addIceCandidate(e.candidate)
  const oscillator = context.createOscillator()
  oscillator.frequency.value = window.fakeTone ?? 900
  const gain = context.createGain()
  gain.gain.value = 0.3
  const out = context.createMediaStreamDestination()
  oscillator.connect(gain).connect(out)
  oscillator.start()
  window.talk = (on) => { gain.gain.value = on ? 0.3 : 0 }
  for (const track of out.stream.getTracks()) them.addTrack(track, out.stream)
  them.ontrack = (e) => {
    const stream = new MediaStream([e.track])
    const sink = new Audio()
    sink.muted = true
    sink.srcObject = stream
    sink.play()
    context.createMediaStreamSource(stream).connect(heard)
  }
  for (const track of mic.getTracks()) me.addTrack(track, mic)
  await me.setLocalDescription(await me.createOffer())
  await them.setRemoteDescription(me.localDescription)
  await them.setLocalDescription(await them.createAnswer())
  await me.setRemoteDescription(them.localDescription)
}
window.level = (hz) => {
  const bins = new Float32Array(heard.frequencyBinCount)
  heard.getFloatFrequencyData(bins)
  return Math.max(-200, bins[Math.round(hz / (context.sampleRate / heard.fftSize))])
}
window.fake = {
  admit: join,
  admitMuted: () => { join(); window.fake.mute() },
  deny: () => show([['p', 'Someone in the call denied your request to join']]),
  mute: () => { const b = document.createElement('button'); b.setAttribute('aria-label', 'Turn on microphone'); b.textContent = 'mic'; b.id = 'mic'; document.body.append(b) },
  unmute: () => document.getElementById('mic').remove(),
  away: () => { document.querySelector('button').hidden = true },
  back: () => { document.querySelector('button').hidden = false },
  remove: () => show([['p', 'You’ve been removed from the meeting']]),
  say: (text) => { const p = document.createElement('p'); p.textContent = text; document.body.append(p) },
}
const devices = navigator.mediaDevices.enumerateDevices()
show([['input'], ['button', 'Ask to join']])
document.querySelector('button').onclick = async () => {
  window.askedAs = document.querySelector('input').value
  window.microphones = (await devices).map((d) => d.label)
  show([['p', 'Asking to be let in...']])
}
`

export interface FakeMeet {
  prepare: (context: BrowserContext) => Promise<void>
}

export const fakeMeet = ({
  hz = 900,
  lobby = true,
  /** By the meeting's code, over `hz`. */
  tones = {} as Record<string, number>,
} = {}): FakeMeet => ({
  prepare: async (context) => {
    await context.addInitScript(
      `window.fakeTone = ${JSON.stringify(tones)}[location.pathname.slice(1)] ?? ${hz}`,
    )
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.host !== 'meet.google.com') return route.abort()
      if (url.pathname === '/app.js') {
        return route.fulfill({ contentType: 'text/javascript', body: APP })
      }
      return route.fulfill({
        contentType: 'text/html',
        headers: {
          'content-security-policy':
            "default-src 'none'; script-src 'self'; media-src blob: mediastream:; require-trusted-types-for 'script'",
        },
        body: lobby
          ? '<!doctype html><meta charset="utf-8"><body><script src="/app.js"></script>'
          : '<!doctype html><meta charset="utf-8"><body><p>You can’t join this video call</p>',
      })
    })
  },
})

type FakeWindow = {
  fake: Record<string, (text?: string) => unknown>
  level: (hz: number) => number
  askedAs: string
  microphones: string[]
}
export const act = (
  page: Page,
  what: 'admit' | 'admitMuted' | 'deny' | 'remove' | 'say' | 'mute' | 'unmute' | 'away' | 'back',
  text?: string,
) =>
  page.evaluate(
    ([name, arg]) => void (window as unknown as FakeWindow).fake[name as string]?.(arg),
    [what, text] as const,
  )
/** How loud the call hears this frequency from the bot, in dB. */
export const levelOf = (page: Page, hz: number) =>
  page.evaluate((f) => (window as unknown as FakeWindow).level(f), hz)
export const seen = (page: Page) =>
  page.evaluate(() => {
    const { askedAs, microphones } = window as unknown as FakeWindow
    return { askedAs, microphones }
  })

/** How much of this frequency is in 16-bit PCM, in dB. */
export const strength = (pcm: Buffer, hz: number, rate: number): number => {
  const n = pcm.length >> 1
  let a = 0
  let b = 0
  for (let i = 0; i < n; i += 1) {
    const x = pcm.readInt16LE(i * 2) / 32768
    a += x * Math.cos((2 * Math.PI * hz * i) / rate)
    b += x * Math.sin((2 * Math.PI * hz * i) / rate)
  }
  return 20 * Math.log10((2 * Math.hypot(a, b)) / Math.max(1, n) + 1e-9)
}

export const until = async <T>(
  read: () => Promise<T> | T,
  ok: (value: T) => boolean,
  what: string,
  ms = 20_000,
): Promise<T> => {
  const end = Date.now() + ms
  for (;;) {
    const value = await read()
    if (ok(value)) return value
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}
