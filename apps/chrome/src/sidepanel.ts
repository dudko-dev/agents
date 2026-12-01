import './zod-config.ts'
import '@dudko.dev/agent-web-element'
import {
  VaultCredentialStore,
  type BrowserAgentConfig,
  type ToolApprovalMode,
} from '@dudko.dev/agent-web'
import {
  buildModel,
  credentialRefOf,
  isProviderId,
  PROVIDER_IDS,
  PROVIDERS,
  type ProviderId,
} from './providers.ts'
import { cleanApiKey, cleanModelId, loadSettings, saveSettings, type Settings } from './settings.ts'
import { createBrowserTools, panelAgentConfig, sendToWorker } from './tools.ts'
import { createPageTools } from './page-tools.ts'
import { preparePicture, zoomPicture } from './pictures.ts'
import { protectedReason } from './guard.ts'
import {
  isSiteRule,
  parseSiteRules,
  ruleFor,
  siteOf,
  SITE_RULES_KEY,
  type SiteRule,
  type SiteRules,
} from './site-rules.ts'
import {
  acceptReport,
  contextEntries,
  contextOn,
  contextScriptNeeded,
  CONTEXT_KEY,
  parseContextSwitches,
  reportsAfter,
  type ActiveTabState,
  type ContextReport,
  type ContextSwitches,
} from './page-context.ts'
import { DEVTOOLS_KEY, request } from './protocol.ts'

/**
 * The side panel: a small settings form (provider, model, the person's own key; page access; what
 * is shared with each message) and the chat - `<dd-agent-chat>` with the in-browser agent, the
 * browser's tabs, windows and pages as its tools, and the consent gate in `ask-writes` (a card
 * before anything that changes the browser; a card before every read and action on a page whose
 * site's rule is "Ask").
 */

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

type ChatElement = HTMLElement & {
  config?: BrowserAgentConfig
  stop?: () => void
  agent?: { toolApprovalMode?: ToolApprovalMode }
  pageContext?: unknown
  labels?: Record<string, string>
}

const credentials = new VaultCredentialStore()
const chat = $<ChatElement>('chat')
// A side panel cannot show Chrome's microphone prompt: the chat's "blocked" notice says where the
// extension asks for it instead (Settings → Microphone opens mic.html).
chat.labels = {
  micDenied:
    'Chrome cannot ask for the microphone in this side panel. Open Settings → Microphone → "Allow the microphone…": a tab opens where Chrome asks once. Then try again.',
}
const settingsBox = $<HTMLDivElement>('settings')
const form = $<HTMLFormElement>('settings-form')
const toggle = $<HTMLButtonElement>('settings-toggle')
const providerSelect = $<HTMLSelectElement>('provider')
const modelInput = $<HTMLInputElement>('model')
const suggestions = $<HTMLDataListElement>('model-suggestions')
const keyInput = $<HTMLInputElement>('api-key')
const keyState = $<HTMLSpanElement>('key-state')
const keyLink = $<HTMLAnchorElement>('key-link')
const status = $<HTMLParagraphElement>('status')
const setupNote = $<HTMLParagraphElement>('setup-note')
const siteBar = $<HTMLDivElement>('site-bar')
const siteBarSite = $<HTMLSpanElement>('site-bar-site')
const siteGrant = $<HTMLButtonElement>('site-grant')
const siteRule = $<HTMLSelectElement>('site-rule')
const siteList = $<HTMLUListElement>('site-list')
const siteEmpty = $<HTMLParagraphElement>('site-empty')
const devtoolsState = $<HTMLSpanElement>('devtools-state')
const devtoolsToggle = $<HTMLButtonElement>('devtools-toggle')
const shareBoxes = {
  tab: $<HTMLInputElement>('share-tab'),
  selection: $<HTMLInputElement>('share-selection'),
  focus: $<HTMLInputElement>('share-focus'),
}

let current: Settings | undefined
let rules: SiteRules = {}
let switches: ContextSwitches = parseContextSwitches(undefined)
let activeTab: ActiveTabState | undefined
const reports = new Map<number, ContextReport>()

const tools = {
  ...createBrowserTools(sendToWorker),
  ...createPageTools({
    send: sendToWorker,
    rules: () => rules,
    mode: () => chat.agent?.toolApprovalMode ?? 'ask-writes',
    // OpenRouter goes through an OpenAI-compatible adapter, which turns a picture in a tool
    // result into JSON text (the core's own rule for showing pictures).
    seesPictures: () => current?.provider !== 'openrouter',
    prepare: preparePicture,
    zoom: (last, box) => zoomPicture(last.bitmap, last.geometry ?? fitOf(last), last.ratio, box),
  }),
}

