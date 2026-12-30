import { jsonSchema, tool, type ToolSet } from 'ai'
import { markMainRunOnly, markReadOnly, withPreflight } from '../tools/approval.js'
import type { ToolRunContext } from '../tools/wrap.js'
import {
  SCHEDULE_CANCEL_DESCRIPTION,
  SCHEDULE_CANCEL_SCHEMA,
  SCHEDULE_CANCEL_TOOL,
  SCHEDULE_LIST_DESCRIPTION,
  SCHEDULE_LIST_SCHEMA,
  SCHEDULE_LIST_TOOL,
  SCHEDULE_SET_DESCRIPTION,
  SCHEDULE_SET_SCHEMA,
  SCHEDULE_SET_TOOL,
} from './schedules-shared.js'
import type { Schedules } from './schedules.js'

/**
 * What `config.schedules` switches on: the three tools, over the host's schedules. Every rule is
 * theirs (`schedules.ts`); this hands them the turn the call is made in.
 */
export const createScheduleTools = (schedules: Schedules | undefined): ToolSet | undefined => {
  if (!schedules) return undefined
  const make = (name: string, description: string, schema: object) =>
    // Only the run the person talks to: no helper, node or page gets them.
    markMainRunOnly(
      withPreflight(
        tool({
          description,
          inputSchema: jsonSchema(schema as Parameters<typeof jsonSchema>[0]),
          execute: (input: unknown, options) =>
            schedules.call(
              name,
              input,
              (options as { agentRun?: ToolRunContext }).agentRun?.turn ?? { chat: '' },
            ),
        }),
        (input, turn) => schedules.prepare(name, input, turn),
      ),
    )
  return {
    [SCHEDULE_SET_TOOL]: make(SCHEDULE_SET_TOOL, SCHEDULE_SET_DESCRIPTION, SCHEDULE_SET_SCHEMA),
    [SCHEDULE_LIST_TOOL]: markReadOnly(
      make(SCHEDULE_LIST_TOOL, SCHEDULE_LIST_DESCRIPTION, SCHEDULE_LIST_SCHEMA),
    ),
    [SCHEDULE_CANCEL_TOOL]: make(
      SCHEDULE_CANCEL_TOOL,
      SCHEDULE_CANCEL_DESCRIPTION,
      SCHEDULE_CANCEL_SCHEMA,
    ),
  }
}
