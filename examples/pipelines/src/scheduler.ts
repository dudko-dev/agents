// What the triggers object's ALARM does (durable.ts `TriggersDO.alarm`): fire the schedules that
// are due, then set the alarm to the next slot. Pure but for the ports: the unit tests drive it.
//
// - A slot fires once: `due` moves the schedule on in the same transaction that hands the slot
//   out, and the run's id is a function of the trigger and the slot (`scheduledRunId`) - an alarm
//   retried after a crash starts the same run, never a second one.
// - Overlapping runs are SKIPPED, never stacked: while the run a schedule started last is not over,
//   its next slot is recorded `skipped` and nothing starts.
// - A run starts exactly as an API-started one (start.ts), with `origin: { kind: 'schedule' }` and
//   no token of any kind; a refusal (an unresolved name, a removed version) is recorded on the
//   trigger, not retried.
import { errorMessage, type ILogger } from 'swarm-shared'
import { scheduledRunId } from './hooks.ts'
import type { IStartRequest, StartResult } from './start.ts'
import type { IDue, IFire } from './triggers.ts'

export interface ISchedulerPorts {
  due: (now: number) => Promise<IDue[]>
  recordFire: (name: string, fire: IFire) => Promise<void>
  // Whether a run is still going (not done, failed or cancelled); unknown: false.
  runActive: (runId: string) => Promise<boolean>
  start: (req: IStartRequest) => Promise<StartResult>
  log: ILogger
}

export const fireDue = async (p: ISchedulerPorts, now: number): Promise<IFire[]> => {
  const fired: IFire[] = []
  for (const { trigger, slot } of await p.due(now)) {
    let fire: IFire
    try {
      if (trigger.lastRunId && (await p.runActive(trigger.lastRunId))) {
        fire = {
          at: now,
          slot,
          outcome: 'skipped',
          message: `the run it started before (${trigger.lastRunId.slice(0, 8)}) is still going`,
        }
      } else {
        const runId = await scheduledRunId(trigger.name, slot)
        const r = await p.start({
          pipeline: trigger.pipeline,
          version: trigger.version,
          input: trigger.input ?? '',
          origin: { kind: 'schedule', trigger: trigger.name },
          runId,
        })
        fire = r.ok
          ? { at: now, slot, outcome: 'started', runId }
          : {
              at: now,
              slot,
              outcome: r.status === 503 ? 'failed' : 'refused',
              ...(r.status === 503 ? { runId } : {}),
              message: r.message,
            }
      }
    } catch (err) {
      p.log.error('schedule fire failed', { trigger: trigger.name, error: errorMessage(err) })
      fire = { at: now, slot, outcome: 'failed', message: 'the run could not be started' }
    }
    await p.recordFire(trigger.name, fire)
    p.log.info('schedule fired', { trigger: trigger.name, outcome: fire.outcome })
    fired.push(fire)
  }
  return fired
}
