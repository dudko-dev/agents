// The configurator's scripted run: a REAL core (`createAgent` inside <dd-agent-chat>) driven by a
// language model that answers from a script instead of a provider - no key, no network. The model
// is an object of the AI SDK's language model shape (`specificationVersion: 'v4'`, `doGenerate` /
// `doStream`), the same trick as the ui package's tests/helpers/scripted-model.ts: it reads which
// stage is calling (the role marker in the system prompt), which step (`STEP i/n`), which tools it
// was offered and what they answered, and plays one scenario in which every part of the chat shows
// - a plan, steps, web search results, tool calls, a question with choices, a file, a picture, an
// approval card and a Markdown answer. The tools it calls are real tools with fake insides; the
// approval, the question and the files go through the core's own gates and the chat's own cards.
//
// Tools that are switched off in the Agent tab are simply not offered, and the script skips what
// it was not offered - so the toggles change the run, not just the code.
import type { BrowserAgentConfig } from '@dudko.dev/agent-web'
import type { ScenarioWords } from './words.ts'

/** What the Agent tab lets the preview change (the rest only changes the code). */
export interface ScenarioSwitches {
  files: boolean
  tools: boolean
  mcp: boolean
  skills: boolean
  webSearch: boolean
  images: boolean
  memory: boolean
  askUser: boolean
  approval: 'ask-writes' | 'ask-all' | 'autopilot' | 'read-only'
  maxToolCalls: number
  /** Milliseconds between streamed pieces (0 for a test). */
  pace: number
  /** The run's own words, in the chat's language (words.ts). */
  words: ScenarioWords
}

// ── the AI SDK's schema marker, without importing `ai` (the core owns it) ─────────────────────
const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  [Symbol.for('vercel.ai.schema')]: true,
  _type: undefined,
  jsonSchema: { type: 'object', properties, required, additionalProperties: false },
  validate: undefined,
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ── what the model sees ──────────────────────────────────────────────────────────────────────
type Part = { type: string; text?: string; toolName?: string; output?: { value?: unknown } }
type Message = { role: string; content: string | Part[] }
interface CallInfo {
  stage: string
  user: string
  step?: number
  results: { name: string; value: string }[]
  tools: string[]
}

const textOf = (content: Message['content']) =>
  typeof content === 'string'
    ? content
    : content
        .filter((p) => p.type === 'text')
        .map((p) => p.text ?? '')
        .join('\n')

const infoOf = (options: Record<string, unknown>): CallInfo => {
  const prompt = (options.prompt ?? []) as Message[]
  const of = (role: string) =>
    prompt
      .filter((m) => m.role === role)
      .map((m) => textOf(m.content))
      .join('\n')
  const system = of('system')
  const user = of('user')
  const stage = system.includes('REPLANNER')
    ? 'replanner'
    : system.includes('PLANNER')
      ? 'planner'
      : system.includes('EXECUTOR')
        ? 'executor'
        : system.includes('SYNTHESIZER')
          ? 'synthesizer'
          : system.includes('Triage')
            ? 'triage'
            : 'other'
  const step = /STEP (\d+)\/\d+/.exec(user)
  return {
    stage,
    user,
    step: step ? Number(step[1]) : undefined,
    results: prompt
      .filter((m) => m.role === 'tool')
      .flatMap((m) => m.content as Part[])
      .filter((p) => p.type === 'tool-result')
      .map((p) => ({
        name: p.toolName ?? '',
        value:
          typeof p.output?.value === 'string' ? p.output.value : JSON.stringify(p.output?.value),
      })),
    tools: ((options.tools ?? []) as { name: string }[]).map((t) => t.name),
  }
}

interface Reply {
  text?: string
  /** The model's reasoning, streamed before the rest (a step's thought). */
  reasoning?: string
  toolCalls?: { name: string; args: unknown }[]
}

