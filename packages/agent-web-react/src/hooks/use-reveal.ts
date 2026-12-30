import { useCallback, useEffect, useState, type RefObject } from 'react'
import { findTerms, searchTerms } from '@dudko.dev/agent-web-ui'
import { motionOf } from '../components/flip.js'

/** A message a search found, and the words it was found by. */
export interface RevealedMessage {
  chatId: string
  messageId: string
  words?: string
}

/** How long a found message stays marked (the stylesheet's `.is-found` animation). */
const MARK_MS = 2300
/** A message that does not show up in this long is given up on. */
const WAIT_MS = 5000

/** Where the first of the words is drawn inside a message's text: the message itself otherwise. */
const boxOf = (message: Element, words: string): DOMRect => {
  const terms = searchTerms(words)
  const doc = message.ownerDocument
  if (terms.length && doc.createRange) {
    for (const part of message.querySelectorAll('.awr-msg__bubble, .awr-note')) {
      const walker = doc.createTreeWalker(part, 4 /* NodeFilter.SHOW_TEXT */)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = findTerms((node as Text).data, terms).ranges[0]
        if (!at) continue
        const range = doc.createRange()
        range.setStart(node, at[0])
        range.setEnd(node, at[1])
        const box = range.getBoundingClientRect()
        if (box.height) return box
      }
    }
  }
  return message.getBoundingClientRect()
}

/**
 * Brings a message of the transcript (`scroller`) into view once its chat is the one shown, and
 * marks it for a moment. `release` is told first, so that the transcript stops keeping to its end.
 */
export const useRevealMessage = (
  scroller: RefObject<HTMLElement | null>,
  chatId: string | undefined,
  messages: unknown,
  release: () => void,
): ((target: RevealedMessage) => void) => {
  const [target, setTarget] = useState<RevealedMessage>()

  useEffect(() => {
    const body = scroller.current
    if (!target || !body || chatId !== target.chatId) return
    const message = [...body.querySelectorAll<HTMLElement>('[data-awr-message]')].find(
      (el) => el.getAttribute('data-awr-message') === target.messageId,
    )
    if (!message) return
    setTarget(undefined)
    release()
    const found = boxOf(message, target.words ?? '')
    const view = body.getBoundingClientRect()
    // A third from the top; a message's first lines when the words are near its start.
    const own = message.getBoundingClientRect()
    const room = view.height / 3
    const top = found.top - own.top < room ? own.top - 8 : found.top - room
    const motion = motionOf(body)
    body.scrollTo({
      top: body.scrollTop + top - view.top,
      behavior: motion.move ? 'smooth' : 'auto',
    })
    message.classList.remove('is-found', 'is-still')
    void message.offsetWidth
    message.classList.add('is-found', ...(motion.fade ? [] : ['is-still']))
    // Not cleared with the effect: the mark outlives this render, and goes by itself.
    setTimeout(() => message.classList.remove('is-found', 'is-still'), MARK_MS)
  }, [target, chatId, messages, scroller, release])

  useEffect(() => {
    if (!target) return
    const timer = setTimeout(() => setTarget(undefined), WAIT_MS)
    return () => clearTimeout(timer)
  }, [target])

  return useCallback((next: RevealedMessage) => setTarget(next), [])
}
