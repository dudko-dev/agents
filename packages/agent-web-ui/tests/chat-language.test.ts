// A chat's own language (`setChatLanguage`): kept on the messages produced in it, so that reading an
// answer aloud speaks it in the language it was written in, and what is recognised and said next
// takes the new one. One chat's alone; over a REAL core with a scripted model.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineTool, MemoryStore } from '@dudko.dev/agent-web'
import {
  createAgentController,
  type AgentController,
  type AgentControllerOptions,
} from '../dist/controller.js'
import { chatLanguageOf, createInitialAgentState, agentStateReducer } from '../dist/index.js'
import { scriptedModel, stageOf, type Reply } from './helpers/scripted-model.ts'

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const until = async (check: () => boolean, what: string, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await turn()
  }
}

/** An agent that answers; `during`: what happens while a run goes (a tool of it). */
const answering = (during: () => void = () => {}) => {
  const tool = defineTool({
    description: 'Speak another language.',
    inputSchema: {
      [Symbol.for('vercel.ai.schema')]: true,
      jsonSchema: { type: 'object', properties: {} },
      validate: async (value: unknown) => ({ success: true, value }),
    } as never,
    execute: async () => {
      during()
      return 'done'
    },
  })
  const { model } = scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Do it.', steps: [{ description: 'Speak' }] }) }
      case 'executor':
        return info.results.length < 1
          ? { toolCalls: [{ name: 'speak', args: {} }] }
          : { text: 'Done.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'An answer.' }
    }
  })
  return { model, tool }
}

const make = (agent: ReturnType<typeof answering>, options: AgentControllerOptions = {}) =>
  createAgentController(
    {
      model: agent.model,
      toolMode: 'native',
      tools: { speak: agent.tool },
      memory: new MemoryStore(),
      sessionId: 'chat',
      toolApproval: { mode: 'autopilot' },
    },
    options,
  )

const ready = (c: AgentController) => until(() => c.getSnapshot().isReady, 'the agent')
const langs = (c: AgentController) => c.getSnapshot().messages.map((m) => m.lang)

test('a chat speaks the app’s language, and its messages keep it', async () => {
  let app = 'ru-RU'
  const chat = make(answering(), { appLanguage: () => app })
  await ready(chat)
  assert.equal(chat.getSnapshot().chatLanguage, 'app')
  await chat.run('Какая погода сегодня?')
  assert.deepEqual(langs(chat), ['ru-RU', 'ru-RU'])
  assert.equal(chat.getSnapshot().chatLanguage, 'ru-RU')
  // The app's language changed afterwards: this chat keeps its own.
  app = 'de-DE'
  await chat.run('а завтра')
  assert.deepEqual(langs(chat).slice(2), ['ru-RU', 'ru-RU'])
  chat.dispose()
})

test('changed while a run goes: that answer and what follows are in the new language', async () => {
  let chat!: AgentController
  let switching = false
  const agent = answering(() => {
    if (switching) chat.setChatLanguage('en-US')
  })
  chat = make(agent, { appLanguage: () => 'ru-RU' })
  await ready(chat)
  await chat.run('Привет')
  switching = true
  await chat.run('Говори со мной по-английски')
  switching = false
  await chat.run('and tomorrow')
  assert.deepEqual(langs(chat), ['ru-RU', 'ru-RU', 'ru-RU', 'en-US', 'en-US', 'en-US'])
  assert.equal(chat.getSnapshot().chatLanguage, 'en-US')
  chat.dispose()
})

test('changed between turns: written messages keep theirs, and the change is kept with them', async () => {
  const chat = make(answering(), { appLanguage: () => 'ru-RU' })
  await ready(chat)
  await chat.run('Привет')
  assert.equal(chat.setChatLanguage('es-ES'), true)
  assert.deepEqual(langs(chat), ['ru-RU', 'ru-RU'])
  assert.equal(chat.getSnapshot().chatLanguage, 'es-ES')
  // Saved and read again (its messages as plain data, as a store keeps them).
  const saved = JSON.parse(JSON.stringify(chat.getSnapshot().messages))
  const again = make(answering(), { appLanguage: () => 'ru-RU' })
  await ready(again)
  again.loadChat({ sessionId: 'saved', messages: saved })
  assert.equal(again.getSnapshot().chatLanguage, 'es-ES')
  await again.run('y mañana')
  assert.deepEqual(langs(again), ['ru-RU', 'ru-RU', 'es-ES', 'es-ES'])
  chat.dispose()
  again.dispose()
})

test('one chat’s language is not another’s, and a chat without one says nothing of it', async () => {
  const chat = make(answering())
  await ready(chat)
  // No app language told and none set: the messages are as they always were.
  await chat.run('Hello')
  assert.deepEqual(langs(chat), [undefined, undefined])
  assert.equal(chat.getSnapshot().chatLanguage, 'app')
  assert.equal(chat.setChatLanguage('fr-FR'), true)
  assert.equal(chat.getSnapshot().chatLanguage, 'fr-FR')
  chat.loadChat({ sessionId: 'other', messages: [] })
  assert.equal(chat.getSnapshot().chatLanguage, 'app')
  // Of a chat not in view: it lands when that chat is shown.
  assert.equal(chat.setChatLanguage('it-IT', 'third'), true)
  assert.equal(chat.getSnapshot().chatLanguage, 'app')
  chat.loadChat({ sessionId: 'third', messages: [] })
  assert.equal(chat.getSnapshot().chatLanguage, 'it-IT')
  assert.equal(chat.getChatLanguage('other'), 'app')
  assert.equal(chat.getChatLanguage(), 'it-IT')
  assert.equal(chat.setChatLanguage('sv-SE', 'fourth'), true)
  assert.equal(chat.getChatLanguage('fourth'), 'sv-SE')
  assert.equal(chat.setChatLanguage('not a tag'), false)
  assert.equal(chat.getSnapshot().chatLanguage, 'it-IT')
  chat.dispose()
})

test('what was said beside a run (a live voice) is kept in the chat’s language', () => {
  const state = agentStateReducer(
    agentStateReducer(createInitialAgentState(), { type: 'chat-language', lang: 'pl-PL' }),
    { type: 'exchange', user: 'Cześć', assistant: 'Dzień dobry', at: 1, lang: 'pl-PL' },
  )
  assert.deepEqual(
    state.messages.map((m) => m.lang),
    ['pl-PL', 'pl-PL'],
  )
  assert.equal(chatLanguageOf(state), 'pl-PL')
})
