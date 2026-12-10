import { useRef, useState } from 'react'
import {
  createInitialRemoteSnapshot,
  createRemoteAgentController,
  type AgentController,
  type RemoteAgentOptions,
} from '@dudko.dev/agent-web-ui/controller'
import { useControllerStore, type UseAgentReturn } from './use-agent.js'

export type { RemoteAgentHeaders, RemoteAgentOptions } from '@dudko.dev/agent-web-ui/controller'

/**
 * `useRemoteAgent`'s options: `@dudko.dev/agent-web-ui/controller`'s `RemoteAgentOptions`
 * (`baseUrl`, `sessionId`, `headers`, `credentials`, `fetch`, `onSessionId`, `onEvent`,
 * `maxEvents`, `reconnect`). A new `baseUrl`, or a new `sessionId` the controller is not already
 * on, makes a new controller (the stream of the new session is opened); the session the controller
 * started, handed back, does not - nor a render before the host has handed it back. The functions
 * are read when they are called, so a new one each render changes nothing.
 */
export type UseRemoteAgentOptions = RemoteAgentOptions

/**
 * The chat's agent on a SERVER - the swarm's gateway (`examples/swarm*`): the same return as
 * {@link useAgent} (snapshot and methods), so `<AgentChat controller={…}>` draws it unchanged.
 * Nothing of the agent is in the page: no model, no key, no tool. It is the ui package's
 * `createRemoteAgentController` and React, as `useAgent` is `createAgentController` and React.
 *
 * ```tsx
 * const agent = useRemoteAgent({
 *   baseUrl: 'https://support.example.com/agent',
 *   headers: async () => ({ authorization: `Bearer ${await visitorToken()}` }),
 * })
 * return <AgentChat controller={agent} textOnly showApprovalMode={false} allowRemember={false} />
 * ```
 */
export const useRemoteAgent = (options: UseRemoteAgentOptions): UseAgentReturn => {
  // The latest functions, for a controller made once per base URL and session.
  const latest = useRef(options)
  latest.current = options
  const [initial] = useState(() => createInitialRemoteSnapshot(options))
  // A new controller only when the HOST changes `sessionId` - a new value of the prop - to a
  // session the controller is not on. The prop is the host's last word: between a session the
  // controller started (a first message, after "New chat" too) and the host handing it back, this
  // hook re-renders on the snapshot with the OLD prop (none, after New chat). Compared with the
  // controller, that stale prop read as "leave the session": a chat opened on a kept session got
  // a controller without one (the empty state), then one for the new session once the host caught
  // up (its replay brought the message back seconds later). The id the controller started, handed
  // back, is no new session either. `asked` counts the controllers asked for, so going back to the
  // session the first one was made for is a change too.
  const made = useRef<AgentController | undefined>(undefined)
  const prop = useRef(options.sessionId)
  const session = useRef(options.sessionId)
  const asked = useRef(0)
  if (options.sessionId !== prop.current) {
    prop.current = options.sessionId
    if ((options.sessionId ?? '') !== (made.current?.getSnapshot().sessionId ?? '')) {
      session.current = options.sessionId
      asked.current += 1
    }
  }
  const { controller, snapshot, actions } = useControllerStore(
    () => {
      // The person's thinking level outlives a switch of session (a new controller).
      const kept = made.current?.getSnapshot().thinking
      const o = {
        ...latest.current,
        sessionId: session.current,
        ...(kept ? { thinking: kept } : {}),
      }
      return (made.current = createRemoteAgentController({
        ...o,
        headers:
          typeof o.headers === 'function' || o.headers === undefined
            ? async () => {
                const h = latest.current.headers
                return typeof h === 'function' ? h() : h
              }
            : o.headers,
        fetch: (...args) => (latest.current.fetch ?? globalThis.fetch)(...args),
        onSessionId: (id) => latest.current.onSessionId?.(id),
        onEvent: (event, info) => latest.current.onEvent?.(event, info),
      }))
    },
    initial,
    [options.baseUrl, asked.current],
  )
  return { ...snapshot, ...actions, agent: controller?.agent }
}
