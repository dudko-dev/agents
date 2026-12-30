// Each chat's box (`backgroundRuns`): kept while another is shown, and let go with its chat. The
// hook is the source's own (internal: the composer's), rendered with no DOM.
import { renderHook } from './helpers/render-hook.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { useChatDrafts, type ChatDraft } from '../src/hooks/use-chat-drafts.ts'

interface Props {
  chat: string
  chats: string[] | undefined
}

test('what is typed in a chat that is deleted is let go, before or after its box is left', async () => {
  for (const order of ['left then deleted', 'deleted then left'] as const) {
    let box: ChatDraft<never> = { text: '', items: [] }
    const held: boolean[] = []
    const hook = renderHook(
      (p: Props) =>
        useChatDrafts<never>({
          chat: p.chat,
          started: true,
          read: () => box,
          write: (draft) => (box = draft),
          onSwitch: () => {},
          onHeld: (h) => held.push(h),
          chats: p.chats,
        }),
      { chat: 'a', chats: ['a', 'b'] } as Props,
    )
    await hook.flush()
    box = { text: 'half a sentence', items: [] }
    if (order === 'left then deleted') {
      await hook.commit({ chat: 'b', chats: ['a', 'b'] })
      await hook.flush()
      assert.deepEqual(held, [true], order)
      await hook.commit({ chat: 'b', chats: ['b'] })
    } else {
      // The list is without it before the screen has moved on.
      await hook.commit({ chat: 'a', chats: ['b'] })
      await hook.commit({ chat: 'b', chats: ['b'] })
    }
    await hook.flush()
    assert.equal(held.at(-1), false, order)
    assert.equal(box.text, '', 'the box of b is its own')
    await hook.unmount()
  }
})

test('a chat that was never listed keeps its box: with no history nothing is deleted', async () => {
  let box: ChatDraft<never> = { text: '', items: [] }
  const hook = renderHook(
    (p: Props) =>
      useChatDrafts<never>({
        chat: p.chat,
        started: true,
        read: () => box,
        write: (draft) => (box = draft),
        onSwitch: () => {},
        chats: p.chats,
      }),
    { chat: 'a', chats: [] } as Props,
  )
  await hook.flush()
  box = { text: 'mine', items: [] }
  await hook.commit({ chat: 'b', chats: [] })
  await hook.commit({ chat: 'a', chats: undefined })
  await hook.flush()
  assert.equal(box.text, 'mine')
  await hook.unmount()
})
