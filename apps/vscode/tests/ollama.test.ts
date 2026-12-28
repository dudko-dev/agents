// Ollama (or any OpenAI-compatible server) end to end, over a REAL socket: a scripted server on
// loopback in the request and answer shapes of Ollama's OpenAI-compatibility docs
// (`helpers/openai-compatible-server.ts`). The chat's setup reads its listing, the turn runs the
// real Node core through the extension's runner with the model built from the settings
// (`buildModel`: the AI SDK's OpenAI-compatible provider, no key), and the code index embeds
// through `createEmbedder`. Real Ollama is not run here: these pin what is SENT and what is READ.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { createRemoteAgentController } from '@dudko.dev/agent-web-ui/controller'
import { createAgentRunner } from '../src/agent-runner.ts'
import { createBridgeFetch, createHostBridge } from '../src/bridge.ts'
import { createLocalGateway } from '../src/gateway.ts'
import { createEmbedder, embeddingSpecOf, type IndexSettings } from '../src/index/embedder.ts'
import { chatModels, listModels } from '../src/models.ts'
import { BRIDGE_BASE_URL, hostMessageOf, webviewMessageOf } from '../src/protocol.ts'
import type { AgentSettings } from '../src/providers.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import {
  startOpenAiCompatibleServer,
  vectorOf,
  type ServerCall,
  type ServerReply,
} from './helpers/openai-compatible-server.ts'
import { planJson } from './helpers/scripted-model.ts'

// Names as Ollama lists them (name:tag). Test fixtures, not defaults: the extension writes none.
const CHAT = 'local-chat:8b'
const EMBED = 'bge-m3:latest'

const settingsFor = (url: string): AgentSettings => ({
  model: { provider: 'openai-compatible', id: CHAT, baseUrl: url },
  planner: { provider: '', id: '', baseUrl: '' },
  synthesizer: { provider: '', id: '', baseUrl: '' },
  maxIterations: 3,
  contextWindow: 32768,
})

const workspace = async () => {
  const base = await tempDir('vscode-ollama-')
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const greeting = "hello from main"\n')
  return fsHost([{ name: 'project', path: root }])
}

const chain = (runner: ReturnType<typeof createAgentRunner>) => {
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  let webview: ReturnType<typeof createBridgeFetch>
  const host = createHostBridge(gateway.handle, (m) => {
    const c = hostMessageOf(structuredClone(m))
    if (c) queueMicrotask(() => webview.receive(c))
  })
  webview = createBridgeFetch((m) => {
    const c = webviewMessageOf(structuredClone(m))
    if (c && (c.type === 'fetch' || c.type === 'abort')) queueMicrotask(() => host.receive(c))
  })
  const chat = createRemoteAgentController({ baseUrl: BRIDGE_BASE_URL, fetch: webview.fetch })
  return {
    chat,
    close: async () => {
      chat.dispose()
      gateway.close()
      host.dispose()
      await runner.dispose()
    },
  }
}

/** The plan and the replan come back as JSON in the text; the executor calls `read_file` natively. */
const nativeScript = (call: ServerCall): ServerReply => {
  switch (call.stage) {
    case 'planner':
      return {
        text: planJson([{ id: 's1', description: 'Read src/main.ts', tools: ['read_file'] }]),
      }
    case 'replanner':
      return { text: JSON.stringify({ mode: 'finish', reason: 'Read it.' }) }
    case 'synthesizer':
      return { text: 'src/main.ts exports greeting.' }
    case 'executor':
      if (!call.toolResults.some((r) => r.includes('hello from main'))) {
        return { toolCalls: [{ name: 'read_file', arguments: { path: 'src/main.ts' } }] }
      }
      return { text: 'It exports greeting = "hello from main".' }
    default:
      return { text: 'ok' }
  }
}