/** A full-page picture's size, for zooming into it. */
const fitOf = (last: { bitmap: ImageBitmap; ratio: number }) => ({
  width: Math.round(last.bitmap.width / last.ratio),
  height: Math.round(last.bitmap.height / last.ratio),
})

const showSettings = (open: boolean): void => {
  settingsBox.hidden = !open
  toggle.setAttribute('aria-expanded', String(open))
  if (open) void renderAccess()
}

const hasKey = async (provider: ProviderId): Promise<boolean> =>
  Boolean(await credentials.getApiKey(credentialRefOf(provider)))

/** The form for a provider: its model list, key link and whether a key is stored. */
const fillProvider = async (provider: ProviderId, model?: string): Promise<void> => {
  const info = PROVIDERS[provider]
  providerSelect.value = provider
  modelInput.value = model ?? info.defaultModel
  suggestions.replaceChildren(
    ...info.suggestions.map((id) => Object.assign(document.createElement('option'), { value: id })),
  )
  keyInput.value = ''
  keyInput.placeholder = info.keyPlaceholder
  keyLink.href = info.keyUrl
  const stored = await hasKey(provider)
  keyState.textContent = stored
    ? 'A key is stored. Leave the field empty to keep it.'
    : 'No key yet.'
}

/** Build the agent for the settings (or show the note when there is no key). */
const applySettings = async (settings: Settings): Promise<void> => {
  current = settings
  const apiKey = await credentials.getApiKey(credentialRefOf(settings.provider))
  if (!apiKey) {
    // A run under way must not go on with a model built from a removed key: stop it, then drop
    // the agent (a config of undefined unmounts the chat, which aborts what is left).
    chat.stop?.()
    chat.config = undefined
    chat.hidden = true
    setupNote.hidden = false
    showSettings(true)
    return
  }
  const model = await buildModel(settings.provider, settings.model, apiKey)
  chat.config = panelAgentConfig(model, tools)
  setupNote.hidden = true
  chat.hidden = false
}

// ── page access: the site bar, the site list, DevTools ──────────────────────

const originsOf = (site: string) => [`https://${site}/*`, `http://${site}/*`]

const hasAccess = (site: string): Promise<boolean> =>
  chrome.permissions.contains({ origins: originsOf(site) })

const saveRules = async (next: SiteRules): Promise<void> => {
  rules = parseSiteRules(next)
  await chrome.storage.local.set({ [SITE_RULES_KEY]: rules })
}

const setRule = async (site: string, rule: SiteRule): Promise<void> => {
  await saveRules({ ...rules, [site]: rule })
  await render()
}

/** Ask Chrome for the site (a click in this panel: the gesture Chrome requires). */
const grant = async (site: string): Promise<boolean> => {
  const ok = await chrome.permissions.request({ origins: originsOf(site) })
  if (ok && !Object.hasOwn(rules, site)) await saveRules({ ...rules, [site]: 'ask' })
  if (ok && contextScriptNeeded(switches)) await syncContextScript()
  await render()
  return ok
}

const forget = async (site: string): Promise<void> => {
  const next = { ...rules }
  delete next[site]
  await saveRules(next)
  await chrome.permissions.remove({ origins: originsOf(site) }).catch(() => false)
  await render()
}

const renderBar = async (): Promise<void> => {
  const url = activeTab?.url
  const site = siteOf(url)
  if (!site || protectedReason(url)) {
    siteBar.hidden = true
    return
  }
  siteBar.hidden = false
  const access = await hasAccess(site)
  siteBarSite.textContent = access ? `Agent on ${site}` : `The agent cannot read ${site}`
  siteGrant.hidden = access
  siteGrant.textContent = `Allow on ${site}`
  siteGrant.dataset.site = site
  siteRule.value = ruleFor(rules, url)
  siteRule.dataset.site = site
  siteRule.disabled = !access
}

// ── the microphone: allowed once in a tab (mic.html), since a side panel cannot prompt ────────

const micState = $<HTMLSpanElement>('mic-state')
const micOpen = $<HTMLButtonElement>('mic-open')

