// `backgroundRuns`: a chat goes on answering after another one is opened. Over a REAL core with a
// scripted model (no network, no DOM): each chat keeps its own transcript, consent, questions and
// words; the limits refuse; a deleted chat stays deleted; the chats answered unseen reach the saver.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import {
  AppSamplingError,
  defineTool,
  IndexedDBStore,
  MemoryStore,
  type BrowserAgentConfig,
} from '@dudko.dev/agent-web'
import {
  createAgentController,
  createRemoteAgentController,
  type AgentController,
  type AgentControllerOptions,
  type RunRefusal,
} from '../dist/controller.js'
import { ChatHistoryStore, ChatSaver, type ChatView } from '../dist/index.js'
import { inTab, installFakeLocks } from '../../agent-web/tests/helpers/tabs.ts'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// ── helpers ──────────────────────────────────────────────────────────────

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const until = async (check: () => boolean, what: string, ms = 20_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await turn()
  }
}
const breathe = async (rounds = 40) => {
  for (let i = 0; i < rounds; i += 1) await turn()
}
const ready = (c: AgentController) => until(() => c.getSnapshot().isReady, 'the agent')

const anyObject = {
  [Symbol.for('vercel.ai.schema')]: true,
  jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
  validate: async (value: unknown) => ({ success: true, value }),
}

/** `save_note`, whose calls can be held open by what they write. */
const notes = () => {
  const written: string[] = []
  const gates = new Map<string, { wait: Promise<void>; open: () => void }>()
  const tool = defineTool({
    description: 'Save a note.',
    inputSchema: anyObject as never,
    execute: async (input: { text?: string }) => {
      const text = String(input.text)
      written.push(text)
      await gates.get(text)?.wait
      return 'saved'
    },
  })
  return {
    tool,
    written,
    hold: (tag: string) => {
      let open = () => {}
      const wait = new Promise<void>((resolve) => (open = resolve))
      gates.set(tag, { wait, open })
    },
    release: (tag: string) => {
      gates.get(tag)?.open()
      gates.delete(tag)
    },
  }
}

/** A chat is told apart by the `[tag]` in what is asked of it. */
const tagOf = (text: string): string => /\[(\w+)\]/.exec(text)?.[1] ?? '?'

const LESSON = {
  name: 'Image format jpg',
  description: 'When convert rejects the format "jpeg"',
  instructions: 'The convert tool only knows "jpg". Pass format "jpg" - never "jpeg".',
}

/**
 * The step writes the chat's tag down; the answer names it. `[q…]` asks the person a question
 * instead, `[w…]` writes twice (the second time as `w…+`), `[l…]` writes a lesson down, `[h…]`
 * has a helper do the writing.
 */
const tagged = () =>
  scriptedModel((info: CallInfo): Reply => {
    const tag = tagOf(info.user)
    switch (stageOf(info)) {
      case 'planner':
        // `[f…]`: the provider is gone before the run does anything.
        if (tag.startsWith('f')) throw new Error('the provider is gone')
        return { text: JSON.stringify({ thought: 'Note it.', steps: [{ description: 'Note' }] }) }
      case 'executor':
        // The helper is the one with no `spawn_subagent` of its own.
        if (tag === '?' && info.results.length === 0) {
          return { toolCalls: [{ name: 'save_note', args: { text: 'helped' } }] }
        }
        if (tag.startsWith('h') && info.results.length === 0) {
          const args = { task: 'write it down', tools: ['save_note'] }
          return { toolCalls: [{ name: 'spawn_subagent', args }] }
        }
        if (tag.startsWith('l') && info.results.length === 0) {
          return { toolCalls: [{ name: 'save_skill', args: LESSON }] }
        }
        if (tag.startsWith('w') && info.results.length === 1) {
          return { toolCalls: [{ name: 'save_note', args: { text: `${tag}+` } }] }
        }
        if (info.results.length > 0) return { text: 'Noted.' }
        return tag.startsWith('q')
          ? {
              toolCalls: [
                {
                  name: 'ask_user',
                  args: { question: `Which, ${tag}?`, options: [{ label: 'x' }, { label: 'y' }] },
                },
              ],
            }
          : { toolCalls: [{ name: 'save_note', args: { text: tag } }] }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: `Answer ${tag}.` }
    }
  })

/** `tagged`, its answers written by hand: `push` a part of the one of a tag, then `end` it. */
const streamed = () => {
  const inner = tagged()
  const open = new Map<string, ReadableStreamDefaultController<unknown>>()
  const model = inner.model as unknown as {
    doStream: (options: { prompt: unknown; abortSignal?: AbortSignal }) => Promise<unknown>
  }
  const answer = model.doStream
  model.doStream = async (options) => {
    const prompt = options.prompt as { role: string; content: unknown }[]
    const system = JSON.stringify(prompt.filter((m) => m.role === 'system'))
    if (!system.includes('SYNTHESIZER')) return answer(options)
    const tag = tagOf(JSON.stringify(prompt.filter((m) => m.role === 'user').map((m) => m.content)))
    return {
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'stream-start', warnings: [] })
          controller.enqueue({ type: 'text-start', id: 't1' })
          open.set(tag, controller)
          options.abortSignal?.addEventListener('abort', () => {
            if (open.delete(tag)) controller.error(new DOMException('Aborted', 'AbortError'))
          })
        },
      }),
    }
  }
  return {
    model: inner.model,
    calls: inner.calls,
    writing: (tag: string) => open.has(tag),
    push: (tag: string, delta: string) =>
      open.get(tag)!.enqueue({ type: 'text-delta', id: 't1', delta }),
    end: (tag: string) => {
      const controller = open.get(tag)!
      open.delete(tag)
      controller.enqueue({ type: 'text-end', id: 't1' })
      controller.enqueue({
        type: 'finish',
        finishReason: { unified: 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
      })
      controller.close()
    },
  }
}

const config = (
  model: unknown,
  note: ReturnType<typeof notes>,
  over: Partial<BrowserAgentConfig> = {},
): BrowserAgentConfig => ({
  model: model as BrowserAgentConfig['model'],
  toolMode: 'native',
  tools: { save_note: note.tool },
  ...over,
})

const askWrites = { toolApproval: { mode: 'ask-writes' as const } }

/** A controller, ready, that is disposed of when the test ends. */
const chatsOf = async (
  t: TestContext,
  built: BrowserAgentConfig,
  options: AgentControllerOptions = { backgroundRuns: true },
): Promise<AgentController> => {
  const c = createAgentController(built, options)
  t.after(() => c.dispose())
  await ready(c)
  return c
}

/** Open the chat `id`, new or as its host stored it. */
const open = (c: AgentController, id: string) => c.loadChat({ sessionId: id, messages: [] })

/** Open the chat `id` and ask it `[id]`. */
const ask = (c: AgentController, id: string, goal = `[${id}] go`) => {
  open(c, id)
  return c.run(goal)
}

const said = (c: AgentController) => c.getSnapshot().messages.map((m) => m.content)
const lastAnswer = (messages: readonly { role: string; content: string }[]) =>
  messages.filter((m) => m.role === 'assistant').at(-1)?.content
const calledWith = (c: AgentController) =>
  c
    .getSnapshot()
    .messages.flatMap((m) => m.steps ?? [])
    .flatMap((s) => s.toolCalls)
    .map((call) => (call.input as { text?: string }).text)

let dbs = 0
const freshStore = () => new ChatHistoryStore({ dbName: `lanes-${process.pid}-${(dbs += 1)}` })

