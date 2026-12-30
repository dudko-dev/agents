// What one session measures. It stands between the library's session and its transport (every
// handler passes through here unchanged) and between the transport and the sound (the same PCM the
// library sends and plays). Times are ms of performance.now().
import { EnergyDetector, toDb } from './energy-detector.js'

/** No words this long after the end of a sound that stopped the agent: it was not a person. */
const WORDS_WITHIN_MS = 1500
/** An older beginning than this has nothing to do with the cut. */
const ONSET_WITHIN_MS = 3000
const SILENT_TEST_MS = 20_000
/** Of 16-bit samples: quieter than this at the start of an answer is not its first sound yet. */
const AUDIBLE = 300

const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
const sorted = (list) => [...list].sort((a, b) => a - b)
export const quantile = (list, q) =>
  list.length ? sorted(list)[Math.min(list.length - 1, Math.floor(q * list.length))] : null
const now = () => performance.now()

export class Measure {
  constructor({ log, onChange, onLevel }) {
    Object.assign(this, { log, onChange, onLevel })
    this.startedAt = null
    this.endedAt = null
    this.turns = 0
    this.latencies = []
    this.bargeIns = []
    this.ownWordsHeard = 0
    this.wordless = 0
    this.reconnects = 0
    this.errors = 0
    this.silentTests = []
    this.micWhileAgentSpeaks = []
    this.micWhileAgentSilent = []

    this.detector = new EnergyDetector()
    this.streamMs = 0
    this.offset = Infinity
    this.agentSpeaking = false
    this.agentTexts = []
    this.utterances = new Map()
  }

  // ── the sound ──

  wrapAudio(inner) {
    let given = { quiet: 0, found: false, heard: false }
    let poll
    const stopPoll = () => {
      clearInterval(poll)
      poll = undefined
    }
    const look = () => {
      const played = inner.playedMs()
      const quietMs = given.quiet / 24
      if (!given.found || played <= quietMs) return
      given.heard = true
      stopPoll()
      this.#agentHeard(now() - (played - quietMs))
    }
    return {
      ...inner,
      open: ({ onAudio, onLost }) =>
        inner.open({
          onLost,
          onAudio: (pcm) => {
            this.#microphone(pcm)
            onAudio(pcm)
          },
        }),
      play: (pcm) => {
        inner.play(pcm)
        if (!given.found) {
          const at = pcm.findIndex((v) => Math.abs(v) > AUDIBLE)
          given.found = at >= 0
          given.quiet += at < 0 ? pcm.length : at
        }
        if (!given.heard) poll ??= setInterval(look, 10)
      },
      silence: () => {
        inner.silence()
        stopPoll()
        given = { quiet: 0, found: false, heard: false }
      },
      close: () => {
        stopPoll()
        inner.close()
      },
    }
  }