const renderMic = async (): Promise<void> => {
  const status = await navigator.permissions
    .query({ name: 'microphone' as PermissionName })
    .catch(() => undefined)
  const allowed = status?.state === 'granted'
  micState.textContent = allowed
    ? 'allowed'
    : status?.state === 'denied'
      ? 'blocked'
      : 'not allowed yet'
  micOpen.hidden = allowed
  if (status) status.onchange = () => void renderMic()
}

micOpen.addEventListener('click', () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('mic.html') })
})
void renderMic()

const devtoolsSwitch = async (): Promise<boolean> =>
  (await chrome.storage.local.get(DEVTOOLS_KEY))[DEVTOOLS_KEY] === true

const renderAccess = async (): Promise<void> => {
  const all = await chrome.permissions.getAll()
  // The sites granted one by one (a pattern such as `https://*/*` names no site).
  const listed = (all.origins ?? [])
    .filter((o) => !o.includes('*.') && !/^\w+:\/\/\*\//.test(o))
    .map((o) => siteOf(o.replace(/\/\*$/, '/')))
    .filter(Boolean) as string[]
  const sites = [...new Set([...Object.keys(rules), ...listed])].sort()
  const granted = new Set<string>()
  for (const site of sites) if (await hasAccess(site)) granted.add(site)
  siteEmpty.hidden = sites.length > 0
  siteList.replaceChildren(
    ...sites.map((site) => {
      const li = document.createElement('li')
      const host = Object.assign(document.createElement('span'), {
        className: 'site-list__host',
        textContent: site,
      })
      const access = Object.assign(document.createElement('span'), {
        className: 'site-list__access',
        textContent: granted.has(site) ? '' : 'no access',
      })
      const select = document.createElement('select')
      select.setAttribute('aria-label', `Rule for ${site}`)
      for (const r of ['allow', 'ask', 'deny'] as const)
        select.append(
          Object.assign(document.createElement('option'), {
            value: r,
            textContent: r[0].toUpperCase() + r.slice(1),
          }),
        )
      select.value = Object.hasOwn(rules, site) ? rules[site] : 'ask'
      select.addEventListener('change', () => {
        if (isSiteRule(select.value)) void setRule(site, select.value)
      })
      const remove = Object.assign(document.createElement('button'), {
        type: 'button',
        textContent: 'Remove',
      })
      remove.setAttribute('aria-label', `Remove ${site}`)
      remove.addEventListener('click', () => void forget(site))
      li.append(host, access, select, remove)
      return li
    }),
  )
  const debuggerOn = await devtoolsSwitch()
  devtoolsState.textContent = debuggerOn ? 'on' : 'off'
  devtoolsToggle.textContent = debuggerOn ? 'Turn DevTools access off' : 'Turn DevTools access on'
}

const render = async (): Promise<void> => {
  await renderBar()
  if (!settingsBox.hidden) await renderAccess()
}

const refreshActiveTab = async (): Promise<void> => {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  activeTab =
    tab?.id !== undefined && !tab.incognito
      ? { id: tab.id, url: tab.url ?? tab.pendingUrl, title: tab.title }
      : undefined
  await renderBar()
}

siteGrant.addEventListener('click', () => {
  const site = siteGrant.dataset.site
  if (site) void grant(site)
})

siteRule.addEventListener('change', () => {
  const site = siteRule.dataset.site
  if (site && isSiteRule(siteRule.value)) void setRule(site, siteRule.value)
})

devtoolsToggle.addEventListener('click', () => {
  void (async () => {
    // Chrome grants `debugger` at install only; this switch is what the worker obeys.
    if (await devtoolsSwitch()) {
      await chrome.storage.local.set({ [DEVTOOLS_KEY]: false })
      await chrome.runtime.sendMessage(request('debugger_detach', {})).catch(() => {})
    } else {
      await chrome.storage.local.set({ [DEVTOOLS_KEY]: true })
    }
    await renderAccess()
  })()
})

// ── page context: what is shared with each message ──────────────────────────

const applyContext = (): void => {
  chat.pageContext = contextOn(switches)
    ? { extra: () => contextEntries({ switches, rules, tab: activeTab, reports }) }
    : undefined
}

const syncContextScript = async (): Promise<void> => {
  await chrome.runtime
    .sendMessage(request('context_script', { on: contextScriptNeeded(switches) }))
    .catch(() => {})
}

for (const [key, box] of Object.entries(shareBoxes) as [
  keyof ContextSwitches,
  HTMLInputElement,
][]) {
  box.addEventListener('change', () => {
    void (async () => {
      switches = { ...switches, [key]: box.checked }
      await chrome.storage.local.set({ [CONTEXT_KEY]: switches })
      applyContext()
      await syncContextScript()
    })()
  })
}

chrome.runtime.onMessage.addListener((message, sender) => {
  const accepted = acceptReport(message, sender, chrome.runtime.id)
  if (accepted) reports.set(accepted.tabId, accepted.report)
  return false
})

chrome.tabs.onActivated.addListener(({ tabId }) => {
  reportsAfter(reports, { kind: 'activated', tabId })
  void refreshActiveTab()
})
chrome.tabs.onUpdated.addListener((tabId, change) => {
  reportsAfter(reports, { kind: 'updated', tabId, change })
  if (tabId === activeTab?.id) void refreshActiveTab()
})
chrome.tabs.onRemoved.addListener((tabId) => reportsAfter(reports, { kind: 'removed', tabId }))
chrome.windows.onFocusChanged.addListener(() => void refreshActiveTab())
chrome.permissions.onAdded.addListener(() => void render())
chrome.permissions.onRemoved.addListener(() => void render())
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  if (changes[SITE_RULES_KEY]) {
    rules = parseSiteRules(changes[SITE_RULES_KEY].newValue)
    void render()
  }
})

