import { useEffect, useState } from 'react'
import type { SpeechVoiceLike } from '@dudko.dev/agent-web-ui'

/**
 * The browser's voices (`speechSynthesis.getVoices()`), kept current: most browsers fill the list
 * after the page loads (`voiceschanged`). Empty where there is no `speechSynthesis`.
 */
export const useSpeechVoices = (): SpeechVoiceLike[] => {
  const synth =
    typeof globalThis !== 'undefined'
      ? (globalThis as unknown as { speechSynthesis?: SpeechSynthesis }).speechSynthesis
      : undefined
  const read = (): SpeechVoiceLike[] => {
    try {
      return (synth?.getVoices() ?? []).map((v) => ({
        voiceURI: v.voiceURI,
        name: v.name,
        lang: v.lang,
        localService: v.localService,
        default: v.default,
      }))
    } catch {
      return []
    }
  }
  const [voices, setVoices] = useState<SpeechVoiceLike[]>(read)
  useEffect(() => {
    if (!synth) return
    const update = () => setVoices(read())
    update()
    synth.addEventListener?.('voiceschanged', update)
    return () => synth.removeEventListener?.('voiceschanged', update)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [synth])
  return voices
}
