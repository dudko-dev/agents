// Worker-thread entry of a subagent (createSubagentTool, isolation 'worker').
// Bundled to dist/subagent-worker.js; run from source as
// src/subagent-worker.ts (the worker inherits --experimental-strip-types).
//
// Protocol: see ParentToWorkerMessage / WorkerToParentMessage in subagent.ts.
import { dynamicTool, jsonSchema, type ToolSet } from 'ai'
import { randomUUID } from 'node:crypto'
import { isMainThread, parentPort, type MessagePort } from 'node:worker_threads'
import { createAgent, type IAgent } from './agent.ts'
import { markReadOnly } from './approval.ts'
import { runContext } from './context.ts'
import type { IModelCall, ISharedLimits } from './shared-limits.ts'
import { toCloneable, type ParentToWorkerMessage, type WorkerToParentMessage } from './subagent.ts'
import { errorMessage } from './utils.ts'
import { createWaitClock, followClock } from './wait-clock.ts'

export const serveSubagentWorker = (port: MessagePort): void => {
  const ac = new AbortController()
  const pending = new Map<string, (r: { ok: boolean; output: unknown }) => void>()
  // The calling run's sharedLimits, asked over the port: a model call of this child waits for
  // the parent's answer ('model-call-result') and tells it when it ended ('model-call-end').
  const modelCalls = new Map<string, (r: { ok: boolean; error?: string }) => void>()
  const modelCallIds = new WeakMap<IModelCall, string>()
  const proxiedLimits: ISharedLimits = {
    beforeModelCall: (call) =>
      new Promise<void>((resolve, reject) => {
        const callId = randomUUID()
        modelCallIds.set(call, callId)
        modelCalls.set(callId, (r) => {
          modelCalls.delete(callId)
          if (r.ok) {
            resolve()
          } else {
            reject(new Error(r.error ?? 'refused'))
          }
        })
        post({ type: 'model-call', callId, call: toCloneable(call) })
      }),
    afterModelCall: (call, usage, outcome) => {
      const callId = modelCallIds.get(call)
      if (callId) {
        post({ type: 'model-call-end', callId, usage: toCloneable(usage), ok: outcome.ok })
      }
    },
  }
  // The calling run's clock as this thread sees it: stopped while that run waits for a person
  // ('tool-wait'). A proxied call runs over there, so while one is in flight the clock of the
  // child run that made it follows this one (wait-clock.ts): the step waiting for the host
  // tool's result does not run out of time while a person is asked.
  const caller = createWaitClock()
  let callerResume: (() => void) | undefined
  let started = false
  const post = (msg: WorkerToParentMessage): void => {
    try {
      port.postMessage(msg)
    } catch {
      port.postMessage(toCloneable(msg))
    }
  }

  const run = async (msg: Extract<ParentToWorkerMessage, { type: 'run' }>): Promise<void> => {
    // Proxied host tools: the child sees the schema, the call runs on the
    // parent thread and the result comes back as a tool-result message.
    const tools: ToolSet = {}
    for (const p of msg.proxied) {
      tools[p.name] = markReadOnly(
        dynamicTool({
          description: p.description,
          inputSchema: jsonSchema(p.inputSchema as Parameters<typeof jsonSchema>[0]),
          execute: (input, options) =>
            new Promise<unknown>((resolve, reject) => {
              const callId = randomUUID()
              const signal = options?.abortSignal
              let unfollow: (() => void) | undefined
              const onAbort = (): void => {
                pending.delete(callId)
                unfollow?.()
                reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
              }
              if (signal?.aborted) {
                onAbort()
                return
              }
              signal?.addEventListener('abort', onAbort, { once: true })
              const clock = runContext.getStore()?.state?.clock
              unfollow = clock ? followClock(clock, caller) : undefined
              pending.set(callId, (r) => {
                pending.delete(callId)
                unfollow?.()
                signal?.removeEventListener('abort', onAbort)
                if (r.ok) {
                  resolve(r.output)
                } else {
                  reject(
                    new Error(typeof r.output === 'string' ? r.output : JSON.stringify(r.output)),
                  )
                }
              })
              post({ type: 'tool-call', callId, name: p.name, input: toCloneable(input) })
            }),
        }),
        p.readOnly === true,
      )
    }
    let agent: IAgent | undefined
    try {
      agent = await createAgent(
        {
          ...msg.config,
          ...(msg.proxied.length ? { tools } : {}),
          ...(msg.sharedLimits ? { sharedLimits: proxiedLimits } : {}),
        },
        (event) => post({ type: 'event', event: toCloneable(event) }),
      )
      const child = agent
      const ask = () => child.run({ input: msg.task, signal: ac.signal })
      // The run context does not cross threads: the calling run is named again, so the child
      // writes its files where the caller will find them.
      const r = await (msg.caller
        ? runContext.run(
            { ...msg.caller, startedAt: Date.now(), sandboxOwner: { ended: false } },
            ask,
          )
        : ask())
      post({ type: 'done', text: r.text, usage: toCloneable(r.usage), iterations: r.iterations })
    } catch (err) {
      post({ type: 'error', error: errorMessage(err) })
    } finally {
      await agent?.close({ timeoutMs: 2_000 }).catch(() => {})
    }
  }

  port.on('message', (msg: ParentToWorkerMessage) => {
    switch (msg.type) {
      case 'run':
        if (!started) {
          started = true
          void run(msg)
        }
        break
      case 'abort':
        ac.abort()
        break
      case 'tool-result':
        pending.get(msg.callId)?.({ ok: msg.ok, output: msg.output })
        break
      case 'model-call-result':
        modelCalls.get(msg.callId)?.({
          ok: msg.ok,
          ...(msg.error !== undefined ? { error: msg.error } : {}),
        })
        break
      case 'tool-wait':
        if (msg.waiting) {
          callerResume ??= caller.pause()
        } else {
          callerResume?.()
          callerResume = undefined
        }
        break
    }
  })
}

if (!isMainThread && parentPort) {
  serveSubagentWorker(parentPort)
}
