import { createElement, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { labels as de } from '@dudko.dev/agent-web-ui/locales/de'
import { labels as el } from '@dudko.dev/agent-web-ui/locales/el'
import { labels as ru } from '@dudko.dev/agent-web-ui/locales/ru'
import { AgentChat, useAgent, type AgentChatProps } from '../../dist/index.js'
import styles from '../../dist/styles.css'
import {
  useVoiceChat,
  useVoiceTurns,
  type UseVoiceChatOptions,
  type VoiceChatTask,
  type VoiceViewState,
} from '../../dist/voice.js'
import { scriptedModel } from '../../../agent-web/tests/helpers/scripted-model.ts'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page: `<AgentChat voice={useVoiceChat(...)}>` over a conversation whose state the
 * test sets - no microphone, no sound and no provider: the screen is what is tested. The model is
 * a scripted one.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

const LABELS = { de, el, ru }

export interface VoicePageOptions {
  lang?: keyof typeof LABELS
  dir?: 'ltr' | 'rtl'
  state?: Partial<VoiceViewState>
  /** The hook's options the test fixes. */
  options?: Partial<
    Pick<
      UseVoiceChatOptions,
      'ways' | 'limits' | 'warnAutopilot' | 'confirm' | 'approvalModeName' | 'buttonPlace'
    >
  >
  /** The host can mute. */
  mute?: boolean
  /** `onStart` leaves the state alone (the test drives it). */
  manual?: boolean
  /** `false`: a chat without `voice`. */
  voice?: boolean
  /** The chat has voice turn by turn too: its button stands in the message box. */
  turns?: boolean
  chat?: Partial<
    Pick<AgentChatProps, 'theme' | 'motion' | 'composer' | 'title' | 'style' | 'history'>
  >
  /** A header of the host's own, or none. */
  header?: 'own' | 'none'
  /** A dictation whose microphone the page watches. */
  dictation?: boolean
  /** A list of the host's own (`renderTasks`): as many rows as `set({ tasks })` says, `null`
   * while it says none. */
  tasks?: boolean
  /** The package's own list (`tasks`), of what `set({ list })` says. */
  list?: readonly VoiceChatTask[]
  /** Stop finds nothing to stop. */
  refuseStop?: boolean
}

export interface VoicePageApi {
  mount: (options: VoicePageOptions) => void
  set: (patch: Partial<State>) => void
  /** What the host was told, in order. */
  calls: () => string[]
  /** The level, past React (`levels`). */
  level: (level: number) => void
  /** From now on the model says nothing: a run goes on until `release`. */
  hold: () => void
  release: () => void
}

const IDLE: VoiceViewState = {
  status: 'idle',
  working: false,
  microphone: 'off',
  reconnecting: false,
  hearing: false,
  approval: undefined,
  closing: undefined,
  error: undefined,
  elapsedSeconds: 0,
  heard: '',
  said: '',
  level: 0.6,
  autopilot: false,
}

addStyles(styles)

let root: Root | undefined
let calls: string[] = []
let dispatch: VoicePageApi['set'] = () => {}
let listener: ((level: number) => void) | undefined
const levels = (l: (level: number) => void) => {
  listener = l
  return () => {
    listener = undefined
  }
}

let tap: Event | undefined
window.addEventListener('click', (e) => (tap = e), true)
window.addEventListener('keydown', (e) => (tap = e), true)

/**
 * The event this is called inside of. `window.event` is not set for listeners inside a shadow
 * root (the `shadow` project): there the click or the key must still be on its way.
 */
const underWay = (): string =>
  window.__AWR_SHADOW__ ? (tap?.eventPhase ? tap.type : '-') : (window.event?.type ?? '-')

/** A recognizer that only says when it listens. */
const recognizer = () => ({
  lang: '',
  continuous: true,
  interimResults: true,
  onresult: null,
  onerror: null,
  onend: null as (() => void) | null,
  start() {
    calls.push('dictation on')
  },
  stop() {
    calls.push('dictation off')
    this.onend?.()
  },
  abort() {
    calls.push('dictation off')
  },
})

let held: Promise<void> | undefined
let release = () => {}

const model = () => {
  const scripted = scriptedModel(({ system }) => {
    if (system.includes('You are the Planner'))
      return { text: JSON.stringify({ thought: 'ok', steps: [{ description: 'Answer' }] }) }
    if (system.includes('You are the Replanner'))
      return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
    return { text: 'Понял, беру только декабрь.' }
  }).model
  const generate = scripted.doGenerate.bind(scripted)
  const stream = scripted.doStream.bind(scripted)
  scripted.doGenerate = async (options) => (await held, generate(options))
  scripted.doStream = async (options) => (await held, stream(options))
  return scripted
}

type State = VoiceViewState & {
  needsChat?: boolean
  tasks?: number
  list?: readonly VoiceChatTask[]
}

const Page = ({ options }: { options: VoicePageOptions }) => {
  const config = useMemo(() => ({ model: model() }), [])
  const agent = useAgent(config)
  const [state, setState] = useState<State>({
    ...IDLE,
    ...options.state,
    ...(options.list ? { list: options.list } : {}),
  })
  const patch = (next: Partial<State>) => setState((s) => ({ ...s, ...next }))
  useEffect(() => {
    dispatch = patch
  })

  const renderTasks = (place: string) =>
    state.tasks === undefined
      ? null
      : createElement(
          'div',
          { className: 'e2e-tasks', 'data-place': place },
          Array.from({ length: state.tasks }, (_, i) =>
            createElement(
              'button',
              { key: i, type: 'button', style: { flex: 'none', minHeight: 56, width: '100%' } },
              `Task ${i + 1}: the sales report`,
            ),
          ),
        )

  const voice = useVoiceChat({
    state,
    needsChat: state.needsChat,
    levels,
    ...(options.tasks ? { renderTasks } : {}),
    ...(state.list
      ? {
          tasks: state.list,
          onStopTask: (id: string) => {
            calls.push(`stop ${id}`)
            return !options.refuseStop
          },
        }
      : {}),
    ...options.options,
    onStart: (choice) => {
      // Recorded with the event under way: `click` only when called inside the person's tap.
      calls.push(`start ${choice.way ?? '-'} ${choice.autopilot} in ${underWay()}`)
      if (!options.manual)
        patch({
          microphone: 'on',
          status: 'listening',
          error: undefined,
          problem: undefined,
          closing: undefined,
          autopilot: choice.autopilot,
        })
    },
    onEnd: () => {
      calls.push('end')
      patch({
        microphone: 'off',
        status: 'idle',
        approval: undefined,
        closing: undefined,
        working: false,
        muted: false,
        autopilot: false,
      })
    },
    onAnswer: (id, decision) => {
      calls.push(`answer ${id} ${decision}`)
      patch({ approval: undefined })
    },
    onAutopilotOff: () => {
      calls.push('autopilot off')
      patch({ autopilot: false })
    },
    onDismiss: () => calls.push('dismiss'),
    onSendOverheard: (id) => {
      calls.push(`send ${id}`)
      patch({ overheard: undefined })
    },
    ...(options.mute
      ? {
          onMute: () => {
            calls.push('mute')
            setState((s) => ({ ...s, muted: !s.muted }))
          },
        }
      : {}),
  })

  // Only its button: nothing here hears the person (`voice-turns.spec.ts` has the mode).
  const turns = useVoiceTurns({ create: undefined })

  const header: ReactNode =
    options.header === 'own'
      ? createElement('div', { className: 'own-header' }, 'My header')
      : false
  return createElement(AgentChat, {
    controller: agent,
    history: true,
    title: 'Agent App',
    ...(options.voice === false ? {} : { voice }),
    ...(options.turns ? { voiceTurns: turns } : {}),
    ...(options.header ? { slots: { header } } : {}),
    ...(options.lang ? { labels: LABELS[options.lang] } : {}),
    ...options.chat,
    composer: {
      // The browser's own recognizer is never used: no audio leaves the test.
      speech: options.dictation ? { createRecognizer: recognizer } : false,
      ...(options.chat?.composer || {}),
    },
  })
}

const api: VoicePageApi = {
  mount: (options) => {
    root?.unmount()
    calls = []
    document.documentElement.dir = options.dir ?? 'ltr'
    document.documentElement.lang = options.lang ?? 'en'
    const node = mountPoint('page')
    node.style.height = '100dvh'
    document.body.style.margin = '0'
    document.querySelector('main')?.remove()
    root = createRoot(node)
    root.render(createElement(Page, { options }))
  },
  set: (patch) => dispatch(patch),
  calls: () => [...calls],
  level: (level) => listener?.(level),
  hold: () => {
    held = new Promise((done) => (release = done))
  },
  release: () => release(),
}

declare global {
  interface Window {
    voice: VoicePageApi
  }
}
window.voice = api