test('Ollama: the chat with native tool calls - what is sent, and the turn finishes', async () => {
  const server = await startOpenAiCompatibleServer({ models: [CHAT, EMBED], script: nativeScript })
  try {
    const runner = createAgentRunner({
      settings: () => settingsFor(server.url),
      // A local server: no key.
      key: async () => undefined,
      host: await workspace(),
    })
    const { chat, close } = chain(runner)
    const result = await chat.run('What does src/main.ts export?')
    await close()
    assert.equal(result?.stopped, false)
    assert.match(String(result?.final), /greeting/)
    const snap = chat.getSnapshot()
    const read = snap.steps.flatMap((s) => s.toolCalls).find((c) => c.name === 'read_file')
    assert.ok(read, 'read_file ran')
    assert.equal(read.ok, true)

    // Every request to Ollama's OpenAI-compatible endpoint, with the model id as the server lists
    // it, and no Authorization header (no key).
    const chats = server.requests.filter((r) => r.path === '/v1/chat/completions')
    assert.ok(chats.length >= 3)
    assert.ok(server.requests.every((r) => r.authorization === undefined))
    assert.ok(server.calls.every((c) => c.model === CHAT))
    // The executor offered tools in OpenAI's shape (`type: function`), and the result of the call
    // went back as a `tool` message with the call's id - what Ollama's tool calling reads.
    const exec = server.calls.filter((c) => c.stage === 'executor')
    assert.ok(exec[0]!.tools.includes('read_file'))
    const toolsSent = exec[0]!.body.tools as { type: string; function: { parameters: unknown } }[]
    assert.ok(toolsSent.every((t) => t.type === 'function' && t.function.parameters))
    const after = exec.find((c) => c.toolResults.length > 0)!
    const messages = after.body.messages as { role: string; tool_call_id?: string }[]
    assert.ok(messages.some((m) => m.role === 'tool' && /^call_/.test(m.tool_call_id ?? '')))
    // A field Ollama does not support must not be required for the call to work: `tool_choice` is
    // listed as unsupported there - if sent, it is only "auto" (the server's own default).
    for (const c of exec) {
      const choice = c.body.tool_choice
      assert.ok(choice === undefined || choice === 'auto', `tool_choice ${JSON.stringify(choice)}`)
    }
    // Streamed calls ask for the usage (Ollama supports `stream_options.include_usage`).
    for (const c of server.calls.filter((x) => x.stream)) {
      assert.deepEqual(c.body.stream_options, { include_usage: true })
    }
  } finally {
    await server.close()
  }
})

test('Ollama: the plan as JSON in the text (prompted), and a model that never calls a tool', async () => {
  // A small model that answers every step in words: the turn still ends with an answer.
  const server = await startOpenAiCompatibleServer({
    models: [CHAT],
    script: (call) => {
      if (call.stage === 'planner') {
        return { text: planJson([{ id: 's1', description: 'Answer', tools: [] }]) }
      }
      if (call.stage === 'replanner')
        return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
      return { text: 'Four.' }
    },
  })
  try {
    const runner = createAgentRunner({
      settings: () => settingsFor(server.url),
      key: async () => undefined,
      host: await workspace(),
    })
    const { chat, close } = chain(runner)
    const result = await chat.run('What is two plus two?')
    await close()
    assert.equal(result?.stopped, false)
    assert.match(String(result?.final), /Four/)
    // The planner's structured output: Ollama takes `response_format` (JSON mode); the plan comes
    // back as text and is parsed from it - no tool call is needed for it.
    const planner = server.calls.find((c) => c.stage === 'planner')!
    assert.ok(planner, 'the planner ran on the server')
    // JSON mode (`{ type: 'json_object' }`), which Ollama's docs list; the schema itself is in
    // the prompt (the AI SDK sends a json_schema only to a server marked for structured outputs).
    assert.deepEqual(planner.body.response_format, { type: 'json_object' })
    assert.equal(planner.body.tools, undefined)
  } finally {
    await server.close()
  }
})

test("Ollama: the setup's listing keeps chat models and drops embedding ones", async () => {
  const server = await startOpenAiCompatibleServer({
    models: [CHAT, EMBED, 'nomic-embed-text:latest'],
    script: () => ({ text: '' }),
  })
  try {
    const listed = await listModels('openai-compatible', undefined, { baseURL: server.url })
    assert.deepEqual(
      listed.map((m) => m.id).sort(),
      [CHAT, EMBED, 'nomic-embed-text:latest'].sort(),
    )
    assert.deepEqual(
      chatModels('openai-compatible', listed).map((m) => m.id),
      [CHAT],
    )
    assert.equal(server.requests[0]!.path, '/v1/models')
    assert.equal(server.requests[0]!.authorization, undefined)
  } finally {
    await server.close()
  }
})

