import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import {
  AgentComposer,
  createInitialAgentState,
  type AgentComposerProps,
  type SpeechRecognizerLike,
  type UseAgentReturn,
} from '../../dist/index.js'
import styles from '../../dist/styles.css'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page: `<AgentComposer>` alone, over a controller of the page's own that records
 * what `run` was given - the goal the model would get - so a test can set the props the demo
 * never has: no `longText` at all (a host that never opted in), attachments off, a small
 * `maxBytes`, a workspace whose writes fail, a `convertFile`, a `draft`, a recognizer that hands
 * over several final phrases in ONE result event.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface ComposerPageOptions {
  longText?: AgentComposerProps['longText']
  attachments?: AgentComposerProps['attachments']
  /** A workspace in memory; `'failing'`: every write throws (no room). */
  files?: 'memory' | 'failing'
  /** Files already in the workspace (path → text). */
  existing?: Record<string, string>
  /** A `convertFile` for PDFs (`convert: 'always'`): a long Markdown ending in `END-OF-CONVERTED`. */
  convert?: boolean
  /** The mic, with a recognizer of the page's own (`finals`). */
  speech?: boolean
  draft?: { id: string; text: string }
  /**
   * Commands of the page's own: `/orchestrate` (an action that needs its text, with a hint and an
   * example),
   * `/brief` (one that needs it, no hint) and `/ping` (an action that runs at once). What each
   * was run with is `commandRuns`.
   */
  commands?: boolean
  /** A run under way (`controller.isRunning`). */
  running?: boolean
  /** Saved chats: an `onNewChat` of the page's own, with `newChatDisabled` when it is given. */
  chats?: { disabled?: boolean }
}

export interface ComposerRun {
  goal: string
  label?: string
  attachments?: { name: string; path?: string }[]
}

export interface ComposerPageApi {
  show: (options: ComposerPageOptions) => Promise<void>
  /** What `run` was given, in order. */
  runs: () => ComposerRun[]
  /** The page's own commands run (`commands`), in order: `name text`. */
  commandRuns: () => string[]
  /** What "/new" did, in order: `reset` (the controller's) or `new-chat` (`onNewChat`). */
  cleared: () => string[]
  /** The workspace's paths. */
  paths: () => Promise<string[]>
  read: (path: string) => Promise<string | undefined>
  /** One result event of the recognizer with these final phrases (the mic must be listening). */
  finals: (texts: string[]) => void
  /** Every file read (`FileReader.readAsDataURL`) waits from now on, until `releaseReads`. */
  holdReads: () => void
  /** The reads held, made; how many there were. */
  releaseReads: () => number
  /** The composer is given another chat (a new `sessionId`), as after New chat. */
  newChat: () => void
}

// A file being read that the test holds: a slow disk, a busy page, a large picture.
let heldReads: (() => void)[] | undefined
const readAsDataURL = FileReader.prototype.readAsDataURL
FileReader.prototype.readAsDataURL = function (this: FileReader, blob: Blob) {
  if (heldReads) heldReads.push(() => readAsDataURL.call(this, blob))
  else readAsDataURL.call(this, blob)
}

// In the document, or adopted by the shadow root it is mounted in (the `shadow` project).
addStyles(styles)

let root: Root | undefined
let vfs: VirtualFileSystem | undefined
let runs: ComposerRun[] = []
let commandRuns: string[] = []
let cleared: string[] = []
let running = false
let recognizer: SpeechRecognizerLike | undefined
let otherChat: () => void = () => undefined

const controller = (): UseAgentReturn =>
  ({
    ...createInitialAgentState(),
    isReady: true,
    isRunning: running,
    agent: undefined,
    approvalMode: 'autopilot',
    queued: [],
    undelivered: [],
    subagents: [],
    sessionBusy: false,
    run: async (goal: string, options?: Omit<ComposerRun, 'goal'>) => {
      runs.push({
        goal,
        ...(options?.label !== undefined ? { label: options.label } : {}),
        ...(options?.attachments
          ? { attachments: options.attachments.map((a) => ({ name: a.name, path: a.path })) }
          : {}),
      })
    },
    send: () => false,
    sendRemote: () => false,
    stop: () => undefined,
    stopRemote: () => undefined,
    reset: () => void cleared.push('reset'),
    compact: async () => undefined,
    setApprovalMode: () => undefined,
    discardUndelivered: () => undefined,
    sendUndelivered: () => undefined,
  }) as unknown as UseAgentReturn

