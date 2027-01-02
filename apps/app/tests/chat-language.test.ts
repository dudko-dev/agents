import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { createHostSettings, type HostChange } from '@dudko.dev/agent-web/host-settings'
import { createAgentController, type AgentController } from '@dudko.dev/agent-web-ui/controller'
import { CHAT_LANGUAGE_SETTING, createChatLanguage } from '../src/agent/chat-language.ts'
import { CHAT_LANGUAGES, liveLang } from '../src/voice-chat/logic.ts'

/**
 * "Speak English with me": the assistant's setting `chat_language` over the real core and
 * controller with a scripted model - the change is made, once the person allows it, to the chat
 * that asked and to no other.
 */

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
type Prompt = { role: string; content: string | { type: string; text?: string }[] }[]

/** A model that sets the chat's language to `value` when the goal says "in English". */
const scripted = (value: string, results: unknown[]) => {
  let calls = 0
  const reply = (params: { prompt: Prompt }) => {
    for (const m of params.prompt)
      if (m.role === 'tool')
        for (const p of m.content as unknown as { output?: { value?: unknown } }[])
          results.push(p.output?.value)
    const text = JSON.stringify(params.prompt)
    const system = JSON.stringify(params.prompt.filter((m) => m.role === 'system'))
    const answered = params.prompt.some((m) => m.role === 'tool')
    if (system.includes('REPLANNER'))
      return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
    if (system.includes('PLANNER'))
      return { text: JSON.stringify({ thought: 'Do it.', steps: [{ description: 'Do it' }] }) }
    if (system.includes('SYNTHESIZER')) return { text: 'Done.' }
    if (!answered && text.includes('in English'))
      return { tool: { setting: CHAT_LANGUAGE_SETTING, value } }
    return { text: 'Done.' }
  }
  const part = (r: ReturnType<typeof reply>) =>
    'tool' in r
      ? {
          type: 'tool-call' as const,
          toolCallId: `call-${(calls += 1)}`,
          toolName: 'set_app_setting',
          input: JSON.stringify(r.tool),
        }
      : { type: 'text' as const, text: r.text }
  const finishReason = (tool: boolean) => ({
    unified: tool ? ('tool-calls' as const) : ('stop' as const),
    raw: undefined,
  })
  return new MockLanguageModelV4({
    doGenerate: async (params) => {
      const p = part(reply(params as never))
      return {
        content: [p],
        finishReason: finishReason(p.type === 'tool-call'),
        usage,
        warnings: [],
      }
    },
    doStream: async (params) => {
      const p = part(reply(params as never))
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            ...(p.type === 'text'
              ? [
                  { type: 'text-start' as const, id: 't' },
                  { type: 'text-delta' as const, id: 't', delta: p.text },
                  { type: 'text-end' as const, id: 't' },
                ]
              : [p]),
            { type: 'finish' as const, finishReason: finishReason(p.type === 'tool-call'), usage },
          ],
        }),
      }
    },
  })
}

const until = async (check: () => boolean, what: string) => {
  const end = Date.now() + 20_000
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setImmediate(resolve))
  }
}

/** A controller with the app's setting over it, as `ChatRoute` joins them. */
const app = (value = 'en-US') => {
  const chatLanguage = createChatLanguage()
  /** What the model was told of its calls. */
  const results: unknown[] = []
  const host = createHostSettings({
    settings: [
      {
        type: 'choice',
        id: CHAT_LANGUAGE_SETTING,
        label: 'Chat language',
        choices: CHAT_LANGUAGES.map((tag) => ({ value: tag, label: tag })),
        read: () => {
          const own = chatLanguage.read()
          return own === 'app' ? 'ru-RU' : own
        },
        write: (language) => chatLanguage.write(language),
      },
    ],
    actions: [],
  })
  const controller = createAgentController(
    {
      model: scripted(value, results),
      toolMode: 'native',
      tools: host.tools,
      sessionId: 'first',
      toolApproval: { mode: 'autopilot' },
    },
    {
      appLanguage: () => 'ru-RU',
      onRunEvent: chatLanguage.observe,
      backgroundRuns: { maxRuns: 2 },
    },
  )
  chatLanguage.follow(controller)
  return { controller, host, results }
}

const ready = (c: AgentController) => until(() => c.getSnapshot().isReady, 'the agent')
const asked = (c: AgentController) =>
  until(() => c.getSnapshot().pendingApprovals.length > 0, 'the card')

describe('the chat’s own language, set by the assistant', () => {
  test('asked and allowed: this chat speaks it, and no other; the person can undo it', async () => {
    const { controller, host, results } = app()
    await ready(controller)
    const done = controller.run('Speak with me in English')
    await asked(controller)
    const request = controller.getSnapshot().pendingApprovals[0]!
    // Asked every time, whatever the mode: the card says from what to what.
    assert.equal(request.change?.id, CHAT_LANGUAGE_SETTING)
    assert.equal(request.change?.from?.value, 'ru-RU')
    assert.equal(request.change?.to?.value, 'en-US')
    assert.equal(controller.getSnapshot().chatLanguage, 'ru-RU', 'nothing before the answer')
    controller.approve(request.id)
    await done
    assert.equal(controller.getSnapshot().chatLanguage, 'en-US')
    // The model is told what is set.
    const change = results.at(-1) as HostChange
    assert.equal(change.changed, true)
    assert.equal(change.kind === 'setting' && change.to.value, 'en-US')
    // The card's own "Undo", under the answer in view.
    assert.equal(await host.undo(change), 'undone')
    assert.equal(controller.getSnapshot().chatLanguage, 'ru-RU')
    // Another chat starts with the app's.
    controller.loadChat({ sessionId: 'second', messages: [] })
    assert.equal(controller.getSnapshot().chatLanguage, 'app')
    assert.equal(controller.getChatLanguage('second'), 'app')
    controller.dispose()
  })

  test('refused: nothing changes', async () => {
    const { controller } = app()
    await ready(controller)
    const done = controller.run('Speak with me in English')
    await asked(controller)
    controller.deny(controller.getSnapshot().pendingApprovals[0]!.id)
    await done
    assert.equal(controller.getSnapshot().chatLanguage, 'ru-RU')
    controller.dispose()
  })

  test('allowed for a chat no longer in view: that one changes', async () => {
    const { controller } = app()
    await ready(controller)
    const done = controller.run('Speak with me in English')
    await asked(controller)
    const { id } = controller.getSnapshot().pendingApprovals[0]!
    controller.loadChat({ sessionId: 'second', messages: [] })
    controller.approve(id, { sessionId: 'first' } as never)
    controller.loadChat({ sessionId: 'first', messages: [] })
    await until(() => controller.getSnapshot().pendingApprovals.length === 0, 'the answer')
    await done
    assert.equal(controller.getChatLanguage('first'), 'en-US')
    assert.equal(controller.getChatLanguage('second'), 'app')
    controller.dispose()
  })

  test('a live model is sent a language of Google’s list', () => {
    assert.equal(liveLang('es-ES'), 'es-ES')
    assert.equal(liveLang('de-CH'), 'de-DE')
    assert.equal(liveLang('uk-UA'), 'en-US')
    assert.ok(CHAT_LANGUAGES.includes('uk-UA') && CHAT_LANGUAGES.includes('en-GB'))
  })
})
