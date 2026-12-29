// Speech-to-text, a streaming chat model, text-to-speech: plain requests, sentence by sentence.
// ElevenLabs is the same chain with its own two ends (realtime recognition over a WebSocket).
import {
  elevenListen,
  elevenSpeak,
  elevenSpeakSocket,
  elevenToken,
  googleChat,
  googleHistory,
  googleSpeak,
  googleTranscribe,
  micChunk64,
  openaiChat,
  openaiHistory,
  openaiSpeak,
  openaiTranscribe,
  parse,
} from '../providers.js'
import { concatInt16, SentenceSplitter } from '../util.js'
import { Transport } from './base.js'

const RATE = 16000
const PRE_ROLL_CHUNKS = 10 // 400 ms before the detector was sure

/** One sentence to speech with the chosen provider: also what the access check calls. */
export async function speak({ options, keys, secrets, text, signal, onPcm }) {
  const { tts, ttsModel: model, ttsVoice: voice, elevenTts } = options
  const o = { key: keys[tts], model, voice, text, signal, onPcm }
  if (tts === 'openai') return openaiSpeak(o)
  if (tts === 'google') return googleSpeak(o)
  if (!elevenTts || elevenTts === 'http') return elevenSpeak(o)
  if (elevenTts === 'ws-key') return elevenSpeakSocket(o)
  const token = secrets.add(await elevenToken(o.key, 'tts_websocket'))
  return elevenSpeakSocket({ ...o, token })
}

export class Chained extends Transport {
  static pcmRate = RATE

  async connect() {
    this.format = this.options.llm === 'google' ? googleHistory : openaiHistory
    this.history = []
    this.recent = []
    this.pending = [] // recognised, not answered yet
    this.tasksDone = []
    if (this.options.stt === 'elevenlabs') await this.#listen()
    else this.host.log.info('Nothing to connect: every request opens its own connection')
  }

  // --- hearing ---

