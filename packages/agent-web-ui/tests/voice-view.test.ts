import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultLabels, MicError } from '../dist/index.js'
import {
  formatVoiceClock,
  GeminiDuplexError,
  GeminiLiveError,
  OpenAIRealtimeError,
  voiceApprovalSayText,
  voiceAssistantName,
  voiceCaption,
  voiceHintText,
  voiceStatusText,
  voicePhaseOf,
  voiceProblemOf,
  voiceViewStateOf,
  type VoiceViewState,
} from '../dist/voice-session.js'

const on = (over: Partial<VoiceViewState> = {}): VoiceViewState => ({
  status: 'listening',
  working: false,
  microphone: 'on',
  reconnecting: false,
  hearing: false,
  approval: undefined,
  closing: undefined,
  error: undefined,
  elapsedSeconds: 0,
  heard: '',
  said: '',
  level: 0,
  autopilot: false,
  ...over,
})
const asked = (waiting: boolean) => ({
  id: 'a',
  question: 'Create the file?',
  attempt: 1,
  strict: 'off' as const,
  waiting,
})

test('the phase: what the conversation is doing, in the order that matters', () => {
  const cases: [Partial<VoiceViewState>, string][] = [
    [{}, 'listening'],
    [{ status: 'thinking' }, 'thinking'],
    [{ status: 'speaking' }, 'speaking'],
    [{ microphone: 'opening', status: 'idle' }, 'opening'],
    [{ reconnecting: true, status: 'speaking' }, 'reconnecting'],
    [{ closing: 'silence', reconnecting: true }, 'closing'],
    [{ working: true }, 'working'],
    [{ working: true, hearing: true }, 'listening'],
    [{ working: true, status: 'speaking' }, 'speaking'],
    // The question being said is speech; then its answer is waited for, work or not.
    [{ approval: asked(false), status: 'speaking' }, 'speaking'],
    [{ approval: asked(true), working: true }, 'waiting'],
    [{ approval: asked(true), status: 'thinking' }, 'thinking'],
    [{ microphone: 'off', status: 'idle' }, 'off'],
    [{ microphone: 'off', status: 'idle', error: new Error('x') }, 'error'],
    [{ microphone: 'off', status: 'idle', problem: 'network' }, 'error'],
    // A problem never hides an open microphone.
    [{ error: new Error('x'), problem: 'network' }, 'listening'],
  ]
  for (const [over, phase] of cases)
    assert.equal(voicePhaseOf(on(over)), phase, JSON.stringify(over))
})

test('why it failed, from the error the session kept', () => {
  const dom = (name: string) => Object.assign(new Error(name), { name })
  const cases: [unknown, string][] = [
    [new MicError('not-allowed'), 'not-allowed'],
    [new MicError('audio-capture'), 'no-microphone'],
    [new MicError('busy'), 'busy'],
    [new MicError('unsupported'), 'unsupported'],
    [new MicError('failed'), 'unknown'],
    [dom('NotAllowedError'), 'not-allowed'],
    [dom('NotFoundError'), 'no-microphone'],
    [dom('NotReadableError'), 'busy'],
    [dom('AbortError'), 'unknown'],
    [new Error('The microphone was lost'), 'lost'],
    [new Error('The sound was stopped by the browser or the system'), 'lost'],
    [new GeminiLiveError('The connection to Gemini Live could not be made'), 'network'],
    [new OpenAIRealtimeError('The connection to OpenAI could not be made'), 'network'],
    [new OpenAIRealtimeError('OpenAI Realtime closed the connection (1006)', 1006), 'network'],
    [new OpenAIRealtimeError('Incorrect API key', 'invalid_api_key'), 'unknown'],
    [new GeminiDuplexError('The connection to Gemini Duplex could not be made'), 'network'],
    [new GeminiDuplexError('Gemini Duplex refused (503)', 503), 'network'],
    [new GeminiDuplexError('Gemini Duplex refused (401)', 401), 'unknown'],
    [new TypeError('Failed to fetch'), 'network'],
    [new TypeError('Load failed'), 'network'],
    [new TypeError('x is not a function'), 'unknown'],
    [new Error('anything'), 'unknown'],
    ['a string', 'unknown'],
    [undefined, 'unknown'],
  ]
  for (const [error, problem] of cases)
    assert.equal(voiceProblemOf(error), problem, String((error as Error)?.message ?? error))
})

test('the running time', () => {
  assert.equal(formatVoiceClock(0), '0:00')
  assert.equal(formatVoiceClock(7.9), '0:07')
  assert.equal(formatVoiceClock(760), '12:40')
  assert.equal(formatVoiceClock(3723), '1:02:03')
  assert.equal(formatVoiceClock(-5), '0:00')
  assert.equal(formatVoiceClock(Number.NaN), '0:00')
})

