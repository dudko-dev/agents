import { createElement, useEffect, useMemo, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { defineTool, VirtualFileSystem } from '@dudko.dev/agent-web'
import {
  AgentChat,
  ChatHistoryStore,
  Composer,
  useAgent,
  type ChatRecord,
  type ChatRecordStore,
  type UseAgentReturn,
} from '../../dist/index.js'
import styles from '../../dist/styles.css'
import {
  scriptedModel,
  stageOf,
  type CallInfo,
  type Reply,
} from '../../../agent-web/tests/helpers/scripted-model.ts'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page for chats answered at once: `<AgentChat>` over the real `useAgent` with
 * `backgroundRuns` and the real core, a scripted model and a memory chat store. The test writes
 * each answer by hand (`push`, `end`) and holds what it needs held.
 *
 * What is asked says how its run goes: `[w…]` calls a tool that asks for consent, `[q…]` asks the
 * person a question, `[f…]` fails (once `release('plan')` lets it, where `hold('plan')` holds it). Any
 * other `[tag]` answers at once, and then waits for the test.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface LanesMount {
  width?: number
  height?: number
  /** Default true. */
  backgroundRuns?: boolean
  /** Props of `<AgentChat>`. */
  props?: Record<string, unknown>
  chats?: {
    id: string
    title: string
    at: number
    messages: [string, string][]
    /** The messages' ids, where the test needs them. */
    ids?: string[]
    /** An answer's graph, on the chat's answers. */
    graph?: unknown
  }[]
  /** A workspace for the attachments. */
  files?: boolean
  /** The store's list is held until `release('list')`. */
  holdList?: boolean
  /** The store never finishes a save: no chat of this page gets listed. */
  holdSave?: boolean
  /** A fake voice for "read aloud"; what it was told is in `spoken()`. */
  readAloud?: boolean
  /** Each send asks the browser for the location, held until `release('geo')`. */
  geo?: boolean
  /** The host's own delete question (it answers this), marks and refusal notice. */
  custom?: 'yes' | 'no'
  /** A `renderGraph` of the host's, which names the message the graph is of. */
  graph?: boolean
  /** The model says it runs on this device: one run at a time uses it. */
  device?: boolean
}

export interface LanesPageApi {
  mount: (options: LanesMount) => Promise<void>
  /** A piece of the answer of the run asked `[tag]`. */
  push: (tag: string, delta: string) => void
  end: (tag: string) => void
  /** Whether that answer is being written (false once it ended or was stopped). */
  writing: (tag: string) => boolean
  /** What the tool wrote: the consented calls. */
  written: () => string[]
  /** How many files were written into the workspace. */
  saved: () => number
  /** The files the workspace holds now. */
  paths: () => Promise<string[]>
  /** The run of the shown chat's last message. */
  runId: () => string | undefined
  /** The questions a connection's servers wait on. */
  elicit: (asked: { id: string; message: string; runId?: string }[]) => void
  /** `runRefusal()` says nothing from now on: the refusal comes from the run itself. */
  blind: (on: boolean) => void
  hold: (what: Held) => void
  release: (what: Held) => void
  spoken: () => string[]
  /** The minimal composer, whose `onSubmit` answers `keep`. */
  minimal: (keep: boolean) => void
}

type Held = 'write' | 'list' | 'geo' | 'read' | 'plan' | 'save'

addStyles(styles)

const gates = new Map<Held, { wait: Promise<void>; open: () => void }>()
const hold = (what: Held) => {
  let open = () => {}
  const wait = new Promise<void>((resolve) => (open = resolve))
  gates.set(what, { wait, open })
}
const release = (what: Held) => {
  gates.get(what)?.open()
  gates.delete(what)
}
const held = async (what: Held) => gates.get(what)?.wait

const tagOf = (text: string): string => /\[(\w+)\]/.exec(text)?.[1] ?? '?'
const open = new Map<string, ReadableStreamDefaultController<unknown>>()
const written: string[] = []
const spoken: string[] = []
let saves = 0

const scripted = (device = false) => {
  const { model } = scriptedModel((info: CallInfo): Reply => {
    const tag = tagOf(info.user)
    switch (stageOf(info)) {
      case 'planner':
        if (tag.startsWith('f')) throw new Error('the provider is gone')
        return { text: JSON.stringify({ thought: 'Note it.', steps: [{ description: 'Note' }] }) }
      case 'executor':
        if (info.toolResults === 0 && tag.startsWith('w'))
          return { toolCalls: [{ name: 'save_note', args: { text: tag } }] }
        if (info.toolResults === 0 && tag.startsWith('q'))
          return {
            toolCalls: [
              {
                name: 'ask_user',
                args: { question: `Which, ${tag}?`, options: [{ label: 'x' }, { label: 'y' }] },
              },
            ],
          }
        return { text: 'Noted.' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'Summary.' }
    }
  })
  type Call = { prompt: unknown; abortSignal?: AbortSignal }
  const real = model as unknown as {
    doGenerate: (options: Call) => Promise<unknown>
    doStream: (options: Call) => Promise<unknown>
  }
  const askedIn = (options: Call): string => {
    const prompt = options.prompt as { role: string; content: unknown }[]
    return tagOf(JSON.stringify(prompt.filter((m) => m.role === 'user').at(-1)?.content))
  }
  const generate = real.doGenerate
  real.doGenerate = async (options) => {
    if (askedIn(options).startsWith('f')) await held('plan')
    return generate(options)
  }
  const answer = real.doStream
  real.doStream = async (options) => {
    const tag = askedIn(options)
    if (tag.startsWith('f')) await held('plan')
    const prompt = options.prompt as { role: string; content: unknown }[]
    const system = JSON.stringify(prompt.filter((m) => m.role === 'system'))
    if (!system.includes('SYNTHESIZER')) return answer(options)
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
  if (device) Object.defineProperty(model, 'provider', { value: 'web-llm.test' })
  return model
}

const saveNote = defineTool({
  description: 'Save a note.',
  inputSchema: {
    [Symbol.for('vercel.ai.schema')]: true,
    jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
    validate: async (value: unknown) => ({ success: true, value }),
  } as never,
  execute: async (input: { text?: string }) => {
    written.push(String(input.text))
    return 'saved'
  },
})

interface Shown {
  agent?: UseAgentReturn
  elicit?: (list: unknown[]) => void
  blind: boolean
  files?: VirtualFileSystem
}
const shown: Shown = { blind: false }

const fakeVoice = {
  speak: (text: string) => {
    spoken.push(`speak ${text}`)
    let done = () => {}
    const over = new Promise<void>((resolve) => (done = resolve))
    return {
      pause: () => {},
      resume: () => {},
      stop: () => {
        spoken.push('stop')
        done()
      },
      done: over,
    }
  },
}

const Page = ({ store, options }: { store: ChatRecordStore; options: LanesMount }) => {
  const config = useMemo(
    () => ({
      model: scripted(options.device),
      toolMode: 'native' as const,
      tools: { save_note: saveNote },
      toolApproval: { mode: 'ask-writes' as const },
      askUser: true,
      maxRetries: 0,
    }),
    // One page, one set of options.
    [options.device],
  )
  const agent = useAgent(config, {
    backgroundRuns: options.backgroundRuns ?? true,
    ...(options.geo ? { pageContext: { collect: { geolocation: true } } } : {}),
  })
  shown.agent = agent
  const [elicitations, setElicitations] = useState<unknown[]>([])
  useEffect(() => {
    shown.elicit = setElicitations
  }, [])
  const [vfs] = useState(() => {
    if (!options.files) return undefined
    const files = new VirtualFileSystem({ memory: true })
    const write = files.write.bind(files)
    files.write = async (...args) => {
      saves += 1
      await held('write')
      return write(...args)
    }
    shown.files = files
    return files
  })
  return createElement(AgentChat, {
    controller: {
      ...agent,
      runRefusal: (of?: 'run') => (shown.blind ? undefined : agent.runRefusal(of)),
    },
    history: store,
    ...(vfs ? { files: vfs } : {}),
    elicitations,
    onElicitationAnswer: (id: string) =>
      setElicitations((list) => list.filter((e) => (e as { id: string }).id !== id)),
    ...(options.readAloud ? { readAloud: fakeVoice } : {}),
    ...(options.graph
      ? {
          renderGraph: ({ message }: { message?: { content: string } }) =>
            createElement('p', { className: 'test-graph' }, message?.content ?? 'live'),
        }
      : {}),
    ...(options.custom
      ? {
          confirmDeleteAnswering: () => options.custom === 'yes',
          renderChatActivity: (activity: string) =>
            createElement('b', { className: 'test-mark' }, activity),
          renderRunRefusal: (refusal: { reason: string }) =>
            createElement('p', { className: 'test-refusal', role: 'status' }, refusal.reason),
        }
      : {}),
    ...options.props,
  } as never)
}

let root: Root | undefined
let minimalRoot: Root | undefined

const recordOf = (chat: NonNullable<LanesMount['chats']>[number]): ChatRecord => ({
  id: chat.id,
  title: chat.title,
  createdAt: chat.at,
  updatedAt: chat.at,
  messages: chat.messages.map(([role, content], i) => ({
    id: chat.ids?.[i] ?? `${chat.id}-${i}`,
    role: role as 'user' | 'assistant',
    content,
    pending: false,
    ...(chat.graph && role === 'assistant' ? { graph: chat.graph as never } : {}),
  })),
})

// A file's words read when the test says.
const readText = Blob.prototype.text
Blob.prototype.text = async function (this: Blob) {
  await held('read')
  return readText.call(this)
}

// A microphone that hears a tone.
if (navigator.mediaDevices) {
  navigator.mediaDevices.getUserMedia = async () => {
    const audio = new AudioContext()
    const out = audio.createMediaStreamDestination()
    const tone = audio.createOscillator()
    tone.connect(out)
    tone.start()
    return out.stream
  }
}

// The location, given when the test says.
if (navigator.geolocation) {
  navigator.geolocation.getCurrentPosition = (done: PositionCallback) => {
    void (async () => {
      await held('geo')
      done({
        coords: { latitude: 1, longitude: 2, accuracy: 3 },
        timestamp: Date.now(),
      } as GeolocationPosition)
    })()
  }
}

const api: LanesPageApi = {
  mount: async (options) => {
    root?.unmount()
    open.clear()
    written.length = 0
    spoken.length = 0
    saves = 0
    shown.blind = false
    shown.files = undefined
    const chats = new ChatHistoryStore({ memory: true })
    for (const chat of options.chats ?? []) await chats.put(recordOf(chat))
    if (options.holdList) hold('list')
    if (options.holdSave) hold('save')
    const store: ChatRecordStore = {
      list: async () => {
        await held('list')
        return chats.list()
      },
      get: (id) => chats.get(id),
      save: async (...args) => {
        await held('save')
        return chats.save(...args)
      },
      delete: (id) => chats.delete(id),
    }
    const host = mountPoint('chat')
    host.className = 'awr-theme'
    host.style.height = `${options.height ?? 620}px`
    host.style.width = options.width ? `${options.width}px` : '100%'
    host.style.maxWidth = '100%'
    root = createRoot(host)
    root.render(createElement(Page, { store, options }))
  },
  push: (tag, delta) => open.get(tag)!.enqueue({ type: 'text-delta', id: 't1', delta }),
  end: (tag) => {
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
  writing: (tag) => open.has(tag),
  written: () => [...written],
  saved: () => saves,
  paths: async () => (await shown.files!.list('/')).map((f) => f.path).sort(),
  runId: () => shown.agent?.getSnapshot().messages.at(-1)?.runId,
  elicit: (asked) =>
    shown.elicit!(
      asked.map((e) => ({
        ...e,
        server: 'tickets',
        tool: 'book',
        mode: 'form',
        requestedSchema: { type: 'object', properties: {} },
      })),
    ),
  blind: (on) => {
    shown.blind = on
  },
  hold,
  release,
  spoken: () => [...spoken],
  minimal: (keep) => {
    minimalRoot?.unmount()
    const host = mountPoint('minimal')
    host.className = 'awr-theme'
    minimalRoot = createRoot(host)
    minimalRoot.render(createElement(Composer, { onSubmit: () => (keep ? false : undefined) }))
  },
}

;(window as unknown as { lanesPage: LanesPageApi }).lanesPage = api
document.getElementById('status')!.textContent = 'ready'
