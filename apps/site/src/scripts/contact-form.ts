// The contact form of /contact/ (src/pages/contact.astro). Without this script the page shows the
// plain address and no form; with it: the form, a product preselected by `?product=<slug>`, the
// message's counter, Cloudflare Turnstile (its script loaded by this page only, rendered
// explicitly, action "contact") and the send - to the site's Worker, `POST /api/contact`
// (apps/worker/src/contact.ts), which checks everything again. The outcome is said inline, in a
// live region: busy, sent, or what went wrong with the address to write to instead.

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

interface Turnstile {
  render: (
    el: HTMLElement,
    options: {
      sitekey: string
      action?: string
      theme?: 'dark' | 'light' | 'auto'
      size?: 'normal' | 'compact' | 'flexible'
      appearance?: 'always' | 'execute' | 'interaction-only'
      callback: (token: string) => void
      'expired-callback': () => void
      'error-callback': () => void
    },
  ) => string
  reset: (widget: string) => void
}
// support-chat.ts declares `window.turnstile` with its own options: read it through this view.
const win = window as unknown as { turnstile?: Turnstile }

const loadTurnstile = (): Promise<Turnstile> =>
  new Promise<Turnstile>((resolve, reject) => {
    if (win.turnstile) return resolve(win.turnstile)
    const script = document.createElement('script')
    script.src = TURNSTILE_SCRIPT
    script.async = true
    script.addEventListener('load', () => {
      const ready = () => (win.turnstile ? resolve(win.turnstile) : setTimeout(ready, 50))
      ready()
    })
    script.addEventListener('error', () => reject(new Error('turnstile')))
    document.head.append(script)
  })

/** The width inside an element's padding. */
const contentWidth = (el: HTMLElement): number => {
  const style = getComputedStyle(el)
  return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
}

/** The product a link asks for (`?product=app-ios`), when it is one of the form's. */
export const productFromQuery = (search: string, slugs: readonly string[]): string | undefined => {
  const wanted = new URLSearchParams(search).get('product')
  return wanted !== null && slugs.includes(wanted) ? wanted : undefined
}

/** What the page says for an error code of the endpoint (or a failure to reach it). */
const MESSAGES: Record<string, string> = {
  unavailable: 'The form is not available right now.',
  rate_limited: 'Too many messages from your network. Wait a minute and try again.',
  turnstile_failed: 'The check that you are a person did not pass. Try again.',
  missing_token: 'Wait for the check above to finish, then send again.',
  invalid_email: 'Check your e-mail address: we need it to answer you.',
  invalid_name: 'Check your name: at most 100 characters, on one line.',
  invalid_product: 'Choose what your message is about.',
  invalid_kind: 'Choose the kind of message again.',
  invalid_message: 'Check your message: it cannot be empty or longer than the limit.',
  too_large: 'The message is too long.',
  send_failed: 'The message could not be sent.',
  network: 'The message could not be sent: no connection.',
}
/** Errors after which writing directly is the better way. */
const OFFER_ADDRESS = new Set(['unavailable', 'rate_limited', 'send_failed', 'network', 'other'])

