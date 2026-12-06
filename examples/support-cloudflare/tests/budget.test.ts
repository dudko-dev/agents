// A documentation question fits one turn's token budget with room to spare (reported: "Can I
// customise the stages' system instructions?" stopped at 67k of 60k tokens, the answer cut). Every
// model call of the step carries the whole step so far - the system prompt, the tools, each skill
// read - so what one read leaves in the context is paid again by every later call: the skill's
// listing of its ~370 sections (some 5k tokens) was in every call after load_skill. Measured on
// the real agent (supportAgentConfig, the generated knowledge) with a scripted model that does what
// a question about two packages takes: load the skill, read both folders' INDEX.md and the two
// LONGEST sections there are, then answer - counted with the core's own estimate, which errs high
// (1.1-1.4x Claude's real count): ~52k by it, ~40k real, where the listing alone added ~25k.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { simulateReadableStream, type LanguageModel } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { createAgent, estimateTokens } from '@dudko.dev/agent'
import { supportAgentConfig } from '../src/agent.ts'
import { supportConfig } from '../src/config.ts'
import { KNOWLEDGE } from '../src/skills.ts'

const cfg = supportConfig({
  SUPPORT_AGENT_ANTHROPIC_API_KEY: 'not-a-real-key',
  SUPPORT_AGENT_TURNSTILE_SECRET: 's',
  SUPPORT_AGENT_AUTHOR_EMAIL: 'author@owner.dev',
  SUPPORT_AGENT_EMAIL_FROM: 'support@owner.dev',
})

// The answer the step writes (a long one, in Russian: the reported question was).
const ANSWER = 'Да, это настраивается: systemPrompt и prompts. '.repeat(60)

test('a docs question (the skill, two indexes, the two longest sections, the answer) fits the turn budget even by the high estimate', async () => {
  const sections = KNOWLEDGE.files
    .filter((f) => !f.path.endsWith('INDEX.md'))
    .sort((a, b) => b.content.length - a.content.length)
    .slice(0, 2)
    .map((f) => f.path)
  const reads = ['agent/INDEX.md', 'agent-web/INDEX.md', ...sections]
  const script = [
    { name: 'load_skill', input: { name: 'library-usage' } },
    ...reads.map((path) => ({ name: 'read_skill_file', input: { name: 'library-usage', path } })),
  ]
  const requests: string[] = []
  let n = 0
  const model = new MockLanguageModelV4({
    doStream: async (options: Record<string, unknown>) => {
      requests.push(JSON.stringify(options.prompt) + JSON.stringify(options.tools ?? []))
      const step = script[n++]
      const chunks: unknown[] = [{ type: 'stream-start', warnings: [] }]
      if (step) {
        chunks.push({
          type: 'tool-call',
          toolCallId: `call-${n}`,
          toolName: step.name,
          input: JSON.stringify(step.input),
        })
      } else {
        chunks.push(
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: ANSWER },
          { type: 'text-end', id: 't' },
        )
      }
      chunks.push({
        type: 'finish',
        finishReason: { unified: step ? 'tool-calls' : 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
      })
      return { stream: simulateReadableStream({ chunks }) }
    },
  } as never) as unknown as LanguageModel
  const agent = await createAgent(supportAgentConfig(cfg, { model, classifier: model }))
  const results: unknown[] = []
  const result = await agent.run({
    input: 'А я могу кастомить системные инструкции внутреннего цикла агента?',
    onEvent: (e) => {
      if (e.type === 'step.tool-result') results.push(e.output)
    },
  })
  await agent.close()
  assert.equal(result.text.trim(), ANSWER.trim(), 'the step answered, from its own words')
  assert.equal(requests.length, script.length + 1, 'one call per read, and the answer')
  // The skill's listing is its folders, not its ~370 sections' paths (which every later call of
  // the step carried: the core lists a skill of more than 64 files by its top level).
  const loaded = results[0] as { files: string[]; directories?: string[] }
  assert.ok(loaded.directories?.includes('agent'), 'the folders are listed')
  assert.ok(loaded.files.length + (loaded.directories?.length ?? 0) <= 64)
  const spent =
    requests.reduce((sum, r) => sum + estimateTokens(r), 0) +
    (requests.length - 1) * 200 + // each tool call the model wrote
    estimateTokens(ANSWER)
  assert.ok(
    spent < cfg.limits.runMaxTokens,
    `a docs question took ~${spent} tokens of the turn's ${cfg.limits.runMaxTokens}`,
  )
})
