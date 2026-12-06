/**
 * `<dd-device-models>`: the React package's "Models on this device" (`DeviceModels`) as a custom
 * element, for a page without React - the LIST only: the models a page can run in the browser,
 * their size, licence and fit, what is on the device, the total (warned past 5 GB), the consent
 * before a download, the progress with Stop, Delete. The page runs the downloads (WebLLM,
 * transformers.js - the element imports neither) and tells the element what is on the device
 * (`statuses`); the element tells the page what the person chose, by events:
 *
 * - `dd-device-download` (`{ id, bytes, totalAfter }`) - ONLY from the consent's confirm button,
 *   after the size was shown: the one moment the page may start a download;
 * - `dd-device-stop` (`{ id }`), `dd-device-delete` (`{ id }` - after the question in the row);
 * - `dd-device-consent` (`{ id }`) - a consent opened (read the room the browser states, say).
 *
 * Data in, never React nodes: the catalogue and the states are checked (`deviceModelsOf`,
 * `deviceStatusesOf`), `options` takes only `DEVICE_MODELS_OPTION_KEYS`. Drawn in an open shadow
 * root with the chat's sheet (the theme tokens on the host, as `<dd-agent-chat>`).
 */
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  DeviceModels,
  type AgentLabelsOverride,
  type DeviceModelConsent,
  type DeviceModelInfo,
  type DeviceModelPhase,
  type DeviceModelStatus,
  type DeviceModelsProps,
} from '@dudko.dev/agent-web-react'
import { adoptShadowStyles } from './styles.js'

/** The tag `@dudko.dev/agent-web-element/device-models` defines. */
export const DEVICE_MODELS_TAG = 'dd-device-models'

export const EVENT_DEVICE_DOWNLOAD = 'dd-device-download'
export const EVENT_DEVICE_STOP = 'dd-device-stop'
export const EVENT_DEVICE_DELETE = 'dd-device-delete'
export const EVENT_DEVICE_CONSENT = 'dd-device-consent'

export interface DeviceDownloadDetail {
  id: string
  /** The size the consent stated. */
  bytes: number
  /** The models on the device (and chosen) with this one. */
  totalAfter: number
}
export interface DeviceModelDetail {
  id: string
}

/** The component's props a page may set through `options` - data only. */
export const DEVICE_MODELS_OPTION_KEYS = [
  'showTitle',
  'showTotals',
  'showLicence',
  'showSize',
  'showFit',
  'showPersistence',
  'showAll',
  'hosts',
  'extraBytes',
  'limitBytes',
  'headingLevel',
  'statusesRead',
  'consent',
  'showGroupTitles',
] as const satisfies readonly (keyof DeviceModelsProps)[]
export type DeviceModelsOptions = Partial<
  Pick<DeviceModelsProps, (typeof DEVICE_MODELS_OPTION_KEYS)[number]>
> & {
  /** Offer Stop (default true): the page handles `dd-device-stop`. */
  allowStop?: boolean
  /** Offer Delete (default true): the page handles `dd-device-delete`. */
  allowDelete?: boolean
}

const OWN_OPTIONS = ['allowStop', 'allowDelete'] as const

/** Only the known keys of `options`, the rest named once in a warning. */
export const pickDeviceModelsOptions = (
  options: unknown,
  warn: (keys: string[]) => void = () => {},
): DeviceModelsOptions => {
  if (!options || typeof options !== 'object') return {}
  const out: Record<string, unknown> = {}
  const dropped: string[] = []
  for (const [key, value] of Object.entries(options)) {
    if (
      (DEVICE_MODELS_OPTION_KEYS as readonly string[]).includes(key) ||
      (OWN_OPTIONS as readonly string[]).includes(key)
    )
      out[key] = value
    else dropped.push(key)
  }
  if (dropped.length) warn(dropped)
  return out as DeviceModelsOptions
}

const FITS = new Set(['ok', 'heavy', 'unknown', 'too-big', 'unsupported'])
const GROUPS = new Set(['chat', 'images', 'speech-to-text', 'text-to-speech', 'embeddings'])
const PHASES = new Set<DeviceModelPhase>([
  'absent',
  'partial',
  'downloading',
  'stopped',
  'failed',
  'ready',
  'unknown',
])
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const bytes = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined

/**
 * The catalogue as the page gave it, checked: an entry needs a string `id` and `name` and a size in
 * bytes; every other field is taken only when it has its type (a URL only http(s)). Ids once.
 */
