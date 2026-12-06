import { CLIP_SECONDS, SPEECH_RATE } from '../device-models/models.ts'
import { browserDecodeAudio, type DecodeAudio } from '../providers/openrouter-voice.ts'
import { forgetClip, keepClip, keptClip } from './clips.ts'

/**
 * "Your voice on this device" (Settings → Voice): the clip of each voice made on this device is
 * kept HERE only - in the voices' own database (`clips.ts`), under `device:<name>`, apart from the
 * clips of the voices made on the person's server - and read by the on-device model (Chatterbox) to
 * speak in it. Nothing of it is sent anywhere.
 */
const keyOf = (name: string) => `device:${name}`

/** Keep a voice's clip on this device (false: the browser would not keep it - no voice then). */
export const keepDeviceClip = (name: string, clip: Blob): Promise<boolean> =>
  keepClip(keyOf(name), clip)

/** Delete a voice's clip from this device. */
export const forgetDeviceClip = (name: string): Promise<void> => forgetClip(keyOf(name))

/**
 * The clip of a voice made on this device, as the model takes it: 24 kHz mono, its first
 * `CLIP_SECONDS` seconds. Undefined when it is not kept (deleted, cleared by the browser).
 */
export const deviceClip = async (
  name: string,
  decode: DecodeAudio = browserDecodeAudio,
  read: typeof keptClip = keptClip,
): Promise<Float32Array | undefined> => {
  const blob = await read(keyOf(name))
  if (!blob) return undefined
  const { samples } = await decode(new Uint8Array(await blob.arrayBuffer()), SPEECH_RATE)
  return samples.length ? samples.slice(0, SPEECH_RATE * CLIP_SECONDS) : undefined
}
