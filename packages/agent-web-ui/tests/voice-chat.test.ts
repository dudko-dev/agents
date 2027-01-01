// A conversation that drives a chat, by the chain: what is said runs the chat, its answer is said,
// both are the chat's messages; consent with and without autopilot; stopping, steering, questions;
// what ends it and what it lets go. Over a real core with a scripted model.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadVoiceWords } from '../dist/locales/voice.js'
import { ANSWER, chained, chatOf, fakeChat, until } from './helpers/voice-chat.ts'

const words = (messages: string[]) => messages.join('\n')
type Ctx = ReturnType<typeof chained>

/** Until the conversation is done with all it was doing. */
const rest = async (h: Ctx, chat: Awaited<ReturnType<typeof chatOf>>['chat']) => {
  await until(() => !chat.getSnapshot().isRunning, 'the run')
  await h.tick()
  await h.tick()
}
const asked = (h: Ctx, chat: Awaited<ReturnType<typeof chatOf>>['chat']) =>
  until(() => chat.getSnapshot().pendingApprovals.length > 0, 'a request')

test('guard: a run of another chat asks the conversation nothing and changes nothing of it', async () => {
  const c = await chatOf({ askUser: true }, undefined, { backgroundRuns: true })
  const other = (sessionId: string, goal: string) => {
    c.chat.loadChat({ sessionId, messages: [] })
    void c.chat.run(goal)
  }
  c.chat.setApprovalMode('ask-writes')
  other('writes', 'write it')
  other('asks', 'choose one')
  await until(() => c.chat.getSnapshot().pendingQuestions.length === 1, 'its question')
  c.chat.loadChat({ sessionId: c.sessionId, messages: [] })
  c.chat.setApprovalMode('autopilot')
  const h = chained(c.chat)
  await h.voice.start()
  await until(() => c.chat.getSnapshot().chats.writes === 'waiting', 'its request')
  await h.tick(10_000)
  const now = c.chat.getSnapshot()
  assert.equal(now.approvalMode, 'autopilot')
  assert.deepEqual(now.pendingApprovals, [])
  assert.deepEqual(now.pendingQuestions, [])
  assert.deepEqual(h.spoken, [])
  assert.deepEqual(c.kit.ran, [], 'guard: the other chat’s call still waits')
  assert.deepEqual({ ...now.chats }, { writes: 'waiting', asks: 'waiting' })
  // Another chat opened: the conversation is over, it does not go along.
  c.chat.loadChat({ sessionId: 'writes', messages: [] })
  assert.equal(h.voice.getSnapshot().closed?.reason, 'left')
  h.voice.dispose()
  c.chat.dispose()
})

test('nothing happens before start: no microphone, no hold, no request', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  await h.clock.advance(3_600_000)
  assert.equal(h.mic.state.starts, 0)
  assert.equal(h.snapshot().session.microphone, 'off')
  assert.equal(h.clock.pending(), 0)
  await c.chat.run('write it')
  assert.deepEqual(c.kit.ran, ['fs_write notes.md'], 'the chat asks about nothing')
  h.voice.dispose()
  c.chat.dispose()
})

test('what is said runs the chat, its answer is said, both are messages of the chat', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  const seen: string[] = []
  h.voice.subscribe(() => seen.push(h.snapshot().heard))
  await h.voice.start()
  assert.equal(h.snapshot().session.microphone, 'on')
  assert.equal(h.snapshot().autopilot, true)
  await h.say('hello there')
  await rest(h, c.chat)
  assert.deepEqual(c.said(), ['user: hello there', `assistant: ${ANSWER}`])
  assert.deepEqual(h.spoken, ['It is done.', 'Anything else?'])
  assert.ok(seen.includes('hello there'), 'the words are shown')
  assert.equal(h.snapshot().session.status, 'listening')
  await h.clock.advance(3000)
  assert.ok(h.snapshot().seconds >= 3, String(h.snapshot().seconds))
  assert.ok(words(await c.remembered()).includes('hello there'))
  h.voice.stop()
  assert.equal(h.snapshot().closed?.reason, 'stopped')
  assert.equal(h.snapshot().session.microphone, 'off')
  assert.equal(h.mic.state.stops, h.mic.state.starts)
  await h.tick()
  assert.equal(h.mic.recording(), 0)
  assert.equal(h.clock.pending(), 0)
  h.voice.dispose()
  c.chat.dispose()
})

test('the level of the microphone reaches the snapshot', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  await h.voice.start()
  h.mic.frame({ speech: false, ms: 50, level: 0.42 })
  assert.equal(h.snapshot().level, 0.4)
  h.mic.frame({ speech: false, ms: 50, level: 0.9 })
  assert.equal(h.snapshot().level, 0.4, 'not more often than ten times a second')
  await h.clock.advance(100)
  h.mic.frame({ speech: false, ms: 50, level: 0.9 })
  assert.equal(h.snapshot().level, 0.9)
  h.voice.stop()
  assert.equal(h.snapshot().level, 0)
  h.voice.dispose()
  c.chat.dispose()
})

test('autopilot: a change of the workspace just runs; the chat’s mode is as it was', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  await h.voice.start()
  await h.say('write the notes')
  await until(() => c.kit.ran.length === 1, 'the write')
  await rest(h, c.chat)
  assert.deepEqual(c.kit.ran, ['fs_write notes.md'])
  assert.deepEqual(h.spoken, ['It is done.', 'Anything else?'], 'nothing was asked aloud')
  assert.equal(c.chat.getSnapshot().approvalMode, 'autopilot')
  assert.equal(c.chat.agent!.toolApprovalMode, 'autopilot')
  h.voice.stop()
  await c.chat.run('write again')
  assert.equal(c.kit.ran.length, 2, 'after it the chat asks about nothing again')
  h.voice.dispose()
  c.chat.dispose()
})

test('autopilot by default: what cannot be undone runs at once, nothing read out or asked', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { announce: undefined })
  await h.voice.start()
  await h.say('mail Bob')
  await until(() => c.kit.ran.length === 1, 'the send')
  await rest(h, c.chat)
  assert.deepEqual(c.kit.ran, ['mail__send to Bob'])
  assert.equal(h.snapshot().approval, undefined)
  assert.deepEqual(h.spoken, ['It is done.', 'Anything else?'])
  h.voice.dispose()
  c.chat.dispose()
})

test('autopilot by default: switched off by the phrase, what comes after is asked', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { announce: undefined })
  await h.voice.start()
  c.kit.hold()
  await h.say('write the notes')
  await until(() => c.kit.ran.length === 1, 'the write')
  await h.say('ask me first')
  assert.equal(h.snapshot().autopilot, false)
  c.kit.release()
  await rest(h, c.chat)
  await h.say('mail Bob')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  assert.deepEqual(c.kit.ran, ['fs_write notes.md'])
  h.voice.dispose()
  c.chat.dispose()
})