export const mountContactForm = (root: HTMLElement): void => {
  const form = root.querySelector<HTMLFormElement>('form')!
  const fallback = root.querySelector<HTMLElement>('[data-contact-fallback]')
  const status = root.querySelector<HTMLElement>('[data-contact-status]')!
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!
  const product = form.querySelector<HTMLSelectElement>('select[name="product"]')!
  const message = form.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!
  const counter = root.querySelector<HTMLElement>('[data-contact-counter]')!
  const check = root.querySelector<HTMLElement>('[data-contact-check]')!
  const checking = root.querySelector<HTMLElement>('[data-contact-checking]')!
  const actions = root.querySelector<HTMLElement>('[data-contact-actions]')!
  const done = root.querySelector<HTMLElement>('[data-contact-done]')!
  const address = root.dataset.address ?? ''
  const endpoint = root.dataset.endpoint ?? '/api/contact'
  const production = location.hostname === root.dataset.host
  const siteKey = production ? (root.dataset.sitekey ?? '') : (root.dataset.testkey ?? '')
  const configured = siteKey !== '' && !siteKey.startsWith('TODO')

  form.hidden = false
  if (fallback) fallback.hidden = true

  // A link may name the product: the App Store's Support URL, the app, the extensions.
  const slugs = [...product.options].map((o) => o.value).filter(Boolean)
  const wanted = productFromQuery(location.search, slugs)
  if (wanted) product.value = wanted

  const max = message.maxLength > 0 ? message.maxLength : 5000
  const count = () => {
    const n = message.value.length
    counter.textContent = `${n.toLocaleString('en')} / ${max.toLocaleString('en')}`
    counter.classList.toggle('contact__counter--near', n > max * 0.9)
  }
  message.addEventListener('input', count)
  count()

  /** Say something in the live region: a sentence, and the address when it helps. */
  const say = (kind: 'busy' | 'error' | 'info', text: string, withAddress = false) => {
    status.dataset.kind = kind
    status.textContent = text
    if (withAddress && address) {
      status.append(' Write to ')
      const link = document.createElement('a')
      link.href = `mailto:${address}`
      link.textContent = address
      status.append(link, ' instead.')
    }
  }

  let token = ''
  let widget: string | undefined
  let turnstile: Turnstile | undefined
  // Until the check has passed there is no Send button: the check (and "A quick check first…")
  // stands in its place, then gives way to it - as the support chat does with its message box.
  const gate = (open: boolean) => {
    actions.hidden = !open
    check.hidden = open
    checking.hidden = open
  }
  const resetCheck = () => {
    token = ''
    gate(false)
    if (widget !== undefined) turnstile?.reset(widget)
  }

  if (!configured) {
    button.disabled = true
    say('error', MESSAGES.unavailable!, true)
  } else {
    gate(false)
    loadTurnstile()
      .then((t) => {
        turnstile = t
        widget = t.render(check, {
          sitekey: siteKey,
          action: 'contact',
          // The site is dark only (Base.astro): the check matches it.
          theme: 'dark',
          // Flexible needs 300 px; a phone of 320 px has less inside the card.
          size: contentWidth(check) >= 300 ? 'flexible' : 'compact',
          // Seen only when Cloudflare has to ask the visitor something.
          appearance: 'interaction-only',
          callback: (t) => {
            token = t
            gate(true)
            if (status.dataset.kind === 'info') say('info', '')
          },
          // A token that expired before Send: the check runs again in the button's place.
          'expired-callback': () => {
            resetCheck()
          },
          'error-callback': () => {
            token = ''
            checking.hidden = true
            say('error', 'The check that you are a person could not run.', true)
          },
        })
      })
      .catch(() => {
        checking.hidden = true
        say('error', 'The check that you are a person could not load.', true)
      })
  }

  let busy = false
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (busy || !configured) return
    if (!form.reportValidity()) return
    if (!token) {
      say('info', MESSAGES.missing_token!)
      return
    }
    const data = new FormData(form)
    const body: Record<string, string> = {}
    for (const [key, value] of data) if (typeof value === 'string') body[key] = value
    body['cf-turnstile-response'] = token

    busy = true
    button.disabled = true
    form.setAttribute('aria-busy', 'true')
    const label = button.textContent
    button.textContent = 'Sending…'
    say('busy', 'Sending your message…')
    let error: string | undefined
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'same-origin',
      })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || json.ok !== true) error = json.error ?? 'other'
    } catch {
      error = 'network'
    }
    busy = false
    button.disabled = false
    button.textContent = label
    form.removeAttribute('aria-busy')
    if (error === undefined) {
      form.hidden = true
      say('info', '')
      const where = done.querySelector<HTMLElement>('[data-contact-reply]')
      if (where) where.textContent = body.email ?? ''
      done.hidden = false
      done.querySelector<HTMLElement>('h2')?.focus()
      return
    }
    say('error', MESSAGES[error] ?? 'Something went wrong.', OFFER_ADDRESS.has(error))
    if (error === 'unavailable') {
      button.disabled = true
      return
    }
    // A token is good for one check: every attempt gets a new one.
    resetCheck()
    const field = /^invalid_(\w+)$/.exec(error)?.[1]
    form.querySelector<HTMLElement>(`[name="${field}"]`)?.focus()
  })
}
