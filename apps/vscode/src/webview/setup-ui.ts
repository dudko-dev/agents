// The chat's own setup in the webview: the quick start card (pick a provider, paste its key - the
// model is then picked from the provider's listing by the host), the model chip in the header
// (switch the provider / the model, a model per role), and the settings panel (keys: connected,
// replace, remove; what the agent may do, what it shares, which project instructions it reads).
// Plain DOM, every text through `textContent` - nothing here is markup from anyone. The key is
// read from its field once, sent to the host and the field cleared: the webview keeps no key.
import {
  KEY_URLS,
  MODEL_ROLES,
  PREF_GROUPS,
  PROVIDERS,
  PROVIDER_LABELS,
  ROLE_LABELS,
  keyOptional,
  missingText,
  type ModelRole,
  type ProviderId,
  type SetupState,
} from '../setup-names.ts'
import type { HostMessage, WebviewMessage } from '../protocol.ts'

type Post = (message: WebviewMessage) => void
type ModelsMessage = Extract<HostMessage, { type: 'models' }>
type McpMessage = Extract<HostMessage, { type: 'mcp' }>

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

const shortModel = (id: string): string => (id.length > 28 ? `${id.slice(0, 27)}…` : id)

export interface SetupUi {
  /** The chip and the gear, for the header. */
  chip: HTMLButtonElement
  gear: HTMLButtonElement
  /** The quick start card and the settings panel (placed by the page). */
  card: HTMLElement
  panel: HTMLElement
  state: () => SetupState | undefined
  receive: (message: HostMessage) => void
  /** Open the settings panel (the "Set API Key" command, the gear). */
  openSettings: () => void
  /** The page shows the chat or the card: called when that may change. */
  onChange: (fn: (ready: boolean) => void) => void
}