/** A saver wired as a host wires it: told of the shown chat, and following the hidden ones. */
const savedBy = (t: TestContext, c: AgentController, store: ChatHistoryStore) => {
  const saver = new ChatSaver(store, {
    screen: () => c.getSnapshot(),
    load: (chat) => c.loadChat(chat),
  })
  saver.start()
  const unfollow = c.followHiddenChats(saver)
  const off = c.subscribe(() => saver.update())
  t.after(() => {
    unfollow()
    off()
    saver.stop()
  })
  return {
    saver,
    /** The person goes to another chat, as a host's history does it. */
    async open(id: string) {
      if (await saver.open(id)) return
      await saver.leave()
      open(c, id)
    },
    /** The writes asked for are over. */
    async idle() {
      for (let round = 0; round < 3; round += 1) {
        await saver.serially(async () => {})
        await saver.waited()
        await breathe()
      }
    },
    async stored(id: string) {
      return (await store.get(id))?.messages.map((m) => m.content)
    },
  }
}

/** What a follower of the hidden chats was last told of each, and every telling. */
const follower = (c: AgentController) => {
  const views = new Map<string, ChatView>()
  const told: ChatView[] = []
  const released: string[] = []
  const off = c.followHiddenChats({
    update: (view) => {
      views.set(view.sessionId, view)
      told.push(view)
    },
    release: (id) => released.push(id),
  })
  return { views, told, released, off }
}

// ── off ──────────────────────────────────────────────────────────────────

test('without backgroundRuns, leaving a chat stops its run and nothing is marked', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note), {})
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'the held call')
  open(c, 'b')
  assert.deepEqual(c.getSnapshot().chats, {})
  assert.equal(await c.run('[b] meanwhile'), undefined, 'one run at a time, while it winds down')
  assert.equal(c.runRefusal(), undefined, 'and that is not a limit')
  note.release('a')
  assert.equal((await run)?.stopped, true)
  assert.deepEqual(c.getSnapshot().chats, {})
  assert.deepEqual(said(c), [])
})

// ── a chat goes on ───────────────────────────────────────────────────────

test('a chat goes on answering after another is opened, silently', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'the held call')
  open(c, 'b')
  const b = c.getSnapshot()
  assert.deepEqual([b.sessionId, b.messages, b.isRunning, b.isReady], ['b', [], false, true])
  assert.deepEqual(b.chats, { a: 'working' })
  let heard = 0
  c.subscribe(() => (heard += 1))
  note.release('a')
  assert.equal((await run)?.stopped, false, 'it was not stopped')
  assert.equal(heard, 1, 'of all it did while hidden, only the change of its mark is told')
  assert.deepEqual(c.getSnapshot().chats, { a: 'unseen' })
  assert.deepEqual(c.getSnapshot().messages, [], 'nothing of it in the chat shown')
  // Over: the host's stored copy is what is left of it.
  c.loadChat({ sessionId: 'a', messages: [{ id: 'm', role: 'user', content: 'stored' }] as never })
  assert.deepEqual(said(c), ['stored'])
  assert.deepEqual(c.getSnapshot().chats, {}, 'seen')
})

test('returning to a chat shows all of its answer, which streams on', async (t) => {
  const note = notes()
  const model = streamed()
  const c = await chatsOf(t, config(model.model, note))
  const run = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer')
  model.push('a', 'one ')
  await until(() => lastAnswer(c.getSnapshot().messages) === 'one ', 'the first part')
  open(c, 'b')
  model.push('a', 'two ')
  await breathe()
  // What the host stored of it is older: it is not loaded over the run.
  c.loadChat({ sessionId: 'a', messages: [{ id: 'm', role: 'user', content: 'stale' }] as never })
  assert.deepEqual(said(c), ['[a] go', 'one two '])
  assert.equal(c.getSnapshot().isRunning, true)
  assert.deepEqual(c.getSnapshot().chats, {})
  // Loading the chat already shown changes nothing either.
  c.loadChat({ sessionId: 'a', messages: [] })
  assert.deepEqual(said(c), ['[a] go', 'one two '])
  model.push('a', 'three')
  await until(() => lastAnswer(c.getSnapshot().messages) === 'one two three', 'it streams on')
  model.end('a')
  await run
  assert.equal(c.getSnapshot().isReady, true)
})

test('two chats answered at once never mix', async (t) => {
  const note = notes()
  const model = streamed()
  const c = await chatsOf(t, config(model.model, note))
  const followed = follower(c)
  const runA = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer of a')
  const runB = ask(c, 'b')
  await until(() => model.writing('b'), 'the answer of b')
  for (const part of ['1', '2', '3']) {
    model.push('a', `a${part}.`)
    model.push('b', `b${part}.`)
    await breathe(5)
  }
  model.end('a')
  await runA
  model.end('b')
  await runB
  assert.deepEqual(said(c), ['[b] go', 'b1.b2.b3.'])
  assert.deepEqual(calledWith(c), ['b'])
  const a = followed.views.get('a')!
  assert.deepEqual(
    a.messages.map((m) => m.content),
    ['[a] go', 'a1.a2.a3.'],
  )
  assert.equal(a.isRunning, false)
  assert.deepEqual(followed.released, ['a'], 'over: not held any more')
})

test('the marks say what each hidden chat is at', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note, askWrites))
  const marks: (string | undefined)[] = []
  c.subscribe(() => {
    const mark = c.getSnapshot().chats.a
    if (mark !== marks.at(-1)) marks.push(mark)
  })
  note.hold('a')
  const run = ask(c, 'a')
  open(c, 'b')
  await until(() => c.getSnapshot().chats.a === 'waiting', 'it waits for the person')
  assert.deepEqual(c.getSnapshot().pendingApprovals, [], 'its request is not shown elsewhere')
  open(c, 'a')
  assert.equal(c.getSnapshot().pendingApprovals.length, 1)
  assert.equal(c.getSnapshot().chats.a, undefined, 'the shown chat has no mark')
  c.approve(c.getSnapshot().pendingApprovals[0]!.id)
  await until(() => note.written.includes('a'), 'the allowed call')
  open(c, 'b')
  assert.equal(c.getSnapshot().chats.a, 'working')
  note.release('a')
  await run
  assert.equal(c.getSnapshot().chats.a, 'unseen')
  open(c, 'a')
  assert.deepEqual(c.getSnapshot().chats, {})
  assert.deepEqual(marks, ['working', 'waiting', undefined, 'working', 'unseen', undefined])
})

test('a hidden run that fails is marked so', async (t) => {
  const c = await chatsOf(t, config(tagged().model, notes(), { maxRetries: 0 }))
  const run = ask(c, 'f')
  open(c, 'b')
  assert.deepEqual(c.getSnapshot().chats, { f: 'working' })
  await run
  assert.deepEqual(c.getSnapshot().chats, { f: 'failed' })
  assert.equal(c.getSnapshot().error, undefined, 'nor is it shown in the other chat')
  assert.deepEqual(said(c), [])
  open(c, 'f')
  assert.deepEqual(c.getSnapshot().chats, {})
})

// ── one chat's consent and questions stay its own ────────────────────────

test('a run’s end leaves another chat’s consent waiting, and each approves its own', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note, askWrites))
  const runA = ask(c, 'a')
  await until(() => c.getSnapshot().pendingApprovals.length === 1, 'a asks')
  const askedA = c.getSnapshot().pendingApprovals[0]!.id
  const runB = ask(c, 'b')
  await until(() => c.getSnapshot().pendingApprovals.length === 1, 'b asks')
  const askedB = c.getSnapshot().pendingApprovals[0]!.id
  assert.notEqual(askedB, askedA, 'b shows its own request only')
  c.approve(askedB)
  await runB
  assert.deepEqual(note.written, ['b'])
  assert.deepEqual(c.getSnapshot().chats, { a: 'waiting' }, 'b’s end answered nothing of a’s')
  open(c, 'a')
  assert.deepEqual(
    c.getSnapshot().pendingApprovals.map((p) => p.id),
    [askedA],
  )
  c.approve(askedA)
  await runA
  assert.deepEqual(note.written, ['b', 'a'])
})

