import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  APICallError,
  simulateReadableStream,
  wrapLanguageModel,
  type LanguageModel,
  type LanguageModelMiddleware,
} from 'ai'
import { MockImageModelV4, MockLanguageModelV4 } from 'ai/test'
import {
  createAgent,
  VirtualFileSystem,
  type BrowserAgentConfig,
  type RunOptions,
} from '@dudko.dev/agent-web'
import { createAgentController } from '@dudko.dev/agent-web-ui/controller'
import { tool } from 'ai'
import { z } from 'zod'
import { createAppRuns, ownRuns, type AppRuns, type EndedRun } from '../src/agent/runs.ts'
import { searchConfig, type SearchChoice } from '../src/agent/search.ts'
import type { ModelFailure } from '../src/agent/use-unavailable.ts'
import { watchImageModel, watchModel, withSuccessor } from '../src/models/watch.ts'

/**
 * Two runs at once on one agent: what failed in one of them is its chat's alone. The real core,
 * the app's own watchers and search, a scripted model; the runs interleave at gates, so that
 * each case happens in the order that once gave the failure to the other chat.
 */

const gate = () => {
  let open!: () => void
  const promise = new Promise<void>((resolve) => (open = resolve))
  return { promise, open }
}

type Who = 'alpha' | 'beta'
interface Call {
  who: Who
  /** The call's system prompt is the Triage's. */
  triage: boolean
  planner: boolean
  /** Tool results in the conversation so far. */
  results: number
  offered: string[]
}
interface Reply {
  text?: string
  tool?: { name: string; input: unknown }
}

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}

type Prompt = { role: string; content: string | { type: string; text?: string }[] }[]
const textOf = (prompt: Prompt, role: string): string =>
  prompt
    .filter((m) => m.role === role)
    .map((m) =>
      typeof m.content === 'string' ? m.content : m.content.map((p) => p.text ?? '').join(' '),
    )
    .join('\n')

/** Which of the two runs a call is of: each run's goal has its word. */
const whoOf = (params: unknown): Who =>
  textOf((params as { prompt: Prompt }).prompt, 'user').includes('alpha') ? 'alpha' : 'beta'

let calls = 0
const scripted = (answer: (call: Call) => Promise<Reply>) => {
  const replyTo = async (params: {
    prompt: Prompt
    tools?: { name: string }[]
  }): Promise<Reply> => {
    const system = textOf(params.prompt, 'system')
    return answer({
      who: whoOf(params),
      triage: system.includes('You are the Triage'),
      planner: system.includes('PLANNER') && !system.includes('REPLANNER'),
      results: params.prompt.filter((m) => m.role === 'tool').length,
      offered: (params.tools ?? []).map((t) => t.name),
    })
  }
  const contentOf = (r: Reply) =>
    r.tool
      ? {
          type: 'tool-call' as const,
          toolCallId: `call-${(calls += 1)}`,
          toolName: r.tool.name,
          input: JSON.stringify(r.tool.input),
        }
      : { type: 'text' as const, text: r.text ?? 'done' }
  const finishReason = (r: Reply) => ({
    unified: r.tool ? ('tool-calls' as const) : ('stop' as const),
    raw: undefined,
  })
  return new MockLanguageModelV4({
    doGenerate: async (params) => {
      const r = await replyTo(params as never)
      return { content: [contentOf(r)], finishReason: finishReason(r), usage, warnings: [] }
    },
    doStream: async (params) => {
      const r = await replyTo(params as never)
      const part = contentOf(r)
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            ...(part.type === 'text'
              ? [
                  { type: 'text-start' as const, id: 't' },
                  { type: 'text-delta' as const, id: 't', delta: part.text },
                  { type: 'text-end' as const, id: 't' },
                ]
              : [part]),
            { type: 'finish' as const, finishReason: finishReason(r), usage },
          ],
        }),
      }
    },
  })
}

const refusal = (status: number, body: unknown) =>
  new APICallError({
    message: 'failed',
    url: 'https://provider.example/v1/x',
    requestBodyValues: {},
    statusCode: status,
    responseHeaders: {},
    responseBody: JSON.stringify(body),
    data: body,
  })
const badKey = () =>
  refusal(401, { error: { code: 401, message: 'API key not valid', status: 'UNAUTHENTICATED' } })