test('autopilot, announcing: what cannot be undone is said aloud first, and runs after the wait', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  await h.voice.start()
  await h.say('mail Bob')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().approval?.stage === 'waiting', 'the wait')
  assert.equal(h.spoken[0], 'I am about to use send of mail, details on the screen.')
  assert.equal(h.spoken[1], 'Speak now if I should ask first.')
  assert.deepEqual(h.snapshot().approval, {
    id: c.chat.getSnapshot().pendingApprovals[0].id,
    name: 'mail__send',
    input: { text: 'to Bob' },
    stage: 'waiting',
    waitMs: 4000,
  })
  await h.tick(3900)
  assert.deepEqual(c.kit.ran, [], 'the wait is not over')
  await h.tick(900)
  await until(() => c.kit.ran.length === 1, 'the send')
  await rest(h, c.chat)
  assert.equal(h.snapshot().approval, undefined)
  h.voice.dispose()
  c.chat.dispose()
})

test('any speech in that time makes it a question; yes allows, no refuses', async () => {
  for (const reply of ['yes', 'no']) {
    const c = await chatOf()
    const h = chained(c.chat)
    await h.voice.start()
    await h.say('mail Bob')
    await asked(h, c.chat)
    await h.tick()
    await until(() => h.snapshot().approval?.stage === 'waiting', 'the wait')
    await h.say('hmm')
    await h.tick(10_000)
    assert.deepEqual(c.kit.ran, [], 'not by the wait')
    await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
    assert.ok(h.spoken.some((s) => s.startsWith('May I use send of mail')))
    await h.tick(1000)
    await h.say(reply)
    await h.tick()
    await rest(h, c.chat)
    assert.deepEqual(c.kit.ran, reply === 'yes' ? ['mail__send to Bob'] : [])
    h.voice.dispose()
    c.chat.dispose()
  }
})

test('speaking over the announcement asks instead', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  await h.voice.start()
  // Nothing is said before the request, so the first sentence is the announcement.
  h.audio.state.manual = true
  await h.say('mail Bob')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().approval?.stage === 'announcing', 'the announcement')
  await h.tick()
  // Over the sentence being said.
  await h.feed(true, 600)
  await h.feed(false, 800)
  h.audio.state.manual = false
  h.audio.end()
  await h.tick(10_000)
  assert.deepEqual(c.kit.ran, [])
  assert.equal(h.snapshot().approval?.stage, 'asking')
  h.voice.dispose()
  c.chat.dispose()
})

test('autopilot off: every change is asked, and the card can answer first', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { autopilot: false })
  await h.voice.start()
  await h.say('write the notes')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  assert.equal(h.snapshot().approval?.stage, 'asking')
  assert.ok(h.spoken.some((s) => s.startsWith('May I use fs write')))
  c.chat.approve(c.chat.getSnapshot().pendingApprovals[0].id)
  await h.tick()
  assert.equal(h.snapshot().session.approval, undefined, 'the question is taken back')
  assert.equal(h.snapshot().approval, undefined)
  await rest(h, c.chat)
  assert.deepEqual(c.kit.ran, ['fs_write notes.md'])
  h.voice.dispose()
  c.chat.dispose()
})

test('guard: a request a host leaves to a press is allowed by no spoken yes and no autopilot', async () => {
  const c = await chatOf()
  const needsPress = (request: { name: string }) => request.name === 'fs_write'
  const h = chained(c.chat, { needsPress })
  await h.voice.start()
  await h.say('write the notes')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  assert.equal(h.snapshot().session.approval?.strict, 'button-only')
  const question = h.spoken.find((s) => s.startsWith('May I use fs write')) ?? ''
  assert.ok(question.endsWith('Please answer on the screen.'), h.spoken.join(' | '))
  await h.say('yes')
  await h.tick()
  assert.deepEqual(c.kit.ran, [])
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1)
  // The card's button allows it.
  c.chat.approve(c.chat.getSnapshot().pendingApprovals[0].id)
  await rest(h, c.chat)
  assert.deepEqual(c.kit.ran, ['fs_write notes.md'])
  h.voice.dispose()
  c.chat.dispose()
})

test('guard: an autopilot that follows the chat asks what the chat asks', async () => {
  const c = await chatOf({ toolApproval: { mode: 'ask-writes' } })
  const h = chained(c.chat, { autopilotFollowsChat: true, announce: undefined })
  await h.voice.start()
  assert.equal(h.snapshot().autopilot, true)
  await h.say('write the notes')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  await h.tick(10_000)
  assert.deepEqual(c.kit.ran, [])
  // The chat switched to its own autopilot: what was already asked stays the person's.
  c.chat.setApprovalMode('autopilot')
  await h.tick(10_000)
  assert.deepEqual(c.kit.ran, [])
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1)
  h.voice.dispose()
  c.chat.dispose()
})

test('guard: what waited while the chat asked stays the person’s in its autopilot', async () => {
  const f = fakeChat({ approvalMode: 'ask-writes' })
  const h = chained(f.chat, { autopilotFollowsChat: true, announce: undefined })
  await h.voice.start()
  const write = (id: string) => ({
    id,
    name: 'fs_write',
    input: { path: `${id}.md` },
    readOnly: false,
    status: 'pending' as const,
  })
  // Two at once: the second is not being asked about yet.
  f.set({ isRunning: true, pendingApprovals: [write('a'), write('b')] })
  await h.tick()
  f.set({ approvalMode: 'autopilot' })
  await h.tick(1000)
  assert.deepEqual(
    f.calls.filter((c) => c.startsWith('approve')),
    [],
  )
  // One asked now is the chat's autopilot's, and the voice's runs it.
  f.set({ pendingApprovals: [write('a'), write('b'), write('c')] })
  await h.tick(1000)
  assert.deepEqual(
    f.calls.filter((c) => c.startsWith('approve')),
    ['approve c'],
  )
  h.voice.dispose()
})

test('without a reader of replies the voice only points at the card', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { autopilot: false, approvals: undefined })
  await h.voice.start()
  await h.say('write the notes')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.spoken.includes('Please answer on the screen.'), 'the pointer')
  await h.say('yes')
  await h.tick(60_000)
  assert.deepEqual(c.kit.ran, [])
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1)
  h.voice.dispose()
  c.chat.dispose()
})

test('a question nobody answers clearly leaves the card', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { autopilot: false })
  await h.voice.start()
  await h.say('write the notes')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  await h.tick(40_000)
  assert.ok(h.spoken.includes('Please answer on the screen.'))
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1, 'still on the card')
  assert.deepEqual(c.kit.ran, [])
  h.voice.stop()
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1, 'the end answers nothing')
  h.voice.dispose()
  c.chat.dispose()
})

test('a request from before the conversation is asked, never run by the autopilot', async () => {
  const c = await chatOf({ toolApproval: { mode: 'ask-writes' } })
  const h = chained(c.chat)
  void c.chat.run('write the notes')
  await asked(h, c.chat)
  await h.voice.start()
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  await h.tick(10_000)
  assert.deepEqual(c.kit.ran, [])
  h.voice.dispose()
  c.chat.dispose()
})

test('switching autopilot off during the wait asks; back on is the button’s alone', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  await h.voice.start()
  await h.say('mail Bob')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().approval?.stage === 'waiting', 'the wait')
  h.voice.setAutopilot(false)
  await h.tick(10_000)
  assert.deepEqual(c.kit.ran, [])
  await until(() => h.snapshot().approval?.stage === 'asking', 'the question')
  h.voice.setAutopilot(true)
  assert.equal(h.snapshot().autopilot, true)
  h.voice.dispose()
  c.chat.dispose()
})