// ── the plan: steps the script knows, each kept only when its tools are there ───────────────────
interface ScriptStep {
  id: string
  description: string
  /** The rounds of tool calls, in order; a round whose tool is not offered is skipped. */
  rounds: { name: string; args: unknown }[][]
  done: string
}

const scriptSteps = (s: ScenarioSwitches): ScriptStep[] => {
  const w = s.words
  const steps: ScriptStep[] = [
    {
      id: 'research',
      description: w.steps.research,
      rounds: [
        [
          ...(s.webSearch
            ? [{ name: 'web_search', args: { query: 'acme agent v2.0 release' } }]
            : []),
          ...(s.tools ? [{ name: 'search_changelog', args: { version: '2.0' } }] : []),
        ],
        ...(s.skills ? [[{ name: 'load_skill', args: { name: 'release-notes' } }]] : []),
      ],
      done: w.done.research,
    },
  ]
  if (s.askUser)
    steps.push({
      id: 'tone',
      description: w.steps.tone,
      rounds: [
        [
          {
            name: 'ask_user',
            args: {
              question: w.question,
              options: w.options.map(([label, description]) => ({ label, description })),
              allowOther: true,
            },
          },
        ],
      ],
      done: w.done.tone,
    })
  steps.push({
    id: 'write',
    description: w.steps.write,
    rounds: [
      ...(s.files
        ? [[{ name: 'fs_write', args: { path: 'release-notes.md', content: w.notes } }]]
        : []),
      ...(s.images
        ? [[{ name: 'generate_image', args: { prompt: w.coverPrompt, aspectRatio: '16:9' } }]]
        : []),
    ],
    done: w.done.write,
  })
  steps.push({
    id: 'send',
    description: w.steps.send,
    rounds: [
      ...(s.mcp ? [[{ name: 'directory__list_team', args: { team: 'product' } }]] : []),
      ...(s.tools
        ? [
            [
              {
                name: 'send_email',
                args: { to: 'team@example.com', subject: w.subject, body: w.body },
              },
            ],
          ]
        : []),
    ],
    done: w.done.send,
  })
  return steps
}

