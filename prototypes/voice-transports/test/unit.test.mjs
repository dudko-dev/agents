// node --test test/unit.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { Downsampler, EnergyDetector } from '../js/energy-detector.js'
import { Log, Secrets } from '../js/log.js'
import { exportJson, median, percentile, Run } from '../js/metrics.js'
import { PcmJoiner, SentenceSplitter, wav } from '../js/util.js'

test('percentiles are nearest-rank, the median of an even count is the mean of the middle two', () => {
  const values = Array.from({ length: 20 }, (_, i) => (20 - i) * 100)
  assert.equal(percentile(values, 95), 1900)
  assert.equal(percentile([300, 100, 200], 95), 300)
  assert.equal(median(values), 1050)
  assert.equal(median([5, 1, 3]), 3)
  assert.equal(percentile([], 95), null)
  assert.equal(median([null, 7, undefined]), 7)
})

test('the detector: a click is not speech, the end is the last voiced frame', () => {
  const d = new EnergyDetector({ endSilenceMs: 600, minSpeechMs: 120 })
  const events = []
  const loud = (t) => (t >= 0.5 && t < 0.53) || (t >= 1 && t < 2) || (t >= 2.3 && t < 3)
  for (let i = 0; i < 500; i++) {
    const e = d.process(loud(i / 100) ? 0.1 : 0.0005, i / 100, 0.01)
    if (e) events.push([e.type, +e.t.toFixed(2)])
  }
  assert.deepEqual(events, [
    ['start', 1],
    ['end', 3],
  ])
})

test('the detector learns a steady noise instead of calling it speech', () => {
  const d = new EnergyDetector()
  for (let i = 0; i < 1000; i++) d.process(0.0012, i / 100, 0.01) // -58 dB
  assert.ok(d.thresholdDb > -50 && d.thresholdDb < -40, `threshold ${d.thresholdDb}`)
  assert.equal(d.speaking, false)
})

test('down-sampling keeps the length and the level across chunk borders', () => {
  for (const out of [16000, 24000]) {
    const d = new Downsampler(44100, out)
    let n = 0
    for (let i = 0; i < 1000; i++) {
      const part = d.process(new Float32Array(128).fill(0.5))
      n += part.length
      assert.ok(part.every((v) => Math.abs(v - 16383) <= 1))
    }
    assert.ok(Math.abs(n - (128000 * out) / 44100) <= 1, `${n} samples for ${out} Hz`)
  }
})

test('sentences come out whole and early', () => {
  const s = new SentenceSplitter()
  const out = []
  for (const c of 'Да, готово! Это стоит 3.5 рубля. См. ул. Мира… Вопрос? Конец')
    out.push(...s.push(c))
  assert.deepEqual(out, ['Да, готово!', 'Это стоит 3.5 рубля.', 'См.', 'ул. Мира…', 'Вопрос?'])
  assert.deepEqual(s.flush(), ['Конец'])
  assert.deepEqual(s.flush(), [])
})

test('PCM split in the middle of a sample is joined; the WAV header is right', () => {
  const j = new PcmJoiner()
  assert.deepEqual(
    [...j.push(Uint8Array.of(1, 0, 2)), ...j.push(Uint8Array.of(0, 3, 0))],
    [1, 2, 3],
  )
  const w = wav(Int16Array.of(1, 2), 16000)
  assert.equal(new TextDecoder().decode(w.slice(0, 4)), 'RIFF')
  assert.equal(new DataView(w.buffer).getUint32(24, true), 16000)
  assert.equal(w.length, 48)
})

const say = (run, from, to) => (run.userSpeechStart(from), run.userSpeechEnd(to))
const answer = (run, from, to) => (run.agentSoundStart(from), run.agentSoundEnd(to))

test('turns: from the end of speech to the first sound, once per answer', () => {
  const run = new Run({ path: 'gemini', nextPhrase: () => ({ text: 'Привет', tool: false }) })
  say(run, 1000, 2000)
  say(run, 2400, 3000) // a pause inside the phrase: the same turn
  answer(run, 3700, 5000)
  answer(run, 5400, 6000) // the answer's second sentence
  say(run, 9000, 10000)
  answer(run, 11200, 12000)
  answer(run, 20000, 21000) // nobody asked
  assert.deepEqual(
    run.turns.map((t) => [t.kind, t.latencyMs]),
    [
      ['voice', 700],
      ['voice', 1200],
      ['unprompted', null],
    ],
  )
  const s = run.summary()
  assert.equal(s.latencyMedianMs, 950)
  assert.equal(s.latencyP95Ms, 1200)
  assert.equal(s.toolRight, 2)
})