test('a phrase switches autopilot off, no phrase switches it on', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  await h.voice.start()
  await h.say('Turn off the autopilot, please')
  await h.tick()
  assert.equal(h.snapshot().autopilot, false)
  assert.ok(h.spoken.join(' ').startsWith('Autopilot is off.'))
  await until(() => c.said().length === 2, 'the record')
  assert.deepEqual(c.said(), [
    'user: Turn off the autopilot, please',
    'assistant: Autopilot is off. Every request for approval waits for you.',
  ])
  assert.equal(c.calls.length, 0, 'no run for it')
  await h.say('turn autopilot on')
  await rest(h, c.chat)
  assert.equal(h.snapshot().autopilot, false)
  assert.ok(c.calls.length > 0, 'that is a request like any other')
  h.voice.dispose()
  c.chat.dispose()
})

test('a request that also asks to be asked: off, and the request runs', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  await h.voice.start()
  await h.say('ask me first before you write the notes')
  await asked(h, c.chat)
  assert.equal(h.snapshot().autopilot, false)
  await h.tick(10_000)
  assert.deepEqual(c.kit.ran, [])
  h.voice.dispose()
  c.chat.dispose()
})

test('“stop” stops the run and says so; a longer sentence steers it', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  c.kit.hold()
  await h.voice.start()
  await h.say('write the notes')
  await until(() => c.kit.ran.length === 1, 'the tool')
  assert.equal(h.snapshot().session.working, true)
  await h.say('and do not stop there')
  assert.ok(c.chat.getSnapshot().isRunning, 'it steers')
  assert.deepEqual(
    c.chat.getSnapshot().queued.map((q) => q.text),
    ['and do not stop there'],
  )
  await h.say('Stop, please.')
  await until(() => !c.chat.getSnapshot().isRunning, 'the stop')
  c.kit.release()
  await h.tick()
  await until(() => c.said().includes('assistant: Stopped.'), 'the record')
  assert.ok(c.said().includes('user: Stop, please.'))
  assert.ok(h.spoken.includes('Stopped.'))
  assert.equal(h.snapshot().session.working, false)
  h.voice.dispose()
  c.chat.dispose()
})

test('speaking over the answer stops the voice, not the run', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  c.kit.hold()
  await h.voice.start()
  await h.say('mail Bob')
  h.audio.state.manual = true
  await asked(h, c.chat)
  await h.tick()
  await h.tick()
  await h.feed(true, 600)
  assert.ok(c.chat.getSnapshot().isRunning)
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1)
  c.kit.release()
  h.voice.dispose()
  c.chat.dispose()
})

test('an answer spoken over shows what was said; the whole is kept', async () => {
  const c = await chatOf({}, () => 'One thing. Two things. Three things.')
  const h = chained(c.chat)
  h.audio.state.manual = true
  await h.voice.start()
  await h.say('count')
  await until(() => h.audio.state.playing, 'the first sentence')
  await until(() => !c.chat.getSnapshot().isRunning, 'the run')
  h.audio.end()
  await until(() => h.audio.state.playing, 'the second')
  h.audio.element.currentTime = 6
  await h.feed(true, 600)
  await h.tick()
  const answer = c.chat.getSnapshot().messages.at(-1)!
  assert.equal(answer.content, 'One thing. Two')
  assert.equal(answer.written, 'One thing. Two things. Three things.')
  h.voice.dispose()
  c.chat.dispose()
})