export const createSetupUi = (post: Post): SetupUi => {
  let state: SetupState | undefined
  const models = new Map<ProviderId, ModelsMessage>()
  const asked = new Set<ProviderId>()
  let listeners: ((ready: boolean) => void)[] = []
  // The card: which provider is picked, and whether a save is under way.
  let picked: ProviderId | undefined
  let saving = false
  let cardError = ''
  let panelOpen = false
  let menuOpen = false
  /** The panel's "Replace" / "Add" of one provider's key, open in place. */
  let replacing: ProviderId | undefined
  let panelError = ''
  let mcp: McpMessage | undefined

  const modelsOf = (provider: ProviderId) => {
    if (!models.has(provider) && !asked.has(provider)) {
      asked.add(provider)
      post({ type: 'list-models', provider })
    }
    return models.get(provider)
  }
  const connected = (): ProviderId[] =>
    PROVIDERS.filter(
      (p) => state?.keys[p] || (keyOptional(p) && state?.main?.provider === p && !!state.baseUrl),
    )

  // ── the chip ──
  const chip = el('button', 'setup-chip')
  chip.type = 'button'
  chip.id = 'model-chip'
  chip.addEventListener('click', () => {
    if (!state?.ready) {
      panelOpen = false
      render()
      return
    }
    menuOpen = !menuOpen
    render()
  })
  const gear = el('button', 'setup-gear')
  gear.type = 'button'
  gear.id = 'settings-button'
  gear.title = 'Settings'
  gear.setAttribute('aria-label', 'Settings')
  gear.textContent = '⚙'
  gear.addEventListener('click', () => {
    panelOpen = !panelOpen
    menuOpen = false
    render()
  })

  // ── the model rows (the chip's menu and the panel) ──
  const roleRow = (role: ModelRole): HTMLElement => {
    const row = el('div', 'setup-role')
    const label = el('label', 'setup-role__label', ROLE_LABELS[role])
    const current = state?.[role]
    const main = state?.main
    const provider = current?.provider ?? main?.provider
    const providerSelect = el('select', 'setup-select')
    providerSelect.setAttribute('aria-label', `${ROLE_LABELS[role]}: provider`)
    if (role !== 'main') {
      const same = el('option', undefined, 'Same as the model')
      same.value = ''
      providerSelect.append(same)
    }
    for (const p of connected()) {
      const o = el('option', undefined, PROVIDER_LABELS[p])
      o.value = p
      providerSelect.append(o)
    }
    providerSelect.value = role !== 'main' && !current ? '' : (provider ?? '')
    const modelSelect = el('select', 'setup-select setup-select--model')
    modelSelect.setAttribute('aria-label', `${ROLE_LABELS[role]}: model`)
    const shownProvider = role !== 'main' && !current ? undefined : provider
    if (shownProvider) {
      const listed = modelsOf(shownProvider)
      const ids = listed?.models ?? []
      const chosen = current?.model ?? (role === 'main' ? main?.model : undefined)
      if (chosen && !ids.some((m) => m.id === chosen)) {
        const o = el('option', undefined, chosen)
        o.value = chosen
        modelSelect.append(o)
      }
      for (const m of ids) {
        const o = el(
          'option',
          undefined,
          m.id === listed?.suggested ? `${m.label} (suggested)` : m.label,
        )
        o.value = m.id
        o.title = m.id
        modelSelect.append(o)
      }
      if (!listed) modelSelect.append(el('option', undefined, 'Reading the models…'))
      if (listed?.error) modelSelect.append(el('option', undefined, `Not read: ${listed.error}`))
      if (chosen) modelSelect.value = chosen
    } else {
      modelSelect.disabled = true
      modelSelect.append(el('option', undefined, main ? shortModel(main.model) : '-'))
    }
    providerSelect.addEventListener('change', () => {
      const p = providerSelect.value as ProviderId | ''
      if (!p) {
        post({ type: 'set-model', role, provider: main?.provider ?? 'anthropic', model: '' })
        return
      }
      // Another provider: its suggested model, once its listing is in.
      const listed = modelsOf(p)
      if (listed?.suggested) post({ type: 'set-model', role, provider: p, model: listed.suggested })
      else pendingProvider.set(role, p)
      render()
    })
    modelSelect.addEventListener('change', () => {
      const p = (providerSelect.value || main?.provider) as ProviderId | undefined
      if (p && modelSelect.value)
        post({ type: 'set-model', role, provider: p, model: modelSelect.value })
    })
    row.append(label, providerSelect, modelSelect)
    return row
  }
  /** A role whose provider was switched before its listing came: set when it comes. */
  const pendingProvider = new Map<ModelRole, ProviderId>()

  const menu = el('div', 'setup-menu')
  menu.id = 'model-menu'
  menu.setAttribute('role', 'dialog')
  menu.setAttribute('aria-label', 'Models')

  // ── the card ──
  const card = el('section', 'setup-card')
  card.id = 'setup-card'
  card.setAttribute('aria-label', 'Set up the agent')

  const keyForm = (
    provider: ProviderId,
    onDone: () => void,
    error: string,
    submitLabel: string,
  ): HTMLElement => {
    const form = el('form', 'setup-form')
    const local = provider === 'openai-compatible'
    let urlInput: HTMLInputElement | undefined
    if (local) {
      const urlLabel = el('label', 'setup-field')
      urlLabel.append(el('span', undefined, "The server's address"))
      urlInput = el('input', 'setup-input')
      urlInput.type = 'url'
      urlInput.name = 'baseUrl'
      urlInput.placeholder = 'http://localhost:11434/v1'
      urlInput.value = state?.baseUrl ?? ''
      urlInput.autocomplete = 'off'
      urlLabel.append(urlInput)
      form.append(urlLabel)
    }
    const keyLabel = el('label', 'setup-field')
    keyLabel.append(
      el(
        'span',
        undefined,
        local
          ? 'API key (leave empty if the server needs none)'
          : `Paste your ${PROVIDER_LABELS[provider]} API key`,
      ),
    )
    const input = el('input', 'setup-input')
    input.type = 'password'
    input.name = 'apiKey'
    input.autocomplete = 'off'
    input.spellcheck = false
    input.placeholder = local ? 'optional' : 'API key'
    keyLabel.append(input)
    const row = el('div', 'setup-actions')
    const save = el('button', 'setup-primary', saving ? 'Checking…' : submitLabel)
    save.type = 'submit'
    save.disabled = saving
    const link = el('a', 'setup-link', local ? 'How to connect a server' : 'Get a key')
    link.href = KEY_URLS[provider]
    link.target = '_blank'
    link.rel = 'noreferrer noopener'
    row.append(save, link)
    form.append(keyLabel, row)
    if (error) form.append(el('p', 'setup-error', error))
    form.append(
      el(
        'p',
        'setup-note',
        "Kept in VS Code's secret storage (your OS keychain) and sent only to that provider. The model is picked from its list for you - change it in the chip above.",
      ),
    )
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const key = input.value
      // The field forgets the key at once: the host has it now, the page does not.
      input.value = ''
      if (!key.trim() && !local) return
      saving = true
      onDone()
      post({
        type: 'setup-key',
        provider,
        key: key.trim(),
        ...(urlInput ? { baseUrl: urlInput.value.trim() } : {}),
      })
      render()
    })
    queueMicrotask(() => (local && urlInput && !urlInput.value ? urlInput : input).focus())
    return form
  }

  const renderCard = () => {
    card.replaceChildren()
    if (!state || state.ready) return
    card.append(el('h2', 'setup-title', 'Set up the agent'))
    card.append(el('p', 'setup-lead', missingText(state)))
    const grid = el('div', 'setup-providers')
    grid.setAttribute('role', 'group')
    grid.setAttribute('aria-label', 'Provider')
    const current = picked ?? (state.missing === 'key' ? state.main?.provider : undefined)
    for (const p of PROVIDERS) {
      const b = el('button', 'setup-provider', PROVIDER_LABELS[p])
      b.type = 'button'
      b.dataset.provider = p
      b.setAttribute('aria-pressed', String(current === p))
      if (state.keys[p]) b.append(el('span', 'setup-ok', ' ✓'))
      b.addEventListener('click', () => {
        picked = p
        cardError = ''
        render()
      })
      grid.append(b)
    }
    card.append(grid)
    if (current) card.append(keyForm(current, () => (cardError = ''), cardError, 'Save and start'))
  }

  // ── the settings panel ──
  const panel = el('section', 'setup-panel')
  panel.id = 'settings-panel'
  panel.setAttribute('aria-label', 'Agent settings')

  /**
   * The panel is drawn again on every message of the host (a switch written, a server's state):
   * where the person was - the panel's scroll and the control in focus (`data-key`) - is kept, so
   * a switch low in the panel does not throw the panel back to its top or lose the focus.
   */
  const renderPanel = () => {
    const top = panel.scrollTop
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.key
    drawPanel()
    if (!panel.firstChild) return
    panel.scrollTop = top
    if (focused) {
      panel.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus()
    }
  }
  const drawPanel = () => {
    panel.replaceChildren()
    if (!panelOpen || !state) return
    const head = el('div', 'setup-panel__head')
    head.append(el('h2', 'setup-title', 'Settings'))
    const close = el('button', 'setup-close', '×')
    close.type = 'button'
    close.setAttribute('aria-label', 'Close the settings')
    close.addEventListener('click', () => {
      panelOpen = false
      replacing = undefined
      render()
    })
    head.append(close)
    panel.append(head)

    if (state.ready) {
      const models = el('div', 'setup-group')
      models.append(el('h3', 'setup-group__title', 'Models'))
      for (const role of MODEL_ROLES) models.append(roleRow(role))
      models.append(
        el(
          'p',
          'setup-note',
          'The model works on each step; the planner and the answer use it too unless you pick others.',
        ),
      )
      panel.append(models)
    }

    const keys = el('div', 'setup-group')
    keys.id = 'settings-keys'
    keys.append(el('h3', 'setup-group__title', 'Keys'))
    for (const p of PROVIDERS) {
      const row = el('div', 'setup-key')
      row.dataset.provider = p
      row.append(el('span', 'setup-key__name', PROVIDER_LABELS[p]))
      const has = state.keys[p]
      row.append(
        el(
          'span',
          has ? 'setup-key__state is-on' : 'setup-key__state',
          has ? 'Connected ✓' : 'No key',
        ),
      )
      const replace = el('button', 'setup-small', has ? 'Replace' : 'Add')
      replace.type = 'button'
      replace.addEventListener('click', () => {
        replacing = replacing === p ? undefined : p
        panelError = ''
        render()
      })
      row.append(replace)
      if (has) {
        const remove = el('button', 'setup-small', 'Remove')
        remove.type = 'button'
        remove.addEventListener('click', () => post({ type: 'remove-key', provider: p }))
        row.append(remove)
      }
      keys.append(row)
      if (replacing === p) {
        keys.append(keyForm(p, () => (panelError = ''), panelError, 'Save'))
      }
    }
    panel.append(keys)

    for (const group of PREF_GROUPS) {
      const box = el('div', 'setup-group')
      box.append(el('h3', 'setup-group__title', group.title))
      box.append(el('p', 'setup-note', group.hint))
      for (const pref of group.prefs) {
        const value = state.prefs[pref.key]
        if (pref.values) {
          const label = el('label', 'setup-pref')
          label.append(el('span', undefined, pref.label))
          const select = el('select', 'setup-select')
          select.dataset.pref = pref.key
          select.dataset.key = `pref:${pref.key}`
          pref.values.forEach((v, i) => {
            const o = el('option', undefined, pref.valueLabels?.[i] ?? v)
            o.value = v
            select.append(o)
          })
          if (typeof value === 'string') select.value = value
          select.addEventListener('change', () =>
            post({ type: 'set-pref', key: pref.key, value: select.value }),
          )
          label.append(select)
          box.append(label)
        } else {
          const label = el('label', 'setup-pref setup-pref--check')
          const box2 = el('input')
          box2.type = 'checkbox'
          box2.dataset.pref = pref.key
          box2.dataset.key = `pref:${pref.key}`
          box2.checked = value === true
          box2.addEventListener('change', () =>
            post({ type: 'set-pref', key: pref.key, value: box2.checked }),
          )
          label.append(box2, el('span', undefined, pref.label))
          box.append(label)
        }
      }
      panel.append(box)
    }
    // MCP servers: each its switch, what it runs, whether it was allowed; sign in for OAuth.
    const servers = el('div', 'setup-group')
    servers.id = 'settings-mcp'
    servers.append(el('h3', 'setup-group__title', 'MCP servers'))
    servers.append(
      el(
        'p',
        'setup-note',
        'Trusted workspaces, "Write code" mode. A new server is asked about before it starts; every call of its tools is asked in the chat. The project\'s servers (.mcp.json, .vscode/mcp.json) are listed off: switch on the ones you need.',
      ),
    )
    for (const m of mcp?.servers ?? []) {
      const row = el('div', 'setup-mcp')
      row.dataset.server = m.name
      const label = el('label', 'setup-pref setup-pref--check')
      const box = el('input')
      box.type = 'checkbox'
      box.dataset.key = `mcp:${m.name}`
      box.checked = m.enabled
      box.addEventListener('change', () =>
        post({ type: 'mcp-enable', name: m.name, enabled: box.checked }),
      )
      label.append(box, el('span', 'setup-mcp__name', m.name))
      const state = !m.enabled
        ? 'off'
        : m.consent === 'refused'
          ? 'refused'
          : m.consent === 'ask'
            ? 'asked on the next message'
            : m.tools !== undefined
              ? `${m.tools} tool${m.tools === 1 ? '' : 's'}`
              : 'allowed'
      label.append(
        el('span', 'setup-key__state', ` · ${m.kind} · ${state}${m.file ? ` · ${m.file}` : ''}`),
      )
      row.append(label, el('code', 'setup-mcp__what', m.label))
      if (m.problem) row.append(el('p', 'setup-error', `Not started: ${m.problem}`))
      if (m.oauth) {
        const sign = el('button', 'setup-small', 'Sign in')
        sign.type = 'button'
        sign.dataset.key = `mcp-sign-in:${m.name}`
        sign.addEventListener('click', () => post({ type: 'mcp-sign-in', name: m.name }))
        row.append(sign)
      }
      servers.append(row)
    }
    if (!mcp?.servers.length) servers.append(el('p', 'setup-note', 'None yet.'))
    for (const why of mcp?.skipped ?? []) servers.append(el('p', 'setup-error', why))
    const edit = el('button', 'setup-small', 'Add or edit servers (settings.json)')
    edit.type = 'button'
    edit.addEventListener('click', () => post({ type: 'command', command: 'editMcpServers' }))
    servers.append(edit)
    panel.append(servers)

    const skills = el('div', 'setup-group')
    skills.append(el('h3', 'setup-group__title', 'Your skills'))
    skills.append(
      el(
        'p',
        'setup-note',
        '~/.claude/skills, and folders of your own (each sub-folder with a SKILL.md): knowledge the agent loads when a task needs it.',
      ),
    )
    const folders = el('button', 'setup-small', 'Add a skills folder')
    folders.type = 'button'
    folders.addEventListener('click', () => post({ type: 'command', command: 'editSkillFolders' }))
    skills.append(folders)
    panel.append(skills)

    const more = el('p', 'setup-note')
    more.append('Everything else (shell, timeouts, the code index, the deny list): ')
    const open = el('a', 'setup-link', 'all settings')
    open.href = '#'
    open.addEventListener('click', (event) => {
      event.preventDefault()
      post({ type: 'command', command: 'openSettings' })
    })
    more.append(open, '.')
    panel.append(more)
  }

  const renderChip = () => {
    const main = state?.main
    chip.replaceChildren()
    if (state?.ready && main) {
      chip.append(
        el('span', 'setup-chip__provider', PROVIDER_LABELS[main.provider]),
        el('span', 'setup-chip__model', shortModel(main.model)),
      )
      chip.title = `${PROVIDER_LABELS[main.provider]} · ${main.model} - switch the model`
      chip.setAttribute('aria-expanded', String(menuOpen))
    } else {
      chip.append(el('span', 'setup-chip__model', 'Set up'))
      chip.title = 'Set up the agent'
    }
    menu.replaceChildren()
    if (menuOpen && state?.ready) {
      menu.append(roleRow('main'))
      const details = el('details', 'setup-more')
      details.append(el('summary', undefined, 'A model per role'))
      details.append(roleRow('planner'), roleRow('synthesizer'))
      if (state.planner || state.synthesizer) details.open = true
      menu.append(details)
      const keysLink = el('button', 'setup-small', 'Keys and settings…')
      keysLink.type = 'button'
      keysLink.addEventListener('click', () => {
        menuOpen = false
        panelOpen = true
        render()
      })
      menu.append(keysLink)
      chip.after(menu)
    } else menu.remove()
  }

  const render = () => {
    renderChip()
    renderCard()
    renderPanel()
    const ready = state?.ready === true
    for (const l of listeners) l(ready)
  }

  return {
    chip,
    gear,
    card,
    panel,
    state: () => state,
    openSettings: () => {
      panelOpen = true
      menuOpen = false
      render()
    },
    onChange: (fn) => {
      listeners = [...listeners, fn]
    },
    receive: (message) => {
      if (message.type === 'setup') {
        const before = state?.ready
        const keysBefore = JSON.stringify(state?.keys)
        state = message.state
        // Keys changed: the listings are read again when shown.
        if (JSON.stringify(state.keys) !== keysBefore) {
          models.clear()
          asked.clear()
        }
        if (state.ready && !before) {
          picked = undefined
          cardError = ''
        }
        render()
      } else if (message.type === 'models') {
        models.set(message.provider, message)
        for (const [role, p] of pendingProvider) {
          if (p === message.provider && message.suggested) {
            pendingProvider.delete(role)
            post({ type: 'set-model', role, provider: p, model: message.suggested })
          }
        }
        render()
      } else if (message.type === 'setup-result') {
        if (message.action === 'key') {
          saving = false
          if (message.ok) {
            replacing = undefined
            panelError = ''
            cardError = ''
          } else if (replacing) panelError = message.error ?? 'it failed'
          else cardError = message.error ?? 'it failed'
          render()
        } else if (!message.ok && message.error) {
          panelError = message.error
          render()
        }
      } else if (message.type === 'mcp') {
        mcp = message
        render()
      } else if (message.type === 'show-settings') {
        panelOpen = true
        render()
      }
    },
  }
}