test('a question waits in its own chat, and another chat’s run does not touch it', async (t) => {
  const model = tagged()
  const c = await chatsOf(t, config(model.model, notes(), { askUser: true }))
  // Left before it asks.
  const runA = ask(c, 'qa')
  open(c, 'b')
  await until(() => c.getSnapshot().chats.qa === 'waiting', 'a asks, unseen')
  assert.deepEqual(c.getSnapshot().pendingQuestions, [], 'not shown in another chat')
  open(c, 'qa')
  const asked = c.getSnapshot().pendingQuestions[0]!
  const runB = ask(c, 'b')
  assert.deepEqual(c.getSnapshot().pendingQuestions, [])
  await runB
  assert.deepEqual(c.getSnapshot().chats, { qa: 'waiting' })
  // Its own question only, in the chat that asks too.
  const runC = ask(c, 'qc')
  await until(() => c.getSnapshot().pendingQuestions.length === 1, 'c asks')
  assert.equal(c.getSnapshot().pendingQuestions[0]!.question, 'Which, qc?')
  c.stop()
  await runC
  open(c, 'qa')
  assert.deepEqual(
    c.getSnapshot().pendingQuestions.map((q) => q.question),
    ['Which, qa?'],
    'c’s stop declined nothing of a’s',
  )
  assert.equal(c.answerQuestion(asked.id, { choice: ['y'] }), true)
  assert.equal((await runA)?.stopped, false)
  assert.equal(
    model.calls.some((call) => call.results.join().includes('y')),
    true,
  )
})

// ── stop, steering, words owed ───────────────────────────────────────────

test('stopChat ends one chat’s run, shown or not, and no other', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  for (const id of ['a', 'b']) note.hold(id)
  const runA = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  const runB = ask(c, 'b')
  await until(() => note.written.includes('b'), 'b’s call')
  c.stopChat('a')
  c.stopChat('nobody')
  note.release('a')
  assert.equal((await runA)?.stopped, true)
  assert.equal(c.getSnapshot().isRunning, true, 'b goes on')
  c.stopChat('b')
  note.release('b')
  assert.equal((await runB)?.stopped, true)
})

test('the snapshot says whether leaving a chat keeps its run going', async (t) => {
  const note = notes()
  const built = config(tagged().model, note)
  const c = await chatsOf(t, built)
  assert.equal(c.getSnapshot().backgroundRuns, true)
  let told = 0
  c.subscribe(() => (told += 1))
  c.update(built, { options: {}, rebuild: false })
  assert.equal(c.getSnapshot().backgroundRuns, false)
  assert.ok(told > 0, 'a view is told')
  const off = await chatsOf(t, built, {})
  assert.equal(off.getSnapshot().backgroundRuns, false)
  // A core that cannot gate a run by itself: a chat left is stopped.
  c.update(built, { options: { backgroundRuns: true }, rebuild: false })
  ;(c.agent as { toolApprovalModeOf?: unknown }).toolApprovalModeOf = undefined
  c.update(built, { options: {}, rebuild: false })
  c.update(built, { options: { backgroundRuns: true }, rebuild: false })
  assert.equal(c.getSnapshot().backgroundRuns, false)
})

test('stop ends the shown chat’s run; stopAll ends every chat’s', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  for (const id of ['a', 'b', 'c']) note.hold(id)
  const runA = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  const runB = ask(c, 'b')
  await until(() => note.written.includes('b'), 'b’s call')
  c.stop()
  note.release('b')
  assert.equal((await runB)?.stopped, true)
  assert.deepEqual(c.getSnapshot().chats, { a: 'working' }, 'a goes on')
  const runC = ask(c, 'c')
  await until(() => note.written.includes('c'), 'c’s call')
  open(c, 'elsewhere')
  c.stopAll()
  note.release('a')
  note.release('c')
  assert.deepEqual([(await runA)?.stopped, (await runC)?.stopped], [true, true])
})

test('a message sent to the shown chat reaches its run only', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  const followed = follower(c)
  note.hold('a')
  note.hold('b')
  const runA = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  const runB = ask(c, 'b')
  await until(() => note.written.includes('b'), 'b’s call')
  assert.equal(c.send('for b'), true)
  note.release('a')
  note.release('b')
  await Promise.all([runA, runB])
  const textOf = (messages: ChatView['messages']) => JSON.stringify(messages)
  assert.match(textOf(c.getSnapshot().messages), /for b/)
  assert.doesNotMatch(textOf(followed.views.get('a')!.messages), /for b/)
})

test('what a hidden run never took is sent as its chat’s next message', async (t) => {
  const note = notes()
  const model = streamed()
  const runs: string[] = []
  const c = await chatsOf(t, config(model.model, note), {
    backgroundRuns: true,
    onRunEnd: (run) => runs.push(run.sessionId),
  })
  const followed = follower(c)
  const run = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer')
  model.push('a', 'first')
  assert.equal(c.send('[a2] and this'), true)
  open(c, 'b')
  model.end('a')
  await run
  await until(() => model.writing('a2'), 'the follow-up, in a')
  assert.deepEqual(c.getSnapshot().chats, { a: 'working' })
  assert.deepEqual(said(c), [], 'nothing of it in b')
  model.push('a2', 'second')
  model.end('a2')
  await until(() => c.getSnapshot().chats.a === 'unseen', 'the follow-up’s end')
  assert.deepEqual(runs, ['a', 'a'])
  assert.deepEqual(
    followed.views.get('a')!.messages.map((m) => m.content),
    ['[a] go', 'first', '[a2] and this', 'second'],
  )
})

test('words of a hidden run that cannot be followed up are offered when its chat is shown', async (t) => {
  const note = notes()
  const model = streamed()
  const c = await chatsOf(t, config(model.model, note), { backgroundRuns: true, followUp: false })
  const run = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer')
  c.send('later')
  open(c, 'b')
  model.end('a')
  await run
  assert.deepEqual(c.getSnapshot().undelivered, [], 'not offered in b')
  c.loadChat({ sessionId: 'a', messages: [] })
  assert.deepEqual(c.getSnapshot().undelivered, ['later'])
})

// ── limits ───────────────────────────────────────────────────────────────

test('a 4th chat is refused, keeps nothing of it, and is allowed once one ends', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note, askWrites))
  note.hold('b')
  note.hold('c')
  const runA = ask(c, 'a') // waits for the person: it counts
  await until(() => c.getSnapshot().pendingApprovals.length === 1, 'a asks')
  const approvalA = c.getSnapshot().pendingApprovals[0]!.id
  const runs = [runA]
  for (const id of ['b', 'c']) {
    runs.push(ask(c, id))
    await until(() => c.getSnapshot().pendingApprovals.length === 1, `${id} asks`)
    c.approve(c.getSnapshot().pendingApprovals[0]!.id)
    await until(() => note.written.includes(id), `${id}’s call`)
  }
  open(c, 'd')
  assert.deepEqual(c.runRefusal(), { reason: 'too-many-chats', limit: 3 })
  let refused: RunRefusal | undefined
  const result = await c.run('[d] go', { onRefused: (r) => (refused = r) })
  assert.equal(result, undefined)
  assert.deepEqual(refused, { reason: 'too-many-chats', limit: 3 })
  assert.deepEqual([said(c), c.getSnapshot().isReady], [[], true], 'nothing of it is shown')
  // A chat that is being answered takes no second run: no limit is named for that.
  open(c, 'b')
  assert.equal(c.runRefusal(), undefined)
  c.approve(approvalA)
  await runA
  open(c, 'd')
  assert.equal(c.runRefusal(), undefined)
  const runD = c.run('[d] go')
  await until(() => c.getSnapshot().pendingApprovals.length === 1, 'd asks')
  c.stopAll()
  note.release('b')
  note.release('c')
  await Promise.all([...runs, runD])
})

test('maxRuns sets the limit, and a refused follow-up keeps its words', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note), { backgroundRuns: { maxRuns: 1 } })
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  c.loadChat({
    sessionId: 'b',
    messages: [
      { id: 'u', role: 'user', content: 'old', pending: false },
      {
        id: 'v',
        role: 'assistant',
        content: 'answer',
        pending: false,
        queued: [{ id: 'q', text: 'kept' }],
      },
    ] as never,
  })
  assert.deepEqual(c.runRefusal(), { reason: 'too-many-chats', limit: 1 })
  await c.sendUndelivered()
  assert.deepEqual(c.getSnapshot().undelivered, ['kept'])
  note.release('a')
  await run
  assert.equal(c.runRefusal(), undefined)
})