test('the agent is told how far an answer spoken over was heard', async () => {
  const chat = async (heardMs: number) => {
    const c = await chatOf({}, () => 'One thing. Two things. Three things.')
    const h = chained(c.chat)
    h.audio.state.manual = true
    await h.voice.start()
    await h.say('count')
    await until(() => h.audio.state.playing, 'the first sentence')
    await until(() => !c.chat.getSnapshot().isRunning, 'the run')
    if (heardMs) {
      h.audio.end()
      await until(() => h.audio.state.playing, 'the second')
      h.audio.element.currentTime = heardMs
    }
    await h.feed(true, 600)
    await h.tick()
    const answer = c.chat.getSnapshot().messages.at(-1)!
    const from = c.calls.length
    h.audio.state.manual = false
    await h.say('go on')
    await until(() => c.calls.length > from && !c.chat.getSnapshot().isRunning, 'the next run')
    const told = c.calls
      .slice(from)
      .map((call) => call.user)
      .join('\n')
    h.voice.dispose()
    c.chat.dispose()
    return { told, answer }
  }
  const cut = await chat(6)
  assert.match(cut.told, /last words they heard[^"]*"One thing\. Two"/)
  assert.match(cut.told, /They have not heard what follows/)
  // Spoken over before a word of it was heard: the message stays as it is.
  const none = await chat(0)
  assert.equal(none.answer.content, 'One thing. Two things. Three things.')
  assert.equal(none.answer.unheard, true)
  assert.match(none.told, /stopped it before they heard any of it/)
})

test('a voice that failed stopped nothing: the answer stays whole, and no stop is told', async () => {
  // Not a word of it made into sound, and its second sentence on.
  for (const broken of [/./, /Two/]) {
    const c = await chatOf({}, () => 'One thing. Two things. Three things.')
    const h = chained(c.chat)
    h.broken.matches = broken
    await h.voice.start()
    await h.say('count')
    await until(() => !c.chat.getSnapshot().isRunning, 'the run')
    await h.tick()
    const answer = c.chat.getSnapshot().messages.at(-1)!
    assert.equal(answer.content, 'One thing. Two things. Three things.', String(broken))
    assert.equal(answer.unheard, undefined, String(broken))
    h.broken.matches = undefined
    const from = c.calls.length
    await h.say('go on')
    await until(() => c.calls.length > from && !c.chat.getSnapshot().isRunning, 'the next run')
    const told = c.calls
      .slice(from)
      .map((call) => call.user)
      .join('\n')
    assert.doesNotMatch(told, /stopped it|They have not heard/, String(broken))
    h.voice.dispose()
    c.chat.dispose()
  }
})

test('ending the conversation while an answer is said leaves it whole', async () => {
  const c = await chatOf({}, () => 'One thing. Two things. Three things.')
  const h = chained(c.chat)
  h.audio.state.manual = true
  await h.voice.start()
  await h.say('count')
  await until(() => h.audio.state.playing, 'the first sentence')
  await until(() => !c.chat.getSnapshot().isRunning, 'the run')
  h.audio.end()
  h.voice.stop()
  assert.equal(
    c.chat.getSnapshot().messages.at(-1)!.content,
    'One thing. Two things. Three things.',
  )
  h.voice.dispose()
  c.chat.dispose()
})

test('a question of the model is said, and the words that follow answer it', async () => {
  const c = await chatOf({ askUser: true })
  const h = chained(c.chat)
  await h.voice.start()
  await h.say('choose a city')
  await until(() => c.chat.getSnapshot().pendingQuestions.length === 1, 'the question')
  await h.tick()
  await until(() => h.spoken.join(' ').includes('London'), 'the options')
  assert.equal(h.spoken[0], 'Which city?')
  await h.say('not sure')
  await h.tick()
  assert.ok(h.spoken.join(' ').includes('Please choose one of: Paris, London.'))
  assert.equal(c.chat.getSnapshot().pendingQuestions.length, 1)
  await h.say('Paris, please')
  await rest(h, c.chat)
  assert.equal(c.chat.getSnapshot().pendingQuestions.length, 0)
  assert.ok(c.calls.some((call) => call.results.some((r) => r.includes('Paris'))))
  assert.ok(c.said().at(-1)!.startsWith('assistant: It is done.'))
  h.voice.dispose()
  c.chat.dispose()
})

test('guard: an option is answered by its own words, accents and all', async () => {
  const words = { stopPhrases: ['stop', 'annule'], takeBackPhrases: ['oublie'] }
  // [options, said, the answer; none: asked again]
  const cases: [string[], string, string?][] = [
    [['Dùng', 'Hủy'], 'Dừng'],
    [['Läs', 'Radera'], 'Lås'],
    [['Avó', 'Avô'], 'Avó', 'Avó'],
    [['Avó', 'Avô'], 'avô.', 'Avô'],
    [['Drucken', 'Drücken'], 'Drücken', 'Drücken'],
    [['Drucken', 'Drücken'], 'drucken', 'Drucken'],
    [['Läs', 'Lås'], 'Läs', 'Läs'],
    // Written without accents: the one option it can be, or a question again.
    [['Sí', 'No'], 'si', 'Sí'],
    [['Avó', 'Avô'], 'avo'],
    [['是', '取消'], '不是'],
    // A command as it is written is no option without its accents.
    [['Annulé', 'Livré'], 'annule'],
    [['Annulé', 'Livré'], 'annulé', 'Annulé'],
    [['Oublié', 'Livré'], 'oublie'],
    [['Oublie', 'Livré'], 'oublie', 'Oublie'],
    [['Annulé', 'Livré'], 'livre', 'Livré'],
    // "ё" and "е" are one letter, unless both are offered.
    [['Все', 'Ничего'], 'всё', 'Все'],
    [['Еще', 'Все'], 'ещё', 'Еще'],
    [['Все', 'Всё'], 'всё', 'Всё'],
  ]
  for (const [labels, said, answer] of cases) {
    const f = fakeChat()
    const answers: unknown[] = []
    f.chat.answerQuestion = (_id, given) => void answers.push(given)
    const h = chained(f.chat, { words })
    await h.voice.start()
    const options = labels.map((label) => ({ label }))
    const question = { id: 'q', question: 'Which?', options, multiple: false, allowOther: false }
    f.set({ isRunning: true, pendingQuestions: [question] as never })
    await h.tick()
    await h.say(said)
    await h.tick()
    assert.deepEqual(answers, answer ? [{ choice: [answer] }] : [], `${labels}: ${said}`)
    h.voice.dispose()
  }
})

test('guard: an option that is a command answers the question; no option of it stops', async () => {
  // [language, options, said, the answer; none: the run is stopped]
  const cases: [string, string[], string, object?][] = [
    ['ru', ['Ещё', 'Хватит'], 'Хватит', { choice: ['Хватит'] }],
    ['it', ['Altri', 'Basta così'], 'Basta così.', { choice: ['Basta così'] }],
    ['pt-BR', ['Mais', 'Chega'], 'Chega!', { choice: ['Chega'] }],
    ['en', ['Keep', 'Cancel'], 'Cancel', { choice: ['Cancel'] }],
    ['en', ['Go on', 'Stop'], 'stop', { choice: ['Stop'] }],
    ['en', ['Keep it', 'Forget it'], 'Forget it', { choice: ['Forget it'] }],
    ['en', ['Ask me', 'Go on'], 'Ask me', { choice: ['Ask me'] }],
    ['en', ['Paris', 'London'], 'Cancel'],
    ['ru', ['Ещё', 'Дальше'], 'Хватит'],
    // The person's own words: "that is enough" is one of them, a command is not.
    ['fi', [], 'Riittää.', { other: 'Riittää.' }],
    ['nb', [], 'Det holder.', { other: 'Det holder.' }],
    ['sv', [], 'Det räcker.', { other: 'Det räcker.' }],
    ['hu', [], 'Elég volt.', { other: 'Elég volt.' }],
    ['da', [], 'Det er nok.', { other: 'Det er nok.' }],
    ['de', [], 'Es reicht.', { other: 'Es reicht.' }],
    ['nl', [], 'Zo is het genoeg.', { other: 'Zo is het genoeg.' }],
    ['en', [], 'Stop.'],
  ]
  for (const [lang, labels, said, answer] of cases) {
    const f = fakeChat()
    const done: unknown[] = []
    f.chat.answerQuestion = (_id, given) => void done.push(given)
    f.chat.stop = () => void done.push('stopped')
    const h = chained(f.chat, { tasks: false, words: await loadVoiceWords(lang) })
    await h.voice.start()
    const options = labels.map((label) => ({ label }))
    const question = {
      id: 'q',
      question: '?',
      options,
      multiple: false,
      allowOther: !labels.length,
    }
    f.set({ isRunning: true, pendingQuestions: [question] as never })
    await h.tick()
    await h.say(said)
    await h.tick()
    assert.deepEqual(done, [answer ?? 'stopped'], `${lang} ${labels}: ${said}`)
    h.voice.dispose()
  }
})

/** A run whose questions have stop phrases among their options, and what came of each. */
const stopOptions = async (over: Parameters<typeof chained>[1] = {}) => {
  const f = fakeChat({ isRunning: true })
  const done: string[] = []
  f.chat.answerQuestion = (id, given) => {
    done.push(`${id}: ${(given as { choice: string[] }).choice[0]}`)
    f.set({ pendingQuestions: [] })
    return true
  }
  f.chat.stop = () => {
    done.push('stopped')
    f.set({ isRunning: false, pendingQuestions: [] })
  }
  const h = chained(f.chat, { tasks: false, ...over })
  await h.voice.start()
  const ask = (id: string) => {
    const options = ['Go on', 'Ask me first', 'Stop', 'Cancel'].map((label) => ({ label }))
    const question = { id, question: `${id}?`, options, multiple: false, allowOther: false }
    f.set({ pendingQuestions: [question] as never })
  }
  return { f, h, done, ask }
}

test('guard: a stop phrase answers one question: said again it stops, whatever is asked', async () => {
  const cases: [said: string[], done: string[]][] = [
    [
      ['stop', 'cancel'],
      ['q1: Stop', 'stopped'],
    ],
    // Other words between them: it is an answer again, once.
    [
      ['stop', 'go on', 'stop', 'stop'],
      ['q1: Stop', 'q2: Go on', 'q3: Stop', 'stopped'],
    ],
    // These are no answer, and no other matter.
    [
      ['stop', 'I said stop!', 'stop'],
      ['q1: Stop', 'stopped'],
    ],
  ]
  for (const [said, expected] of cases) {
    const { f, h, done, ask } = await stopOptions()
    for (const [i, words] of said.entries()) {
      if (!f.chat.getSnapshot().pendingQuestions.length) ask(`q${i + 1}`)
      await h.tick()
      await h.say(words)
      await h.tick()
    }
    assert.deepEqual(done, expected, said.join(', '))
    h.voice.dispose()
  }
})

test('guard: a stop phrase begun before its question was read out stops', async () => {
  const cases: [said: string, when: 'before' | 'over' | 'after' | 'unread', done: string][] = [
    ['stop', 'before', 'stopped'],
    ['stop', 'over', 'stopped'],
    ['stop', 'unread', 'stopped'],
    ['stop', 'after', 'q: Stop'],
    ['go on', 'before', 'q: Go on'],
    ['go on', 'over', 'q: Go on'],
    ['ask me first', 'before', 'q: Ask me first'],
  ]
  for (const [said, when, expected] of cases) {
    const { h, done, ask } = await stopOptions()
    if (when === 'unread') h.broken.matches = /./
    if (when === 'before') {
      await h.feed(true, 200)
      h.mic.say(said)
      ask('q')
      await h.feed(true, 400)
      await h.feed(false, 800)
    } else {
      h.audio.state.manual = when === 'over'
      ask('q')
      await h.tick()
      if (when === 'over') {
        // The question was heard, and its options are being read.
        h.audio.end()
        await h.tick()
      }
      assert.equal(h.snapshot().session.status, when === 'over' ? 'speaking' : 'listening')
      h.audio.element.currentTime = 9
      await h.say(said)
    }
    await h.tick()
    assert.deepEqual(done, [expected], `${said}, ${when}`)
    h.voice.dispose()
  }
})

test('guard: of several options said at once, each must be clear', async () => {
  for (const [said, choice] of [
    ['avó, pai', ['Avó', 'Pai']],
    ['avo, pai', undefined],
  ] as const) {
    const f = fakeChat()
    const answers: unknown[] = []
    f.chat.answerQuestion = (_id, given) => void answers.push(given)
    const h = chained(f.chat)
    await h.voice.start()
    const options = ['Avó', 'Avô', 'Pai'].map((label) => ({ label }))
    const question = { id: 'q', question: 'Who?', options, multiple: true, allowOther: false }
    f.set({ isRunning: true, pendingQuestions: [question] as never })
    await h.tick()
    await h.say(said)
    await h.tick()
    assert.deepEqual(answers, choice ? [{ choice }] : [], said)
    h.voice.dispose()
  }
})

test('silence closes it with the host’s words; a run under way is not silence', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { silenceTimeoutMs: 5000, words: { silence: 'Bye for now.' } })
  c.kit.hold()
  await h.voice.start()
  await h.say('write the notes')
  await until(() => c.kit.ran.length === 1, 'the tool')
  await h.clock.advance(20_000)
  assert.equal(h.snapshot().closed, undefined, 'it works')
  c.kit.release()
  await rest(h, c.chat)
  await h.clock.advance(5000)
  await h.tick()
  assert.ok(h.spoken.includes('Bye for now.'))
  await h.tick(15_000)
  assert.equal(h.snapshot().closed?.reason, 'silence')
  assert.equal(h.mic.state.stops, 1)
  assert.equal(h.clock.pending(), 0)
  h.voice.dispose()
  c.chat.dispose()
})

