// The background tasks of conversations by voice (Settings → Voice → Conversation). They belong to
// the chat they were started from, not to the conversation: they go on when it ends, when another
// begins and when another chat is opened, so their board is kept here, one per chat controller.
// Clearing or deleting their chat, the end of the controller, whatever ends the answers
// (`state/work.ts`) and another tab that deletes everything or restores a backup stop them.
import type { TaskBoard, TaskBoardLimits } from '@dudko.dev/agent-web'
import type { AgentController } from '@dudko.dev/agent-web-ui/controller'
import { isFrozen, onFreeze } from './other-tabs.ts'
import { isEnding, registerWork, saveWork, until } from './work.ts'

/** At most this many at once; with a model on this device, which answers one at a time, one. */
export const MAX_VOICE_TASKS = 3

const boards = new WeakMap<object, { board: TaskBoard; atOnce: number }>()
const working = new Set<TaskBoard>()
const listeners = new Set<() => void>()

const goesOn = (board: TaskBoard): boolean =>
  board.list().some(({ state }) => state !== 'done' && state !== 'failed' && state !== 'stopped')

/** Closing or reloading the page asks first while a task goes, as nothing takes it up again. */
const ask = (event: BeforeUnloadEvent): void => {
  // A window that was replaced reloads without a question.
  if (isFrozen()) return
  event.preventDefault()
  event.returnValue = true
}

const follow = (board: TaskBoard): void => {
  if (goesOn(board) === working.has(board)) return
  const before = working.size > 0
  if (!working.delete(board)) working.add(board)
  const now = working.size > 0
  if (now === before) return
  if (typeof window !== 'undefined')
    if (now) window.addEventListener('beforeunload', ask)
    else window.removeEventListener('beforeunload', ask)
  for (const listener of [...listeners]) listener()
}

const stopAll = (): void => {
  for (const board of [...working]) board.stopAll()
}

// Nothing more is written once another tab has deleted everything or restored a backup.
onFreeze(stopAll)

// What the tasks run on, or write into, may be going away (a key or a server removed, a server
// switched off, a restore, everything deleted): asked first, as for the answers, then stopped.
registerWork({
  working: () => working.size > 0,
  stop: async () => {
    stopAll()
    await until(() => working.size === 0)
    // What became of each is in its chat now: saved before what needed them over goes on.
    await saveWork()
  },
})

const limitsOf = (tokens: number): TaskBoardLimits | undefined =>
  tokens > 0 ? { maxTotalTokens: tokens } : undefined

/** The budget was changed in Settings: the tasks that go have the new one from now on. */
export const setVoiceTaskBudget = (tokens: number): void => {
  for (const board of working) board.setLimits(limitsOf(tokens))
}

/** A task of any chat goes: the page is not loaded again meanwhile. */
export const voiceTasksGo = (): boolean => working.size > 0
export const watchVoiceTasks = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/**
 * The board of `controller`'s tasks; undefined while its agent is not there. `tokens`: the budget
 * all its tasks share, 0 none. `most`: how many the host lets run at once (its `chatsAtOnce`: 1
 * where a run's tools act on what the person has open); the rest wait their turn. Made anew only
 * for another kind of model, once no task goes.
 */
export const voiceTaskBoard = (
  controller: Pick<AgentController, 'taskHost'>,
  tokens: number,
  most: number = MAX_VOICE_TASKS,
): TaskBoard | undefined => {
  const now = controller.taskHost?.current()
  if (!now || typeof now.core.createTaskBoard !== 'function') return undefined
  const { core } = now
  const local = core.selectToolMode(now.agent.models.executor) === 'prompted'
  const atOnce = local ? 1 : Math.max(1, Math.min(MAX_VOICE_TASKS, most))
  const kept = boards.get(controller)
  if (kept && (kept.atOnce === atOnce || goesOn(kept.board))) {
    kept.board.setLimits(limitsOf(tokens))
    return kept.board
  }
  const board = core.createTaskBoard({
    // Asked at each start: a key, a provider or a model changed meanwhile is the next task's.
    agent: () => {
      // As for a run of a chat: nothing new while what it would run on is being taken away.
      const current = isEnding() || isFrozen() ? undefined : controller.taskHost?.current()
      if (!current) throw new Error('the agent is not ready')
      return current.agent
    },
    maxConcurrent: atOnce,
    limits: limitsOf(tokens),
  })
  board.subscribe(() => follow(board))
  boards.set(controller, { board, atOnce })
  return board
}