// DevTools stays attached only while the panel is open.
addEventListener('pagehide', () => {
  void chrome.runtime.sendMessage(request('debugger_detach', {})).catch(() => {})
})

// ── start ───────────────────────────────────────────────────────────────────

const init = async (): Promise<void> => {
  providerSelect.replaceChildren(
    ...PROVIDER_IDS.map((id) =>
      Object.assign(document.createElement('option'), {
        value: id,
        textContent: PROVIDERS[id].label,
      }),
    ),
  )
  const stored = await chrome.storage.local.get([SITE_RULES_KEY, CONTEXT_KEY])
  rules = parseSiteRules(stored[SITE_RULES_KEY])
  switches = parseContextSwitches(stored[CONTEXT_KEY])
  for (const [key, box] of Object.entries(shareBoxes) as [
    keyof ContextSwitches,
    HTMLInputElement,
  ][])
    box.checked = switches[key]
  applyContext()
  await refreshActiveTab()
  const settings = await loadSettings()
  await fillProvider(settings.provider, settings.model)
  await applySettings(settings)
}

toggle.addEventListener('click', () => showSettings(Boolean(settingsBox.hidden)))

providerSelect.addEventListener('change', () => {
  if (isProviderId(providerSelect.value)) void fillProvider(providerSelect.value)
})

form.addEventListener('submit', (event) => {
  event.preventDefault()
  void (async () => {
    const provider = providerSelect.value
    const model = cleanModelId(modelInput.value)
    if (!isProviderId(provider) || !model) {
      status.textContent = 'Pick a provider and type a model id.'
      return
    }
    if (keyInput.value.trim()) {
      const key = cleanApiKey(keyInput.value)
      if (!key) {
        status.textContent = 'That does not look like an API key (one line, no spaces).'
        return
      }
      await credentials.setApiKey(credentialRefOf(provider), key)
    } else if (!(await hasKey(provider))) {
      status.textContent = `Paste your ${PROVIDERS[provider].label} key first.`
      return
    }
    const settings = { provider, model }
    await saveSettings(settings)
    await fillProvider(provider, model)
    status.textContent = 'Saved.'
    showSettings(false)
    await applySettings(settings)
  })().catch((err: unknown) => {
    status.textContent = `Could not save: ${err instanceof Error ? err.message : String(err)}`
  })
})

$<HTMLButtonElement>('forget-key').addEventListener('click', () => {
  void (async () => {
    const provider = providerSelect.value
    if (!isProviderId(provider)) return
    await credentials.deleteApiKey(credentialRefOf(provider))
    await fillProvider(provider, cleanModelId(modelInput.value))
    status.textContent = 'Key removed.'
    await applySettings(await loadSettings())
  })().catch((err: unknown) => {
    status.textContent = `Could not remove the key: ${err instanceof Error ? err.message : String(err)}`
  })
})

void init().catch((err: unknown) => {
  status.textContent = `Could not start: ${err instanceof Error ? err.message : String(err)}`
  showSettings(true)
})
