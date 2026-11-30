import { createApp, defineComponent, h, shallowRef, watch, type App } from 'vue'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { defineTool, type BrowserAgentConfig } from '@dudko.dev/agent-web'
import { useAgent } from '../../dist/index.js'

/**
 * A TEST-ONLY page: a tiny Vue 3 app written with render functions (`h()`, no SFC compiler) over
 * the REAL `useAgent` of this package's `dist` and the real core, against Gemini (the test scripts
 * its HTTP answers with the React package's `e2e/gemini.ts`). It shows the transcript, the status
 * and the consent requests with Allow / Deny; `window.vuePage` mounts and unmounts it.
 *
 * Not part of any published package, never deployed: `page-server.ts` bundles this file when the
 * browser test starts and serves it on loopback for that test alone.
 */

export interface VuePageApi {
  /** Mount the app (a new agent). */
  mount: () => void
  /** Unmount it: its scope stops, the controller is disposed. */
  unmount: () => void
  /** The notes `save_note` wrote. */
  notes: () => string[]
  /** Every status the page rendered, in order (no repeats). */
  statuses: () => string[]
}

/** The AI SDK's schema shape, by hand (the page bundles no `zod`). */
const anyObject = {
  [Symbol.for('vercel.ai.schema')]: true,
  jsonSchema: { type: 'object', properties: { text: { type: 'string' } } },
  validate: async (value: unknown) => ({ success: true, value }),
}

const notes: string[] = []
const statuses: string[] = []

const config: BrowserAgentConfig = {
  // The real Google provider, made by the page (the core loads a provider by name only through a
  // runtime import a bundle cannot follow); its HTTP answers are scripted by the test.
  model: createGoogleGenerativeAI({ apiKey: 'test-key' })(
    'gemini-test',
  ) as BrowserAgentConfig['model'],
  toolMode: 'native',
  tools: {
    save_note: defineTool({
      description: 'Save a note.',
      inputSchema: anyObject as never,
      execute: async (input: { text?: string }) => {
        notes.push(String(input.text))
        return 'saved'
      },
    }),
  },
  toolApproval: { mode: 'ask-writes' },
}

const Chat = defineComponent({
  setup() {
    const agent = useAgent(config)
    const draft = shallowRef('')
    watch(
      agent.status,
      (s) => {
        if (statuses.at(-1) !== s) statuses.push(s)
      },
      { immediate: true, flush: 'sync' },
    )
    const send = () => {
      const text = draft.value
      draft.value = ''
      void agent.run(text)
    }
    return () =>
      h('main', [
        h('p', { id: 'status' }, agent.status.value),
        h('p', { id: 'error' }, agent.state.value.error ?? ''),
        h(
          'ul',
          { id: 'messages' },
          agent.messages.value.map((m) =>
            h('li', { key: m.id, class: 'msg', 'data-role': m.role }, m.content),
          ),
        ),
        h(
          'section',
          { id: 'approvals' },
          agent.pendingApprovals.value.map((a) =>
            h('div', { key: a.id, class: 'approval', 'data-tool': a.name }, [
              h('span', `Allow ${a.name}?`),
              h('button', { onClick: () => agent.approve(a.id) }, 'Allow'),
              h('button', { onClick: () => agent.deny(a.id, 'no') }, 'Deny'),
            ]),
          ),
        ),
        h('form', { onSubmit: (e: Event) => (e.preventDefault(), send()) }, [
          h('input', {
            'aria-label': 'Message',
            value: draft.value,
            onInput: (e: Event) => (draft.value = (e.target as HTMLInputElement).value),
          }),
          h('button', { type: 'submit', disabled: !agent.isReady.value }, 'Send'),
        ]),
      ])
  },
})

let app: App | undefined
const api: VuePageApi = {
  mount: () => {
    app?.unmount()
    const host =
      document.getElementById('app') ?? document.body.appendChild(document.createElement('div'))
    host.id = 'app'
    app = createApp(Chat)
    app.mount(host)
  },
  unmount: () => {
    app?.unmount()
    app = undefined
  },
  notes: () => [...notes],
  statuses: () => [...statuses],
}
;(window as unknown as { vuePage: VuePageApi }).vuePage = api
document.getElementById('page')!.textContent = 'loaded'