const createRecognizer = (): SpeechRecognizerLike => {
  const rec: SpeechRecognizerLike = {
    lang: '',
    continuous: true,
    interimResults: true,
    onresult: null,
    onerror: null,
    onend: null,
    start: () => {
      recognizer = rec
    },
    stop: () => {
      rec.onend?.()
    },
    abort: () => {
      rec.onend?.()
    },
  }
  return rec
}

const api: ComposerPageApi = {
  holdReads: () => {
    heldReads = heldReads ?? []
  },
  releaseReads: () => {
    const reads = heldReads ?? []
    heldReads = undefined
    for (const read of reads) read()
    return reads.length
  },
  show: async (options) => {
    root?.unmount()
    runs = []
    commandRuns = []
    cleared = []
    running = options.running === true
    recognizer = undefined
    vfs = undefined
    if (options.files) {
      vfs = new VirtualFileSystem({ memory: true })
      for (const [path, text] of Object.entries(options.existing ?? {})) await vfs.write(path, text)
      if (options.files === 'failing') {
        const refuse = async (): Promise<never> => {
          throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
        }
        vfs.write = refuse
        vfs.writeDataUrl = refuse
      }
    }
    const host = mountPoint('composer')
    host.className = 'awr-theme'
    host.style.maxWidth = '640px'
    root = createRoot(host)
    const props: AgentComposerProps = {
      controller: controller(),
      ...(options.longText !== undefined ? { longText: options.longText } : {}),
      ...(options.attachments !== undefined ? { attachments: options.attachments } : {}),
      ...(vfs ? { files: vfs } : {}),
      ...(options.convert
        ? {
            convert: 'always' as const,
            convertFile: async (file: File) => ({
              text: `# ${file.name}\n\n${'converted text. '.repeat(400)}\nEND-OF-CONVERTED`,
              note: `converted from ${file.name}`,
            }),
          }
        : {}),
      speech: options.speech ? { createRecognizer } : false,
      ...(options.chats
        ? {
            onNewChat: () => void cleared.push('new-chat'),
            ...(options.chats.disabled !== undefined
              ? { newChatDisabled: options.chats.disabled }
              : {}),
          }
        : {}),
      ...(options.draft ? { draft: options.draft } : {}),
      ...(options.commands
        ? {
            builtinCommands: false,
            commands: [
              {
                name: 'orchestrate',
                description: 'Run the task as a graph of agents',
                args: 'required' as const,
                argsHint: 'Describe the task for the graph of agents.',
                examples: [
                  'Compare three phones:\n1. Find their specs\n2. Score each in parallel\n3. Make a table',
                ],
                run: (text: string) => void commandRuns.push(`orchestrate ${text}`),
              },
              {
                name: 'brief',
                description: 'Write a brief',
                args: 'required' as const,
                run: (text: string) => void commandRuns.push(`brief ${text}`),
              },
              {
                name: 'ping',
                description: 'Ping at once',
                run: (text: string) => void commandRuns.push(`ping ${text}`),
              },
            ],
          }
        : {}),
    }
    let chats = 0
    otherChat = () =>
      root?.render(
        createElement(AgentComposer, {
          ...props,
          controller: { ...controller(), sessionId: `chat-${++chats}` },
        }),
      )
    root.render(createElement(AgentComposer, props))
  },
  newChat: () => otherChat(),
  runs: () => runs,
  commandRuns: () => commandRuns,
  cleared: () => cleared,
  paths: async () => ((await vfs?.list('/')) ?? []).map((f) => f.path),
  read: async (path) => (await vfs?.read(path))?.content,
  finals: (texts) => {
    recognizer?.onresult?.({
      resultIndex: 0,
      results: texts.map((t) => ({ isFinal: true, 0: { transcript: t } })),
    })
  },
}

;(window as unknown as { composerPage: ComposerPageApi }).composerPage = api
document.getElementById('status')!.textContent = 'ready'
