import { connectGeminiLive, type LiveConnectionDeps } from './gemini-live-connection.js'
import { readAloud, READING_INSTRUCTIONS, toRead, type ReaderOutput } from './read-aloud.js'
import { decodePcm } from './realtime-audio.js'

/** Have Gemini read `text`, on a connection of its own; gives what stops it. */
export const readWithGeminiLive = (
  deps: LiveConnectionDeps,
  setup: Record<string, unknown>,
  text: string,
  output: ReaderOutput,
): (() => void) =>
  readAloud({ setTimer: deps.setTimer, provider: 'Gemini Live' }, text, output, (on) => {
    const connection = connectGeminiLive(
      deps,
      { ...setup, systemInstruction: { parts: [{ text: READING_INSTRUCTIONS }] } },
      {
        ready: () => {
          connection.send({ realtimeInput: { text: toRead(text) } })
          on.asked()
        },
        message: ({ serverContent: content }) => {
          if (!content) return
          on.alive()
          const last = !!(content.generationComplete || content.turnComplete || content.interrupted)
          const words = content.outputTranscription?.text
          if (words || last) on.words(words ?? '', last)
          for (const { inlineData } of content.modelTurn?.parts ?? [])
            if (inlineData?.data) on.sound(decodePcm(inlineData.data))
          if (last) on.done()
        },
        closed: (error) => on.failed(error),
      },
    )
    return () => connection.close()
  })