/** A model the core takes for one on this device (its provider's name). */
const onDevice = (model: unknown) => ({ ...(model as object), provider: 'web-llm' })

test('the model on this device answers one chat at a time', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(onDevice(tagged().model), note))
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  open(c, 'b')
  const busy = { reason: 'device-busy' }
  assert.deepEqual(c.runRefusal(), busy)
  let refused: RunRefusal | undefined
  assert.equal(await c.run('[b] go', { onRefused: (r) => (refused = r) }), undefined)
  assert.deepEqual(refused, busy)
  // So are a compaction and an app's sampling meanwhile.
  assert.deepEqual(c.runRefusal('compact'), busy)
  assert.deepEqual(c.runRefusal('sampling'), busy)
  assert.equal(await c.compact(), undefined)
  await assert.rejects(
    c.sampleForApp({ appKey: 'x', messages: [] } as never, async () => true),
    (err: Error) => err instanceof AppSamplingError && err.code === 'rate-limited',
  )
  note.release('a')
  await run
  assert.equal(c.runRefusal(), undefined)
  assert.equal(c.runRefusal('compact'), undefined)
  assert.equal(c.runRefusal('sampling'), undefined)
})

test('a chat answered by a cloud model holds no device; one on the device does not stop it', async (t) => {
  const note = notes()
  const cloud = config(tagged().model, note)
  const local = config(onDevice(tagged().model), note)
  const c = await chatsOf(t, cloud)
  for (const id of ['a', 'b']) note.hold(id)
  const runA = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  const rebuilt = () => until(() => c.agent !== undefined, 'the new agent')
  c.update(local)
  await rebuilt()
  const runB = ask(c, 'b')
  await until(() => note.written.includes('b'), 'the device takes b beside a cloud run')
  c.update(cloud)
  open(c, 'd')
  await rebuilt()
  assert.equal(c.runRefusal(), undefined, 'a cloud run beside a device one')
  c.update(local)
  await rebuilt()
  assert.deepEqual(c.runRefusal(), { reason: 'device-busy' })
  note.release('a')
  note.release('b')
  await Promise.all([runA, runB])
})

// ── the consent mode ─────────────────────────────────────────────────────

test('a looser mode reaches the shown chat and new runs only', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note, askWrites))
  const asked = () => c.getSnapshot().pendingApprovals
  // Two chats, each held in its first write: allowed, and its second still to be judged.
  const runs = []
  for (const id of ['wa', 'wb']) {
    note.hold(id)
    runs.push(ask(c, id))
    await until(() => asked().length === 1, `${id} asks`)
    c.approve(asked()[0]!.id)
    await until(() => note.written.includes(id), `${id}’s first write`)
  }
  // Chosen in wb, which is shown.
  c.setApprovalMode('autopilot')
  assert.equal(c.getSnapshot().approvalMode, 'autopilot')
  note.release('wb')
  await runs[1]
  assert.deepEqual(note.written, ['wa', 'wb', 'wb+'], 'the shown chat’s run is not asked again')
  note.release('wa')
  await until(() => c.getSnapshot().chats.wa === 'waiting', 'the hidden one still asks')
  assert.equal(c.getSnapshot().approvalMode, 'autopilot', 'what is in effect in the chat shown')
  open(c, 'wa')
  assert.equal(c.getSnapshot().approvalMode, 'ask-writes', 'wa keeps the mode it runs in')
  // A new run takes the choice.
  assert.equal((await ask(c, 'wd'))?.stopped, false)
  assert.deepEqual(note.written.slice(3), ['wd', 'wd+'], 'the new run was not asked')
  c.stopAll()
  await runs[0]
  assert.equal(note.written.includes('wa+'), false)
})

test('a stricter mode holds for every chat at once', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  note.hold('wa')
  const run = ask(c, 'wa')
  await until(() => note.written.includes('wa'), 'the first write')
  open(c, 'b')
  c.setApprovalMode('ask-writes')
  note.release('wa')
  await until(() => c.getSnapshot().chats.wa === 'waiting', 'the hidden chat asks now')
  assert.deepEqual(note.written, ['wa'])
  // Chosen elsewhere, a looser one changes nothing for it.
  c.setApprovalMode('autopilot')
  assert.equal(c.getSnapshot().chats.wa, 'waiting')
  open(c, 'wa')
  assert.equal(c.getSnapshot().approvalMode, 'ask-writes')
  c.stop()
  await run
  assert.equal(
    c.getSnapshot().approvalMode,
    'autopilot',
    'and the chat’s next run takes the choice',
  )
})

test('a mode set back in another chat holds for a hidden one that was loosened', async (t) => {
  const note = notes()
  // The config's own mode is the one gone back to: to the core that is no change of its own.
  const c = await chatsOf(t, config(tagged().model, note, askWrites))
  open(c, 'wa')
  c.setApprovalMode('autopilot')
  note.hold('wa')
  const run = c.run('[wa] go')
  await until(() => note.written.includes('wa'), 'the first write, unasked')
  open(c, 'b')
  c.setApprovalMode('ask-writes')
  note.release('wa')
  await until(() => c.getSnapshot().chats.wa === 'waiting', 'the hidden chat asks now')
  assert.deepEqual(note.written, ['wa'])
  open(c, 'wa')
  assert.equal(c.getSnapshot().approvalMode, 'ask-writes')
  c.stop()
  await run
})

test('words of a hidden chat are sent on without what the person looks at now', async (t) => {
  const note = notes()
  const model = streamed()
  let page = 'the page of a'
  const c = await chatsOf(t, config(model.model, note), {
    backgroundRuns: true,
    pageContext: { extra: () => ({ page }) },
  })
  const run = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer')
  c.send('[a2] and this')
  open(c, 'b')
  page = 'the page of b'
  model.end('a')
  await run
  await until(() => model.writing('a2'), 'the run of those words')
  assert.equal(
    model.calls.some((call) => JSON.stringify(call).includes('the page of b')),
    false,
  )
  model.end('a2')
  await until(() => c.getSnapshot().chats.a === 'unseen', 'its end')
})

test('words of a hidden chat are sent on in the mode of its run', async (t) => {
  const note = notes()
  const model = streamed()
  const c = await chatsOf(t, config(model.model, note, askWrites))
  const run = ask(c, 'a')
  await until(() => c.getSnapshot().pendingApprovals.length === 1, 'the consent')
  c.approve(c.getSnapshot().pendingApprovals[0]!.id)
  await until(() => model.writing('a'), 'the answer')
  c.send('[a2] and this')
  open(c, 'b')
  // Looser, for this chat and the runs started from here.
  c.setApprovalMode('autopilot')
  model.end('a')
  await run
  await until(() => c.getSnapshot().chats.a === 'waiting', 'it asks before it writes')
  assert.deepEqual(note.written, ['a'])
  c.stopAll()
})

test('a hidden chat deleted after the option was turned off is stopped and gone', async (t) => {
  const note = notes()
  const built = config(tagged().model, note)
  const c = await chatsOf(t, built)
  const heard = follower(c)
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'the call')
  open(c, 'b')
  c.update(built, { options: {}, rebuild: false })
  const told = heard.told.length
  const forgotten = c.forgetSession('a')
  note.release('a')
  assert.equal((await run)?.stopped, true)
  await forgotten
  assert.equal(heard.told.length, told, 'nothing more of it reaches the saver')
  assert.deepEqual(c.getSnapshot().chats, {})
})

// ── the saver ────────────────────────────────────────────────────────────

