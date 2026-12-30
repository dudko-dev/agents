import { newClip, wordsUpTo, type Clip, type ClipPlayer } from './clip-player.js'
import type { ReaderOutput } from './read-aloud.js'
import type { RealtimeAudio } from './realtime-audio.js'
import type { SynthesizeSpeech } from './speak.js'
import type { SpokenText } from './transport.js'

/** The host's own words (`say`, `ask`) in a realtime transport's voice. */
export interface HostSpeech {
  /** `question`: for approval - before anything else that waits, never spoken over. */
  say(
    text: string,
    context: { question: boolean; onStart?: () => void; signal?: AbortSignal },
  ): Promise<SpokenText>
  /** What plays now is a question for approval. */
  asking(): boolean
  /** The first question that waits or plays, and the first other text. */
  question(): Clip | undefined
  first(): Clip | undefined
  /** Give up everything but the questions. */
  drop(): void
  /** Everything that waits or plays; `end` gives it up too. */
  clips(): Clip[]
  end(): void
}

interface Saying {
  clip: Clip
  settle: (completed: boolean) => void
}

export const createHostSpeech = (deps: {
  player: ClipPlayer
  audio: RealtimeAudio
  closed: () => boolean
  lang: string
  synthesize?: SynthesizeSpeech
  /** Have the model read a text; gives what stops it. */
  read: (text: string, question: boolean, output: ReaderOutput) => () => void
  /** A question began to be heard. */
  onQuestion?: () => void
  /** It was said to its end: a note for the model. */
  note: (text: string) => void
  onError: (err: unknown) => void
}): HostSpeech => {
  const { player, audio, closed } = deps
  let sayings: Saying[] = []
  let questions: Saying[] = []

  const endSaying = (saying: Saying, completed: boolean) => {
    sayings = sayings.filter((s) => s !== saying)
    questions = questions.filter((s) => s !== saying)
    if (player.clip === saying.clip) player.halt()
    saying.settle(completed)
  }

  /** Have `text` spoken into `clip`; gives what stops the making. */
  const voice = (
    text: string,
    question: boolean,
    clip: Clip,
    failed: (err: unknown) => void,
  ): (() => void) => {
    const { synthesize } = deps
    if (synthesize) {
      const controller = new AbortController()
      void (async () => {
        const blob = await synthesize(text, { lang: deps.lang, signal: controller.signal })
        if (!audio.decode) throw new Error('This audio cannot decode what synthesize gives')
        const pcm = await audio.decode(blob)
        if (controller.signal.aborted) return
        if (!pcm.length) throw new Error('synthesize gave no sound')
        player.push(clip, pcm)
        player.complete(clip)
      })().catch((err) => {
        if (!controller.signal.aborted) failed(err)
      })
      return () => controller.abort()
    }
    return deps.read(text, question, {
      push: (pcm) => player.push(clip, pcm),
      end: (exact, err) => (exact ? player.complete(clip) : failed(err)),
    })
  }

  return {
    say: (text, { question, onStart, signal }) =>
      new Promise((resolve) => {
        if (closed() || signal?.aborted || !text.trim())
          return resolve({ completed: !text.trim() && !question, spoken: '' })
        const stop = () => {
          endSaying(saying, false)
          player.pump()
        }
        const saying: Saying = {
          clip: newClip(() => endSaying(saying, true)),
          settle: (completed) => {
            saying.settle = () => {}
            stopMaking()
            signal?.removeEventListener('abort', stop)
            const { heard, samples } = saying.clip
            const spoken = completed
              ? text
              : wordsUpTo(text, samples ? (heard / samples) * 0.99 : 0)
            if (completed)
              deps.note(
                question
                  ? `[The app asked the person aloud: "${text}". The app itself hears their reply; do not act on it.]`
                  : `[The app said to the person aloud: "${text}"]`,
              )
            resolve({ completed, spoken })
          },
        }
        saying.clip.onStart = () => {
          if (question) deps.onQuestion?.()
          onStart?.()
        }
        ;(question ? questions : sayings).push(saying)
        signal?.addEventListener('abort', stop, { once: true })
        const stopMaking = voice(text, question, saying.clip, (err) => {
          endSaying(saying, false)
          if (closed()) return
          if (err !== undefined) deps.onError(err)
          player.pump()
        })
      }),
    asking: () => !!player.clip && questions.some((q) => q.clip === player.clip),
    question: () => questions[0]?.clip,
    first: () => sayings[0]?.clip,
    drop() {
      for (const saying of [...sayings]) endSaying(saying, false)
    },
    clips: () => [...sayings, ...questions].map((s) => s.clip),
    end() {
      for (const saying of [...sayings, ...questions]) endSaying(saying, false)
    },
  }
}