export const deviceModelsOf = (list: unknown): DeviceModelInfo[] => {
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  const out: DeviceModelInfo[] = []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const m = raw as Record<string, unknown>
    const id = text(m.id)
    const name = text(m.name)
    const size = bytes(m.bytes)
    if (!id || !name || size === undefined || seen.has(id)) continue
    seen.add(id)
    const l =
      m.licence && typeof m.licence === 'object'
        ? (m.licence as Record<string, unknown>)
        : undefined
    const url = text(l?.url)
    const licence = l
      ? {
          ...(text(l.name) ? { name: text(l.name) } : {}),
          ...(url && /^https?:\/\//i.test(url) ? { url } : {}),
          ...(text(l.linkText) ? { linkText: text(l.linkText) } : {}),
          ...(l.commercial === 'no' || l.commercial === 'limited'
            ? { commercial: l.commercial as 'no' | 'limited' }
            : {}),
        }
      : undefined
    const memory = bytes(m.memoryBytes)
    const notes = Array.isArray(m.notes)
      ? m.notes.filter((n): n is string => typeof n === 'string')
      : []
    out.push({
      id,
      name,
      bytes: size,
      ...(memory !== undefined ? { memoryBytes: memory } : {}),
      ...(licence ? { licence } : {}),
      ...(typeof m.fit === 'string' && FITS.has(m.fit)
        ? { fit: m.fit as DeviceModelInfo['fit'] }
        : {}),
      ...(text(m.fitNote) ? { fitNote: text(m.fitNote) } : {}),
      ...(notes.length ? { notes } : {}),
      ...(m.more === true ? { more: true } : {}),
      ...(typeof m.group === 'string' && GROUPS.has(m.group)
        ? { group: m.group as DeviceModelInfo['group'] }
        : {}),
      ...(text(m.consentNote) ? { consentNote: text(m.consentNote) } : {}),
    })
  }
  return out
}

/** The states by id, checked: a known `phase` each, numbers only where they are numbers. */
export const deviceStatusesOf = (value: unknown): Record<string, DeviceModelStatus> => {
  const out: Record<string, DeviceModelStatus> = {}
  if (!value || typeof value !== 'object') return out
  for (const [id, raw] of Object.entries(value)) {
    if (!raw || typeof raw !== 'object') continue
    const s = raw as Record<string, unknown>
    if (typeof s.phase !== 'string' || !PHASES.has(s.phase as DeviceModelPhase)) continue
    const loaded = bytes(s.loaded)
    const total = bytes(s.total)
    const progress =
      typeof s.progress === 'number' && Number.isFinite(s.progress) ? s.progress : undefined
    out[id] = {
      phase: s.phase as DeviceModelPhase,
      ...(loaded !== undefined ? { loaded } : {}),
      ...(total !== undefined ? { total } : {}),
      ...(progress !== undefined ? { progress } : {}),
      ...(text(s.error) ? { error: text(s.error) } : {}),
      ...(s.persistence === 'kept' || s.persistence === 'may-evict' || s.persistence === 'unknown'
        ? { persistence: s.persistence }
        : {}),
    }
  }
  return out
}

/** `light` / `dark`, anything else = the device's scheme. */
export const parseDeviceTheme = (raw: string | null): 'light' | 'dark' | undefined =>
  raw === 'light' || raw === 'dark' ? raw : undefined

/** The properties a page may set before the tag is defined (an upgrade takes them over). */
export const DEVICE_MODELS_PROPERTIES = [
  'models',
  'statuses',
  'selected',
  'labels',
  'options',
  'theme',
] as const

/** The host as a block of its content's height (the chat's sheet makes `:host` 560 px tall). */
const HOST_CSS = `
:host {
  display: block;
  height: auto;
  min-height: 0;
}
:host([hidden]) {
  display: none;
}
.awr-element__root {
  height: auto;
}
`

const Base: typeof HTMLElement =
  typeof HTMLElement === 'undefined' ? (class {} as unknown as typeof HTMLElement) : HTMLElement

export class DeviceModelsElement extends Base {
  static get observedAttributes(): string[] {
    return ['theme']
  }

  #models: DeviceModelInfo[] = []
  #statuses: Record<string, DeviceModelStatus> = {}
  #selected: string[] | undefined
  #labels: AgentLabelsOverride | undefined
  #options: DeviceModelsOptions = {}
  #warned = false
  #root: Root | undefined
  #mount: HTMLElement | undefined
  #pending = false