test('a hidden chat is saved as it is answered, and opening it shows what is live', async (t) => {
  const note = notes()
  const model = streamed()
  const c = await chatsOf(t, config(model.model, note))
  const host = savedBy(t, c, freshStore())
  await host.open('a')
  const run = c.run('[a] go')
  await until(() => model.writing('a'), 'the answer')
  model.push('a', 'one ')
  await until(() => lastAnswer(c.getSnapshot().messages) === 'one ', 'the first part')
  await host.open('b')
  await host.idle()
  assert.deepEqual(await host.stored('a'), ['[a] go', 'one '], 'a draft, as it was left')
  model.push('a', 'two ')
  await breathe()
  await host.open('a')
  assert.deepEqual(said(c), ['[a] go', 'one two '], 'not the older stored copy')
  await host.open('b')
  model.push('a', 'three')
  model.end('a')
  await run
  await host.idle()
  assert.deepEqual(await host.stored('a'), ['[a] go', 'one two three'])
  assert.equal(await host.stored('b'), undefined, 'and into no other chat')
  await host.open('a')
  assert.deepEqual(said(c), ['[a] go', 'one two three'])
})

test('a follower gets the chats there are, then drafts no faster than the saver writes', async (t) => {
  const note = notes()
  const model = streamed()
  const c = await chatsOf(t, config(model.model, note))
  const run = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer')
  open(c, 'b')
  const followed = follower(c)
  assert.deepEqual(
    followed.told.map((v) => [v.sessionId, v.isRunning]),
    [['a', true]],
  )
  for (let i = 0; i < 20; i += 1) model.push('a', 'x')
  await breathe()
  assert.equal(followed.told.length, 1, 'the words of an answer are not told one by one')
  // Left and shown again: released, and told anew when it is left.
  open(c, 'a')
  assert.deepEqual(followed.released, ['a'])
  open(c, 'b')
  assert.equal(followed.told.length, 2)
  assert.equal(followed.told[1]!.messages.at(-1)!.content, 'x'.repeat(20))
  model.end('a')
  await run
  assert.equal(followed.told.at(-1)!.isRunning, false, 'the end is told at once')
  const count = followed.told.length
  followed.off()
  const more = ask(c, 'd')
  await until(() => model.writing('d'), 'the answer of d')
  open(c, 'e')
  model.end('d')
  await more
  assert.equal(followed.told.length, count, 'told nothing after it unsubscribed')
})

test('a follower that joins late does not make another hear an old view', async (t) => {
  const note = notes()
  const model = streamed()
  const c = await chatsOf(t, config(model.model, note))
  const run = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer')
  open(c, 'b')
  const first = follower(c)
  // A draft waits for its turn when the second one joins.
  model.push('a', 'one ')
  await breathe()
  const second = follower(c)
  model.end('a')
  await run
  // Past the time the draft was to be told at.
  await new Promise((resolve) => setTimeout(resolve, 3100))
  assert.equal(first.told.at(-1)!.isRunning, false)
  assert.equal(second.told.at(-1)!.isRunning, false)
})

test('the page freezing writes nothing of any chat', async (t) => {
  const note = notes()
  const model = streamed()
  const c = await chatsOf(t, config(model.model, note))
  const host = savedBy(t, c, freshStore())
  await host.open('a')
  const run = c.run('[a] go')
  await until(() => model.writing('a'), 'the answer')
  model.push('a', 'one ')
  await until(() => lastAnswer(c.getSnapshot().messages) === 'one ', 'the first part')
  await host.open('b')
  await host.idle()
  const thaw = host.saver.freeze()
  model.push('a', 'two')
  model.end('a')
  await run
  await host.idle()
  assert.deepEqual(await host.stored('a'), ['[a] go', 'one '])
  thaw()
  await host.idle()
  assert.deepEqual(await host.stored('a'), ['[a] go', 'one two'], 'written once thawed')
})

// ── deleting, clearing, disposing ────────────────────────────────────────

test('a deleted chat that is answering is stopped, and its late end writes nothing', async (t) => {
  const note = notes()
  const memory = new MemoryStore()
  const c = await chatsOf(t, config(tagged().model, note, { memory }))
  const host = savedBy(t, c, freshStore())
  for (const [id, shown] of [
    ['a', false],
    ['b', true],
  ] as const) {
    note.hold(id)
    await host.open(id)
    const run = c.run(`[${id}] go`)
    await until(() => note.written.includes(id), 'the held call')
    await host.open('other')
    if (shown) await host.open(id)
    await host.idle()
    assert.ok(await host.stored(id), 'saved while it was answered')
    await host.saver.forget(id)
    let result: Awaited<typeof run>
    void run.then((r) => (result = r))
    const forgetting = c.forgetSession(id)
    assert.deepEqual(c.getSnapshot().chats, {})
    note.release(id)
    await forgetting
    assert.equal(result!?.stopped, true, 'stopped, and over before it resolves')
    // What a host does next when the deleted chat was on screen.
    if (shown) await host.open('next')
    await host.idle()
    assert.equal(await host.stored(id), undefined)
    assert.deepEqual(await memory.load(id), [])
    assert.deepEqual(c.getSnapshot().chats, {})
  }
})

test('deleting a chat that was answered unseen drops its mark and the words it is owed', async (t) => {
  const note = notes()
  const model = streamed()
  const c = await chatsOf(t, config(model.model, note), { backgroundRuns: true, followUp: false })
  const run = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer')
  c.send('later')
  open(c, 'b')
  model.end('a')
  await run
  assert.deepEqual(c.getSnapshot().chats, { a: 'unseen' })
  await c.forgetSession('a')
  assert.deepEqual(c.getSnapshot().chats, {})
  c.loadChat({ sessionId: 'a', messages: [] })
  assert.deepEqual(c.getSnapshot().undelivered, [])
})

test('reset clears the shown chat and stops its run; a hidden one goes on', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  const followed = follower(c)
  note.hold('a')
  note.hold('b')
  const runA = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  const runB = ask(c, 'b')
  await until(() => note.written.includes('b'), 'b’s call')
  const told = followed.told.length
  c.reset()
  assert.equal(followed.told.length, told, 'the cleared chat is not handed over to be saved')
  assert.deepEqual(said(c), [])
  assert.deepEqual(c.getSnapshot().chats, { a: 'working' })
  note.release('b')
  assert.equal((await runB)?.stopped, true)
  assert.deepEqual(said(c), [], 'nothing of the cleared run comes back')
  assert.equal(c.getSnapshot().isReady, true)
  note.release('a')
  assert.equal((await runA)?.stopped, false)
  assert.equal(lastAnswer(followed.views.get('a')!.messages), 'Answer a.')
})

test('dispose stops every chat’s run', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  const followed = follower(c)
  note.hold('a')
  note.hold('b')
  const runA = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  const runB = ask(c, 'b')
  await until(() => note.written.includes('b'), 'b’s call')
  c.dispose()
  const told = followed.told.length
  note.release('a')
  note.release('b')
  assert.deepEqual([(await runA)?.stopped, (await runB)?.stopped], [true, true])
  assert.equal(followed.told.length, told, 'nothing is told after')
})

// ── what answers later stays with its chat ───────────────────────────────

/** The usage a chat shows. */
const tokens = (c: AgentController) => c.getSnapshot().totalUsage.totalTokens

test('a compaction and an app’s sampling land in the chat that asked for them', async (t) => {
  const memory = new MemoryStore()
  for (let i = 0; i < 12; i += 1) {
    await memory.append('a', {
      role: i % 2 ? 'assistant' : 'user',
      content: `turn ${i} ${'word '.repeat(200)}`,
    })
  }
  const note = notes()
  const model = tagged()
  const c = await chatsOf(t, config(model.model, note, { memory }))
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  let allow: (yes: boolean) => void = () => {}
  let asked = false
  const sampled = c.sampleForApp(
    {
      server: 'demo',
      resourceUri: 'ui://demo/board.html',
      params: {
        messages: [{ role: 'user', content: { type: 'text', text: 'Suggest.' } }],
        maxTokens: 50,
      },
    },
    () => {
      asked = true
      return new Promise<boolean>((resolve) => (allow = resolve))
    },
  )
  await until(() => asked, 'the consent asked')
  const before = tokens(c)
  open(c, 'b')
  allow(true)
  await sampled
  assert.equal(tokens(c), 0, 'not counted in another chat')
  open(c, 'a')
  assert.ok(tokens(c) > before, 'counted in its own')
  const compacting = c.compact()
  open(c, 'b')
  assert.equal((await compacting)?.compacted, true)
  const compactions = () => c.getSnapshot().events.filter((e) => e.type === 'context.compacted')
  assert.equal(compactions().length, 0)
  open(c, 'a')
  assert.equal(compactions().length, 1)
  c.stop()
  note.release('a')
  await run
})