test('Ollama: the code index embeds through /v1/embeddings (bge-m3 / nomic-embed-text)', async () => {
  const server = await startOpenAiCompatibleServer({
    models: [EMBED],
    script: () => ({ text: '' }),
  })
  try {
    const index: IndexSettings = {
      enabled: true,
      provider: 'openai-compatible',
      model: EMBED,
      baseUrl: `${server.url}/`,
      maxFileKb: 256,
    }
    // The owner's settings, with no chat provider at all.
    const spec = embeddingSpecOf(
      { ...settingsFor(''), model: { provider: '', id: '', baseUrl: '' } },
      index,
    )
    const embedder = createEmbedder(spec, undefined)
    const texts = ['export function connectDatabase() {}', 'export const greeting = "hi"']
    const vectors = await embedder.embed(texts)
    assert.deepEqual(
      vectors,
      texts.map((t) => vectorOf(t)),
    )
    const req = server.requests.find((r) => r.path === '/v1/embeddings')!
    assert.equal(req.method, 'POST')
    assert.equal(req.authorization, undefined)
    // Ollama's supported fields: `model`, `input` as an array of strings, `encoding_format`.
    assert.equal(req.body?.model, EMBED)
    assert.deepEqual(req.body?.input, texts)
    const known = new Set(['model', 'input', 'encoding_format', 'dimensions'])
    for (const k of Object.keys(req.body ?? {})) assert.ok(known.has(k), `unexpected field ${k}`)
  } finally {
    await server.close()
  }
})

// A thinking model on the person's own server: its reasoning comes back as text, with no token
// count, and counts against the output limit. A server's own limit may be small.
const THOUGHT: ServerReply = { text: '', reasoning: 'Thinking Process: first…', cutOff: true }

const localRunner = async (url: string) =>
  createAgentRunner({
    settings: () => settingsFor(url),
    key: async () => undefined,
    host: await workspace(),
  })

const capsOf = (calls: ServerCall[], stage: ServerCall['stage']) =>
  calls.filter((c) => c.stage === stage).map((c) => c.body.max_tokens)

test("an own server's thinking model: a cut plan is made again with the stage's largest default cap", async () => {
  const server = await startOpenAiCompatibleServer({
    models: [CHAT],
    // 512 is the planner's default cap in the 32768-token window of the settings.
    script: (call) =>
      call.stage === 'planner' && call.body.max_tokens === 512 ? THOUGHT : nativeScript(call),
  })
  try {
    const { chat, close } = chain(await localRunner(server.url))
    const result = await chat.run('What does src/main.ts export?')
    await close()
    assert.match(String(result?.final), /greeting/)
    // Not "no limit": the server's own default could be smaller than the cap that cut the call.
    assert.deepEqual(capsOf(server.calls, 'planner'), [512, 4000])
  } finally {
    await server.close()
  }
})

test('a turn whose every step is cut off shows why, and the history keeps no words of it', async () => {
  const server = await startOpenAiCompatibleServer({
    models: [CHAT],
    script: (call) => {
      if (call.stage === 'planner') {
        return { text: planJson([{ id: 's1', description: 'Answer', tools: [] }]) }
      }
      if (call.stage === 'replanner') {
        return { text: JSON.stringify({ mode: 'finish', reason: 'No more.' }) }
      }
      if (call.stage === 'synthesizer') return { text: 'Made up.' }
      return call.user.includes('again') ? { text: 'Here.' } : THOUGHT
    },
  })
  try {
    const { chat, close } = chain(await localRunner(server.url))
    await chat.run('What can you do?')
    const shown = chat.getSnapshot().messages.at(-1)
    assert.match(String(shown?.content), /^Error: \[executor\] the model's output was cut off/)
    assert.doesNotMatch(String(shown?.content), /Step produced no output/)
    assert.equal(server.calls.filter((c) => c.stage === 'synthesizer').length, 0)
    const asked = server.calls.length
    await chat.run('again, please')
    await close()
    // The next turn's history: the note of a failed run, never the error as the agent's answer.
    const next = JSON.stringify(server.calls[asked]?.body.messages)
    assert.match(next, /The run failed before it answered/)
    assert.doesNotMatch(next, /cut off at|limits\.perCall/)
  } finally {
    await server.close()
  }
})
