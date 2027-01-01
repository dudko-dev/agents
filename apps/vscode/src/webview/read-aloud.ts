// Read aloud in the chat: a Listen button on each finished answer (`<dd-agent-chat>`'s `readAloud`
// option). Two voices, as the person's `dudkoAgent.readAloud.engine` says: this computer's
// (`speechSynthesis`, here in the webview), or a provider's, made by the host (`speech.ts`) and
// played here from a `blob:` URL. No button where there is nothing to read with: a computer
// without a voice (VS Code on Linux usually has none), a provider without a key, `off`.
//
// There is no microphone here: VS Code gives a webview none, so no dictation and no voice mode.
import {
  createAudioSpeaker,
  createBrowserSpeaker,
  speechSynthesisSupported,
  type SpeakText,
} from '@dudko.dev/agent-web-ui'
import type { HostMessage, WebviewMessage } from '../protocol.ts'
import { readAloudEngineOf, type SetupState } from '../setup-names.ts'

/** Characters of one piece: its audio goes back in one message. */
const PIECE_CHARS = 1000

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => {
  const raw = atob(base64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export const createReadAloud = (
  post: (message: WebviewMessage) => void,
  state: () => SetupState | undefined,
  /** The voices of this computer came (or went): ask `speaker()` again. */
  onVoices: () => void,
) => {
  const pending = new Map<string, { resolve: (audio: Blob) => void; reject: (e: Error) => void }>()
  let n = 0

  const provider = createAudioSpeaker({
    maxChars: PIECE_CHARS,
    synthesize: (text, { signal }) =>
      new Promise<Blob>((resolve, reject) => {
        const id = `speak-${Date.now().toString(36)}-${(n += 1)}`
        pending.set(id, { resolve, reject })
        signal.addEventListener('abort', () => {
          if (!pending.delete(id)) return
          post({ type: 'speak-cancel', id })
          reject(new DOMException('stopped', 'AbortError'))
        })
        post({ type: 'speak', id, text })
      }),
  })
  const device = createBrowserSpeaker()

  // Chromium reads its voices after the page is up.
  if (speechSynthesisSupported()) speechSynthesis.addEventListener?.('voiceschanged', onVoices)

  return {
    /** What reads an answer now; `undefined`: no Listen button. */
    speaker: (): SpeakText | undefined => {
      const now = state()
      if (!now) return undefined
      const engine = readAloudEngineOf(now.prefs['readAloud.engine'])
      if (engine === 'off') return undefined
      if (engine === 'device') {
        return speechSynthesisSupported() && speechSynthesis.getVoices().length > 0
          ? device
          : undefined
      }
      return now.keys[engine] ? provider : undefined
    },
    receive: (message: Extract<HostMessage, { type: 'speech' }>): void => {
      const waiting = pending.get(message.id)
      if (!waiting) return
      pending.delete(message.id)
      if (message.audio && message.mediaType) {
        waiting.resolve(new Blob([bytesOf(message.audio)], { type: message.mediaType }))
      } else waiting.reject(new Error(message.error ?? 'Could not read it aloud.'))
    },
  }
}