test('an app’s consent answered from another chat settles in its own', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note, askWrites))
  const run = ask(c, 'a')
  await until(() => c.getSnapshot().pendingApprovals.length === 1, 'a asks')
  const own = c.getSnapshot().pendingApprovals[0]!.id
  const app = c.approveAppToolCall({
    server: 'demo',
    resourceUri: 'ui://demo/board.html',
    tool: 'remove_trip',
    name: 'demo_remove_trip',
    args: {},
    annotations: { readOnlyHint: false },
  } as never)
  await until(() => c.getSnapshot().pendingApprovals.length === 2, 'the app asks')
  const asked = c.getSnapshot().pendingApprovals.find((p) => p.id !== own)!
  open(c, 'b')
  c.approve(asked.id)
  await app
  open(c, 'a')
  assert.deepEqual(
    c.getSnapshot().pendingApprovals.map((p) => p.id),
    [own],
  )
  c.stop()
  await run
})

// ── an agent on a server ─────────────────────────────────────────────────

test('an agent on a server marks no chat: leaving one only closes its stream', () => {
  const c = createRemoteAgentController({
    baseUrl: 'https://agent.example/api',
    sessionId: 'a',
    fetch: (async () => new Promise<Response>(() => {})) as typeof fetch,
  })
  c.loadChat({ sessionId: 'b', messages: [] })
  assert.deepEqual(c.getSnapshot().chats, {})
  assert.equal(c.runRefusal(), undefined)
  c.followHiddenChats({ update: () => {}, release: () => {} })()
  c.stopAll()
  c.dispose()
})

// ── the smaller guards ───────────────────────────────────────────────────

test('a helper’s consent waits in its run’s chat too', async (t) => {
  const note = notes()
  const c = await chatsOf(
    t,
    config(tagged().model, note, { ...askWrites, subagents: { dynamic: true } }),
  )
  const run = ask(c, 'h')
  open(c, 'b')
  await until(() => c.getSnapshot().chats.h === 'waiting', 'the helper asks')
  assert.deepEqual(c.getSnapshot().pendingApprovals, [])
  open(c, 'h')
  const [asked] = c.getSnapshot().pendingApprovals
  assert.equal(asked!.name, 'save_note')
  // By its id it can be answered from anywhere.
  open(c, 'b')
  c.approve(asked!.id)
  await run
  assert.deepEqual(note.written, ['helped'])
})

test('a server’s question marks a hidden chat as waiting', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  // As the core announces it during a tool call of an MCP server.
  const agent = c.agent!
  const real = agent.run.bind(agent)
  agent.run = (goal, options) =>
    real(goal, {
      ...options,
      onEvent: (event) => {
        options!.onEvent!(event)
        if (event.type !== 'run.start') return
        options!.onEvent!({
          type: 'mcp.elicitation-requested',
          id: 'e1',
          server: 'demo',
          tool: 'demo_book',
          mode: 'form',
          message: 'Which date?',
        })
      },
    })
  note.hold('a')
  const run = ask(c, 'a')
  open(c, 'b')
  await until(() => c.getSnapshot().chats.a === 'waiting', 'the mark')
  c.stopAll()
  note.release('a')
  await run
})

test('with a core that cannot gate a run by itself, a chat left is stopped', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  ;(c.agent as { toolApprovalModeOf?: unknown }).toolApprovalModeOf = undefined
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  open(c, 'b')
  assert.deepEqual(c.getSnapshot().chats, {})
  note.release('a')
  assert.equal((await run)?.stopped, true)
})

test('a lesson one chat learns shows in the others', async (t) => {
  const c = await chatsOf(t, config(tagged().model, notes(), { learning: true }))
  const run = ask(c, 'l')
  open(c, 'b')
  await run
  assert.deepEqual(
    c.getSnapshot().learned.map((l) => l.description),
    [LESSON.description],
  )
})

test('words told to a run are dropped with its chat: reset, or deleted', async (t) => {
  const note = notes()
  const model = streamed()
  const runs: string[] = []
  const c = await chatsOf(t, config(model.model, note), {
    backgroundRuns: true,
    onRunEnd: (run) => runs.push(run.sessionId),
  })
  const reset = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer')
  c.send('for the old chat')
  c.reset()
  await reset
  assert.deepEqual([c.getSnapshot().undelivered, said(c), runs], [[], [], ['a']])
  const deleted = ask(c, 'b')
  await until(() => model.writing('b'), 'the answer')
  c.send('for the deleted chat')
  open(c, 'other')
  await c.forgetSession('b')
  await deleted
  open(c, 'b')
  assert.deepEqual([c.getSnapshot().undelivered, said(c), runs], [[], [], ['a', 'b']])
})

test('a follow-up that cannot start keeps its words', async (t) => {
  const model = streamed()
  const built = config(model.model, notes())
  // Over the limit by the time the run ends.
  const c = await chatsOf(t, built, { backgroundRuns: { maxRuns: 2 } })
  const runA = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer of a')
  c.send('more for a')
  const runB = ask(c, 'b')
  await until(() => model.writing('b'), 'the answer of b')
  c.update(built, { options: { backgroundRuns: { maxRuns: 1 } }, rebuild: false })
  model.end('a')
  await runA
  open(c, 'a')
  assert.deepEqual(c.getSnapshot().undelivered, ['more for a'])
  c.discardUndelivered()
  c.stopAll()
  await runB
  // No agent by then (a model gone).
  const runC = ask(c, 'c')
  await until(() => model.writing('c'), 'the answer of c')
  c.send('more for c')
  c.update({ ...built, model: undefined })
  model.end('c')
  await runC
  assert.deepEqual(c.getSnapshot().undelivered, ['more for c'])
})

test('a compaction of a chat cleared meanwhile says nothing in the new one', async (t) => {
  const memory = new MemoryStore()
  for (let i = 0; i < 12; i += 1) {
    await memory.append('a', {
      role: i % 2 ? 'assistant' : 'user',
      content: `turn ${i} ${'word '.repeat(200)}`,
    })
  }
  const model = tagged()
  // The summary is held: the chat is cleared while it is being written.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let asked = false
  const inner = model.model as unknown as { doGenerate: (options: unknown) => Promise<unknown> }
  const doGenerate = inner.doGenerate
  inner.doGenerate = async (options) => {
    asked = true
    await held
    return doGenerate(options)
  }
  const c = await chatsOf(t, config(model.model, notes(), { memory }))
  open(c, 'a')
  const compacting = c.compact()
  await until(() => asked, 'the summary asked')
  c.reset()
  release()
  assert.equal((await compacting)?.compacted, true)
  assert.deepEqual(c.getSnapshot().events, [])
})

test('nor does one of a chat deleted meanwhile, still on screen', async (t) => {
  const memory = new MemoryStore()
  for (let i = 0; i < 12; i += 1) {
    await memory.append('a', {
      role: i % 2 ? 'assistant' : 'user',
      content: `turn ${i} ${'word '.repeat(200)}`,
    })
  }
  const model = tagged()
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let asked = false
  const inner = model.model as unknown as { doGenerate: (options: unknown) => Promise<unknown> }
  const doGenerate = inner.doGenerate
  inner.doGenerate = async (options) => {
    asked = true
    await held
    return doGenerate(options)
  }
  const c = await chatsOf(t, config(model.model, notes(), { memory }))
  open(c, 'a')
  const compacting = c.compact()
  await until(() => asked, 'the summary asked')
  const forgetting = c.forgetSession('a')
  release()
  await Promise.all([compacting, forgetting])
  assert.deepEqual(c.getSnapshot().events, [])
})