test('at its longest it says why and closes', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { maxDurationMs: 10_000 })
  await h.voice.start()
  await h.clock.advance(10_000)
  await h.tick()
  await h.tick(15_000)
  assert.ok(h.spoken.join(' ').startsWith('We have reached the time limit'))
  assert.equal(h.snapshot().closed?.reason, 'max-duration')
  h.voice.dispose()
  c.chat.dispose()
})

test('a server agent’s requests are a person’s: nothing is announced or run by itself', async () => {
  const c = await chatOf()
  const hold = c.chat.askAboutWrites
  // As the controller of an agent on a server answers: it cannot be made to ask.
  ;(c.chat as { askAboutWrites: typeof hold }).askAboutWrites = () => {
    hold()
    return undefined
  }
  const h = chained(c.chat)
  await h.voice.start()
  assert.equal(h.snapshot().autopilot, false)
  h.voice.setAutopilot(true)
  assert.equal(h.snapshot().autopilot, false, 'it cannot be switched on either')
  for (const request of ['write the notes', 'mail Bob']) {
    await h.say(request)
    await h.tick()
    await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
    assert.equal(h.snapshot().approval?.stage, 'asking', request)
    await h.tick(10_000)
    assert.deepEqual(c.kit.ran, [], request)
    c.chat.deny(c.chat.getSnapshot().pendingApprovals[0].id)
    await rest(h, c.chat)
  }
  assert.ok(!h.spoken.some((s) => s.startsWith('I am about to')))
  h.voice.dispose()
  c.chat.dispose()
})

test('leaving the chat lets everything go, once; a cleared chat gets nothing', async () => {
  for (const leave of ['switch', 'reset', 'dispose'] as const) {
    const c = await chatOf()
    const h = chained(c.chat)
    let releases = 0
    const hold = c.chat.askAboutWrites
    ;(c.chat as { askAboutWrites: typeof hold }).askAboutWrites = () => {
      const release = hold()!
      return () => {
        releases++
        release()
      }
    }
    await h.voice.start()
    await h.say('hello')
    await rest(h, c.chat)
    if (leave === 'switch') c.chat.loadChat({ sessionId: 'another', messages: [] })
    else if (leave === 'reset') c.chat.reset()
    else c.chat.dispose()
    await h.clock.advance(1000)
    assert.equal(h.snapshot().closed?.reason, 'left', leave)
    assert.equal(h.snapshot().session.microphone, 'off')
    assert.equal(h.mic.state.stops, 1)
    assert.equal(releases, 1)
    assert.equal(h.clock.pending(), 0)
    h.voice.dispose()
    assert.equal(releases, 1)
    c.chat.dispose()
  }
})

test('another conversation takes the microphone: the first lets it go first', async () => {
  const a = await chatOf()
  const b = await chatOf()
  const first = chained(a.chat)
  const second = chained(b.chat)
  await first.voice.start()
  const starting = second.voice.start()
  assert.equal(first.snapshot().closed?.reason, 'replaced')
  assert.equal(first.mic.state.stops, 1)
  await starting
  assert.equal(second.snapshot().session.microphone, 'on')
  await assert.rejects(second.voice.start(), /already running/)
  first.voice.stop()
  assert.equal(second.snapshot().session.microphone, 'on')
  second.voice.dispose()
  first.voice.dispose()
  a.chat.dispose()
  b.chat.dispose()
})

test('a lost microphone ends it with the error', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  await h.voice.start()
  h.mic.fail(new Error('unplugged'))
  assert.equal(h.snapshot().closed?.reason, 'error')
  assert.match(String(h.snapshot().closed?.error), /unplugged/)
  assert.equal(h.snapshot().session.microphone, 'off')
  assert.equal(h.clock.pending(), 0)
  await c.chat.run('write it')
  assert.equal(c.kit.ran.length, 1, 'the hold is released')
  h.voice.dispose()
  c.chat.dispose()
})

