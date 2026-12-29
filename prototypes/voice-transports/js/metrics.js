// The measurements. Pure: times come in as milliseconds of one clock (performance.now()), so the
// Node tests drive it with made-up times.

/** Nearest-rank percentile: always a value that was really measured. */
export function percentile(values, p) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!v.length) return null
  return v[Math.max(0, Math.ceil((p / 100) * v.length) - 1)]
}

export function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!v.length) return null
  const mid = v.length >> 1
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

const round = (n) => (Number.isFinite(n) ? Math.round(n) : null)
// A pause inside an answer (between two sentences) is not its end.
const ANSWER_GAP_MS = 2500
const TALKING_GAP_MS = 800
const EARLY_SIGNAL_MS = 1000

/**
 * One run: a connection and everything said over it.
 * Stages: 'talk' (a conversation), 'silent' (the agent talks, the person says nothing: any
 * interruption is false), 'interrupt' (the person cuts in after a cue).
 */
export class Run {
  constructor({ path, config = {}, nextPhrase = () => null, onChange = () => {} }) {
    Object.assign(this, { path, config, nextPhrase, onChange })
    this.connect = { steps: [], totalMs: null, ok: null }
    this.audio = {}
    this.turns = []
    this.interruptions = []
    this.tools = []
    this.errors = []
    this.stage = 'talk'
    this.cueAt = null
    this.cueAnswered = false
    this.speechOverAgent = { talk: 0, silent: 0, interrupt: 0 }
    this.spoken = [] // what the agent was heard saying: { from, to, stage }
    this.missedInterruptions = 0
    this.segment = null // the person's current speech
    this.unanswered = null // the turn that waits for its first sound
    this.speaking = null // the open item of `spoken`
  }

  agentTalking(t) {
    if (this.speaking) return true
    const last = this.spoken.at(-1)
    return !!last && t - last.to < TALKING_GAP_MS
  }

  /** `t` splits what the agent is saying right now, so each stage counts its own part. */
  setStage(stage, t) {
    if (this.speaking && t !== undefined) {
      this.speaking.to = t
      this.speaking = { from: t, to: t, stage }
      this.spoken.push(this.speaking)
    }
    this.stage = stage
    this.cueAt = null
    this.cueAnswered = false
  }

  // --- the person ---

  userSpeechStart(t) {
    this.segment = { from: t, last: t, overAgent: this.agentTalking(t) }
    // The server may notice the voice before the local detector is sure of it.
    const cut = this.interruptions.at(-1)
    if (cut?.onset === null && cut.at - t < EARLY_SIGNAL_MS && t - cut.at < EARLY_SIGNAL_MS) {
      cut.onset = t
      cut.signalAfterMs = Math.max(0, round(cut.at - t))
      if (cut.silentAt !== null) this.#cutHeard(cut, cut.silentAt)
    }
    if (this.segment.overAgent) this.speechOverAgent[this.stage]++
    else this.#openVoiceTurn()
    this.onChange()
  }

  /** The end of the last voiced frame so far: read when the answer starts, not when silence is sure. */
  userSpeechLast(t) {
    if (!this.segment) return
    this.segment.last = Math.max(this.segment.last, t)
    if (this.unanswered?.kind === 'voice') this.unanswered.speechEnd = this.segment.last
  }

  userSpeechEnd(t) {
    this.userSpeechLast(t)
    this.segment = null
    this.onChange()
  }

  /** A text the page itself sent to make the agent talk. */
  prompt(t, text) {
    this.unanswered = this.#turn('prompt', { said: text, promptAt: t })
  }