  async #listen() {
    const { secrets } = this.host
    const token = secrets.add(
      await this.step('ElevenLabs: mint a single-use token with the key', () =>
        elevenToken(this.keys.elevenlabs, 'realtime_scribe'),
      ),
    )
    const { sttModel: model, commit } = this.options
    const { ws } = await this.step('ElevenLabs: speech-to-text WebSocket, session_started', () =>
      elevenListen({ token, model, commit }),
    )
    this.ws = ws
    ws.onmessage = ({ data }) => this.#heard(parse(data))
    ws.onclose = (e) => this.lost('ElevenLabs speech-to-text', e)
  }

  mic(chunk) {
    if (this.ws) {
      this.#sendAudio(chunk, false)
      return
    }
    this.recent.push(chunk)
    if (!this.recording && this.recent.length > PRE_ROLL_CHUNKS) this.recent.shift()
  }

  #sendAudio(chunk, commit) {
    if (this.ws.readyState !== WebSocket.OPEN) return
    const message = { audio_base_64: micChunk64(chunk), commit, sample_rate: RATE }
    this.ws.send(JSON.stringify({ message_type: 'input_audio_chunk', ...message }))
  }

  #heard(m) {
    if ('error' in m) return this.fail('ElevenLabs speech-to-text', JSON.stringify(m))
    if (m.message_type === 'committed_transcript' && m.text.trim()) this.#recognised(m.text.trim())
  }

  userStart() {
    this.recording = true
    const { audio, run, now } = this.host
    // Our own barge-in: the detector heard speech while the agent talks (or is about to).
    if (audio.player.busy || run.agentTalking(now())) {
      audio.player.stop()
      this.interrupted('page')
    }
    this.answering?.abort(new Error('interrupted'))
  }

  async userEnd() {
    this.recording = false
    if (this.ws) {
      if (this.options.commit === 'manual') this.#sendAudio(new Int16Array(RATE / 25), true)
      return
    }
    const pcm = concatInt16(this.recent)
    this.recent = []
    const from = this.host.now()
    try {
      const { stt, sttModel: model } = this.options
      const transcribe = stt === 'google' ? googleTranscribe : openaiTranscribe
      const text = await transcribe({ key: this.keys[stt], model, pcm, rate: RATE })
      this.host.run.part('recognition', this.host.now() - from)
      if (text) this.#recognised(text)
      else {
        this.host.log.info('Nothing recognised in the last speech')
        if (this.pending.length && !this.recording) this.#answer() // an earlier part waits
      }
    } catch (e) {
      this.fail('Speech-to-text', e)
    }
  }

  #recognised(text) {
    if (this.closed) return
    this.host.run.userText(text)
    this.pending.push(text)
    // With turn prediction Scribe decides that the turn is over, sooner than the local detector.
    if (!this.recording || this.options.commit === 'turn_prediction') this.#answer()
  }

  say(text) {
    this.pending.push(text)
    this.#answer()
  }

  // --- answering ---

  async #answer() {
    this.answering?.abort(new Error('replaced'))
    this.host.audio.player.stop() // a new question: the old answer is over
    const stop = (this.answering = new AbortController())
    const { signal } = stop
    try {
      this.history.push(this.format.user(this.pending.splice(0).join(' ')))
      const speech = this.#speech(signal)
      const chat = this.options.llm === 'google' ? googleChat : openaiChat
      const { llm, llmModel: model } = this.options
      const from = this.host.now()
      let called = true
      // A second pass only after a function call; three is a stop for a model that never ends.
      for (let pass = 0; called && pass < 3; pass++) {
        called = false
        const request = {
          key: this.keys[llm],
          model,
          history: this.history,
          signal,
          maxTokens: this.options.maxTokens,
        }
        const splitter = new SentenceSplitter()
        const results = []
        for await (const event of chat(request)) {
          if (event.text) {
            this.host.run.part('firstToken', this.host.now() - from)
            this.host.run.agentText(event.text)
            for (const s of splitter.push(event.text)) speech.add(s)
          }
          if (event.call) {
            called = true
            this.#task(event.call)
            const note = 'You will be told when it is done.'
            results.push(this.format.result(event.call, { status: 'started', note }))
          }
        }
        this.history.push(...results)
        for (const s of splitter.flush()) speech.add(s)
        this.host.run.part('firstSentence', this.host.now() - from)
      }
      await speech.finish()
    } catch (e) {
      if (!signal.aborted) this.fail('Answer', e)
    } finally {
      if (this.answering === stop) this.answering = null
      if (!signal.aborted) this.#tellTasks()
    }
  }

  /** Synthesis of the sentences: requested at once, played in order. */
  #speech(signal) {
    const { player } = this.host.audio
    const { secrets, run, now } = this.host
    let previous = Promise.resolve()
    const add = (text) => {
      const from = now()
      const waiting = []
      let turn = false // it is this sentence's turn to sound
      const play = (pcm) => {
        if (!signal.aborted) player.enqueue(pcm)
      }
      const made = speak({
        ...{ options: this.options, keys: this.keys, secrets, text, signal },
        onPcm: (pcm) => {
          run.part('firstSynthesisedAudio', now() - from)
          if (turn) play(pcm)
          else waiting.push(pcm)
        },
      })
      made.catch(() => {}) // reported below, in order
      previous = previous.then(() => {
        turn = true
        waiting.splice(0).forEach(play)
        return made
      })
      previous.catch(() => {})
    }
    return { add, finish: () => previous }
  }

  #task(call) {
    this.runTask(call, (result) => {
      if (result.error) return
      this.tasksDone.push(result.summary)
      if (!this.answering && !this.recording) this.#tellTasks()
    })
  }

  #tellTasks() {
    if (this.closed || !this.tasksDone.length) return
    if (this.host.audio.player.busy) return void setTimeout(() => this.#tellTasks(), 300)
    if (this.recording || this.answering) return
    this.say(
      `[Сообщение программы, не человека] ${this.tasksDone.splice(0).join(' ')} Скажи об этом.`,
    )
  }

  close() {
    super.close()
    this.answering?.abort(new Error('closed'))
    this.ws?.close(1000)
  }
}
