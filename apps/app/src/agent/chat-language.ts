// The chat's own language as the assistant's setting `chat_language` reads and changes it: a
// change the person allowed is made to the chat whose run asked for it, not to the one in view.
import type { AgentController } from '@dudko.dev/agent-web-ui/controller'
import type { AgentEvent } from '@dudko.dev/agent-web'

export const CHAT_LANGUAGE_SETTING = 'chat_language'

type Chats = Pick<AgentController, 'getSnapshot' | 'setChatLanguage' | 'getChatLanguage'>

export interface ChatLanguage {
  /** The controller that holds the chats. */
  follow: (chats: Chats | undefined) => void
  /** Every event of a run, with the run's chat (`onRunEvent`). */
  observe: (event: AgentEvent, run: { sessionId?: string }) => void
  /** The language of the chat a change is for; `'app'`: none of its own. */
  read: () => string
  write: (language: string) => void
}

export const createChatLanguage = (): ChatLanguage => {
  let chats: Chats | undefined
  /** The chats of the changes asked for and not yet answered, by the request. */
  const asked = new Map<string, string>()
  /** The chat of the change just allowed. */
  let allowed: string | undefined
  /** The one chat a run goes in; else the one in view. */
  const asking = (): string | undefined => {
    const snapshot = chats?.getSnapshot()
    if (!snapshot) return undefined
    const going = [
      ...(snapshot.isRunning ? [snapshot.sessionId] : []),
      ...Object.entries(snapshot.chats)
        .filter(([, activity]) => activity === 'working' || activity === 'waiting')
        .map(([id]) => id),
    ]
    return going.length === 1 ? going[0] : snapshot.sessionId
  }
  return {
    follow: (next) => {
      chats = next
    },
    observe: (event, { sessionId }) => {
      if (event.type === 'tool.approval-requested') {
        if (event.change?.id === CHAT_LANGUAGE_SETTING && sessionId) asked.set(event.id, sessionId)
      } else if (event.type === 'tool.approval-resolved') {
        const session = asked.get(event.id)
        asked.delete(event.id)
        if (session && event.approved) allowed = session
      } else if (event.type === 'step.tool-result') allowed = undefined
    },
    read: () => chats?.getChatLanguage(allowed ?? asking()) ?? 'app',
    write: (language) => {
      // Not asked for by a run: the person's own "Undo", under an answer in view.
      const session = allowed ?? chats?.getSnapshot().sessionId
      allowed = undefined
      chats?.setChatLanguage(language, session)
    },
  }
}