/** A provider's answer as recorded (`fixtures/model-errors.json`), by the start of its name. */
const recorded = (provider: string, name = '') => {
  const shape = (
    JSON.parse(readFileSync(new URL('./fixtures/model-errors.json', import.meta.url), 'utf8')) as {
      unavailable: { case: string; provider: string; statusCode: number; body: unknown }[]
    }
  ).unavailable.find((s) => s.provider === provider && s.case.startsWith(name))!
  return refusal(shape.statusCode, shape.body)
}
/** The model is not this key's to use. */
const unavailable = () => recorded('google')
/** The model is retired: the one kind of failure a successor takes over from. */
const retired = () => recorded('cloudflare-gateway', 'Workers AI 5028 on /compat')

/** The app's chat model, watched and reported as `use-app-agent.ts` does it. */
const watched = (runs: AppRuns, model: LanguageModel, told = () => {}): LanguageModel => {
  const report = (kind: ModelFailure['kind'], runId: string | undefined) => {
    runs.report({ of: 'model', failure: { provider: 'google', id: 'gemini-x', kind } }, runId)
    told()
  }
  return watchModel(
    model,
    'google',
    'gemini-x',
    (_, __, runId) => report('unavailable', runId),
    (kind, runId) => report(kind, runId),
  )
}

/** Both runs of one agent, each with the controller's two hooks (`onRunEvent`, `onRunEnd`). */
const together = async (
  runs: AppRuns,
  config: BrowserAgentConfig,
  options: Partial<Record<Who, RunOptions>> = {},
  over: Partial<Record<Who, () => void>> = {},
) => {
  const ended: Partial<Record<Who, EndedRun>> = {}
  runs.subscribe((e) => (ended[e.sessionId as Who] = e))
  const agent = await createAgent({ toolMode: 'native', ...config })
  await Promise.all(
    (['alpha', 'beta'] as const).map(async (who) => {
      const info = { runId: `run-${who}`, sessionId: who }
      await agent.run(`Do the ${who} task`, {
        ...options[who],
        ...info,
        onEvent: (event) => runs.observe(event, info),
      })
      runs.end(info)
      over[who]?.()
    }),
  )
  return { alpha: ended.alpha!, beta: ended.beta! }
}

const kinds = (run: EndedRun) => [...new Set(run.unavailable.map((f) => f.kind))]

const googleSearch: SearchChoice = {
  provider: 'google',
  modelId: 'gemini-flash',
  credentialVersion: 1,
}
const openaiSearch: SearchChoice = { provider: 'openai', modelId: 'gpt-mini', credentialVersion: 1 }

/**
 * `alpha`'s web search is denied (nothing was searched: no failure of the provider's), `beta`'s
 * reaches the provider, which has no quota for it.
 */
