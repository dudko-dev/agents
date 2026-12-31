import type { Page } from '@playwright/test'

/** A tone of `seconds`, as an audio file to attach (16 kHz, 16-bit, mono WAV). */
export const toneFile = (seconds = 1, name = 'note.wav') => {
  const rate = 16_000
  const samples = Math.round(rate * seconds)
  const file = Buffer.alloc(44 + samples * 2)
  file.write('RIFF', 0)
  file.writeUInt32LE(36 + samples * 2, 4)
  file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16)
  file.writeUInt16LE(1, 20)
  file.writeUInt16LE(1, 22)
  file.writeUInt32LE(rate, 24)
  file.writeUInt32LE(rate * 2, 28)
  file.writeUInt16LE(2, 32)
  file.writeUInt16LE(16, 34)
  file.write('data', 36)
  file.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++)
    file.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 300) * 3000), 44 + i * 2)
  return { name, mimeType: 'audio/wav', buffer: file }
}

/** Attach it to the message being written, as the attach button's file field does. */
export const attachAudio = async (page: Page, file = toneFile()) => {
  await page.locator('.awr-composer2 input[type=file]').setInputFiles(file)
  await page.locator('.awr-files .awr-file__name', { hasText: file.name }).waitFor()
}