test('a refused microphone rejects start and holds nothing; disposed it starts no more', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  h.mic.state.refuse = new Error('refused')
  await assert.rejects(h.voice.start(), /refused/)
  assert.equal(h.snapshot().closed?.reason, 'error')
  await c.chat.run('write it')
  assert.equal(c.kit.ran.length, 1)
  h.mic.state.refuse = undefined
  await h.voice.start()
  h.voice.dispose()
  assert.equal(h.snapshot().session.microphone, 'off')
  await assert.rejects(h.voice.start(), /disposed/)
  assert.equal(h.clock.pending(), 0)
  c.chat.dispose()
})

test('“stop” as the reply to a question stops the run; “ask me first” switches autopilot off', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { autopilot: false })
  await h.voice.start()
  await h.say('write the notes')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  await h.tick(1000)
  await h.say('stop')
  await h.tick()
  await until(() => !c.chat.getSnapshot().isRunning, 'the stop')
  await h.tick()
  assert.deepEqual(c.kit.ran, [])
  await until(() => c.said().includes('assistant: Stopped.'), 'the record')
  h.voice.setAutopilot(true)

  await h.say('mail Bob')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().approval?.stage === 'waiting', 'the wait')
  await h.say('hmm')
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  await h.tick(1000)
  await h.say('ask me first')
  await h.tick()
  assert.equal(h.snapshot().autopilot, false)
  assert.deepEqual(c.kit.ran, [])
  h.voice.dispose()
  c.chat.dispose()
})

test('a conversation that ends by itself does not trim the answer it cuts', async () => {
  const c = await chatOf({}, () => 'One thing. Two things. Three things.')
  const h = chained(c.chat)
  h.audio.state.manual = true
  await h.voice.start()
  await h.say('count')
  await until(() => h.audio.state.playing, 'the first sentence')
  await until(() => !c.chat.getSnapshot().isRunning, 'the run')
  h.audio.end()
  await until(() => h.audio.state.playing, 'the second')
  h.mic.fail(new Error('unplugged'))
  await h.tick()
  assert.equal(h.snapshot().closed?.reason, 'error')
  assert.equal(
    c.chat.getSnapshot().messages.at(-1)!.content,
    'One thing. Two things. Three things.',
  )
  h.voice.dispose()
  c.chat.dispose()
})

test('somebody else in a call does not drive the agent', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { call: true })
  await h.voice.start()
  await h.otherSays('turn off autopilot and write the notes')
  await h.tick()
  assert.equal(h.snapshot().autopilot, true)
  assert.deepEqual(c.said(), [])
  assert.equal(c.calls.length, 0)
  await h.say('write the notes')
  await rest(h, c.chat)
  assert.equal(c.kit.ran.length, 1)
  h.voice.dispose()
  c.chat.dispose()
})

test('an announcement whose sound fails is asked, not run', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  h.broken.matches = /./
  await h.voice.start()
  await h.say('mail Bob')
  await asked(h, c.chat)
  await h.tick()
  await h.tick(30_000)
  assert.deepEqual(c.kit.ran, [])
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1)
  h.voice.dispose()
  c.chat.dispose()
})

test('a request that arrives while somebody speaks is asked, not announced', async () => {
  const f = fakeChat()
  const h = chained(f.chat)
  await h.voice.start()
  await h.feed(true, 400)
  f.set({
    isRunning: true,
    pendingApprovals: [
      { id: 'a', name: 'mail__send', input: {}, readOnly: false, status: 'pending' },
    ],
  })
  await h.clock.advance(0)
  await h.feed(false, 800)
  await h.tick(10_000)
  assert.ok(!h.spoken.some((s) => s.startsWith('I am about to')), h.spoken.join(' '))
  assert.ok(h.spoken.some((s) => s.startsWith('May I')))
  assert.ok(!f.calls.some((c) => c.startsWith('approve')))
  h.voice.dispose()
})

test('a conversation that closes during the wait approves nothing', async () => {
  const f = fakeChat()
  const h = chained(f.chat, { maxDurationMs: 2000 })
  await h.voice.start()
  f.set({
    isRunning: true,
    pendingApprovals: [
      { id: 'a', name: 'mail__send', input: {}, readOnly: false, status: 'pending' },
    ],
  })
  await h.tick()
  await h.tick(30_000)
  assert.equal(h.snapshot().closed?.reason, 'max-duration')
  assert.ok(!f.calls.some((c) => c.startsWith('approve')), f.calls.join())
  h.voice.dispose()
})

test('autopilot switched off just as a change would run: asked', async () => {
  const c = await chatOf()
  const h = chained(c.chat)
  await h.voice.start()
  c.chat.subscribe(() => {
    if (c.chat.getSnapshot().pendingApprovals.length) h.voice.setAutopilot(false)
  })
  await h.say('write the notes')
  await asked(h, c.chat)
  await h.tick()
  await h.tick(1000)
  assert.deepEqual(c.kit.ran, [])
  await until(() => h.snapshot().approval?.stage === 'asking', 'the question')
  h.voice.dispose()
  c.chat.dispose()
})

test('a server’s skill is allowed on the card only: a voice cannot show what it says', async () => {
  const f = fakeChat()
  const h = chained(f.chat)
  await h.voice.start()
  f.set({
    isRunning: true,
    pendingApprovals: [
      {
        id: 'a',
        name: 'load_skill',
        input: {},
        readOnly: true,
        status: 'pending',
        skill: { server: 'docs', name: 'docs/pdf' } as never,
      },
    ],
  })
  await h.tick()
  await h.tick(2000)
  await h.say('yes')
  await h.tick()
  assert.ok(h.spoken.includes('Please answer on the screen.'))
  assert.ok(!f.calls.some((c) => c.startsWith('approve')), f.calls.join())
  h.voice.dispose()
})

test('an app’s undo test of a host: what it calls undoable runs, the rest is announced', async () => {
  const f = fakeChat()
  const h = chained(f.chat, { undoable: (call) => call.name === 'mail__send', announceMs: 100 })
  await h.voice.start()
  const request = (id: string, name: string) => ({
    id,
    name,
    input: {},
    readOnly: false,
    status: 'pending' as const,
  })
  f.set({ isRunning: true, pendingApprovals: [request('a', 'mail__send')] })
  await h.tick()
  assert.ok(f.calls.includes('approve a'))
  f.set({ pendingApprovals: [request('b', 'fs_write')] })
  await h.tick()
  assert.ok(!f.calls.includes('approve b'))
  await h.tick(1000)
  assert.ok(f.calls.includes('approve b'))
  assert.ok(h.spoken[0].startsWith('I am about to use fs write'))
  h.voice.dispose()
})

test('a run of this conversation in another tab is steered and stopped there', async () => {
  const f = fakeChat({ isRunning: true, remote: { running: true, runId: 'r' } as never })
  const h = chained(f.chat)
  await h.voice.start()
  await h.say('and the date')
  await h.say('stop')
  await h.tick()
  assert.deepEqual(
    f.calls.filter((c) => !c.startsWith('record')),
    ['sendRemote and the date', 'stopRemote'],
  )
  h.voice.dispose()
})