test('an answer that starts before the detector is sure of the silence is still timed', () => {
  const run = new Run({ path: 'gemini' })
  run.userSpeechStart(1000)
  run.userSpeechLast(2000)
  run.agentSoundStart(2450)
  run.userSpeechEnd(2000)
  assert.equal(run.turns[0].latencyMs, 450)
})

test('interruptions: false while silent, real after the cue, one per cut', () => {
  const run = new Run({ path: 'gemini' })
  run.setStage('silent')
  run.prompt(0, 'long')
  run.agentSoundStart(500)
  run.userSpeechStart(60500) // the echo
  run.interrupted(60700, 'server')
  run.interrupted(60710, 'server')
  run.agentSoundEnd(60500)
  run.setStage('interrupt')
  run.prompt(70000, 'long')
  run.agentSoundStart(70500)
  run.cueAt = 73500
  run.userSpeechStart(74000)
  run.interrupted(74300, 'server')
  run.agentSoundEnd(74350)
  const s = run.summary()
  assert.equal(run.interruptions.length, 2)
  assert.equal(s.falsePer5MinOfAgentSpeech, 5)
  assert.equal(s.speechHeardOverAgentWhileSilent, 1)
  assert.equal(s.interruptionMedianMs, 350)
  assert.equal(run.interruptions[1].signalAfterMs, 300)
  assert.equal(s.turns, 0) // the tests' own turns are not in the conversation's numbers
})

test('an interruption with nothing audible is not one; before the cue it is false', () => {
  const run = new Run({ path: 'gemini' })
  assert.equal(run.interrupted(1000, 'server'), null)
  run.setStage('interrupt')
  run.agentSoundStart(2000)
  assert.equal(run.interrupted(2500, 'server').verdict, 'false')
})

test('the server may hear the person before the local detector does', () => {
  const run = new Run({ path: 'gemini' })
  run.setStage('interrupt')
  run.agentSoundStart(1000)
  run.cueAt = 4000
  run.interrupted(4550, 'server')
  run.userSpeechStart(4500) // reported later, about an earlier moment
  run.agentSoundEnd(4700)
  const [cut] = run.interruptions
  assert.deepEqual([cut.verdict, cut.signalAfterMs, cut.silentAfterMs], ['real', 50, 200])
})

test('an answer that goes on when a test ends is split between the stages', () => {
  const run = new Run({ path: 'gemini' })
  run.setStage('silent', 0)
  run.agentSoundStart(1000)
  run.setStage('talk', 11000)
  assert.equal(run.summary().silentTestAgentSpeechS, 10)
  run.agentSoundEnd(30000)
  assert.equal(run.summary().silentTestAgentSpeechS, 10)
})

test('the running task: how long the agent was heard meanwhile', () => {
  const run = new Run({ path: 'gemini', nextPhrase: () => ({ text: 'x', tool: true }) })
  say(run, 0, 1000)
  run.toolStart(1500, 'a', 'Отчёт')
  answer(run, 2000, 3000)
  run.toolEnd(11500, 'a')
  const [tool] = run.toJSON().tools
  assert.deepEqual([tool.ranMs, tool.agentHeardWhileRunningMs], [10000, 1000])
  assert.equal(run.summary().toolRight, 1)
})

test('no key reaches the log or the file', () => {
  const secrets = new Secrets()
  const key = 'plain+key/with=signs'
  secrets.add(key)
  const log = new Log(secrets)
  log.error(`refused ${key}`, { url: `wss://x?key=${encodeURIComponent(key)}` })
  log.error(
    'Incorrect API key provided: sk-ab***yz, AIzaSyUnregistered, auth_tokens/abc-1, sutkn_9',
  )
  const run = new Run({ path: 'chained' })
  run.error('Connect', `the provider repeats ${key}`)
  const text = exportJson({ runs: [run], access: [], log: log.entries, secrets, environment: {} })
  for (const bad of [key, encodeURIComponent(key), 'sk-ab', 'AIza', 'abc-1', 'sutkn']) {
    assert.ok(!text.includes(bad), bad)
  }
  assert.ok(text.includes('the provider repeats [redacted]'))
})