test('a chat left without a run is let go of', async (t) => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  const c = await chatsOf(t, config(tagged().model, notes()))
  let ref: WeakRef<object> | undefined
  ;(() => {
    c.loadChat({
      sessionId: 'a',
      messages: [{ id: 'm', role: 'user', content: 'old', pending: false }] as never,
    })
    ref = new WeakRef(c.getSnapshot().messages)
  })()
  open(c, 'b')
  c.getSnapshot()
  for (let i = 0; i < 20 && ref?.deref(); i += 1) {
    await turn()
    gc()
  }
  assert.equal(ref?.deref(), undefined)
})

test('an app’s call with no run is judged by the mode chosen last', async (t) => {
  const c = await chatsOf(t, config(tagged().model, notes(), askWrites))
  c.setApprovalMode('autopilot')
  let allowed = false
  const call = c
    .approveAppToolCall({
      server: 'demo',
      resourceUri: 'ui://demo/board.html',
      tool: 'remove_trip',
      name: 'demo_remove_trip',
      args: {},
      annotations: { readOnlyHint: false },
    } as never)
    .then(() => (allowed = true))
  await breathe()
  assert.deepEqual([allowed, c.getSnapshot().pendingApprovals], [true, []])
  await call
})

test('a hidden chat that was seen has no mark when left again', async (t) => {
  const c = await chatsOf(t, config(tagged().model, notes()))
  const run = ask(c, 'a')
  open(c, 'b')
  await run
  open(c, 'a')
  open(c, 'b')
  assert.deepEqual(c.getSnapshot().chats, {})
})

test('a deleted chat is released at once and told to nobody after', async (t) => {
  const note = notes()
  const built = config(tagged().model, note)
  const c = await chatsOf(t, built)
  const followed = follower(c)
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  open(c, 'b')
  const forgetting = c.forgetSession('a')
  assert.deepEqual(followed.released, ['a'])
  const told = followed.told.length
  // What still reaches every chat (a new agent's notebook) does not reach a deleted one.
  c.reload()
  await until(() => c.agent !== undefined, 'the new agent')
  assert.equal(followed.told.length, told)
  assert.deepEqual(follower(c).told, [], 'nor a follower that comes now')
  note.release('a')
  await forgetting
  await run
})

test('a chat without a memory is forgotten once its run is over too', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  let over = false
  void run.then(() => (over = true))
  const forgetting = c.forgetSession('a')
  note.release('a')
  await forgetting
  assert.equal(over, true)
})

test('a deleted chat shown meanwhile is not left behind as a hidden one', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  const forgetting = c.forgetSession('a')
  open(c, 'b')
  assert.deepEqual(c.getSnapshot().chats, {})
  note.release('a')
  await forgetting
  await run
})

test('dispose hands the follower what it has not been told yet', async (t) => {
  const model = streamed()
  const c = await chatsOf(t, config(model.model, notes()))
  const followed = follower(c)
  const run = ask(c, 'a')
  await until(() => model.writing('a'), 'the answer')
  open(c, 'b')
  await breathe()
  model.push('a', 'the last words')
  await breathe()
  c.dispose()
  await run
  assert.equal(lastAnswer(followed.views.get('a')!.messages), 'the last words')
})

test('without backgroundRuns a follower is told of nothing', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note), {})
  const followed = follower(c)
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  open(c, 'b')
  assert.deepEqual(follower(c).told, [])
  note.release('a')
  await run
  assert.deepEqual([followed.told, followed.released], [[], []])
})

test('a run that waits for another tab goes on while its chat is not shown', async (t) => {
  // Node 22 has no Web Locks, and Node 24's would be shared by both "tabs".
  const locks = installFakeLocks()
  const dbName = `lanes-tabs-${process.pid}`
  const mine = notes()
  const theirs = notes()
  const built = (note: ReturnType<typeof notes>) =>
    config(tagged().model, note, { memory: new IndexedDBStore({ dbName }) })
  const other = inTab('B', () => createAgentController(built(theirs)))
  const c = inTab('A', () => createAgentController(built(mine), { backgroundRuns: true }))
  t.after(() => [other.dispose(), c.dispose(), locks.restore()])
  await Promise.all([ready(other), ready(c)])
  theirs.hold('x')
  mine.hold('x')
  const first = inTab('B', () => ask(other, 'x'))
  await until(() => theirs.written.includes('x'), 'the other tab’s call')
  inTab('A', () => open(c, 'x'))
  await until(() => c.getSnapshot().remote?.running === true, 'the other tab followed')
  // This tab's run waits for the conversation, and its chat is left while that one goes on.
  const second = inTab('A', () => c.run('[x] mine'))
  await until(() => c.getSnapshot().sessionBusy !== undefined, 'waiting for the other tab')
  inTab('A', () => open(c, 'y'))
  theirs.release('x')
  await first
  await until(() => mine.written.includes('x'), 'this tab’s call')
  inTab('A', () => open(c, 'x'))
  assert.equal(c.getSnapshot().remote, undefined)
  mine.release('x')
  await second
  assert.equal(c.getSnapshot().isRunning, false)
})

test('opening the chat on screen again as its run ends keeps the answer', async (t) => {
  const note = notes()
  const model = streamed()
  const c = await chatsOf(t, config(model.model, note))
  const store = freshStore()
  const host = savedBy(t, c, store)
  await host.open('a')
  const run = c.run('[a] go')
  await until(() => model.writing('a'), 'the answer')
  model.push('a', 'the answer')
  await until(() => lastAnswer(c.getSnapshot().messages) === 'the answer', 'its text')
  await host.idle()
  const opening = host.open('a')
  assert.equal(c.getSnapshot().isRunning, true)
  model.end('a')
  await run
  await opening
  assert.deepEqual(said(c), ['[a] go', 'the answer'])
  await host.idle()
  assert.deepEqual(await host.stored('a'), ['[a] go', 'the answer'])
})

for (const backgroundRuns of [true, false])
  test(`a run that ends while the leaving is awaited is saved (several chats: ${backgroundRuns})`, async (t) => {
    const note = notes()
    const model = streamed()
    const c = await chatsOf(t, config(model.model, note), { backgroundRuns })
    const store = freshStore()
    const host = savedBy(t, c, store)
    await host.open('a')
    const run = c.run('[a] go')
    await until(() => model.writing('a'), 'the answer')
    model.push('a', 'the answer')
    await until(() => lastAnswer(c.getSnapshot().messages) === 'the answer', 'its text')
    // The store takes its time over the chat as it is left.
    const save = store.save.bind(store)
    let slow = 0
    store.save = async (...of) => {
      slow += 1
      await new Promise((resolve) => setTimeout(resolve, 30))
      return save(...of)
    }
    const leaving = host.saver.leave()
    model.end('a')
    await run
    await leaving
    open(c, 'b')
    await host.idle()
    await until(() => slow > 0, 'a slow write')
    await new Promise((resolve) => setTimeout(resolve, 120))
    await host.idle()
    const kept = await store.get('a')
    assert.deepEqual(
      kept?.messages.map((m) => [m.content, Boolean(m.pending)]),
      [
        ['[a] go', false],
        ['the answer', false],
      ],
    )
  })

