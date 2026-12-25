// The list of past chats in the webview: a button in the header opens it - New chat, then the
// workspace's chats (newest first: the first question, how long ago), each opened again or
// deleted. The chats are the host's (`chat-history.ts`): the page holds only their titles.
import type { HostMessage, WebviewMessage } from '../protocol.ts'

type Post = (message: WebviewMessage) => void
type ChatsMessage = Extract<HostMessage, { type: 'chats' }>

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** "5 min ago", "yesterday", a date. */
export const ago = (at: number, now = Date.now()): string => {
  const min = Math.round((now - at) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  if (d === 1) return 'yesterday'
  if (d < 7) return `${d} days ago`
  return new Date(at).toLocaleDateString()
}

export interface ChatsUi {
  button: HTMLButtonElement
  panel: HTMLElement
  receive: (message: ChatsMessage) => void
  /** The chat shown now (marked in the list). */
  setCurrent: (id: string | undefined) => void
}

export const createChatsUi = (post: Post, onNew: () => void): ChatsUi => {
  let items: ChatsMessage['items'] = []
  let open = false
  let current: string | undefined
  const button = el('button', 'setup-gear', '☰')
  button.type = 'button'
  button.id = 'chats-button'
  button.title = 'Chats'
  button.setAttribute('aria-label', 'Chats')
  const panel = el('section', 'setup-panel')
  panel.id = 'chats-panel'
  panel.setAttribute('aria-label', 'Chats')

  const render = () => {
    panel.replaceChildren()
    button.setAttribute('aria-expanded', String(open))
    if (!open) return
    const head = el('div', 'setup-panel__head')
    head.append(el('h2', 'setup-title', 'Chats'))
    const close = el('button', 'setup-close', '×')
    close.type = 'button'
    close.setAttribute('aria-label', 'Close the chats')
    close.addEventListener('click', () => {
      open = false
      render()
    })
    head.append(close)
    const fresh = el('button', 'setup-primary', 'New chat')
    fresh.type = 'button'
    fresh.addEventListener('click', () => {
      open = false
      onNew()
      render()
    })
    panel.append(head, fresh)
    const list = el('ul', 'chats-list')
    for (const c of items) {
      const li = el('li', c.id === current ? 'chats-item is-current' : 'chats-item')
      li.dataset.chat = c.id
      const pick = el('button', 'chats-item__open')
      pick.type = 'button'
      pick.append(
        el('span', 'chats-item__title', c.title),
        el(
          'span',
          'chats-item__when',
          `${ago(c.updatedAt)} · ${c.turns} message${c.turns === 1 ? '' : 's'}`,
        ),
      )
      pick.addEventListener('click', () => {
        open = false
        post({ type: 'open-chat', id: c.id })
        render()
      })
      const del = el('button', 'setup-small', 'Delete')
      del.type = 'button'
      del.setAttribute('aria-label', `Delete "${c.title}"`)
      del.addEventListener('click', () => {
        post({ type: 'delete-chat', id: c.id })
        // The chat on screen is gone with it: what is said next is a new one.
        if (c.id === current) onNew()
      })
      li.append(pick, del)
      list.append(li)
    }
    panel.append(items.length ? list : el('p', 'setup-note', 'No chats yet in this workspace.'))
  }

  button.addEventListener('click', () => {
    open = !open
    if (open) post({ type: 'list-chats' })
    render()
  })
  return {
    button,
    panel,
    receive: (message) => {
      items = message.items
      render()
    },
    setCurrent: (id) => {
      current = id
      render()
    },
  }
}