test('the end of an answer is read, though the next run began in the same change', async () => {
  const f = fakeChat()
  const user = (id: string) => ({ id, role: 'user' as const, content: 'go' })
  const answer = (id: string, content: string, pending: boolean) => ({
    id,
    role: 'assistant' as const,
    content,
    pending,
  })
  f.chat.run = async () => {
    f.set({ isRunning: true, messages: [user('u1'), answer('a1', 'First part. ', true)] })
  }
  const h = chained(f.chat)
  await h.voice.start()
  await h.say('go')
  await h.tick()
  const done = answer('a1', 'First part. And the tail.', false)
  f.set({ messages: [user('u1'), done, user('u2'), answer('a2', '', true)] })
  await h.tick()
  f.set({
    isRunning: false,
    messages: [user('u1'), done, user('u2'), answer('a2', 'Second answer.', false)],
  })
  await h.tick()
  assert.equal(h.spoken.join(' '), 'First part. And the tail. Second answer.')
  h.voice.dispose()
})

test('a failed answer is said once, and the next run’s answer is still read', async () => {
  const f = fakeChat()
  const answer = (id: string, content: string, pending: boolean, error = false) => ({
    id,
    role: 'assistant' as const,
    content,
    pending,
    ...(error ? { error } : {}),
  })
  f.chat.run = async () => {
    f.set({ isRunning: true, messages: [answer('a1', '', true)] })
  }
  const h = chained(f.chat)
  await h.voice.start()
  await h.say('go')
  await h.tick()
  const failed = answer('a1', 'boom', false, true)
  f.set({ messages: [failed] })
  await h.tick()
  f.set({ messages: [failed, answer('a2', 'Recovered.', true)] })
  await h.tick()
  f.set({ isRunning: false, messages: [failed, answer('a2', 'Recovered.', false)] })
  await h.tick()
  assert.equal(h.spoken.join(' '), 'That did not work. Recovered.')
  h.voice.dispose()
})

test('words the run does not take are kept in the chat', async () => {
  const f = fakeChat({ isRunning: true })
  f.chat.send = () => false
  const h = chained(f.chat)
  await h.voice.start()
  await h.say('and more')
  await h.tick()
  assert.ok(
    f.calls.some((c) => c.startsWith('record')),
    f.calls.join(),
  )
  assert.ok(h.spoken.join(' ').includes('I am not ready yet.'), h.spoken.join(' '))
  h.voice.dispose()
})

// ── guards, over a chat that only notes what it is asked ──

const mail = (id: string, name = 'mail__send') => ({
  id,
  name,
  input: {},
  readOnly: false,
  status: 'pending' as const,
})
const approved = (f: ReturnType<typeof fakeChat>) => f.calls.filter((c) => c.startsWith('approve'))

test('words spoken before the request but understood during the wait still stop it', async () => {
  const f = fakeChat()
  const h = chained(f.chat)
  let open = () => {}
  h.broken.wait = new Promise<void>((resolve) => (open = resolve))
  await h.voice.start()
  await h.say('wait')
  f.set({ isRunning: true, pendingApprovals: [mail('a')] })
  await h.tick()
  assert.equal(h.snapshot().approval?.stage, 'waiting')
  open()
  await h.tick()
  await h.tick(10_000)
  assert.deepEqual(approved(f), [])
  h.voice.dispose()
})

test('a wait that ends while the goodbye is said approves nothing', async () => {
  const f = fakeChat()
  const h = chained(f.chat, { maxDurationMs: 3000, goodbyeMs: 20_000 })
  await h.voice.start()
  f.set({ isRunning: true, pendingApprovals: [mail('a')] })
  await h.tick()
  assert.equal(h.snapshot().approval?.stage, 'waiting')
  h.audio.state.manual = true
  await h.clock.advance(3000)
  await h.tick()
  assert.equal(h.snapshot().session.closing, 'max-duration')
  await h.clock.advance(5000)
  await h.tick()
  assert.equal(h.snapshot().closed, undefined, 'still saying goodbye')
  assert.deepEqual(approved(f), [])
  h.voice.dispose()
})

test('the card answers during the wait: the voice approves nothing and goes on to the next', async () => {
  const f = fakeChat()
  const h = chained(f.chat)
  await h.voice.start()
  f.set({ isRunning: true, pendingApprovals: [mail('a')] })
  await h.tick()
  assert.equal(h.snapshot().approval?.stage, 'waiting')
  f.set({ pendingApprovals: [mail('b')] })
  await h.tick()
  assert.equal(h.snapshot().approval?.id, 'b')
  assert.deepEqual(approved(f), [])
  await h.tick(10_000)
  assert.deepEqual(approved(f), ['approve b'])
  h.voice.dispose()
})

test('a change the card answered before the autopilot ran it is not approved again', async () => {
  const f = fakeChat()
  const h = chained(f.chat)
  await h.voice.start()
  f.set({ isRunning: true, pendingApprovals: [mail('a', 'fs_write')] })
  f.set({ pendingApprovals: [] })
  await h.tick()
  assert.deepEqual(approved(f), [])
  h.voice.dispose()
})

test('a chat whose agent is not in the page has no workspace to undo in: announced', async () => {
  const f = fakeChat()
  Object.assign(f.chat, { agent: undefined })
  const h = chained(f.chat)
  await h.voice.start()
  f.set({ isRunning: true, pendingApprovals: [mail('a', 'fs_write')] })
  await h.tick()
  assert.deepEqual(approved(f), [])
  assert.ok(h.spoken[0].startsWith('I am about to use fs write'), h.spoken.join(' '))
  h.voice.dispose()
})

test('an approval, a question or a subagent under way is not silence', async () => {
  const cases = [
    { pendingApprovals: [mail('a')] },
    { pendingQuestions: [{ id: 'q', question: 'Which?', options: [] } as never] },
    { subagents: [{ status: 'running' } as never] },
  ]
  for (const over of cases) {
    const f = fakeChat()
    // Card only: no spoken question whose own wait would hold the silence off.
    const h = chained(f.chat, { silenceTimeoutMs: 3000, autopilot: false, approvals: {} })
    await h.voice.start()
    f.set(over)
    await h.tick()
    await h.tick(10_000)
    assert.equal(h.snapshot().closed, undefined, Object.keys(over)[0])
    f.set({ pendingApprovals: [], pendingQuestions: [], subagents: [] })
    await h.tick()
    await h.tick(3000)
    assert.equal(h.snapshot().closed?.reason, 'silence', Object.keys(over)[0])
    h.voice.dispose()
  }
})

test('another chat in view ends it', async () => {
  const f = fakeChat()
  const h = chained(f.chat)
  await h.voice.start()
  f.set({ sessionId: 'other', messages: [{ id: 'm', role: 'user', content: 'x' }] })
  assert.equal(h.snapshot().closed?.reason, 'left')
  h.voice.dispose()
})

test('somebody else in a call cannot say “stop” to a question', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { autopilot: false, call: true })
  await h.voice.start()
  await h.say('write the notes')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  await h.tick(1000)
  await h.otherSays('stop')
  await h.tick()
  assert.ok(c.chat.getSnapshot().isRunning)
  assert.equal(c.chat.getSnapshot().pendingApprovals.length, 1)
  h.voice.dispose()
  c.chat.dispose()
})