test('a session snapshot with the host’s part is a view state', () => {
  const state = voiceViewStateOf(
    {
      status: 'speaking',
      working: false,
      microphone: 'on',
      reconnecting: false,
      hearing: false,
      approval: undefined,
      closing: undefined,
      error: undefined,
    },
    { elapsedSeconds: 3, heard: 'a', said: 'b', level: 0.5, autopilot: true },
  )
  assert.equal(voicePhaseOf(state), 'speaking')
  assert.equal(state.said, 'b')
  assert.equal(state.autopilot, true)
})

test('the state line and the hint say what is going on, and why it failed', () => {
  const L = defaultLabels.voice
  const line = (over: Partial<VoiceViewState>) => voiceStatusText(on(over), defaultLabels)
  const hint = (over: Partial<VoiceViewState>) => voiceHintText(on(over), defaultLabels)
  assert.equal(line({}), L.listening)
  assert.equal(line({ muted: true }), L.muted)
  assert.equal(line({ working: true }), L.working)
  assert.equal(line({ approval: asked(true) }), L.waiting)
  assert.equal(line({ closing: 'silence' }), L.closingSilence)
  assert.equal(line({ closing: 'max-duration' }), L.closingTime)
  assert.equal(line({ closing: 'error' }), L.closing)
  assert.equal(line({ microphone: 'off' }), '')
  const failed = (error: unknown) => ({ microphone: 'off', status: 'idle', error }) as const
  assert.equal(line(failed(new MicError('not-allowed'))), L.errorPermission)
  assert.equal(hint(failed(new MicError('not-allowed'))), defaultLabels.micDenied)
  assert.equal(line(failed(new MicError('busy'))), L.errorMicrophone)
  assert.equal(hint(failed(new MicError('busy'))), defaultLabels.micBusy)
  assert.equal(line(failed(new Error('The microphone was lost'))), L.errorLost)
  assert.equal(line(failed(new TypeError('Failed to fetch'))), L.errorNetwork)
  assert.equal(hint(failed(new TypeError('Failed to fetch'))), L.networkHint)
  assert.equal(line(failed(new Error('x'))), L.errorUnknown)
  assert.equal(line({ microphone: 'off', problem: 'network' }), L.errorNetwork)
  assert.equal(hint({ status: 'speaking' }), L.hintSpeaking)
  assert.equal(hint({ status: 'speaking', voiceInterrupts: true }), L.hintSpeaking)
  assert.equal(hint({ status: 'speaking', voiceInterrupts: false }), L.hintSpeakingNoVoice)
  assert.equal(hint({ working: true }), '')
  assert.equal(hint({ muted: true }), '')
})

test('the words shown follow who is talking', () => {
  const words = { heard: 'mine', heardInterim: 'so far', said: 'theirs' }
  const shown = (over: Partial<VoiceViewState>) => voiceCaption(on({ ...words, ...over }))
  assert.deepEqual(shown({}), { text: 'mine', interim: 'so far' })
  assert.deepEqual(shown({ status: 'thinking' }), { text: 'mine', interim: 'so far' })
  assert.deepEqual(shown({ status: 'speaking' }), { text: 'theirs', interim: '' })
  assert.deepEqual(shown({ closing: 'silence' }), { text: 'theirs', interim: '' })
  assert.deepEqual(shown({ working: true }), { text: '', interim: '' })
  assert.deepEqual(shown({ reconnecting: true }), { text: '', interim: '' })
})

test('the assistant is called by the name it is given, else by the label', () => {
  const L = defaultLabels
  assert.equal(voiceAssistantName(on(), L), L.voice.assistantName)
  assert.equal(voiceAssistantName(on({ assistantName: '  ' }), L), L.voice.assistantName)
  assert.equal(voiceAssistantName(on({ assistantName: ' Ada ' }), L), 'Ada')
})

test('what to say to a request for approval', () => {
  const L = defaultLabels.voice
  const say = { allow: 'yes, create it', deny: 'no' }
  assert.equal(voiceApprovalSayText(asked(true), defaultLabels), L.sayYesOrNo)
  assert.equal(
    voiceApprovalSayText({ ...asked(true), say }, defaultLabels),
    L.say(say.allow, say.deny),
  )
  assert.equal(
    voiceApprovalSayText({ ...asked(true), strict: 'code', say }, defaultLabels),
    L.sayCode,
  )
  assert.equal(
    voiceApprovalSayText({ ...asked(true), strict: 'button-only', say }, defaultLabels),
    L.buttonOnly,
  )
})
