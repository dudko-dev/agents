// Read aloud on this device - its own voices, the person's voice made here, or a model with voices
// of its own - for the chat's Listen button and the answers of a conversation by voice.
import {
  createAudioSpeaker,
  createBrowserSpeaker,
  languageOfText,
} from '@dudko.dev/agent-web-react'
import { sayOnDevice, speakOnDevice } from '../device-models/client.ts'
import { cloneSpeaksIn, sayBoundMs, speakBoundMs } from '../device-models/models.ts'
import type { Translate } from '../i18n/format.ts'
import type { Locale } from '../i18n/detect.ts'
import type { ChatVoice } from '../state/use-voice.ts'
import { deviceClip } from '../voice-clone/device-voices.ts'
import {
  byCloneLanguage,
  byModelLanguage,
  synthesizeOnDeviceWith,
  synthesizeWithModel,
} from './voice.ts'

export type DeviceReading = Exclude<NonNullable<ChatVoice['readAloud']>, { engine: 'provider' }>

export const deviceSpeakerOf = (
  reading: DeviceReading,
  {
    t,
    locale,
    onOtherLanguage,
  }: {
    t: Translate
    locale: Locale
    /** A text in a language the voice does not speak was read by the device's voice. */
    onOtherLanguage: () => void
  },
) => {
  // `written`: the language the text was written in (a message's own), where the reader has it.
  const language = (text: string, written?: string) =>
    languageOfText(text, [written, locale])?.toLowerCase().split(/[-_]/)[0]
  return reading.engine === 'clone'
    ? // The person's voice on this device reads English; any other language the device's.
      byCloneLanguage(
        createAudioSpeaker({
          synthesize: synthesizeOnDeviceWith(reading.voice, {
            t,
            clip: deviceClip,
            language,
            speak: (text, voice, signal, language) =>
              speakOnDevice(
                reading.model,
                text,
                voice,
                signal,
                speakBoundMs(text.length),
                language,
              ),
          }),
        }),
        createBrowserSpeaker({ voice: reading.deviceVoice }),
        locale,
        onOtherLanguage,
        (lang) => cloneSpeaksIn(reading.model, lang),
      )
    : reading.engine === 'model'
      ? // A model on this device in one of its own voices; a language it lacks, the device's
        // voice.
        byModelLanguage(
          reading.model,
          createAudioSpeaker({
            synthesize: synthesizeWithModel({
              t,
              language,
              say: (text, language, signal) =>
                sayOnDevice(
                  reading.model,
                  text,
                  reading.voice,
                  language,
                  signal,
                  sayBoundMs(text.length),
                ),
            }),
          }),
          createBrowserSpeaker({ voice: reading.deviceVoice }),
          locale,
          onOtherLanguage,
        )
      : createBrowserSpeaker({ voice: reading.voice })
}
