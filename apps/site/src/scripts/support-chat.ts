// The support chat itself, loaded by SupportChat.astro on the first open only (a chunk of its own:
// the element, React inside it - never the core: with `backend` the element loads nothing of the
// in-browser agent, and e2e/support-chat.spec.ts fails if the chunk carries it). Cloudflare
// Turnstile's script is added here too, then.
//
// The page talks to the support Worker (examples/support-cloudflare) the way its own demo page
// does (public/index.html there): `backend` + `backend-credentials="include"` (an anonymous
// visitor cookie of the Worker's host, same site), `text-only`, and a Turnstile token sent with
// the request that opens a session - before the first message. A session already open needs no
// check. The session's id is kept in localStorage (`session-persist="browser"`): the visitor is the
// Worker's cookie, the same in every tab, so every tab of the site shows the one conversation, and
// "New chat" in the panel's header (a new session with the next message - Turnstile again) is
// followed by the other tabs too.
//
// The bot can open a page of the site (its open_site_page tool): a live, successful result whose
// URL passes `pageToOpen` (this origin, a page of `data-site-paths`) takes this tab there - once per
// call, in the same tab (a popup without the visitor's gesture would be blocked), the panel kept
// open across the navigation (sessionStorage); the conversation goes on there (the same session).
import type { AgentChatElement } from '@dudko.dev/agent-web-element/element'
import '@dudko.dev/agent-web-element'
import { createPageOpener, OPEN_PANEL_KEY } from './open-page'

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

interface Turnstile {
  render: (
    el: HTMLElement,
    options: {
      sitekey: string
      theme?: 'dark' | 'light' | 'auto'
      size?: 'normal' | 'compact' | 'flexible'
      appearance?: 'always' | 'execute' | 'interaction-only'
      callback: (token: string) => void
      'expired-callback': () => void
      'error-callback': () => void
      'before-interactive-callback'?: () => void
      'after-interactive-callback'?: () => void
    },
  ) => string
  reset: (widget: string) => void
}
declare global {
  interface Window {
    turnstile?: Turnstile
  }
}

/** Turnstile's script, once; resolves with `window.turnstile`. */
let turnstileScript: Promise<Turnstile> | undefined
const loadTurnstile = (): Promise<Turnstile> =>
  (turnstileScript ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = TURNSTILE_SCRIPT
    script.async = true
    script.addEventListener('load', () => {
      // The API is set by the script itself; wait a tick if it is not there yet.
      const ready = () => (window.turnstile ? resolve(window.turnstile) : setTimeout(ready, 50))
      ready()
    })
    script.addEventListener('error', () => {
      turnstileScript = undefined
      reject(new Error('turnstile'))
    })
    document.head.append(script)
  }))

/** The width inside an element's padding. */
const contentWidth = (el: HTMLElement): number => {
  const style = getComputedStyle(el)
  return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
}

