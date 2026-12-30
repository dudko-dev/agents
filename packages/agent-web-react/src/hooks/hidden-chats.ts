import type { ChatView } from '@dudko.dev/agent-web-ui'
import type { HiddenChatFollower } from '@dudko.dev/agent-web-ui/controller'

/**
 * Between the controller, followed from the effect that makes it, and those who save chats,
 * which come later (a history's effect, or a history opened again): each is told at once of the
 * chats being answered unseen, and of those that ended while nobody followed.
 * @internal
 */
export const createHiddenRelay = () => {
  const followers = new Set<HiddenChatFollower>()
  /** The chats answered unseen, each as it was last told. */
  const going = new Map<string, ChatView>()
  /** Over with nobody to tell. */
  const ended = new Map<string, ChatView>()
  const tell = (call: () => void): void => {
    try {
      call()
    } catch (error) {
      console.warn('[agent-web-react] a follower of the hidden chats threw:', error)
    }
  }

  return {
    /** What follows the controller. */
    source: {
      update(view: ChatView): void {
        going.set(view.sessionId, view)
        ended.delete(view.sessionId)
        for (const follower of followers) tell(() => follower.update(view))
      },
      release(sessionId: string): void {
        const view = going.get(sessionId)
        going.delete(sessionId)
        // (One still running is shown again: the screen has it from now on.)
        if (followers.size === 0 && view && !view.isRunning) ended.set(sessionId, view)
        for (const follower of followers) tell(() => follower.release(sessionId))
      },
    } satisfies HiddenChatFollower,
    follow(follower: HiddenChatFollower): () => void {
      followers.add(follower)
      for (const view of ended.values()) {
        tell(() => follower.update(view))
        tell(() => follower.release(view.sessionId))
      }
      ended.clear()
      for (const view of going.values()) tell(() => follower.update(view))
      return () => {
        followers.delete(follower)
      }
    },
    /** The chat was deleted: nothing of it is told from here on. */
    forget(sessionId: string): void {
      going.delete(sessionId)
      ended.delete(sessionId)
    },
    /** The controller is gone, and its runs with it. */
    clear(): void {
      going.clear()
    },
  }
}