  /** 40 ms of what Google hears. The detector runs on the sound's own clock. */
  #microphone(pcm) {
    this.streamMs += pcm.length / 16
    const late = now() - this.streamMs
    // The least delay seen is the clock's offset; it creeps, because two clocks drift, and starts
    // anew after the sound stood still.
    this.offset = late > this.offset + 500 ? late : Math.min(this.offset + 0.002, late)
    const frame = 160
    let sum = 0
    for (let from = 0; from < pcm.length; from += frame) {
      let squares = 0
      for (let i = from; i < from + frame; i++) squares += (pcm[i] / 0x8000) ** 2
      sum += squares
      const t = (this.streamMs - (pcm.length - from) / 16) / 1000
      this.detector.process(Math.sqrt(squares / frame), t, frame / 16_000)
    }
    const db = toDb(Math.sqrt(sum / pcm.length))
    if (this.startedAt !== null)
      (this.agentSpeaking ? this.micWhileAgentSpeaks : this.micWhileAgentSilent).push(db)
    this.onLevel(db)
  }
  /** On the page's clock; null when there was none. */
  #at(seconds) {
    return seconds === null ? null : seconds * 1000 + this.offset
  }

  #agentHeard(at) {
    this.heardAt = at
    const { awaiting } = this
    this.awaiting = undefined
    if (!awaiting) return
    if (awaiting.voicedUntil === null)
      return this.log('First sound: not measured (the page could not tell when you stopped)')
    const ms = Math.round(at - awaiting.voicedUntil)
    this.latencies.push(ms)
    const waited = Math.round(awaiting.endedAt - awaiting.voicedUntil)
    this.log(
      `First sound ${ms} ms after you stopped (Google took ${waited} ms to see that you had)`,
    )
    this.onChange()
  }

  // ── the session ──

  wrapTransport(transport) {
    this.transport = transport
    return {
      ...transport,
      open: (handlers, context) => transport.open(this.#handlers(handlers), context),
    }
  }

  #handlers(to) {
    return {
      ...to,
      onUtteranceStart: (utterance) => {
        const at = now() - utterance.agoMs
        this.utterances.set(utterance.id, { at, endedAt: null })
        const last = this.bargeIns.at(-1)
        // Google said "interrupted" before it said that somebody speaks.
        if (last && last.id === undefined && !last.verdict) last.id = utterance.id
        this.utterance = utterance.id
        to.onUtteranceStart(utterance)
      },
      onUtteranceEnd: (id) => {
        const utterance = this.utterances.get(id)
        if (utterance) utterance.endedAt = now()
        const cut = this.bargeIns.find((b) => b.id === id)
        if (cut && !cut.verdict) this.#judgeLater(cut)
        to.onUtteranceEnd(id)
      },
      onTranscript: (id, text, context) => {
        const utterance = this.utterances.get(id)
        this.utterances.delete(id)
        if (this.utterance === id) this.utterance = undefined
        const said = text.trim()
        const own = this.#isOwn(said)
        if (said) {
          this.log(`You: ${said}`, { private: true, kind: 'you' })
          if (own) {
            this.ownWordsHeard++
            this.log('Those are the words the agent has just said: probably its echo', {
              kind: 'bad',
            })
          }
        } else {
          this.wordless++
          this.log('A sound without words')
        }
        const cut = this.bargeIns.find((b) => b.id === id)
        if (cut) this.#judge(cut, own ? 'own words' : said ? 'person' : 'no words')
        // A turn begun inside this call answers these words.
        this.answering = utterance
        to.onTranscript(id, text, context)
        this.answering = undefined
        this.onChange()
      },
      onTurnStart: (id) => {
        if (this.answering) {
          const { at, endedAt } = this.answering
          const voiced = this.#at(this.detector.lastVoiced)
          this.awaiting = {
            turn: id,
            endedAt,
            voicedUntil: voiced !== null && voiced >= at && voiced <= endedAt ? voiced : null,
          }
        }
        to.onTurnStart(id)
      },
      onTurnEnd: (turn) => {
        if (this.awaiting?.turn === turn.id) this.awaiting = undefined
        this.turns++
        this.agentTexts = [...this.agentTexts.slice(-1), turn.text]
        const { spoken, text, interrupted } = turn
        const cut = interrupted ? ' [cut]' : ''
        this.log(`Agent${cut}: ${(interrupted ? spoken : text) || '(no transcript)'}`, {
          private: true,
          kind: 'agent',
        })
        if (turn.error !== undefined) this.#error(turn.error)
        to.onTurnEnd(turn)
        if (this.silent?.heardMs > 0 && !interrupted) this.#endSilentTest('ended')
        this.onChange()
      },
      onAgentSpeech: (speaking) => {
        this.agentSpeaking = speaking
        to.onAgentSpeech(speaking)
      },
      onBargeIn: () => {
        this.#bargeIn()
        to.onBargeIn()
      },
      onReconnecting: (reconnecting) => {
        if (reconnecting) {
          this.reconnects++
          this.reconnectingAt = now()
          this.log('Connection lost or replaced by Google: connecting again', { kind: 'bad' })
        } else this.log(`Connected again after ${Math.round(now() - this.reconnectingAt)} ms`)
        to.onReconnecting(reconnecting)
        this.onChange()
      },
      onError: (error, context) => {
        // A fatal one ends the session, which tells of it.
        if (!context.fatal) this.#error(error)
        to.onError(error, context)
      },
    }
  }

  #error(error) {
    this.errors++
    this.log(`Error: ${error?.message ?? error}`, { kind: 'bad' })
    this.onChange()
  }

  #bargeIn() {
    const at = now()
    const onset = this.detector.speaking ? this.#at(this.detector.onset) : null
    // Older than the agent's voice, or too old: not what stopped it.
    const timed = onset !== null && onset >= (this.heardAt ?? 0) && at - onset <= ONSET_WITHIN_MS
    const cut = {
      at,
      id: this.utterance,
      playedOnMs: timed ? Math.round(at - onset) : null,
      verdict: undefined,
    }
    this.bargeIns.push(cut)
    this.log(
      `The agent was cut off${timed ? `, ${cut.playedOnMs} ms after the microphone heard a voice` : ''}`,
    )
    if (this.silent) {
      cut.silent = true
      this.#judge(cut, 'silent test')
      this.#endSilentTest('cut')
    } else if (cut.id === undefined) this.#judgeLater(cut)
    this.onChange()
  }
  #judgeLater(cut) {
    clearTimeout(cut.timer)
    cut.timer = setTimeout(() => {
      if (!cut.verdict && this.endedAt === null) this.#judge(cut, 'no words')
    }, WORDS_WITHIN_MS)
  }
  #judge(cut, verdict) {
    clearTimeout(cut.timer)
    // In the silent test nobody spoke, whatever was heard.
    if (cut.verdict === verdict || (cut.silent && cut.verdict)) return
    const before = cut.verdict
    cut.verdict = verdict
    if (verdict !== 'person') this.log(`Suspected self-interruption (${verdict})`, { kind: 'bad' })
    else if (before) this.log('Its words came late: that was you, not the echo')
    this.onChange()
  }
  /** Most of these words are of the agent's last answers. */
  #isOwn(said) {
    const heard = words(said)
    const own = new Set(words(this.agentTexts.join(' ')))
    return heard.length >= 3 && heard.filter((w) => own.has(w)).length / heard.length >= 0.7
  }

  // ── the silent test ──

  /** The agent tells a story and nobody speaks: whatever stops it is its own echo (or a noise). */
  startSilentTest(prompt) {
    this.log('Silent test: say nothing until it is over')
    this.silent = { heardMs: 0 }
    this.silent.timer = setInterval(() => {
      if (this.agentSpeaking) this.silent.heardMs += 200
      if (this.silent.heardMs >= SILENT_TEST_MS) this.#endSilentTest('passed')
    }, 200)
    this.transport.respond({ text: prompt, source: 'owner' })
    this.onChange()
  }
  #endSilentTest(result) {
    if (!this.silent) return
    const { timer, heardMs } = this.silent
    clearInterval(timer)
    this.silent = undefined
    const seconds = Math.round(heardMs / 1000)
    this.silentTests.push({ result, seconds })
    const text = {
      passed: `passed, it spoke for ${seconds} s uncut`,
      cut: `FAILED, the agent was cut off after ${seconds} s`,
      ended: `no answer: the story was over after ${seconds} s, try again`,
      stopped: 'stopped',
    }[result]
    this.log(`Silent test ${text}`, { kind: result === 'cut' ? 'bad' : 'good' })
    this.onChange()
  }

  // ── the numbers ──

  start() {
    this.startedAt = now()
  }
  end() {
    if (this.endedAt !== null) return
    this.endedAt = now()
    this.#endSilentTest('stopped')
  }
  summary() {
    const own = this.bargeIns.filter((b) => b.verdict && b.verdict !== 'person')
    const person = this.bargeIns.filter((b) => b.verdict === 'person')
    const playedOn = person.map((b) => b.playedOnMs).filter((ms) => ms !== null)
    const round = (db) => (db === null ? null : Math.round(db))
    return {
      lengthMs: this.startedAt === null ? 0 : (this.endedAt ?? now()) - this.startedAt,
      turns: this.turns,
      measured: this.latencies.length,
      latencyMedian: quantile(this.latencies, 0.5),
      latencyMax: this.latencies.length ? Math.max(...this.latencies) : null,
      bargeIns: person.length,
      playedOnMedian: quantile(playedOn, 0.5),
      playedOnMax: playedOn.length ? Math.max(...playedOn) : null,
      selfInterruptions: own.length,
      ownWordsHeard: this.ownWordsHeard,
      wordless: this.wordless,
      silentTests: this.silentTests,
      reconnects: this.reconnects,
      errors: this.errors,
      micAgentSpeaksDb: round(quantile(this.micWhileAgentSpeaks, 0.5)),
      micRoomDb: round(quantile(this.micWhileAgentSilent, 0.2)),
    }
  }
}