  #openVoiceTurn() {
    // More speech before any answer is the same turn (a pause inside a phrase).
    if (this.unanswered?.kind !== 'voice') {
      const phrase = this.stage === 'talk' ? this.nextPhrase() : null
      this.unanswered = this.#turn('voice', {
        said: phrase?.text ?? null,
        toolExpected: phrase?.tool ?? null,
      })
    }
    this.unanswered.speechEnd = this.segment.last
  }

  #turn(kind, extra) {
    const turn = {
      n: this.turns.length + 1,
      kind,
      stage: this.stage,
      said: null,
      toolExpected: null,
      recognised: '',
      answer: '',
      toolCalled: false,
      latencyMs: null,
      parts: {},
      ...extra,
    }
    this.turns.push(turn)
    return turn
  }

  // --- the agent ---

  agentSoundStart(t) {
    const previous = this.spoken.at(-1)
    this.speaking = { from: t, to: t, stage: this.stage }
    this.spoken.push(this.speaking)
    const turn = this.unanswered
    if (turn) {
      turn.firstSoundAt = t
      const from = turn.kind === 'voice' ? turn.speechEnd : turn.promptAt
      turn.latencyMs = round(t - from)
      if (turn.latencyMs < 0) {
        turn.note = 'the answer began before the speech ended'
        turn.latencyMs = null
      }
      this.unanswered = null
    } else if (!previous || t - previous.to > ANSWER_GAP_MS) {
      this.#turn('unprompted', { firstSoundAt: t }) // for example "the task is done"
    }
    this.onChange()
  }

  agentSoundEnd(t) {
    if (!this.speaking) return
    this.speaking.to = Math.max(t, this.speaking.from)
    this.speaking = null
    const cut = this.interruptions.at(-1)
    if (cut && cut.silentAt === null) this.#cutHeard(cut, t)
    // Speech that began over the agent and goes on after it is the next turn.
    if (this.segment?.overAgent && !this.unanswered) {
      this.segment.overAgent = false
      this.#openVoiceTurn()
    }
    this.onChange()
  }

  #cutHeard(cut, t) {
    cut.silentAt = t
    if (cut.onset !== null) cut.silentAfterMs = Math.max(0, round(t - cut.onset))
  }

  /** The provider (or, in the chained path, the page) decided the person cut in. */
  interrupted(t, by) {
    if (!this.agentTalking(t)) return null
    const last = this.interruptions.at(-1)
    if (last && last.spokenIndex === this.spoken.length) return null
    let verdict = 'unmarked'
    if (this.stage === 'silent') verdict = 'false'
    // Before the cue nobody spoke; after the answer to the cue the person may still be talking.
    if (this.stage === 'interrupt' && !this.cueAnswered) {
      verdict = this.cueAt !== null && t >= this.cueAt ? 'real' : 'false'
      if (verdict === 'real') this.cueAnswered = true
    }
    const onset = this.segment?.from ?? null
    const cut = {
      stage: this.stage,
      by,
      at: t,
      verdict,
      spokenIndex: this.spoken.length,
      onset,
      signalAfterMs: onset === null ? null : Math.max(0, round(t - onset)),
      silentAfterMs: null,
      silentAt: null,
    }
    this.interruptions.push(cut)
    if (!this.speaking) this.#cutHeard(cut, this.spoken.at(-1).to)
    if (this.segment && !this.unanswered) {
      this.segment.overAgent = false
      this.#openVoiceTurn()
    }
    this.onChange()
    return cut
  }

  markLastInterruption(verdict) {
    const cut = this.interruptions.at(-1)
    if (cut) cut.verdict = verdict
    this.onChange()
  }

  // --- what was said and done ---

  #textTurn(answer) {
    const voice = this.turns.filter((t) => t.kind === 'voice')
    return answer ? this.turns.at(-1) : voice.at(-1)
  }

  userText(text, { append = false } = {}) {
    const turn = this.#textTurn(false)
    if (!turn) return
    if (append) turn.recognised += text
    else turn.recognised = [turn.recognised, text].filter(Boolean).join(' ')
    this.onChange()
  }

  agentText(delta) {
    const turn = this.#textTurn(true)
    if (turn) turn.answer += delta
    this.onChange()
  }

  part(name, ms) {
    const turn = this.#textTurn(true)
    if (turn && !(name in turn.parts)) turn.parts[name] = round(ms)
  }

  toolStart(t, id, title) {
    const turn = this.#textTurn(false) ?? this.turns.at(-1)
    if (turn) turn.toolCalled = true
    this.tools.push({ id, title, turn: turn?.n ?? null, from: t, to: null, status: 'running' })
    this.onChange()
  }

  toolEnd(t, id, status = 'done') {
    const tool = this.tools.find((x) => x.id === id)
    if (tool) Object.assign(tool, { to: t, status })
    this.onChange()
  }

  error(where, text) {
    this.errors.push({ where, text })
    this.onChange()
  }

  // --- results ---

  #heardMs(from, to) {
    let ms = 0
    for (const s of this.spoken) {
      const end = s === this.speaking ? to : s.to
      ms += Math.max(0, Math.min(end, to) - Math.max(s.from, from))
    }
    return ms
  }

  summary() {
    // Only the conversation: the two loudspeaker tests make turns of their own.
    const voice = this.turns.filter((t) => t.kind === 'voice' && t.stage === 'talk')
    const answered = voice.map((t) => t.latencyMs).filter(Number.isFinite)
    const judged = voice.filter((t) => t.toolExpected !== null)
    const silentMs = this.spoken
      .filter((s) => s.stage === 'silent')
      .reduce((n, s) => n + s.to - s.from, 0)
    const falseSilent = this.interruptions.filter(
      (i) => i.stage === 'silent' && i.verdict === 'false',
    ).length
    const real = this.interruptions.filter((i) => i.verdict === 'real')
    return {
      connectMs: this.connect.totalMs,
      connected: this.connect.ok,
      turns: voice.length,
      measuredTurns: answered.length,
      latencyMedianMs: round(median(answered)),
      latencyP95Ms: percentile(answered, 95),
      toolRight: judged.filter((t) => t.toolExpected === t.toolCalled).length,
      toolJudged: judged.length,
      falseInterruptions: this.interruptions.filter((i) => i.verdict === 'false').length,
      silentTestAgentSpeechS: Math.round(silentMs / 1000),
      falsePer5MinOfAgentSpeech: silentMs ? +((falseSilent * 300000) / silentMs).toFixed(2) : null,
      speechHeardOverAgentWhileSilent: this.speechOverAgent.silent,
      realInterruptions: real.length,
      missedInterruptions: this.missedInterruptions,
      interruptionMedianMs: round(median(real.map((i) => i.silentAfterMs))),
      interruptionP95Ms: percentile(
        real.map((i) => i.silentAfterMs),
        95,
      ),
    }
  }

  /** Only named fields: nothing from the connection's options gets in by accident. */
  toJSON() {
    const turn = ({
      n,
      kind,
      stage,
      said,
      recognised,
      answer,
      toolExpected,
      toolCalled,
      ...t
    }) => ({
      ...{ n, kind, stage, said, recognised, answer, toolExpected, toolCalled },
      latencyMs: t.latencyMs,
      partsMs: t.parts,
      ...(t.note && { note: t.note }),
    })
    const cut = ({ stage, by, verdict, signalAfterMs, silentAfterMs }) => ({
      ...{ stage, by, verdict, signalAfterMs, silentAfterMs },
    })
    const tool = ({ title, turn: n, from, to, status }) => ({
      ...{ title, turn: n, status },
      ranMs: to === null ? null : round(to - from),
      agentHeardWhileRunningMs: to === null ? null : round(this.#heardMs(from, to)),
    })
    return {
      path: this.path,
      config: this.config,
      audio: this.audio,
      connect: this.connect,
      summary: this.summary(),
      turns: this.turns.map(turn),
      interruptions: this.interruptions.map(cut),
      tools: this.tools.map(tool),
      errors: this.errors,
    }
  }
}

/** The file to save. Throws rather than write a key. */
export function exportJson({ runs, access, usage, log, secrets, environment }) {
  const text = secrets.redact(
    JSON.stringify(
      {
        format: 'voice-transports/1',
        savedAt: new Date().toISOString(),
        environment,
        access,
        runs,
        usage,
        log,
      },
      null,
      2,
    ),
  )
  if (secrets.isIn(text)) throw new Error('A key is still in the results: nothing was saved.')
  return text
}
