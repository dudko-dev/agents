import { createElement, useMemo } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { AgentEvent, Skill, SkillStore } from '@dudko.dev/agent-web'
import { AgentComposer, useAgent, type UseAgentReturn } from '../../dist/index.js'
import styles from '../../dist/styles.css'
import {
  scriptedModel,
  stageOf,
  type CallInfo,
  type Reply,
} from '../../../agent-web/tests/helpers/scripted-model.ts'

/**
 * A TEST-ONLY page: `<AgentComposer>` over the REAL `useAgent` and the real core, whose start the
 * test holds. The agent's notebook store (`learning.store`) is read while the agent is built, so a
 * store whose `list()` waits on a promise of the page's keeps the agent `initializing` until the
 * test calls `release()` (the build goes on) or `fail()` (the build fails: `status === 'error'`).
 * The model is scripted in the page; no network.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface ReadyRun {
  goal: string
}

export interface ReadyPageApi {
  /** A new composer over a new agent, its start held. */
  show: () => void
  /** Let the agent's start finish. */
  release: () => void
  /** Make the agent's start fail. */
  fail: () => void
  /** What the composer gave `run`, in order. */
  runs: () => ReadyRun[]
  /** How many runs the core really started (`run.start` events). */
  started: () => number
  /** The agent's status as the composer sees it. */
  status: () => string
}

const style = document.createElement('style')
style.textContent = styles
document.head.appendChild(style)

const route = (info: CallInfo): Reply => {
  switch (stageOf(info)) {
    case 'planner':
      return { text: JSON.stringify({ thought: 'plan', steps: [{ description: 'Answer' }] }) }
    case 'executor':
      return { text: 'done' }
    default:
      return { text: 'the answer' }
  }
}

let root: Root | undefined
let runs: ReadyRun[] = []
let started = 0
let status = 'idle'
let release: () => void = () => undefined
let fail: () => void = () => undefined

const heldStore = (): SkillStore => {
  const held = new Promise<Skill[]>((resolve, reject) => {
    release = () => resolve([])
    fail = () => reject(new Error('the test made the start fail'))
  })
  return { list: () => held, save: () => undefined, remove: () => false }
}

const Page = ({ store }: { store: SkillStore }) => {
  const config = useMemo(
    () => ({ model: scriptedModel(route).model, learning: { store } }),
    [store],
  )
  const agent = useAgent(config, {
    onEvent: (e: AgentEvent) => {
      if (e.type === 'run.start') started++
    },
  })
  status = agent.status
  const controller: UseAgentReturn = {
    ...agent,
    run: (goal, options) => {
      runs.push({ goal })
      return agent.run(goal, options)
    },
  }
  return createElement(AgentComposer, { controller, speech: false })
}

const api: ReadyPageApi = {
  show: () => {
    root?.unmount()
    runs = []
    started = 0
    document.getElementById('composer')?.remove()
    const host = document.createElement('div')
    host.id = 'composer'
    host.className = 'awr-theme'
    host.style.maxWidth = '640px'
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(createElement(Page, { store: heldStore() }))
  },
  release: () => release(),
  fail: () => fail(),
  runs: () => runs,
  started: () => started,
  status: () => status,
}

;(window as unknown as { readyPage: ReadyPageApi }).readyPage = api
document.getElementById('status')!.textContent = 'ready'