const searches = async (choice: SearchChoice) => {
  const runs = createAppRuns()
  const aArrived = gate()
  const bReported = gate()
  const model = scripted(async ({ who, results, offered }) => {
    if (who === 'alpha') {
      aArrived.open()
      await bReported.promise
    } else await aArrived.promise
    return offered.includes('web_search') && results === 0
      ? { tool: { name: 'web_search', input: { query: `${who} news` } } }
      : { text: `${who} answered` }
  })
  return together(runs, {
    model,
    planning: false,
    ...searchConfig(choice, {
      credential: async () => ({ apiKey: 'key' }),
      fetch: (async () =>
        new Response(JSON.stringify({ error: { code: 'insufficient_quota' } }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
      report: (failure, runId) => {
        runs.report({ of: 'search', failure }, runId)
        bReported.open()
      },
    }),
    toolApproval: {
      rules: { web_search: 'ask' },
      onRequest: (request) => ({
        approved: !JSON.stringify(request.input).includes('alpha'),
      }),
    },
  })
}

describe('two runs at once: what failed is the failed run’s, and no other’s', () => {
  test('a model fails in one run, and the other is over before that run says so', async () => {
    const runs = createAppRuns()
    const aArrived = gate()
    const bReported = gate()
    const aOver = gate()
    const model = scripted(async ({ who }) => {
      if (who === 'alpha') {
        aArrived.open()
        await bReported.promise
        return { text: 'alpha answered' }
      }
      await aArrived.promise
      throw unavailable()
    })
    // Holds `beta`'s error on its way to the run until `alpha` is over.
    const held: LanguageModelMiddleware = {
      specificationVersion: 'v4',
      wrapGenerate: async ({ doGenerate, params }) => {
        try {
          return await doGenerate()
        } catch (err) {
          if (whoOf(params) === 'beta') {
            bReported.open()
            await aOver.promise
          }
          throw err
        }
      },
      wrapStream: async ({ doStream, params }) => {
        try {
          return await doStream()
        } catch (err) {
          if (whoOf(params) === 'beta') {
            bReported.open()
            await aOver.promise
          }
          throw err
        }
      },
    }
    const { alpha, beta } = await together(
      runs,
      {
        model: wrapLanguageModel({
          model: watched(runs, model) as never,
          middleware: held,
        }),
        planning: false,
      },
      {},
      { alpha: aOver.open },
    )
    assert.deepEqual(kinds(alpha), [], 'the chat whose run was fine')
    assert.deepEqual(kinds(beta), ['unavailable'])
  })

  /**
   * `alpha`'s picture is refused; `beta`'s key is refused at its Triage, after which its run
   * goes on with no error to show.
   */
  const pictureAndKey = async (picture: () => Promise<never>) => {
    const runs = createAppRuns()
    const aArrived = gate()
    const bReported = gate()
    const model = scripted(async ({ who, triage, planner, results, offered }) => {
      if (who === 'alpha') {
        aArrived.open()
        await bReported.promise
        return offered.includes('generate_image') && results === 0
          ? { tool: { name: 'generate_image', input: { prompt: 'a cat' } } }
          : { text: 'alpha answered' }
      }
      await aArrived.promise
      // Its Triage is refused; a run goes on to a plan without it, with no error to show.
      if (triage) throw badKey()
      return planner
        ? { text: JSON.stringify({ thought: 'x', steps: [] }) }
        : { text: 'beta answered' }
    })
    const image = new MockImageModelV4({ doGenerate: picture })
    return together(
      runs,
      {
        model: watched(runs, model, bReported.open),
        media: {
          imageModel: watchImageModel(image, 'google', (marker, runId) => {
            runs.report({ of: 'image', marker }, runId)
          }),
          files: new VirtualFileSystem({ memory: true }),
        },
      },
      { alpha: { planning: false }, beta: { planning: 'auto' } },
    )
  }
  // The two ways a picture is not made: the call fails, or answers with no picture.
  const pictures = {
    'the call refused': async () => {
      throw badKey()
    },
    'no picture in the answer': async () =>
      ({
        images: [],
        warnings: [],
        response: { timestamp: new Date(), modelId: 'mock', headers: {} },
      }) as never,
  }
  for (const [how, picture] of Object.entries(pictures))
    test(`a key refused in a run that recovers, a picture not made in the other: ${how}`, async () => {
      const { alpha, beta } = await pictureAndKey(picture)
      assert.equal(alpha.imageRefusals.length, 1, 'its own picture')
      assert.deepEqual(kinds(alpha), [], 'not the other run’s refused key')
      assert.deepEqual(kinds(beta), ['refused'])
      assert.deepEqual(beta.imageRefusals, [])
    })

  test('both runs that call a gone model with no successor are told; it is asked once', async () => {
    const runs = createAppRuns()
    const aArrived = gate()
    const bArrived = gate()
    const model = scripted(async ({ who }) => {
      // Both calls are out before either is answered.
      const [mine, other] = who === 'alpha' ? [aArrived, bArrived] : [bArrived, aArrived]
      mine.open()
      await other.promise
      throw retired()
    })
    const report = (runId: string | undefined) =>
      runs.report(
        {
          of: 'model',
          failure: { provider: 'cloudflare-gateway', id: 'old', kind: 'unavailable' },
        },
        runId,
      )
    let asked = 0
    const { alpha, beta } = await together(runs, {
      model: withSuccessor(
        watchModel(model, 'cloudflare-gateway', 'old', (_, gone, runId) => {
          if (!gone) report(runId)
        }),
        async () => {
          asked += 1
          return undefined
        },
        (_, runId) => report(runId),
      ),
      planning: false,
    })
    assert.deepEqual(kinds(alpha), ['unavailable'])
    assert.deepEqual(kinds(beta), ['unavailable'])
    assert.equal(asked, 1)
  })

  test('Google search fails in one run, a search of the other is denied', async () => {
    const { alpha, beta } = await searches(googleSearch)
    assert.deepEqual(alpha.searchFailures, [])
    assert.deepEqual(
      beta.searchFailures.map((f) => [f.provider, f.kind]),
      [['google', 'quota']],
    )
  })

  test('the same with a search the app makes itself (an engine)', async () => {
    const { alpha, beta } = await searches(openaiSearch)
    assert.deepEqual(alpha.searchFailures, [])
    assert.deepEqual(
      beta.searchFailures.map((f) => [f.provider, f.kind]),
      [['openai', 'quota']],
    )
  })
})

/** The app's SQLite databases, as far as closing goes: which were closed. */
const databases = () => {
  const closed: string[] = []
  return {
    closed,
    close: (runId: string) => void closed.push(runId),
    closeAll: () => void closed.push('*'),
  }
}

const until = async (what: () => boolean) => {
  for (let i = 0; !what(); i += 1) {
    assert.ok(i < 500, 'it never happened')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('a run’s record goes whatever the run, or a listener, does', () => {
  test('a controller disposed with a run that never settles takes its record with it', async () => {
    const runs = createAppRuns()
    const sql = databases()
    const owned = ownRuns(runs, sql)
    const ended: EndedRun[] = []
    runs.subscribe((e) => ended.push(e))
    const started = gate()
    const release = gate()
    const model = scripted(async ({ results }) =>
      results === 0 ? { tool: { name: 'wait', input: {} } } : { text: 'done' },
    )
    const controller = createAgentController(
      {
        model,
        toolMode: 'native',
        planning: false,
        toolApproval: { mode: 'autopilot' },
        tools: {
          // Ignores the signal: the run does not settle while it goes, stopped or not.
          wait: tool({
            inputSchema: z.object({}),
            execute: async () => {
              started.open()
              await release.promise
              return 'ok'
            },
          }),
        },
      },
      { onRunEvent: owned.observe, onRunEnd: owned.end },
    )
    await until(() => controller.getSnapshot().status === 'ready')
    const run = controller.run('Do the alpha task')
    await started.promise
    controller.dispose()
    assert.equal(runs.idle(), false, 'the run still goes: nothing has ended it')
    owned.drop()
    assert.equal(runs.idle(), true)
    assert.deepEqual(sql.closed, [ended[0]!.runId, '*'])
    // The run settles after all: it is over already, and nothing is told twice.
    // What a tool that ignored the stop opened since its record went is closed by its id, also
    // while another run goes.
    runs.observe({ type: 'run.start', goal: 'g', runId: 'other' } as never, {
      runId: 'other',
      sessionId: 'other',
    })
    release.open()
    await run
    assert.deepEqual(sql.closed, [ended[0]!.runId, '*', ended[0]!.runId])
    runs.end({ runId: 'other' })
    ended.pop()
    assert.equal(ended.length, 1)
    assert.equal(runs.idle(), true)
  })

  test('the app drops its controller’s runs when the view goes', () => {
    const hook = readFileSync(new URL('../src/agent/use-app-agent.ts', import.meta.url), 'utf8')
    assert.match(hook, /useEffect\(\(\) => \(\) => owned\.drop\(\), \[owned\]\)/)
    // Every event reaches the record of this view's runs first, then the host's listener.
    assert.match(
      hook,
      /onRunEvent: \(event, run\) => \{\s+owned\.observe\(event, run\)\s+options\.onRunEvent\?\.\(event, run\)/,
    )
    // After `useAgent`, whose own cleanup disposes the controller: React runs them in order.
    assert.ok(hook.indexOf('= useAgent(') < hook.indexOf('owned.drop()'))
  })

  test('what a run finds about the providers’ lists is written once no run goes', () => {
    const hook = readFileSync(new URL('../src/agent/use-app-agent.ts', import.meta.url), 'utf8')
    // The voice models a run was refused, and the models it found gone: facts of the listings,
    // never written under a run - this chat's or another's.
    assert.match(
      hook,
      /if \(agent\.isRunning \|\| !appRuns\.idle\(\)\) return\s+for \(const \[provider, ids\] of refusedNow\.current\.splice\(0\)\)\s+void modelsStore\.refused\(provider, ids\)\.catch\(\(\) => \{\}\)\s+\}, \[agent\.isRunning, runsOver\]\)/,
    )
    assert.match(
      hook,
      /if \(agent\.isRunning \|\| !appRuns\.idle\(\) \|\| goneNow\.current\.size === 0\) return/,
    )
  })

  test('a listener that throws keeps no database open and no other listener unheard', (t) => {
    const errors = t.mock.method(console, 'error', () => {})
    const runs = createAppRuns()
    const sql = databases()
    const owned = ownRuns(runs, sql)
    const heard: string[] = []
    runs.subscribe(() => {
      throw new Error('the listener broke')
    })
    runs.subscribe((e) => heard.push(e.runId))
    const info = { runId: 'run-a', sessionId: 'chat-a' }
    owned.observe({ type: 'run.start', goal: 'go', runId: 'run-a' } as never, info)
    assert.doesNotThrow(() => owned.end(info))
    assert.deepEqual(heard, ['run-a'])
    assert.deepEqual(sql.closed, ['run-a', '*'])
    assert.equal(errors.mock.callCount(), 1)
  })
})
