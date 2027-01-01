import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'

/**
 * The microphone and the device's voice of the voice specs, shared with the extension's
 * (`apps/chrome/e2e/voice.spec.ts`): a file Chromium plays as its fake microphone
 * (`--use-file-for-fake-audio-capture`), and a page that watches every microphone track it is
 * handed, with a `speechSynthesis` that says what it is told and plays nothing.
 */

const RATE = 16_000

/** Three quiet seconds, 1.2 s of a voice-like sound, six quiet: Chromium plays it in a loop. */
export const fakeSpeech = (): string => {
  const [before, sound, after] = [3, 1.2, 6]
  const samples = RATE * (before + sound + after)
  const file = Buffer.alloc(44 + samples * 2)
  file.write('RIFF', 0)
  file.writeUInt32LE(36 + samples * 2, 4)
  file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16)
  file.writeUInt16LE(1, 20)
  file.writeUInt16LE(1, 22)
  file.writeUInt32LE(RATE, 24)
  file.writeUInt32LE(RATE * 2, 28)
  file.writeUInt16LE(2, 32)
  file.writeUInt16LE(16, 34)
  file.write('data', 36)
  file.writeUInt32LE(samples * 2, 40)
  for (let i = RATE * before; i < RATE * (before + sound); i++) {
    const t = i / RATE
    // Harmonics that swell four times a second, as syllables do: noise suppression keeps it.
    const tone = [180, 360, 540, 720].reduce(
      (sum, hz, n) => sum + Math.sin(2 * Math.PI * hz * t) / (n + 1),
      0,
    )
    const swell = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t)
    file.writeInt16LE(Math.round(tone * swell * 7000), 44 + i * 2)
  }
  const path = join(mkdtempSync(join(tmpdir(), 'dd-talk-mic-')), 'speech.wav')
  writeFileSync(path, file)
  return path
}

/**
 * Every microphone track is watched; the device's voice "says" each utterance at once, but one
 * with `__hold` in it, which lasts until it is cancelled.
 */
export const instrument = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    const tracks: MediaStreamTrack[] = []
    w.__tracks = tracks
    w.__micAsked = 0
    const md = navigator.mediaDevices
    const real = md.getUserMedia.bind(md)
    md.getUserMedia = async (c) => {
      w.__micAsked = (w.__micAsked as number) + 1
      const stream = await real(c)
      tracks.push(...stream.getTracks())
      return stream
    }
    const said: string[] = []
    w.__said = said
    let held: SpeechSynthesisUtterance[] = []
    w.__held = () => held.length
    const synth = {
      speaking: false,
      speak(u: SpeechSynthesisUtterance) {
        said.push(u.text)
        const hold = w.__hold as string | undefined
        setTimeout(() => u.onstart?.(new Event('start') as never), 0)
        if (hold && u.text.includes(hold)) held.push(u)
        else setTimeout(() => u.onend?.(new Event('end') as never), 100)
      },
      cancel() {
        for (const u of held.splice(0)) u.onerror?.({ error: 'interrupted' } as never)
        held = []
      },
      pause() {},
      resume() {},
      getVoices: () => [
        { voiceURI: 'local-en', name: 'Ava', lang: 'en-US', localService: true, default: true },
      ],
      addEventListener() {},
      removeEventListener() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  })

/** The microphone tracks still open. */
export const live = (page: Page) =>
  page.evaluate(
    () =>
      ((window as unknown as { __tracks: MediaStreamTrack[] }).__tracks ?? []).filter(
        (t) => t.readyState === 'live',
      ).length,
  )