export const mountSupportChat = (root: HTMLElement): void => {
  const body = root.querySelector<HTMLElement>('.support__body')!
  const check = root.querySelector<HTMLElement>('.support__check')!
  const note = root.querySelector<HTMLElement>('.support__check-note')!
  const siteKey = root.dataset.sitekey ?? ''
  const newChat = root.querySelector<HTMLButtonElement>('.support__new')!

  const chat = document.createElement('dd-agent-chat') as AgentChatElement
  chat.setAttribute('backend', root.dataset.backend ?? '')
  chat.setAttribute('backend-credentials', 'include')
  chat.setAttribute('session-storage', 'agent-support')
  chat.setAttribute('session-persist', 'browser')
  chat.setAttribute('text-only', '')
  chat.setAttribute('theme', 'dark')
  chat.setAttribute('placeholder', 'Ask about the libraries…')
  chat.setAttribute('link-hosts', root.dataset.linkHosts ?? '')
  // The page the visitor is on - its path and title only (the Worker allows those two keys and
  // keeps a path only when it is one of the site's pages, with the site's own title).
  chat.setAttribute('page-context', 'path title')
  // The panel has its own header (title and ×): the chat's is replaced by nothing.
  const noHeader = document.createElement('span')
  noHeader.slot = 'header'
  noHeader.hidden = true
  chat.append(noHeader)
  chat.emptyState =
    'Ask how to use the libraries, how to support the project, or leave a message for its author.'
  // A public support chat: no developer chrome (usage, timer, agents, activity, "/" commands).
  chat.options = {
    showUsage: false,
    showTotalUsage: false,
    showActivity: false,
    showStatus: false,
    // A public chat has NO thinking setting: no chip, and (below) no level a visitor - or a script
    // on the page - could pick. The Worker takes a `thinking` off a message as well
    // (examples/support-cloudflare's guards); this keeps the page from ever sending one.
    showThinking: false,
  }
  // One level only, 'auto' (= nothing sent): the chip needs two, `/think` exists only with the
  // chip, and `thinking = 'high'` set later is refused - every message goes without a level.
  chat.thinkingLevels = ['auto']
  chat.thinking = 'auto'
  const composer = {
    showTimer: false,
    showAgents: false,
    showApprovalMode: false,
    builtinCommands: false,
    skillCommands: false,
    showCommands: false,
  }

  // Turnstile before a session's first message: the token goes with POST /sessions only, once.
  let session = chat.session
  let resolveToken: (token: string) => void = () => {}
  let token = new Promise<string>((r) => (resolveToken = r))
  let widget: string | undefined
  let turnstile: Turnstile | undefined
  const fresh = () => {
    token = new Promise<string>((r) => (resolveToken = r))
    if (widget !== undefined) turnstile?.reset(widget)
  }
  // Until the check has passed there is no message box: the check is in its place (invisible unless
  // Cloudflare asks the visitor something - interaction-only - so usually a moment's "A quick check
  // first…"). A session already open needs no check.
  // The check stands where the message box will be (below the transcript); the box comes in its
  // place once the check has passed.
  const gate = (open: boolean) => {
    chat.composer = open ? composer : false
    check.hidden = open
  }
  chat.backendHeaders = async (): Promise<Record<string, string>> => {
    if (session) return {}
    const t = await token
    fresh()
    return { 'cf-turnstile-response': t }
  }

  /** Turnstile's widget, rendered once; later checks reset it (a new token). */
  let rendering: Promise<void> | undefined
  const render = (): Promise<void> =>
    (rendering ??= loadTurnstile()
      .then((t) => {
        turnstile = t
        widget = t.render(check, {
          sitekey: siteKey,
          theme: 'dark',
          // 300 px wide normally; the compact one (150 px) where that would not fit (a 320 px phone).
          size: contentWidth(check) < 300 ? 'compact' : 'normal',
          appearance: 'interaction-only',
          callback: (value) => {
            resolveToken(value)
            gate(true)
          },
          // A token that expired before the first message: the check runs again, the chat waits.
          'expired-callback': () => {
            if (session) return
            note.textContent = 'A quick check first…'
            gate(false)
            fresh()
          },
          'error-callback': () => {
            note.textContent = 'The check failed - reload the page to try again.'
            gate(false)
          },
        })
      })
      .catch(() => {
        rendering = undefined
        note.textContent = 'The check could not load - reload the page to try again.'
        gate(false)
      }))
  /** No session: the check in the message box's place until it has passed (as on a first visit). */
  const startCheck = () => {
    note.textContent = 'A quick check first…'
    gate(false)
    if (widget !== undefined) fresh()
    else void render()
  }

  chat.addEventListener('dd-agent-session', (e) => {
    session = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId
    // A session (this tab's first message, or one another tab started): the message box. None (a
    // new chat - here or in another tab): the next message starts a session, after the check.
    if (session) gate(true)
    else startCheck()
  })
  // A new chat: the session forgotten here and in every tab (the element removes the kept id);
  // the conversation stays on the server. With no session there is nothing to forget.
  newChat.addEventListener('click', () => {
    if (session) chat.reset()
  })

  // A page the bot opened: once per call, one navigation at most (the page goes away with it).
  const open = createPageOpener({
    origin: location.origin,
    paths: (root.dataset.sitePaths ?? '').split(' ').filter(Boolean),
    currentPath: () => location.pathname,
    go: (url, leaves) => {
      if (leaves) {
        try {
          sessionStorage.setItem(OPEN_PANEL_KEY, '1')
        } catch {
          // No storage: the page opens with the panel closed; the chat keeps the conversation.
        }
      }
      location.assign(url)
    },
  })
  chat.addEventListener('dd-agent-tool-result', (e) => open((e as CustomEvent).detail))

  body.replaceChildren(chat)
  if (session) gate(true)
  else startCheck()
}
