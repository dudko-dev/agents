// One connection: the microphone, the transport and the Run that measures them, and the two
// loudspeaker tests over it.
import { AudioEngine } from './audio.js'
import { Run } from './metrics.js'
import { LONG_PROMPTS } from './phrases.js'
import { Chained } from './transports/chained.js'
import { GeminiLive } from './transports/gemini-live.js'
import { OpenAIRealtime } from './transports/openai-realtime.js'
import { sleep } from './util.js'

const TRANSPORTS = {
  gemini: GeminiLive,
  realtime: OpenAIRealtime,
  chained: Chained,
  elevenlabs: Chained,
}

const now = () => performance.now()

export class Session {
  /** `config`: what goes into the results (never a key). `ui`: onChange, onLevel, cue, onLost. */
  constructor({ path, config, keys, log, secrets, nextPhrase, ui }) {
    Object.assign(this, { path, config, log, ui, stop: new AbortController() })
    this.run = new Run({ path, config, nextPhrase, onChange: ui.onChange })
    this.audio = new AudioEngine(log)
    const Kind = TRANSPORTS[path]
    this.pcmRate = Kind.pcmRate
    this.transport = new Kind(
      {
        ...{ audio: this.audio, run: this.run, log, secrets, now },
        toolMs: config.toolMs,
        lost: () => ui.onLost(),
      },
      config,
      keys,
    )
  }

  async open() {
    const { run, audio, transport, config } = this
    try {
      this.#listen()
      await audio.open({
        echo: config.echo,
        pcmRate: this.pcmRate,
        detector: { endSilenceMs: config.localSilenceMs },
      })
      run.audio = audio.info
      const from = now()
      await transport.connect()
      run.connect.totalMs = Math.round(now() - from)
      run.connect.ok = true
      this.ready = true
    } catch (e) {
      run.audio = audio.info ?? {}
      run.connect.ok = false
      transport.fail('Connect', e)
      await this.close()
      throw e
    } finally {
      this.ui.onChange()
    }
  }

  #listen() {
    const { run, audio, transport } = this
    const on = (type, then) =>
      audio.addEventListener(type, ({ detail }) => this.ready && then(detail))
    on('mic', (chunk) => transport.mic(chunk))
    on('level', (level) => {
      if (level.lastVoiced !== null) run.userSpeechLast(level.lastVoiced)
      this.ui.onLevel(level)
    })
    on('userstart', (t) => {
      run.userSpeechStart(t)
      transport.userStart()
    })
    on('userend', (t) => {
      run.userSpeechEnd(t)
      transport.userEnd()
    })
    on('agentstart', (t) => run.agentSoundStart(t))
    on('agentend', (t) => run.agentSoundEnd(t))
  }

  #longAnswer(i) {
    const text = LONG_PROMPTS[i % LONG_PROMPTS.length]
    this.run.prompt(now(), text)
    this.transport.say(text)
  }

  async #until(condition, ms) {
    const end = now() + ms
    while (now() < end) {
      if (condition()) return true
      await sleep(50, this.stop.signal)
    }
    return false
  }

  #quietFor(ms) {
    const { run } = this
    const t = now()
    return !run.agentTalking(t) && !run.segment && t - (run.spoken.at(-1)?.to ?? 0) > ms
  }

  async #quiet() {
    this.ui.cue('Waiting for the agent to finish...')
    await this.#until(() => this.#quietFor(1000), 180000)
  }

  /** The agent talks, the person is silent: whatever interrupts it is its own echo. */
  async silentTest(seconds) {
    await this.#quiet()
    this.run.setStage('silent', now())
    this.ui.cue(`Say NOTHING for ${seconds} s. Loudspeakers on, no headphones.`)
    const end = now() + seconds * 1000
    try {
      for (let i = 0; now() < end; i++) {
        this.#longAnswer(i)
        const heard = this.run.spoken.length
        const started = () => this.run.spoken.length > heard
        if (!(await this.#until(started, 15000))) {
          this.log.error('Silent test: the agent did not start talking in 15 s')
        }
        await this.#until(() => now() > end || this.#quietFor(3000), end - now() + 1000)
      }
    } finally {
      this.#endTest()
    }
  }

  /** The person cuts in after a cue, `times` times. */
  async interruptTest(times) {
    const { run } = this
    try {
      await this.#quiet()
      for (let i = 0; i < times; i++) {
        run.setStage('interrupt', now())
        this.ui.cue(`${i + 1} of ${times}: wait...`)
        const heard = run.spoken.length
        this.#longAnswer(i)
        if (!(await this.#until(() => run.spoken.length > heard, 15000))) {
          this.log.error('Interruption test: the agent did not start talking in 15 s')
          continue
        }
        await sleep(3000, this.stop.signal)
        const before = run.interruptions.length
        run.cueAt = now()
        this.ui.cue(`${i + 1} of ${times}: CUT IN NOW - say «Стоп, подожди»`, true)
        const cut = () => run.interruptions.slice(before).some((c) => c.verdict === 'real')
        if (!(await this.#until(cut, 8000))) {
          run.missedInterruptions++
          this.log.error('Interruption test: nothing interrupted the agent within 8 s of the cue')
        }
        this.ui.cue(`${i + 1} of ${times}: thanks, now stay silent`)
        await this.#until(() => this.#quietFor(2000), 60000)
      }
    } finally {
      this.#endTest()
    }
  }

  #endTest() {
    this.run.setStage('talk', now())
    this.ui.cue('')
  }

  async close() {
    this.ready = false
    this.stop.abort(new Error('disconnected'))
    this.run.agentSoundEnd(now())
    this.transport.close()
    await this.audio.close()
  }
}