test('a chat deleted elsewhere while answered unseen: the host, told of its end, can see it is gone', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  const dbName = `lanes-gone-${process.pid}-${(dbs += 1)}`
  const store = new ChatHistoryStore({ dbName })
  /** What `settled` could tell of each chat as it was called. */
  const gone = new Map<string, boolean>()
  const saver: ChatSaver = new ChatSaver(store, {
    screen: () => c.getSnapshot(),
    load: (chat) => c.loadChat(chat),
    settled: (id, ran) => {
      gone.set(id, Boolean(saver.mayBeGone(id, ran)))
    },
  })
  saver.start()
  const unfollow = c.followHiddenChats(saver)
  const off = c.subscribe(() => saver.update())
  t.after(() => {
    unfollow()
    off()
    saver.stop()
  })
  note.hold('a')
  const runA = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  open(c, 'b')
  await breathe()
  await saver.waited()
  assert.ok(await store.get('a'), 'its draft')
  // Another window deletes it.
  await new ChatHistoryStore({ dbName }).delete('a')
  note.release('a')
  await runA
  await until(() => gone.has('a'), 'the host is told')
  assert.equal(gone.get('a'), true)
  assert.equal(await store.get('a'), undefined, 'and it stays deleted')
})

// ── what a host and its views are told ───────────────────────────────────

test('a refused run nobody asked about is told to the followers, with its words', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note), { backgroundRuns: { maxRuns: 1 } })
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  open(c, 'b')
  const told: [string, string][] = []
  const off = c.followRefusals((refusal, words) => told.push([refusal.reason, words]))
  assert.equal(await c.run('[b] a suggestion'), undefined)
  await c.run('[b] the whole text the model gets', { label: 'what was typed' })
  // Whoever asks is told itself, and nobody else.
  let own: RunRefusal | undefined
  await c.run('[b] mine', { onRefused: (r) => (own = r) })
  assert.deepEqual(own, { reason: 'too-many-chats', limit: 1 })
  assert.deepEqual(told, [
    ['too-many-chats', '[b] a suggestion'],
    ['too-many-chats', 'what was typed'],
  ])
  off()
  await c.run('[b] unheard')
  assert.equal(told.length, 2)
  note.release('a')
  await run
})

test('runsHeld: no run starts, asked before or with the run, and undelivered words stay', async (t) => {
  const note = notes()
  let held = false
  const c = await chatsOf(t, config(tagged().model, note), {
    backgroundRuns: true,
    runsHeld: () => held,
  })
  open(c, 'a')
  c.loadChat({
    sessionId: 'a',
    messages: [
      { id: 'u', role: 'user', content: 'old', pending: false },
      {
        id: 'v',
        role: 'assistant',
        content: 'answer',
        pending: false,
        queued: [{ id: 'q', text: '[a] kept' }],
      },
    ] as never,
  })
  held = true
  assert.deepEqual(c.runRefusal(), { reason: 'not-ready' })
  let own: RunRefusal | undefined
  await c.run('[a] no', { onRefused: (r) => (own = r) })
  assert.deepEqual(own, { reason: 'not-ready' })
  await c.sendUndelivered()
  assert.deepEqual(c.getSnapshot().undelivered, ['[a] kept'])
  assert.deepEqual(note.written, [])
  held = false
  assert.equal(c.runRefusal(), undefined)
  await c.sendUndelivered()
  assert.deepEqual(note.written, ['a'])
})

test('a run asked while the agent is built again is refused in words, never dropped', async (t) => {
  const note = notes()
  const model = tagged().model
  const c = await chatsOf(t, config(model, note))
  c.loadChat({
    sessionId: 'a',
    messages: [
      { id: 'u', role: 'user', content: 'old', pending: false },
      {
        id: 'v',
        role: 'assistant',
        content: 'answer',
        pending: false,
        queued: [{ id: 'q', text: '[a] kept' }],
      },
    ] as never,
  })
  c.update(config(model, note), { rebuild: true })
  assert.equal(c.agent, undefined)
  let own: RunRefusal | undefined
  assert.equal(await c.run('[a] go', { onRefused: (r) => (own = r) }), undefined)
  assert.deepEqual(own, { reason: 'not-ready' })
  await c.sendUndelivered()
  assert.deepEqual(c.getSnapshot().undelivered, ['[a] kept'], 'still offered')
  await ready(c)
  await c.sendUndelivered()
  assert.deepEqual(note.written, ['a'])
})

test('a run of a chat being answered is said to its caller alone', async (t) => {
  const note = notes()
  const c = await chatsOf(t, config(tagged().model, note))
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => note.written.includes('a'), 'a’s call')
  const told: string[] = []
  c.followRefusals((_refusal, words) => told.push(words))
  await c.run('[a] again')
  let own: RunRefusal | undefined
  await c.run('[a] again', { onRefused: (r) => (own = r) })
  assert.deepEqual([told, own], [[], { reason: 'not-ready' }])
  note.release('a')
  await run
})

test('the mode a person picks is told; a mode that changed otherwise is not', async (t) => {
  const note = notes()
  const chosen: string[] = []
  const built = config(tagged().model, note, askWrites)
  const c = await chatsOf(t, built, {
    backgroundRuns: true,
    onApprovalModeChosen: (mode) => chosen.push(mode),
  })
  note.hold('a')
  const run = ask(c, 'a')
  await until(() => c.getSnapshot().pendingApprovals.length === 1, 'a asks')
  open(c, 'b')
  c.setApprovalMode('autopilot')
  assert.deepEqual(chosen, ['autopilot'])
  // The chat left keeps its own mode: showing it changes the snapshot's, which is no choice.
  open(c, 'a')
  assert.equal(c.getSnapshot().approvalMode, 'ask-writes')
  open(c, 'b')
  assert.equal(c.getSnapshot().approvalMode, 'autopilot')
  // Nor is a mode that came with a new config.
  c.update({ ...built, toolApproval: { mode: 'read-only' } }, { rebuild: false })
  assert.equal(c.getSnapshot().approvalMode, 'read-only')
  assert.deepEqual(chosen, ['autopilot'])
  c.stopAll()
  note.release('a')
  await run
})

// ── what a message waits for (`before`) ──────────────────────────────────

/** A wait the test ends by hand. */
const gate = () => {
  let done = () => {}
  const wait = new Promise<void>((resolve) => (done = resolve))
  return { wait, done: () => done() }
}

test('before: the message is shown at once and runs in its own chat, another one opened', async (t) => {
  const note = notes()
  const model = tagged()
  const c = await chatsOf(t, config(model.model, note))
  const fit = gate()
  open(c, 'a')
  const run = c.run('[a] go', { before: () => fit.wait })
  assert.deepEqual(said(c), ['[a] go', ''], 'in its chat before the wait is over')
  await breathe()
  assert.equal(model.calls.length, 0, 'the agent is not asked yet')
  open(c, 'b')
  assert.deepEqual(c.getSnapshot().chats, { a: 'working' })
  fit.done()
  assert.equal((await run)?.stopped, false)
  assert.deepEqual(said(c), [], 'nothing of it in the chat opened meanwhile')
  assert.deepEqual(note.written, ['a'])
})

test('before: Stop ends the wait, the agent is not asked and the message is given back', async (t) => {
  const note = notes()
  const model = tagged()
  const c = await chatsOf(t, config(model.model, note))
  open(c, 'a')
  const run = c.run('[a] go', { before: () => new Promise<void>(() => {}) })
  await breathe()
  c.stop()
  assert.equal(await run, undefined)
  assert.equal(model.calls.length, 0)
  assert.deepEqual(said(c), [])
  assert.deepEqual(c.getSnapshot().undelivered, ['[a] go'])
  assert.equal(c.getSnapshot().isRunning, false)
})

test('before: leaving a chat that cannot go on keeps the message for that chat', async (t) => {
  const note = notes()
  const model = tagged()
  const c = await chatsOf(t, config(model.model, note), {})
  const fit = gate()
  open(c, 'a')
  const run = c.run('[a] go', { before: () => fit.wait })
  await breathe()
  open(c, 'b')
  assert.equal(await run, undefined, 'ended without waiting for what it waited for')
  fit.done()
  await breathe()
  assert.equal(model.calls.length, 0)
  assert.deepEqual([said(c), c.getSnapshot().undelivered], [[], []])
  open(c, 'a')
  assert.deepEqual(c.getSnapshot().undelivered, ['[a] go'])
})
