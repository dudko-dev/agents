import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** What is in the message box of one chat. */
export interface ChatDraft<A> {
  text: string
  items: A[]
}

const empty = <A>(d: ChatDraft<A>): boolean => !d.text && d.items.length === 0

/**
 * What is typed and attached, kept by chat while several are answered (`backgroundRuns`): another
 * chat shows its own box, and coming back finds it. A chat with no message yet is in no list, so
 * what is typed there is the new chat's: the next one gets it. In memory only.
 * @internal
 */
export const useChatDrafts = <A>({
  chat,
  started,
  read,
  write,
  onSwitch,
  onHeld,
  chats,
}: {
  /** The chat shown; `undefined`: one box for all (the option is off), or one is being opened. */
  chat: string | undefined
  /** Whether it has a message. */
  started: boolean
  read: () => ChatDraft<A>
  write: (draft: ChatDraft<A>) => void
  /** Another chat is shown: what belonged to the one `left` goes. */
  onSwitch: (left: string) => void
  /** Whether anything is kept for a chat that is not shown, told as it changes. */
  onHeld?: ((held: boolean) => void) | undefined
  /** The chats there are; `undefined`: not known. */
  chats?: readonly string[] | undefined
}) => {
  const [kept] = useState(() => ({
    stash: new Map<string, ChatDraft<A>>(),
    /** The key each chat's draft is stored under. */
    keys: new Map<string, string>(),
    /** The chats that were in `chats` at some time: one that is not now was deleted. */
    listed: new Set<string>(),
  }))
  const shown = useRef<{ chat: string; key: string } | undefined>(undefined)
  const heldRef = useRef(false)
  const onHeldRef = useRef(onHeld)
  onHeldRef.current = onHeld
  const tell = (held = kept.stash.size > 0): void => {
    if (held === heldRef.current) return
    heldRef.current = held
    onHeldRef.current?.(held)
  }
  // Gone with the box: nothing is kept any more.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => tell(false), [])
  // Before the paint: the box of one chat is never seen over another.
  useLayoutEffect(() => {
    if (chat === undefined) return
    const key = started ? chat : ''
    const was = shown.current
    shown.current = { chat, key }
    kept.keys.set(chat, key)
    if (!was || was.chat === chat) return
    const left = read()
    if (empty(left)) kept.stash.delete(was.key)
    else kept.stash.set(was.key, left)
    write(kept.stash.get(key) ?? { text: '', items: [] })
    kept.stash.delete(key)
    onSwitch(was.chat)
    tell()
  })
  // A deleted chat's draft goes (after the switch above, which may be what just put it by).
  useLayoutEffect(() => {
    if (!chats) return
    const now = new Set(chats)
    for (const id of chats) kept.listed.add(id)
    let gone = false
    for (const id of kept.stash.keys()) {
      if (kept.listed.has(id) && !now.has(id)) gone = kept.stash.delete(id) || gone
    }
    if (gone) tell()
  })

  const isShown = (of: string): boolean => {
    const at = shown.current
    return !at || at.chat === of || at.key === kept.keys.get(of)
  }
  const draftOf = (of: string): ChatDraft<A> =>
    isShown(of) ? read() : (kept.stash.get(kept.keys.get(of) ?? of) ?? { text: '', items: [] })

  return {
    /** The chat the box is for now (`undefined`: one box for all). */
    chat: (): string | undefined => shown.current?.chat,
    /** What `of`'s box holds, shown or not. */
    of: draftOf,
    /** Change `of`'s box, shown or not: for what arrives after another chat was opened. */
    change(of: string, edit: (draft: ChatDraft<A>) => ChatDraft<A>): void {
      if (isShown(of)) return write(edit(read()))
      const next = edit(draftOf(of))
      const key = kept.keys.get(of) ?? of
      if (empty(next)) kept.stash.delete(key)
      else kept.stash.set(key, next)
      tell()
    },
  }
}