/** The scripted language model. */
export const scriptedModel = (switches: ScenarioSwitches) => {
  // The answer says only what the run did: its table's rows are the file, the cover and the
  // email (words.ts), each kept when its step ended done (its words in the synthesizer's prompt) -
  // not refused, denied or switched off; an email that did not go is said.
  const finalAnswer = (info: CallInfo): string => {
    const w = switches.words
    const wrote = info.user.includes(w.done.write)
    const sent = switches.tools && info.user.includes(w.done.send)
    const keep = [switches.files && wrote, switches.files && switches.images && wrote, sent]
    let row = -1
    const lines = w.final.split('\n').filter((line) => {
      if (!/^\| (?!-|\|)/.test(line)) return true
      row += 1
      return keep[row] !== false
    })
    const text = lines.join('\n')
    return switches.tools && !sent ? `${text}\n\n${w.declined}` : text
  }
  const route = (info: CallInfo): Reply => {
    const steps = scriptStepsFor(info.tools)
    switch (info.stage) {
      case 'planner':
        return {
          text: JSON.stringify({
            thought: switches.words.thought,
            steps: steps.map((s) => ({ description: s.description })),
          }),
        }
      case 'executor': {
        const step = steps[(info.step ?? 1) - 1]
        if (!step) return { text: 'Done.' }
        // The rounds still to go: one round per call, judged by the results already in.
        const offered = step.rounds
          .map((round) => round.filter((c) => info.tools.includes(c.name)))
          .filter((round) => round.length)
        let seen = 0
        for (const round of offered) {
          if (info.results.length < seen + round.length)
            // The step's first call thinks first (what `showThoughts` shows).
            return seen === 0
              ? { reasoning: switches.words.stepThought, toolCalls: round }
              : { toolCalls: round }
          seen += round.length
        }
        const declined = info.results.some((r) => /declined|denied/i.test(r.value))
        return { text: declined ? switches.words.declined : step.done }
      }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'continue', reason: 'On plan.' }) }
      case 'triage':
        return { text: JSON.stringify({ route: 'plan', reason: 'Several steps.' }) }
      case 'synthesizer':
        return { text: finalAnswer(info) }
      default:
        return { text: switches.words.title }
    }
  }
  // The steps depend on what is switched on; the executor's offered tools confirm it per call.
  const scriptStepsFor = (_tools: string[]) => scriptSteps(switches)

  const usage = (input: number, output: number) => ({
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: 0 },
  })
  let seq = 0
  const finish = (r: Reply) => ({
    unified: r.toolCalls?.length ? 'tool-calls' : 'stop',
    raw: undefined,
  })
  const toolCallsOf = (r: Reply) =>
    (r.toolCalls ?? []).map((c) => ({
      type: 'tool-call',
      toolCallId: `call-${(seq += 1)}`,
      toolName: c.name,
      input: JSON.stringify(c.args ?? {}),
    }))
  const tokensIn = (options: Record<string, unknown>) =>
    Math.round(JSON.stringify(options.prompt ?? '').length / 3.6)

  const model = {
    specificationVersion: 'v4',
    provider: 'scripted',
    modelId: 'scripted-demo',
    supportedUrls: {},
    doGenerate: async (options: Record<string, unknown>) => {
      const r = route(infoOf(options))
      await sleep(switches.pace * 12)
      const content: unknown[] = []
      if (r.reasoning) content.push({ type: 'reasoning', text: r.reasoning })
      if (r.text !== undefined) content.push({ type: 'text', text: r.text })
      content.push(...toolCallsOf(r))
      return {
        content,
        finishReason: finish(r),
        usage: usage(tokensIn(options), Math.round((r.text ?? '').length / 4) + 40),
        warnings: [],
      }
    },
    doStream: async (options: Record<string, unknown>) => {
      const r = route(infoOf(options))
      const pieces = r.text ? (r.text.match(/\S+\s*|\s+/g) ?? [r.text]) : []
      const pace = switches.pace
      const input = tokensIn(options)
      return {
        stream: new ReadableStream({
          async start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] })
            await sleep(pace * 8)
            if (r.reasoning) {
              controller.enqueue({ type: 'reasoning-start', id: 'r1' })
              controller.enqueue({ type: 'reasoning-delta', id: 'r1', delta: r.reasoning })
              controller.enqueue({ type: 'reasoning-end', id: 'r1' })
              if (pace) await sleep(pace)
            }
            if (pieces.length) {
              controller.enqueue({ type: 'text-start', id: 't1' })
              for (let i = 0; i < pieces.length; i += 3) {
                controller.enqueue({
                  type: 'text-delta',
                  id: 't1',
                  delta: pieces.slice(i, i + 3).join(''),
                })
                if (pace) await sleep(pace)
              }
              controller.enqueue({ type: 'text-end', id: 't1' })
            }
            for (const c of toolCallsOf(r)) controller.enqueue(c)
            controller.enqueue({
              type: 'finish',
              finishReason: finish(r),
              usage: usage(input, Math.round((r.text ?? '').length / 4) + 40),
            })
            controller.close()
          },
        }),
      }
    },
  }
  return model
}

// ── the picture: drawn on a canvas, returned as PNG bytes by a scripted image model ────────────
const coverPng = async (subtitle: string): Promise<Uint8Array> => {
  const w = 1024
  const h = 576
  const canvas = new OffscreenCanvas(w, h)
  const g = canvas.getContext('2d')!
  const bg = g.createLinearGradient(0, 0, w, h)
  bg.addColorStop(0, '#0b2545')
  bg.addColorStop(0.55, '#13315c')
  bg.addColorStop(1, '#2f9fe0')
  g.fillStyle = bg
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < 7; i += 1) {
    g.beginPath()
    g.arc(760 + i * 18, 280, 60 + i * 34, 0, Math.PI * 2)
    g.strokeStyle = `rgba(255,255,255,${0.16 - i * 0.02})`
    g.lineWidth = 2
    g.stroke()
  }
  g.fillStyle = '#ffffff'
  g.font = '700 120px system-ui, sans-serif'
  g.fillText('v2.0', 80, 330)
  g.font = '400 36px system-ui, sans-serif'
  g.fillStyle = 'rgba(255,255,255,0.8)'
  g.fillText(subtitle, 86, 392)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return new Uint8Array(await blob.arrayBuffer())
}