  /** The catalogue (`DeviceModelInfo[]`; entries that do not fit are left out). */
  get models(): DeviceModelInfo[] {
    return this.#models
  }
  set models(list: unknown) {
    this.#models = deviceModelsOf(list)
    this.#render()
  }
  /** What is on the device, by model id (`DeviceModelStatus`). */
  get statuses(): Record<string, DeviceModelStatus> {
    return this.#statuses
  }
  set statuses(value: unknown) {
    this.#statuses = deviceStatusesOf(value)
    this.#render()
  }
  /** Ids the page marked as chosen. */
  get selected(): string[] | undefined {
    return this.#selected
  }
  set selected(ids: unknown) {
    this.#selected = Array.isArray(ids)
      ? ids.filter((i): i is string => typeof i === 'string')
      : undefined
    this.#render()
  }
  /** The words (`AgentLabelsOverride`: its `deviceModels` group, in any language). */
  get labels(): AgentLabelsOverride | undefined {
    return this.#labels
  }
  set labels(labels: AgentLabelsOverride | undefined) {
    this.#labels = labels && typeof labels === 'object' ? labels : undefined
    this.#render()
  }
  get options(): DeviceModelsOptions {
    return this.#options
  }
  set options(options: DeviceModelsOptions | undefined) {
    this.#options = pickDeviceModelsOptions(options, (keys) => {
      if (this.#warned) return
      this.#warned = true
      console.warn(`<dd-device-models> options: not taken: ${keys.join(', ')}`)
    })
    this.#render()
  }
  /** `light` / `dark` (the `theme` attribute); unset = the device's scheme. */
  get theme(): 'light' | 'dark' | undefined {
    return parseDeviceTheme(this.getAttribute('theme'))
  }
  set theme(theme: 'light' | 'dark' | undefined) {
    const t = parseDeviceTheme(theme ?? null)
    if (t) this.setAttribute('theme', t)
    else this.removeAttribute('theme')
  }

  attributeChangedCallback(): void {
    this.#render()
  }

  connectedCallback(): void {
    for (const key of DEVICE_MODELS_PROPERTIES) {
      if (Object.prototype.hasOwnProperty.call(this, key)) {
        const v = (this as Record<string, unknown>)[key]
        delete (this as Record<string, unknown>)[key]
        ;(this as Record<string, unknown>)[key] = v
      }
    }
    if (!this.#root) {
      const shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' })
      adoptShadowStyles(shadow)
      if (!shadow.querySelector('style[data-awr-device-models]')) {
        const style = shadow.ownerDocument.createElement('style')
        style.setAttribute('data-awr-device-models', '')
        style.textContent = HOST_CSS
        shadow.append(style)
      }
      this.#mount = shadow.ownerDocument.createElement('div')
      this.#mount.className = 'awr-element__root'
      shadow.append(this.#mount)
      this.#root = createRoot(this.#mount)
    }
    this.#render()
  }

  disconnectedCallback(): void {
    queueMicrotask(() => {
      if (this.isConnected || !this.#root) return
      this.#root.unmount()
      this.#root = undefined
      this.#mount?.remove()
      this.#mount = undefined
    })
  }

  #emit<T>(name: string, detail: T): void {
    this.dispatchEvent(new CustomEvent<T>(name, { detail, bubbles: true, composed: true }))
  }

  #render(): void {
    if (this.#pending || !this.#root) return
    this.#pending = true
    queueMicrotask(() => {
      this.#pending = false
      this.#draw()
    })
  }

  #draw(): void {
    if (!this.#root) return
    const { allowStop = true, allowDelete = true, ...options } = this.#options
    const theme = this.theme
    this.#root.render(
      createElement(DeviceModels, {
        ...options,
        models: this.#models,
        statuses: this.#statuses,
        ...(this.#selected ? { selected: this.#selected } : {}),
        ...(this.#labels ? { labels: this.#labels } : {}),
        ...(theme ? { theme } : {}),
        // The one moment the page may start a download: the consent's confirm button.
        onDownload: (id: string, consent: DeviceModelConsent) =>
          this.#emit<DeviceDownloadDetail>(EVENT_DEVICE_DOWNLOAD, {
            id,
            bytes: consent.bytes,
            totalAfter: consent.totalAfter,
          }),
        onConsentOpen: (id: string) => this.#emit<DeviceModelDetail>(EVENT_DEVICE_CONSENT, { id }),
        ...(allowStop
          ? { onStop: (id: string) => this.#emit<DeviceModelDetail>(EVENT_DEVICE_STOP, { id }) }
          : {}),
        ...(allowDelete
          ? {
              onDelete: (id: string) => this.#emit<DeviceModelDetail>(EVENT_DEVICE_DELETE, { id }),
            }
          : {}),
      }),
    )
  }
}

/**
 * Defines the element under `tagName` (default `dd-device-models`) - never twice: a name already
 * defined is left as it is and its class returned. Nothing on a server.
 */
export const defineDeviceModels = (
  tagName: string = DEVICE_MODELS_TAG,
): typeof DeviceModelsElement | undefined => {
  if (typeof customElements === 'undefined') return undefined
  const existing = customElements.get(tagName)
  if (existing) {
    if (!(existing.prototype instanceof DeviceModelsElement) && existing !== DeviceModelsElement)
      console.warn(`<${tagName}> is already defined by another element; left as it is`)
    return existing as typeof DeviceModelsElement
  }
  class DefinedDeviceModels extends DeviceModelsElement {}
  customElements.define(tagName, DefinedDeviceModels)
  return DefinedDeviceModels
}
