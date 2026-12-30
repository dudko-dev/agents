import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  createChatBinding,
  type ChatBinding,
  type ChatBindingSnapshot,
  type ChatChange,
} from '@dudko.dev/agent-web-ui'
import type { UseChatHistoryReturn } from './use-chat-history.js'

export interface UseChatBindingOptions {
  /**
   * The saved chat the host names (its state, its address): opened when it is saved here, said
   * in words (`notHere`) when it is not - nothing created. Anything that is not a chat id
   * (`isChatId`) is ignored; `undefined` after an id is a new chat.
   */
  chatId?: string
  /** Told which saved chat is shown whenever that changes, and why (`change.cause`). */
  onChatChange?: (chatId: string | undefined, change: ChatChange) => void
}

export interface UseChatBindingReturn {
  /** The chat the host named is not saved on this device: say so (`labels.chatNotHere`). */
  notHere: boolean
  /** The chat the host named is being read: show the transcript as restoring. */
  opening: boolean
  /** The person dismissed the "not on this device" notice. */
  dismiss: () => void
  /**
   * Tell of the person's own move just BEFORE it is made - `('pick', id)`, `('new')`,
   * `('delete', id)` - so the change is reported with that cause. `<AgentChat>`'s list does it;
   * a list of your own calls it.
   */
  intend: ChatBinding['intend']
}

const idle: ChatBindingSnapshot = { notHere: false, opening: false }
const idleSnapshot = () => idle
const noSubscribe = () => () => {}

/**
 * Bind the saved chat shown to the host: `@dudko.dev/agent-web-ui`'s `createChatBinding` over a
 * `useChatHistory()` result - one per mounted history (made in an effect: StrictMode's second
 * mount gets a new one), told every state of it. `<AgentChat chatId onChatChange>` is this hook.
 * The chat never changes the page's address by itself: `onChatChange` is where a host does.
 */
export const useChatBinding = (
  chats: UseChatHistoryReturn | undefined,
  options: UseChatBindingOptions = {},
): UseChatBindingReturn => {
  const chatsRef = useRef(chats)
  chatsRef.current = chats
  const changeRef = useRef(options.onChatChange)
  changeRef.current = options.onChatChange
  const [binding, setBinding] = useState<ChatBinding | undefined>(undefined)
  const on = Boolean(chats)
  useEffect(() => {
    if (!on) return
    const made = createChatBinding({
      open: async (id) => {
        const c = chatsRef.current
        if (!c) return false
        const listed = c.chats.some((x) => x.id === id)
        let missing = false
        const opened = await c.select(id, { onMissing: () => (missing = true) })
        if (missing) return 'missing'
        // A history of the host's own may resolve nothing: what its list said then.
        return typeof opened === 'boolean' ? opened : listed
      },
      newChat: () => chatsRef.current?.newChat(),
      onChange: (id, change) => changeRef.current?.(id, change),
    })
    setBinding(made)
    return () => {
      made.dispose()
      setBinding(undefined)
    }
  }, [on])
  const loading = chats?.loading ?? true
  const currentId = chats?.currentId ?? ''
  const list = chats?.chats
  useEffect(() => {
    if (!binding || !list) return
    binding.update({ loading, currentId, saved: (id) => list.some((x) => x.id === id) })
  }, [binding, loading, currentId, list])
  const { chatId } = options
  useEffect(() => {
    binding?.request(chatId)
  }, [binding, chatId])
  const snapshot = useSyncExternalStore(
    binding?.subscribe ?? noSubscribe,
    binding?.getSnapshot ?? idleSnapshot,
    binding?.getSnapshot ?? idleSnapshot,
  )
  const dismiss = useCallback(() => binding?.dismiss(), [binding])
  const intend = useCallback<ChatBinding['intend']>(
    (cause, id) => binding?.intend(cause, id),
    [binding],
  )
  return { notHere: snapshot.notHere, opening: snapshot.opening, dismiss, intend }
}
