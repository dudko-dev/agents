/**
 * The chain's side of a conversation with background tasks: a small agent that answers at once and
 * has nothing but the task functions. It plans nothing, keeps no memory of its own (it reads the
 * chat's transcript), and is asked about nothing: the functions guard themselves.
 */

import type { Agent } from '@dudko.dev/agent-web'
import type { ChatTaskHost } from '../controller.js'
import type { ChatMessage } from '../types.js'
import type { VoiceTasks, VoiceTasksOptions } from './tasks.js'

/** What it is shown of the chat. */
const MESSAGES = 16
const MESSAGE_CHARS = 1500
/** What the core writes for a step in which the model said nothing. */
const WORDLESS = /^(Executed \d+ tool call\(s\)\.|Step produced no output\.)/

export interface TaskTalk {
  /** What to say to `text`; '' when the model said nothing. Rejects when the model failed. */
  reply: (text: string, signal: AbortSignal) => Promise<string>
}

export const createTaskTalk = (deps: {
  host: ChatTaskHost
  tasks: VoiceTasks
  fast: VoiceTasksOptions['fast']
  chat: () => { readonly sessionId: string; readonly messages: readonly ChatMessage[] }
  call: (name: string, args: unknown, signal: AbortSignal) => Promise<unknown>
}): TaskTalk => {
  const { host, tasks } = deps
  let made: { of: unknown; prompt: string; agent: Promise<Agent> } | undefined

  const agentOf = (): Promise<Agent> => {
    const current = host.current()
    if (!current) throw new Error('the agent is not ready')
    const { core, config } = current
    // Another model was picked for the chat: this one follows.
    const of = deps.fast ?? config
    const prompt = tasks.prompt(false)
    if (made?.of === of && made.prompt === prompt) return made.agent
    const { model, credentials, thinking } = { ...config, ...deps.fast }
    const { toolMode } = of
    const agent = core.createAgent({
      model,
      ...(credentials ? { credentials } : {}),
      ...(toolMode ? { toolMode } : {}),
      ...(thinking === undefined ? {} : { thinking }),
      planning: false,
      synthesize: false,
      systemPrompt: prompt,
      memory: {
        load: async () =>
          deps
            .chat()
            .messages.filter((m) => m.content.trim())
            .slice(-MESSAGES)
            .map(({ role, content }) => ({ role, content: content.slice(0, MESSAGE_CHARS) })),
        append: async () => {},
        replace: async () => {},
        clear: async () => {},
      },
      tools: Object.fromEntries(
        tasks.tools.map(({ name, description, parameters }) => [
          name,
          core.defineTool({
            description,
            readOnly: true,
            // A Standard Schema: this entry carries no schema library. The functions check.
            inputSchema: {
              '~standard': {
                version: 1,
                vendor: 'agent-web-ui',
                validate: (value: unknown) => ({ value }),
                jsonSchema: { input: () => parameters, output: () => parameters },
              },
            } as never,
            execute: (args: unknown, context: { abortSignal?: AbortSignal }) =>
              deps.call(name, args, context?.abortSignal ?? new AbortController().signal),
          }),
        ]),
      ),
    })
    made = { of, prompt, agent }
    // A failed build is tried again.
    agent.catch(() => {
      if (made?.agent === agent) made = undefined
    })
    return agent
  }

  return {
    async reply(text, signal) {
      const agent = await agentOf()
      let error = ''
      const { sessionId } = deps.chat()
      const { final, trace } = await agent.run([text, tasks.now()].filter(Boolean).join('\n\n'), {
        signal,
        onEvent: (event) => {
          if (event.type === 'error') error = event.error
          else if (event.type === 'usage') host.spent(sessionId, event.usage)
        },
      })
      // The core's answer is then the error as the provider wrote it: nothing to say aloud.
      if (error && trace.at(-1)?.blocked !== false) throw new Error(error)
      // The core has a sentence of its own for a run without words ("the changes have been applied").
      return trace.some(({ summary }) => summary.trim() && !WORDLESS.test(summary)) ? final : ''
    },
  }
}