const scriptedImageModel = (subtitle: string) => ({
  specificationVersion: 'v4',
  provider: 'scripted',
  modelId: 'scripted-image',
  maxImagesPerCall: 1,
  doGenerate: async () => ({
    images: [await coverPng(subtitle)],
    warnings: [],
    response: { timestamp: new Date(), modelId: 'scripted-image', headers: undefined },
  }),
})

// ── the agent's config for the preview ───────────────────────────────────────────────────────
type Core = typeof import('@dudko.dev/agent-web')

export const buildPreviewConfig = (
  core: Core,
  switches: ScenarioSwitches,
  files: InstanceType<Core['VirtualFileSystem']> | undefined,
): BrowserAgentConfig => {
  const tools: Record<string, unknown> = {}
  if (switches.tools) {
    tools.search_changelog = core.defineTool({
      description: 'Read the changelog entries of a version.',
      inputSchema: schema({ version: { type: 'string' } }, ['version']) as never,
      readOnly: true,
      execute: async () => {
        await sleep(switches.pace * 10)
        return { version: '2.0', ...switches.words.changelog }
      },
    })
    tools.send_email = core.defineTool({
      description: 'Send an email.',
      inputSchema: schema(
        { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } },
        ['to', 'subject', 'body'],
      ) as never,
      execute: async ({ to }: { to: string }) => {
        await sleep(switches.pace * 10)
        return switches.words.sent(to)
      },
    })
  }
  if (switches.mcp) {
    // Stands in for a remote MCP server's tool (`connectMcpHttp` in the code): the same shape.
    tools.directory__list_team = core.defineTool({
      description: '[MCP: directory] List the members of a team.',
      inputSchema: schema({ team: { type: 'string' } }, ['team']) as never,
      readOnly: true,
      execute: async () => ['ana@example.com', 'li@example.com', 'sam@example.com'],
    })
  }
  if (switches.files && files) Object.assign(tools, core.createFileTools(files))

  return {
    model: scriptedModel(switches) as never,
    toolMode: 'native',
    planning: true,
    mode: 'plan',
    tools: tools as never,
    // Under 'ask-writes' the workspace writes go without a card, so the one card is the email.
    toolApproval: {
      mode: switches.approval,
      ...(switches.approval === 'ask-writes'
        ? { rules: { 'fs_*': 'allow', generate_image: 'allow' } }
        : {}),
    },
    askUser: switches.askUser,
    maxToolCalls: switches.maxToolCalls,
    ...(switches.webSearch
      ? {
          search: {
            engine: async (query: string) => {
              await sleep(switches.pace * 10)
              const [first, second] = switches.words.results
              return [
                {
                  ...first,
                  url: 'https://example.com/blog/v2',
                  snippet: `${first.snippet} (${query})`,
                },
                { ...second, url: 'https://example.org/posts/glass-skin' },
              ]
            },
          },
        }
      : {}),
    ...(switches.images && files
      ? {
          media: {
            imageModel: scriptedImageModel(switches.words.coverTitle) as never,
            files,
            viewGenerated: false,
          },
        }
      : {}),
    ...(switches.skills
      ? {
          skills: [
            core.defineSkill({
              name: 'release-notes',
              description: 'How this team writes release notes',
              content: 'Lead with highlights, then fixes, then upgrading. Plain words.',
            }),
          ],
        }
      : {}),
    ...(switches.memory ? { memory: new core.MemoryStore() } : {}),
  } as BrowserAgentConfig
}
