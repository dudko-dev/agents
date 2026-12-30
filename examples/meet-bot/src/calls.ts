import { randomUUID } from 'node:crypto'
import { startCall, type Call, type CallSeams, type CallSummary, type CallView } from './call.ts'
import type { Config } from './config.ts'
import { meetingOf } from './meet-url.ts'
import type { Caller } from './people.ts'
import type { Sender } from './prompt.ts'

/** Every call of this server, and who may do what with it. A SECURITY BOUNDARY. */

export type Refusal =
  'not-a-meeting' | 'not-for-them' | 'no-such-call' | 'already-there' | 'busy' | 'stopping'

export class Refused extends Error {
  readonly code: Refusal
  constructor(code: Refusal, message: string) {
    super(message)
    this.code = code
  }
}

export interface CallRequest {
  link: string
  /** A receiver says for whom. */
  for?: string
  name?: string
  sender?: Sender
}

export interface Calls {
  start(caller: Caller, request: CallRequest): CallSummary
  /** A person's own; an operator's list has every call, and nothing of what is in it. */
  list(caller: Caller): CallSummary[]
  view(caller: Caller, id: string): CallView | CallSummary
  leave(caller: Caller, id: string): void
  stopTask(caller: Caller, id: string, task: string): boolean
  /** End every call. */
  close(): Promise<void>
}

export interface CallsOptions extends CallSeams {
  config: Config
  log: (line: string) => void
}

const noSuch = (): Refused => new Refused('no-such-call', 'There is no such call.')

export const createCalls = ({ config, log, ...seams }: CallsOptions): Calls => {
  const calls = new Map<string, Call>()
  let closed = false
  const running = (): Call[] => [...calls.values()].filter((call) => !call.ended)

  /** Another person's call and one that never was answer the same. */
  const own = (caller: Caller, id: string): Call => {
    const call = calls.get(id)
    if (!call || caller.kind !== 'person' || call.owner !== caller.id) throw noSuch()
    return call
  }

  return {
    start(caller, request) {
      if (closed) throw new Refused('stopping', 'The server is stopping.')
      let owner: string
      if (caller.kind === 'person') {
        owner = caller.id
        if (request.for !== undefined && request.for !== owner) {
          throw new Refused('not-for-them', 'You can only send links for yourself.')
        }
      } else if (caller.kind === 'receiver') {
        if (request.for === undefined || !caller.for.includes(request.for)) {
          throw new Refused('not-for-them', 'This token cannot send links for them.')
        }
        owner = request.for
      } else throw new Refused('not-for-them', 'An operator sends no links.')
      const meeting = meetingOf(request.link)
      if (!meeting) {
        throw new Refused(
          'not-a-meeting',
          'Not the link of a meeting: https://meet.google.com/abc-defg-hij',
        )
      }
      if (running().some((call) => call.meeting.code === meeting.code)) {
        throw new Refused('already-there', 'The bot is in this meeting already, or on its way.')
      }
      if (running().length >= config.maxCalls) {
        throw new Refused(
          'busy',
          `${config.maxCalls} calls are running, which is as many as this server takes. Try again when one has ended.`,
        )
      }
      const id = randomUUID()
      const call = startCall({
        ...seams,
        id,
        owner,
        meeting,
        name: request.name ?? config.name,
        ownName: request.name === undefined || request.name === config.name,
        ...(request.sender && { sender: request.sender }),
        config,
        log,
      })
      calls.set(id, call)
      void call.done.then(() => {
        const forget = setTimeout(() => calls.delete(id), config.keepEndedMinutes * 60_000)
        forget.unref()
      })
      return call.summary()
    },
    list: (caller) =>
      [...calls.values()]
        .filter((call) =>
          caller.kind === 'operator'
            ? !call.ended
            : caller.kind === 'person' && call.owner === caller.id,
        )
        .map((call) => call.summary()),
    view(caller, id) {
      if (caller.kind !== 'operator') return own(caller, id).view()
      const call = calls.get(id)
      if (!call) throw noSuch()
      return call.summary()
    },
    leave(caller, id) {
      const call = caller.kind === 'operator' ? calls.get(id) : own(caller, id)
      if (!call) throw noSuch()
      call.leave()
    },
    stopTask: (caller, id, task) => own(caller, id).stopTask(task),
    async close() {
      closed = true
      for (const call of running()) call.leave('shutdown')
      await Promise.all([...calls.values()].map((call) => call.done))
    },
  }
}
