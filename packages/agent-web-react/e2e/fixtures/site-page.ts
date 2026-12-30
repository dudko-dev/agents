import { createElement, useMemo } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { loadAgentLabels } from '@dudko.dev/agent-web-ui/locales'
import { AgentChat, useAgent, type AgentLabelsOverride } from '../../dist/index.js'
import styles from '../../dist/styles.css'
import {
  scriptedModel,
  stageOf,
  type CallInfo,
  type Reply,
} from '../../../agent-web/tests/helpers/scripted-model.ts'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page for the card of a site the assistant asks to read: `<AgentChat>` over the REAL
 * `useAgent` and core with `egress.ask`, the model scripted in the page (its one step reads the
 * addresses the test gives, in turn) and `web_fetch`'s transport a function of the page's (no
 * network).
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface SiteMount {
  urls: string[]
  theme?: 'light' | 'dark'
  locale?: string
}

export interface SitePageApi {
  /** A new chat over a new agent. */
  mount: (options: SiteMount) => Promise<void>
  /** The addresses the transport was asked for. */
  fetched: () => string[]
  /** The hosts `onAllowHost` was told. */
  allowed: () => string[]
}

addStyles(styles)
document.body.style.margin = '0'

let root: Root | undefined
let fetched: string[] = []
let allowed: string[] = []

const reading =
  (urls: string[]) =>
  (info: CallInfo): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return {
          text: JSON.stringify({ thought: 'Read.', steps: [{ description: 'Read the prices' }] }),
        }
      case 'executor': {
        const url = urls[info.toolResults]
        return url ? { toolCalls: [{ name: 'web_fetch', args: { url } }] } : { text: 'Read.' }
      }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'All read.' }
    }
  }

const Page = ({ options, labels }: { options: SiteMount; labels?: AgentLabelsOverride }) => {
  const config = useMemo(
    () => ({
      model: scriptedModel(reading(options.urls)).model,
      toolMode: 'native' as const,
      egress: {
        allow: ['docs.example.com'],
        ask: true,
        onAllowHost: (host: string) => void allowed.push(host),
        fetch: (async (input: unknown) => {
          fetched.push(String(input))
          return new Response('a page', { headers: { 'content-type': 'text/plain' } })
        }) as typeof fetch,
      },
    }),
    [options],
  )
  const agent = useAgent(config)
  return createElement(AgentChat, {
    controller: agent,
    ...(options.theme ? { theme: options.theme } : {}),
    ...(labels ? { labels } : {}),
  } as never)
}

const api: SitePageApi = {
  mount: async (options) => {
    const labels = options.locale ? await loadAgentLabels(options.locale) : undefined
    root?.unmount()
    fetched = []
    allowed = []
    // The page's own placeholders would push the chat (the viewport's height) off the screen.
    document.querySelector('main')!.style.display = 'none'
    const host = mountPoint('chat')
    host.style.height = '100vh'
    root = createRoot(host)
    root.render(createElement(Page, { options, labels }))
  },
  fetched: () => fetched,
  allowed: () => allowed,
}

;(window as unknown as { sitePage: SitePageApi }).sitePage = api
document.getElementById('status')!.textContent = 'ready'