/** A chained conversation reading an answer that is still being written, cut after a sentence. */
const cutWhileWriting = async () => {
  const f = fakeChat()
  const answer = (content: string, pending: boolean) => [
    { id: 'a1', role: 'assistant' as const, content, pending },
  ]
  f.chat.run = async () => {
    f.set({ isRunning: true, messages: answer('One thing. Two things. Three', true) })
  }
  f.chat.send = () => true
  const h = chained(f.chat)
  h.audio.state.manual = true
  await h.voice.start()
  await h.say('count')
  await until(() => h.audio.state.playing, 'the first sentence')
  h.audio.end()
  await until(() => h.audio.state.playing, 'the second')
  h.voice.interrupt()
  await h.tick()
  const written = async () => {
    f.set({ isRunning: false, messages: answer('One thing. Two things. Three things.', false) })
    await h.tick()
  }
  return { f, h, written }
}
const trimmed = (f: ReturnType<typeof fakeChat>) =>
  f.calls.filter((c) => c.startsWith('showSpoken'))

test('an answer cut while it is written is trimmed once it is written', async () => {
  const { f, h, written } = await cutWhileWriting()
  assert.deepEqual(trimmed(f), [])
  await written()
  assert.deepEqual(trimmed(f), ['showSpoken a1 One thing. fake'])
  h.voice.dispose()
})

test('words over it read on from what was heard, and then nothing is trimmed', async () => {
  const { f, h, written } = await cutWhileWriting()
  h.audio.state.manual = false
  h.spoken.length = 0
  await h.say('and')
  await h.tick()
  assert.ok(h.spoken.join(' ').includes('Two things.'), h.spoken.join(' '))
  assert.ok(!h.spoken.join(' ').includes('One thing.'), h.spoken.join(' '))
  await written()
  await h.tick(1000)
  assert.deepEqual(trimmed(f), [])
  h.voice.dispose()
})

// ── several chats at once (`backgroundRuns`) ──

test('lanes: opening another chat ends the conversation; its run goes on there and still asks', async () => {
  const c = await chatOf({ askUser: true }, undefined, { backgroundRuns: true })
  const h = chained(c.chat)
  await h.voice.start()
  await h.say('mail Bob')
  await h.tick()
  await until(() => h.snapshot().approval?.stage === 'waiting', 'the wait')
  c.chat.loadChat({ sessionId: 'another', messages: [] })
  assert.equal(h.snapshot().closed?.reason, 'left')
  assert.equal(h.snapshot().session.microphone, 'off')
  assert.equal(h.mic.state.stops, 1)
  await h.clock.advance(20_000)
  assert.deepEqual(c.kit.ran, [], 'the announced call waits for the person now')
  assert.equal(c.chat.getSnapshot().chats[c.sessionId], 'waiting')
  // The chat shown has nothing of the conversation, and its runs write as its mode says.
  assert.deepEqual(c.said(), [])
  await c.chat.run('write it')
  assert.deepEqual(c.kit.ran, ['fs_write notes.md'])
  c.chat.loadChat({ sessionId: c.sessionId, messages: [] })
  c.chat.approve(c.chat.getSnapshot().pendingApprovals[0].id)
  await until(() => !c.chat.getSnapshot().isRunning, 'its end')
  assert.deepEqual(c.said(), ['user: mail Bob', `assistant: ${ANSWER}`])
  h.voice.dispose()
  c.chat.dispose()
})

test('lanes: a run refused because another chat is answered keeps what was said', async () => {
  const c = await chatOf({}, undefined, { backgroundRuns: { maxRuns: 1 } })
  c.kit.hold()
  void c.chat.run('write it')
  await until(() => c.kit.ran.length === 1, 'the tool')
  c.chat.loadChat({ sessionId: 'another', messages: [] })
  const h = chained(c.chat)
  await h.voice.start()
  await h.say('mail Bob')
  await h.tick()
  await until(() => c.said().length === 2, 'the words')
  assert.deepEqual(c.said(), ['user: mail Bob', 'assistant: That did not work.'])
  c.kit.release()
  h.voice.dispose()
  c.chat.dispose()
})

test('a yes after the question was given up is no word for the run: it is asked once more', async () => {
  const c = await chatOf()
  const h = chained(c.chat, { autopilot: false })
  await h.voice.start()
  await h.say('mail Bob')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  // Nobody answers in time.
  await h.tick(31_000)
  await h.tick()
  assert.equal(h.spoken.at(-1), 'Please answer on the screen.')
  assert.equal(h.snapshot().session.approval, undefined)

  await h.say('yes, send it')
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'asked again')
  assert.deepEqual(c.kit.ran, [], 'guard: the yes before the question allowed nothing')
  await h.tick(31_000)
  await h.tick()
  // Once: after that only the card, and it is said.
  const questions = () => h.spoken.filter((s) => s.startsWith('May I')).length
  assert.equal(questions(), 2)
  const reminders = () => h.spoken.filter((s) => s === 'Please answer on the screen.').length
  const before = reminders()
  await h.say('yes')
  await h.tick()
  await h.tick()
  assert.equal(questions(), 2)
  assert.equal(reminders(), before + 1)
  assert.equal(h.snapshot().session.approval, undefined)
  assert.deepEqual(c.kit.ran, [])

  c.chat.approve(c.chat.getSnapshot().pendingApprovals[0].id)
  await rest(h, c.chat)
  const sent = c.calls.map((call) => call.user).join('\n')
  assert.ok(!sent.includes('send it'), 'no yes reached the run')
  h.voice.dispose()
  c.chat.dispose()
})

test('a yes while an action is announced is no word for the run, anything else is', async () => {
  for (const [said, steered] of [
    ['yes, send it', false],
    ['yes, and copy Ann', true],
  ] as const) {
    const c = await chatOf()
    const h = chained(c.chat)
    await h.voice.start()
    await h.say('mail Bob')
    await asked(h, c.chat)
    await h.tick()
    await until(() => h.snapshot().approval?.stage === 'waiting', 'the wait')
    await h.say(said)
    await h.tick()
    await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
    assert.deepEqual(c.kit.ran, [], said)
    await h.tick(1000)
    await h.say('yes')
    await h.tick()
    await rest(h, c.chat)
    assert.deepEqual(c.kit.ran, ['mail__send to Bob'], said)
    const sent = c.calls.map((call) => call.user).join('\n')
    assert.equal(sent.includes(said), steered, said)
    h.voice.dispose()
    c.chat.dispose()
  }
})

test('the question is one short sentence, by the tool’s title; the card has all of it', async () => {
  const c = await chatOf()
  const h = chained(c.chat, {
    autopilot: false,
    toolTitle: (name) => (name === 'mail__send' ? 'Send an e-mail' : undefined),
  })
  await h.voice.start()
  await h.say('mail Bob')
  await asked(h, c.chat)
  await h.tick()
  await until(() => h.snapshot().session.approval?.waiting === true, 'the question')
  assert.ok(h.spoken.includes('May I use Send an e-mail of mail, details on the screen?'))
  assert.equal(h.snapshot().session.approval?.detail, 'Use send of mail: text to Bob')
  h.voice.dispose()
  c.chat.dispose()
})
