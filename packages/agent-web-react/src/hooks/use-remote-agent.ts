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
 * `maxEvents`, `reconnect`). A new `baseUrl` or `sessionId` makes a new controller (the stream of
 * the new session is opened); the functions are read when they are called, so a new one each
 * render changes nothing.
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
  // The session the controller was made for. A `sessionId` the controller is already on (the one
  // it started and told through `onSessionId`, handed back by the host) is no new session.
  const made = useRef<AgentController | undefined>(undefined)
  const session = useRef(options.sessionId)
  if (
    options.sessionId !== session.current &&
    (options.sessionId ?? '') !== made.current?.getSnapshot().sessionId
  ) {
    session.current = options.sessionId
  }
  const { controller, snapshot, actions } = useControllerStore(
    () => {
      const o = { ...latest.current, sessionId: session.current }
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
    [options.baseUrl, session.current],
  )
  return { ...snapshot, ...actions, agent: controller?.agent }
}
