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
 * A TEST-ONLY page for the card of a change to a site with access set up: `<AgentChat>` over the
 * REAL `useAgent` and core with `egress.siteHeaders`, the model scripted in the page (its one step
 * makes the calls the test gives, in turn) and `web_fetch`'s transport a function of the page's
 * (no network).
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

/** The key of the site: it must appear nowhere in the page. */
export const KEY = 'sk_live_9fQ2xLmW7TbR4vNz'

export interface SiteWriteMount {
  calls: { url: string; method?: string; body?: string; contentType?: string }[]
  /** The site set up (default api.example.com). */
  host?: string
  theme?: 'light' | 'dark'
  locale?: string
}

export interface SiteWritePageApi {
  /** A new chat over a new agent. */
  mount: (options: SiteWriteMount) => Promise<void>
  /** The requests the transport got: "METHOD address body". */
  sent: () => string[]
}

addStyles(styles)
document.body.style.margin = '0'

let root: Root | undefined
let sent: string[] = []

const writing =
  (calls: SiteWriteMount['calls']) =>
  (info: CallInfo): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return {
          text: JSON.stringify({ thought: 'Do.', steps: [{ description: 'File the issue' }] }),
        }
      case 'executor': {
        const args = calls[info.toolResults]
        return args ? { toolCalls: [{ name: 'web_fetch', args }] } : { text: 'Done.' }
      }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'All done.' }
    }
  }

const Page = ({ options, labels }: { options: SiteWriteMount; labels?: AgentLabelsOverride }) => {
  const config = useMemo(
    () => ({
      model: scriptedModel(writing(options.calls)).model,
      toolMode: 'native' as const,
      toolApproval: { mode: 'ask-writes' as const },
      egress: {
        allow: ['docs.example.com'],
        siteHeaders: [
          {
            host: options.host ?? 'api.example.com',
            headers: { Authorization: `Bearer ${KEY}`, 'X-Api-Version': '2022-11-28' },
            write: true,
          },
        ],
        fetch: (async (input: unknown, init?: { method?: string; body?: string }) => {
          sent.push([init?.method ?? 'GET', String(input), init?.body ?? ''].join(' ').trim())
          return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })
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

const api: SiteWritePageApi = {
  mount: async (options) => {
    const labels = options.locale ? await loadAgentLabels(options.locale) : undefined
    root?.unmount()
    sent = []
    // The page's own placeholders would push the chat (the viewport's height) off the screen.
    document.querySelector('main')!.style.display = 'none'
    const host = mountPoint('chat')
    host.style.height = '100vh'
    root = createRoot(host)
    root.render(createElement(Page, { options, labels }))
  },
  sent: () => sent,
}

;(window as unknown as { siteWritePage: SiteWritePageApi }).siteWritePage = api
document.getElementById('status')!.textContent = 'ready'
