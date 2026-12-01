import { createElement, useMemo } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { AgentEvent } from '@dudko.dev/agent-web'
import type { PageContextOptions } from '@dudko.dev/agent-web-ui'
import { AgentChat, useAgent } from '../../dist/index.js'
import styles from '../../dist/styles.css'
import {
  scriptedModel,
  stageOf,
  type CallInfo,
  type Reply,
} from '../../../agent-web/tests/helpers/scripted-model.ts'

/**
 * A TEST-ONLY page for the page context: a page with its own form (a text field, a password
 * field, a card number field), a paragraph to select and a heading, and `<AgentChat>` over the
 * REAL `useAgent` and core, the model scripted in the page (no network). The test mounts it with
 * the page-context options it wants and reads what the model was SHOWN (the planner's user
 * prompts) and the core's `page.context` events.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface PageContextPageApi {
  /** A new chat over a new agent with these options on `<AgentChat pageContext>`. */
  mount: (options: PageContextOptions | null, showPageContext?: boolean) => void
  /** The planner's user prompts, in order. */
  prompts: () => string[]
  /** The keys of every `page.context` event. */
  events: () => string[][]
  /** How often the page asked the browser for the location. */
  geoAsks: () => number
  /** Whether the agent is ready. */
  ready: () => boolean
}

const style = document.createElement('style')
style.textContent = styles
document.head.appendChild(style)

// The page's own content: what a person looks at beside the chat.
document.title = 'Checkout - Test Shop'
const content = document.createElement('section')
content.innerHTML = `
  <h1>Checkout</h1>
  <p id="pick">The quick brown fox jumps over the lazy dog.</p>
  <label>Card holder <input id="holder" type="text" autocomplete="name"></label>
  <label>Password <input id="secret" type="password"></label>
  <label>Card number <input id="card" type="text" autocomplete="cc-number"></label>
`
document.body.prepend(content)

let geoAsks = 0
const geo = navigator.geolocation
if (geo) {
  const real = geo.getCurrentPosition.bind(geo)
  geo.getCurrentPosition = (ok, fail, opts) => {
    geoAsks++
    real(ok, fail, opts)
  }
}

const route = (info: CallInfo): Reply => {
  switch (stageOf(info)) {
    case 'planner':
      prompts.push(info.user)
      return { text: JSON.stringify({ thought: 'reply', steps: [] }) }
    default:
      return { text: 'the answer' }
  }
}

let root: Root | undefined
let prompts: string[] = []
let events: string[][] = []
let ready = false

const Page = ({ options, show }: { options: PageContextOptions | undefined; show: boolean }) => {
  const config = useMemo(() => ({ model: scriptedModel(route).model }), [])
  const agent = useAgent(config, {
    onEvent: (e: AgentEvent) => {
      if (e.type === 'page.context') events.push(e.keys)
    },
  })
  ready = agent.isReady
  return createElement(AgentChat, {
    controller: agent,
    speech: false,
    showPageContext: show,
    ...(options ? { pageContext: options } : {}),
  } as never)
}

const api: PageContextPageApi = {
  mount: (options, show = true) => {
    root?.unmount()
    prompts = []
    events = []
    ready = false
    document.getElementById('chat')?.remove()
    const host = document.createElement('div')
    host.id = 'chat'
    host.className = 'awr-theme'
    host.style.height = '520px'
    host.style.maxWidth = '640px'
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(createElement(Page, { options: options ?? undefined, show }))
  },
  prompts: () => prompts,
  events: () => events,
  geoAsks: () => geoAsks,
  ready: () => ready,
}

;(window as unknown as { pageContextPage: PageContextPageApi }).pageContextPage = api
document.getElementById('status')!.textContent = 'ready'
