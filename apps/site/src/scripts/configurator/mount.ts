// The configurator itself, loaded by ChatConfigurator.astro on "Open the configurator" only (a
// chunk of its own, with the element and the core): the controls (Parts, Design, Agent, Labels),
// the live <dd-agent-chat> fed by the scripted model (scenario.ts), and the code under them
// (codegen.ts). Plain DOM: the docs pages carry no framework, and the chat brings its own React.
// Its CSS (configurator.css) comes INSIDE this chunk, as text put in a <style> on mount: a CSS
// import here would be linked by Astro from every docs page. The poster's CSS is the component's.
import '@dudko.dev/agent-web-element'
import configuratorCss from './configurator.css?inline'
import type { AgentChatElement } from '@dudko.dev/agent-web-element/element'
import * as core from '@dudko.dev/agent-web'
import { defaultLabels } from '@dudko.dev/agent-web-ui'
import { AGENT_LABEL_LOCALES, loadAgentLabels } from '@dudko.dev/agent-web-ui/locales'
import { FRAMEWORKS, generate, previewTokens } from './codegen'
import { highlight } from './highlight'
import {
  COMMON_LABELS,
  FONTS,
  MODELS,
  PARTS,
  QUICK_TOKENS,
  SITE_COLOURS,
  defaultState,
  type ConfigState,
  type Framework,
  type Provider,
} from './options'
import { buildPreviewConfig, type ScenarioSwitches } from './scenario'
import { scenarioLang, scenarioWords } from './words'
import { PRESETS, presetIdOf, type Preset } from './presets'
import { TOKEN_GROUPS, type TokenControl } from './tokens'

type Attrs = Record<string, string | boolean | number | undefined | ((e: Event) => void)>
const h = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string | false | undefined)[]
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v)
    else if (k === 'class') el.className = String(v)
    else if (v === true) el.setAttribute(k, '')
    else el.setAttribute(k, String(v))
  }
  for (const c of children) if (c !== false && c !== undefined) el.append(c)
  return el
}

const TABS = ['Parts', 'Design', 'Agent', 'Labels'] as const
type Tab = (typeof TABS)[number]

const langName = (tag: string) => {
  try {
    const own = new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag
    return own.charAt(0).toLocaleUpperCase(tag) + own.slice(1)
  } catch {
    return tag
  }
}

/**
 * A hook for the site's e2e only (`window.__CCFG_TEST__`, set by an init script): a faster pace
 * and a shorter wait before the run answers its own question. Nothing sets it on the site.
 */
interface TestHook {
  pace?: number
  autoAnswerMs?: number
}
const testHook = (): TestHook => (globalThis as { __CCFG_TEST__?: TestHook }).__CCFG_TEST__ ?? {}

/** How long the run waits on its question before it answers it itself (unless someone clicks). */
const AUTO_ANSWER_MS = 3500

export interface MountOptions {
  /** The code tab shown first: the React page shows React, the element's page the element. */
  framework: Framework
  /** The tab of the controls shown first (the styling page opens Design). */
  tab?: 'parts' | 'design' | 'agent' | 'labels'
}

const addStyles = () => {
  if (document.getElementById('ccfg-styles')) return
  const style = document.createElement('style')
  style.id = 'ccfg-styles'
  style.textContent = configuratorCss
  document.head.append(style)
}

export const mountConfigurator = (root: HTMLElement, opts: MountOptions) => {
  addStyles()
  const state: ConfigState = defaultState()
  let tab: Tab = TABS.find((t) => t.toLowerCase() === opts.tab) ?? 'Parts'
  let framework: Framework = opts.framework
  let languageLabels: Record<string, unknown> = {}
  const hook = testHook()
  const pace = hook.pace ?? 30
  const autoAnswerMs = hook.autoAnswerMs ?? AUTO_ANSWER_MS

  // ── the preview ──────────────────────────────────────────────────────────────────────────
  const chat = document.createElement('dd-agent-chat') as AgentChatElement
  chat.className = 'ccfg__chat'
  const status = h('span', { class: 'ccfg__status', role: 'status' }, 'Starting…')
  const replay = h(
    'button',
    { type: 'button', class: 'ccfg__ghost', onclick: () => void rebuild() },
    'Replay',
  )
  const stage = h('div', { class: 'ccfg__stage' }, chat)
  const preview = h('section', { class: 'ccfg__preview', 'aria-label': 'Live preview' })

  let files: InstanceType<typeof core.VirtualFileSystem> | undefined
  let runNext = false
  const switches = (): ScenarioSwitches => ({
    files: state.agent.files,
    tools: state.agent.tools,
    mcp: state.agent.mcp,
    skills: state.agent.skills,
    webSearch: state.agent.webSearch,
    images: state.agent.images,
    memory: state.agent.memory,
    askUser: state.agent.askUser,
    approval: state.agent.approval,
    maxToolCalls: state.agent.maxToolCalls,
    pace,
    words: scenarioWords(state.design.lang),
  })
  // Auto-play: the run answers its own question after a few seconds, so it reaches the consent
  // card with nobody touching it. Any click or key in the block takes over until the next replay.
  let takenOver = false
  let answerTimer: ReturnType<typeof setTimeout> | undefined
  const takeOver = (e: Event) => {
    if (!e.isTrusted || takenOver) return
    takenOver = true
    if (answerTimer !== undefined) {
      clearTimeout(answerTimer)
      answerTimer = undefined
      status.textContent = 'Your turn: answer the question'
    }
  }
  root.addEventListener('pointerdown', takeOver, true)
  root.addEventListener('keydown', takeOver, true)
  const answerItself = (tries = 20) => {
    answerTimer = undefined
    if (takenOver) return
    const options = chat.shadowRoot?.querySelectorAll<HTMLButtonElement>('.awr-question__option')
    const pick = options?.[1] ?? options?.[0]
    if (pick) pick.click()
    else if (tries > 0) answerTimer = setTimeout(() => answerItself(tries - 1), 100)
  }

  let playing = scenarioLang(state.design.lang)
  // The run under way first ends: a new agent does not end the old one's run (the chat keeps it
  // going on the agent it started with), and while it waits - on the consent card, say - a run
  // of the new agent would not start at all. So: stop it, wait until it is over, start a new
  // conversation, then the new agent. The newest call wins (`rebuilds`).
  let rebuilds = 0
  const runEnded = async () => {
    for (let i = 0; i < 200 && chat.status === 'running'; i += 1)
      await new Promise((r) => setTimeout(r, 10))
  }
  const rebuild = async () => {
    const mine = ++rebuilds
    clearTimeout(answerTimer)
    answerTimer = undefined
    takenOver = false
    runNext = false
    status.textContent = 'Starting the scenario…'
    if (chat.status === 'running') {
      chat.stop()
      await runEnded()
    }
    if (mine !== rebuilds) return
    chat.reset()
    playing = scenarioLang(state.design.lang)
    files = new core.VirtualFileSystem({ memory: true, namespace: 'configurator' })
    runNext = true
    applyParts()
    chat.config = buildPreviewConfig(core, switches(), files)
  }
  chat.addEventListener('dd-agent-ready', () => {
    if (!runNext) return
    runNext = false
    status.textContent = 'Playing the scenario'
    void chat.run(scenarioWords(state.design.lang).goal).then((result) => {
      // Not started (a run still going): say so rather than claim it plays.
      if (!result && chat.status !== 'running')
        status.textContent = 'Stopped - Replay to play again'
    })
  })
  chat.addEventListener('dd-agent-event', (e) => {
    const event = (e as CustomEvent<{ event: { type: string } }>).detail.event
    if (event.type === 'user.question-asked' && !takenOver) {
      status.textContent = 'The agent asks - it answers itself in a moment, or click to answer'
      answerTimer = setTimeout(() => answerItself(), autoAnswerMs)
    }
    if (event.type === 'user.question-answered') status.textContent = 'Playing the scenario'
  })
  chat.addEventListener('dd-agent-approval-requested', () => {
    status.textContent = 'Waiting for your consent'
  })
  chat.addEventListener('dd-agent-run-end', () => {
    status.textContent = 'Done - Replay, or type a message'
  })

  const applyDesign = () => {
    const d = state.design
    // The preset by its id (its tokens on the element's host), then the choices made on top.
    chat.preset = presetIdOf(d.preset)
    chat.theme = d.theme
    chat.skin = d.skin
    chat.chatTitle = d.title
    if (d.lang === 'en') chat.removeAttribute('lang')
    else chat.setAttribute('lang', d.lang)
    // Every token the preview takes comes from `previewTokens` (the code's own, plus the site's
    // look), set on the element itself - what a page's rule on <dd-agent-chat> does - and every
    // one not in it removed, so no value of an earlier choice is left behind.
    const st = chat.style
    const tokens = previewTokens(state)
    for (const name of [...st].filter((n) => n.startsWith('--awr-')))
      if (!(name in tokens)) st.removeProperty(name)
    for (const [name, value] of Object.entries(tokens)) st.setProperty(name, value)
    stage.dataset.skin = d.skin
    stage.dataset.theme = d.theme
    // The frame around the chat follows its corners: outer = inner + gap (+ the frame's border).
    preview.style.setProperty('--ccfg-r', tokens['--awr-radius'] ?? `${d.radius}px`)
    // Glass: the person's background colour is the canvas of the picture behind the glass.
    const canvas = d.tokens['--awr-glass-canvas'] || d.bg
    if (d.skin === 'glass' && canvas) stage.style.setProperty('--ccfg-glass-canvas', canvas)
    else stage.style.removeProperty('--ccfg-glass-canvas')
  }
  const applyParts = () => {
    const options: Record<string, boolean> = {}
    const composer: Record<string, boolean> = {}
    for (const p of PARTS) {
      if (p.where === 'options') options[p.key] = state.parts[p.key]
      if (p.where === 'composer') composer[p.key] = state.parts[p.key]
    }
    chat.options = options
    chat.composer = state.parts.composer ? composer : false
    chat.history = state.parts.history
    chat.files = state.parts.files ? files : undefined
  }
  const applyLabels = () => {
    const own = Object.fromEntries(Object.entries(state.labels).filter(([, v]) => v))
    chat.labels = Object.keys(own).length ? own : undefined
  }

  // ── controls ─────────────────────────────────────────────────────────────────────────────
  const field = (label: string, control: Node, hint?: string) =>
    h(
      'label',
      { class: 'ccfg__field' },
      h('span', { class: 'ccfg__label' }, label),
      control,
      hint ? h('span', { class: 'ccfg__hint' }, hint) : undefined,
    )

  const toggle = (
    name: string,
    hint: string,
    value: boolean,
    set: (v: boolean) => void,
    code = true,
  ) => {
    const input = h('input', { type: 'checkbox', role: 'switch', checked: value })
    input.addEventListener('change', () => set(input.checked))
    return h(
      'label',
      { class: 'ccfg__switch' },
      input,
      h('span', { class: 'ccfg__track', 'aria-hidden': 'true' }),
      h(
        'span',
        { class: 'ccfg__switch-text' },
        h(code ? 'code' : 'span', {}, name),
        h('small', {}, hint),
      ),
    )
  }

  const segmented = <T extends string>(
    name: string,
    choices: [T, string][],
    value: T,
    set: (v: T) => void,
  ) => {
    const group = h('div', { class: 'ccfg__seg', role: 'radiogroup', 'aria-label': name })
    for (const [v, label] of choices) {
      const b = h(
        'button',
        { type: 'button', role: 'radio', 'aria-checked': String(v === value) },
        label,
      )
      b.addEventListener('click', () => {
        for (const o of group.children) o.setAttribute('aria-checked', String(o === b))
        set(v)
      })
      group.append(b)
    }
    // Not a <label>: it would name the first button after the whole group.
    return h('div', { class: 'ccfg__field' }, h('span', { class: 'ccfg__label' }, name), group)
  }

  const select = (options: [string, string][], value: string, set: (v: string) => void) => {
    const s = h('select', { class: 'ccfg__select' })
    for (const [v, label] of options)
      s.append(h('option', { value: v, selected: v === value }, label))
    s.addEventListener('change', () => set(s.value))
    return s
  }

  const colour = (name: string, key: 'accent' | 'bg' | 'fg', swatches: string[]) => {
    const fallback = { accent: SITE_COLOURS.accent, bg: SITE_COLOURS.bg, fg: SITE_COLOURS.fg }[key]
    const input = h('input', {
      type: 'color',
      value: state.design[key] || fallback,
      'aria-label': name,
    })
    const value = h('code', { class: 'ccfg__hex' }, state.design[key] || 'default')
    const setTo = (v: string) => {
      state.design[key] = v
      quick(key)
      if (key === 'fg') delete state.design.tokens['--awr-icon']
      value.textContent = v || 'default'
      if (v) input.value = v
      changed('design')
    }
    input.addEventListener('input', () => setTo(input.value))
    const row = h('div', { class: 'ccfg__colour' }, input, value)
    for (const s of swatches)
      row.append(
        h('button', {
          type: 'button',
          class: 'ccfg__swatch',
          style: `--sw:${s}`,
          'aria-label': `${name} ${s}`,
          onclick: () => setTo(s),
        }),
      )
    row.append(
      h(
        'button',
        { type: 'button', class: 'ccfg__ghost ccfg__reset', onclick: () => setTo('') },
        'Reset',
      ),
    )
    return h('div', { class: 'ccfg__field' }, h('span', { class: 'ccfg__label' }, name), row)
  }

  const group = (title: string, ...children: Node[]) =>
    h('fieldset', { class: 'ccfg__group' }, h('legend', {}, title), ...children)

  const partsPanel = () => {
    const groups = new Map<string, Node[]>()
    for (const p of PARTS) {
      const list = groups.get(p.group) ?? []
      list.push(
        toggle(
          p.where === 'composer' ? `composer.${p.key}` : p.key,
          p.hint,
          state.parts[p.key],
          (v) => {
            state.parts[p.key] = v
            changed('parts')
          },
        ),
      )
      groups.set(p.group, list)
    }
    return [...groups].map(([title, list]) => group(title, ...list))
  }

  /** A quick choice made: the token control of the same name gives way (a preset stays the base). */
  const quick = (key: keyof typeof QUICK_TOKENS) => {
    delete state.design.tokens[QUICK_TOKENS[key]]
  }

  // ── presets and every token ──────────────────────────────────────────────────────────────
  /**
   * A preset is the BASE of the look: the chat takes it by its id (`preset`), the person's own
   * changes go on top of it (`tokens` holds only those), and the code writes `preset="…"` plus
   * them. It stays until another preset or "Reset the look".
   */
  const applyPreset = (p: Preset) => {
    const keep = { lang: state.design.lang, title: state.design.title }
    const radius = parseInt(p.tokens['--awr-radius'] ?? '', 10)
    state.design = {
      ...defaultState().design,
      ...keep,
      skin: p.skin,
      theme: p.theme,
      radius: Number.isFinite(radius) ? radius : defaultState().design.radius,
      tokens: {},
      preset: p.id,
    }
    changed('design')
    drawPanel()
  }
  const resetDesign = () => {
    const keep = { lang: state.design.lang, title: state.design.title }
    state.design = { ...defaultState().design, ...keep }
    changed('design')
    drawPanel()
  }
  const presetsRow = () => {
    const row = h('div', { class: 'ccfg__presets', role: 'group', 'aria-label': 'Presets' })
    for (const p of PRESETS) {
      const t = p.tokens
      const surface = t['--awr-bg'] ?? t['--awr-glass-canvas'] ?? '#111'
      const ink = t['--awr-fg'] ?? t['--awr-glass-fg'] ?? '#eee'
      const accent = t['--awr-accent'] ?? t['--awr-glass-accent'] ?? '#888'
      row.append(
        h(
          'button',
          {
            type: 'button',
            class: `ccfg__preset${p.skin === 'glass' ? ' is-glass' : ''}`,
            'aria-pressed': String(state.design.preset === p.id),
            title: p.mood,
            'data-preset': p.id,
            style: `--pv-bg:${surface};--pv-fg:${ink};--pv-ac:${accent};--pv-r:${Math.min(parseInt(t['--awr-radius'] ?? '12', 10), 12)}px;--pv-font:${t['--awr-font'] ?? 'inherit'}`,
            onclick: () => applyPreset(p),
          },
          h('span', { class: 'ccfg__preset-art', 'aria-hidden': 'true' }, h('i'), h('b'), 'Aa'),
          h('span', { class: 'ccfg__preset-name' }, p.name),
        ),
      )
    }
    return h(
      'div',
      { class: 'ccfg__field' },
      h(
        'div',
        { class: 'ccfg__presets-head' },
        h('span', { class: 'ccfg__label' }, 'Presets'),
        h(
          'button',
          { type: 'button', class: 'ccfg__ghost ccfg__reset', onclick: resetDesign },
          'Reset the look',
        ),
      ),
      row,
    )
  }

  /** What a token is now on the chat (its own or the default), as the browser computes it. */
  const currentOf = (name: string) => getComputedStyle(chat).getPropertyValue(name).trim()
  const paint = document.createElement('canvas').getContext('2d')
  /** A colour as #rrggbb and its alpha (0-1), whatever CSS colour it is written in. */
  const rgbaOf = (value: string): { hex: string; alpha: number } => {
    if (!paint) return { hex: '#000000', alpha: 1 }
    paint.fillStyle = '#000000'
    paint.fillStyle = value
    const v = String(paint.fillStyle)
    if (v.startsWith('#')) return { hex: v, alpha: 1 }
    const m = /rgba?\(([^)]+)\)/.exec(v)
    if (!m) return { hex: '#000000', alpha: 1 }
    const [r, g, b, a = '1'] = m[1]!.split(/[\s,/]+/).filter(Boolean)
    const x = (n: string) => Math.round(Number(n)).toString(16).padStart(2, '0')
    return { hex: `#${x(r!)}${x(g!)}${x(b!)}`, alpha: Number(a) }
  }
  const setToken = (name: string, value: string) => {
    if (value) state.design.tokens[name] = value
    else delete state.design.tokens[name]
    changed('design')
  }
  /** The marks of the Design tab that follow the state: the chosen preset, what each group changed. */
  const refreshMarks = () => {
    for (const b of panel.querySelectorAll<HTMLElement>('.ccfg__preset'))
      b.setAttribute('aria-pressed', String(b.dataset.preset === state.design.preset))
    for (const g of TOKEN_GROUPS) {
      const el = panel.querySelector(`details[data-group="${g.id}"]`)
      if (!el) continue
      const set = g.tokens.filter((c) => state.design.tokens[c.name]).length
      el.querySelector('summary small')!.textContent = set ? `${set} changed` : `${g.tokens.length}`
      for (const row of el.querySelectorAll<HTMLElement>('[data-token]'))
        row.classList.toggle('is-set', Boolean(state.design.tokens[row.dataset.token!]))
    }
  }
  const tokenControl = (c: TokenControl): HTMLElement => {
    const own = state.design.tokens[c.name] ?? ''
    const shown = own || currentOf(c.name)
    const out = h('code', { class: 'ccfg__hex' }, own || 'default')
    const reset = h(
      'button',
      {
        type: 'button',
        class: 'ccfg__tok-reset',
        'aria-label': `Reset ${c.name}`,
        title: 'Back to the default',
        onclick: () => {
          setToken(c.name, '')
          drawPanel()
        },
      },
      '×',
    )
    let input: HTMLElement
    if (c.kind === 'colour' || c.kind === 'alpha') {
      const { hex, alpha } = rgbaOf(shown)
      const picker = h('input', { type: 'color', value: hex, 'aria-label': c.name })
      const opacity = h('input', {
        type: 'range',
        min: 0,
        max: 100,
        step: 1,
        value: Math.round(alpha * 100),
        'aria-label': `${c.name} opacity`,
      })
      const write = () => {
        const p = picker as HTMLInputElement
        const o = Number((opacity as HTMLInputElement).value) / 100
        const hexv = p.value
        const v =
          c.kind === 'alpha'
            ? `rgb(${parseInt(hexv.slice(1, 3), 16)} ${parseInt(hexv.slice(3, 5), 16)} ${parseInt(hexv.slice(5, 7), 16)} / ${o})`
            : hexv
        out.textContent = v
        setToken(c.name, v)
      }
      picker.addEventListener('input', write)
      opacity.addEventListener('input', write)
      input = h('div', { class: 'ccfg__tok-colour' }, picker, c.kind === 'alpha' ? opacity : false)
    } else if (c.kind === 'length' || c.kind === 'number') {
      const n = parseFloat(shown)
      const r = h('input', {
        type: 'range',
        min: c.min!,
        max: c.max!,
        step: c.step ?? 1,
        value: Number.isFinite(n) ? n : c.min!,
        'aria-label': c.name,
      })
      r.addEventListener('input', () => {
        const v = `${(r as HTMLInputElement).value}${c.unit ?? ''}`
        out.textContent = v
        setToken(c.name, v)
      })
      input = r
    } else {
      const t = h('input', {
        type: 'text',
        class: 'ccfg__input',
        value: own,
        placeholder: shown,
        'aria-label': c.name,
        spellcheck: 'false',
      })
      t.addEventListener('input', () => {
        out.textContent = (t as HTMLInputElement).value || 'default'
        setToken(c.name, (t as HTMLInputElement).value.trim())
      })
      input = t
    }
    return h(
      'div',
      { class: `ccfg__tok${own ? ' is-set' : ''}`, 'data-token': c.name },
      h('span', { class: 'ccfg__tok-label' }, c.label, h('code', {}, c.name)),
      h('div', { class: 'ccfg__tok-row' }, input, out, reset),
    )
  }
  const tokenGroups = () =>
    TOKEN_GROUPS.filter((g) => !g.glass || state.design.skin === 'glass').map((g) => {
      const set = g.tokens.filter((c) => state.design.tokens[c.name]).length
      const details = h(
        'details',
        { class: 'ccfg__tokens', 'data-group': g.id },
        h(
          'summary',
          {},
          h('span', {}, g.title),
          h('small', {}, set ? `${set} changed` : `${g.tokens.length}`),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'ccfg__ghost ccfg__tok-group-reset',
            onclick: () => {
              for (const c of g.tokens) delete state.design.tokens[c.name]
              changed('design')
              drawPanel()
            },
          },
          `Reset ${g.title.toLowerCase()}`,
        ),
        ...g.tokens.map(tokenControl),
      )
      if (openGroups.has(g.id)) details.setAttribute('open', '')
      details.addEventListener('toggle', () => {
        if (details.open) openGroups.add(g.id)
        else openGroups.delete(g.id)
      })
      return details
    })
  const openGroups = new Set<string>()

  const designPanel = () => [
    presetsRow(),
    group(
      'Look',
      segmented(
        'Skin',
        [
          ['default', 'Standard'],
          ['glass', 'Glass'],
        ],
        state.design.skin,
        (v) => {
          state.design.skin = v
          changed('design')
          // The glass groups of the token controls come and go with the skin.
          drawPanel()
        },
      ),
      segmented(
        'Theme',
        [
          ['dark', 'Dark'],
          ['light', 'Light'],
          ['auto', 'Auto'],
        ],
        state.design.theme,
        (v) => {
          state.design.theme = v
          changed('design')
        },
      ),
      segmented(
        'Density',
        [
          ['compact', 'Compact'],
          ['default', 'Default'],
          ['roomy', 'Roomy'],
        ],
        state.design.density,
        (v) => {
          state.design.density = v
          quick('density')
          changed('design')
        },
      ),
    ),
    group(
      'Colours',
      colour('Accent', 'accent', ['#2f9fe0', '#0a7f5a', '#e5484d', '#8e4ec6', '#f76b15']),
      colour('Background', 'bg', ['#0b101a', '#ffffff', '#fbfaf7']),
      colour('Text', 'fg', ['#e8ecf3', '#1a1a1a']),
    ),
    group(
      'Type and shape',
      (() => {
        const out = h('output', {}, `${state.design.radius}px`)
        const r = h('input', {
          type: 'range',
          min: 0,
          max: 24,
          step: 1,
          value: state.design.radius,
        })
        r.addEventListener('input', () => {
          state.design.radius = Number(r.value)
          quick('radius')
          out.textContent = `${r.value}px`
          changed('design')
        })
        return field('Radius', h('div', { class: 'ccfg__range' }, r, out))
      })(),
      field(
        'Font',
        select(
          FONTS.map((f) => [f.id, f.label]),
          state.design.font,
          (v) => {
            state.design.font = v
            quick('font')
            changed('design')
          },
        ),
      ),
    ),
    group(
      'Words',
      field(
        'Language',
        select(
          AGENT_LABEL_LOCALES.map((t) => [t, `${langName(t)} (${t})`]),
          state.design.lang,
          (v) => {
            state.design.lang = v
            void loadAgentLabels(v).then((l) => {
              languageLabels = l as Record<string, unknown>
              if (tab === 'Labels') drawPanel()
            })
            // The run's own words follow (en, ru, de, es, fr): play it again in them.
            changed(scenarioLang(v) === playing ? 'design' : 'agent')
          },
        ),
        '33 languages, each loaded when picked; the run itself in en, ru, de, es or fr',
      ),
      (() => {
        const t = h('input', { type: 'text', class: 'ccfg__input', value: state.design.title })
        t.addEventListener('input', () => {
          state.design.title = t.value
          changed('design')
        })
        return field('Title', t)
      })(),
    ),
    group(
      'Every token',
      h(
        'p',
        { class: 'ccfg__note' },
        'Each --awr-* token of the chat, by part. The code writes only the ones you change.',
      ),
      ...tokenGroups(),
    ),
  ]

  const stageModel = (name: 'planner' | 'executor' | 'synthesizer', label: string) => {
    const m = state.agent[name]
    const models = h('div', {})
    const drawModels = () =>
      models.replaceChildren(
        select(
          MODELS[m.provider].map((x) => [x, x]),
          m.model,
          (v) => {
            m.model = v
            changed('code')
          },
        ),
      )
    drawModels()
    return h(
      'div',
      { class: 'ccfg__stage-model' },
      h('span', { class: 'ccfg__label' }, label),
      select(
        [
          ['google', 'Google'],
          ['anthropic', 'Anthropic'],
          ['openai', 'OpenAI'],
        ],
        m.provider,
        (v) => {
          m.provider = v as Provider
          m.model = MODELS[m.provider][0]
          drawModels()
          changed('code')
        },
      ),
      models,
    )
  }

  const agentSwitch = (
    key: keyof ScenarioSwitches & keyof ConfigState['agent'],
    name: string,
    hint: string,
  ) =>
    toggle(
      name,
      hint,
      state.agent[key] as boolean,
      (v) => {
        ;(state.agent[key] as boolean) = v
        changed('agent')
      },
      false,
    )

  const num = (
    name: string,
    key: 'maxToolCalls' | 'maxIterations' | 'maxTotalTokens',
    hint: string,
  ) => {
    const i = h('input', {
      type: 'number',
      min: 0,
      class: 'ccfg__input',
      value: state.agent[key],
      inputmode: 'numeric',
    })
    i.addEventListener('change', () => {
      state.agent[key] = Math.max(0, Number(i.value) || 0)
      changed(key === 'maxToolCalls' ? 'agent' : 'code')
    })
    return field(name, i, hint)
  }

  const agentPanel = () => [
    group(
      'Models per stage',
      h('p', { class: 'ccfg__note' }, 'The preview runs a scripted model; these go into the code.'),
      stageModel('planner', 'Planner'),
      stageModel('executor', 'Executor'),
      stageModel('synthesizer', 'Synthesizer'),
    ),
    group(
      'Features',
      agentSwitch('files', 'Files', 'a workspace and fs_* tools'),
      agentSwitch('tools', 'Your tools', 'your app’s own; the preview has two pretend ones'),
      agentSwitch('mcp', 'MCP server', 'a remote server’s tools'),
      agentSwitch('skills', 'Skills', 'SKILL.md bundles'),
      agentSwitch('webSearch', 'Web search', 'the web_search tool'),
      agentSwitch('images', 'Pictures', 'generate_image'),
      agentSwitch('memory', 'Memory', 'context kept across turns'),
      agentSwitch('askUser', 'Questions', 'ask_user with choices'),
    ),
    group(
      'Behaviour',
      segmented(
        'Approval',
        [
          ['ask-writes', 'Ask before writes'],
          ['ask-all', 'Ask every call'],
          ['autopilot', 'Autopilot'],
          ['read-only', 'Read-only'],
        ],
        state.agent.approval,
        (v) => {
          state.agent.approval = v
          changed('agent')
        },
      ),
      segmented(
        'Mode',
        [
          ['plan', 'Plan'],
          ['orchestrator', 'Orchestrator'],
          ['auto', 'Auto'],
        ],
        state.agent.mode,
        (v) => {
          state.agent.mode = v
          changed('code')
        },
      ),
      h('p', { class: 'ccfg__note' }, 'The preview always plays the plan.'),
    ),
    group(
      'Limits',
      num('Tool calls per run', 'maxToolCalls', 'maxToolCalls'),
      num('Rounds', 'maxIterations', 'maxIterations'),
      num('Tokens per run', 'maxTotalTokens', 'limits.maxTotalTokens - 0 is no cap'),
    ),
  ]

  let labelFilter = ''
  const labelsPanel = () => {
    const merged = { ...(defaultLabels as unknown as Record<string, unknown>), ...languageLabels }
    const keys = Object.keys(merged).filter((k) => typeof merged[k] === 'string')
    const ordered = [
      ...COMMON_LABELS.filter((k) => keys.includes(k)),
      ...keys.filter((k) => !COMMON_LABELS.includes(k)),
    ]
    const list = h('div', { class: 'ccfg__labels' })
    const draw = () => {
      const f = labelFilter.toLowerCase()
      const shown = ordered.filter(
        (k) => !f || k.toLowerCase().includes(f) || String(merged[k]).toLowerCase().includes(f),
      )
      list.replaceChildren(
        ...shown.slice(0, 60).map((k) => {
          const i = h('input', {
            type: 'text',
            class: 'ccfg__input',
            value: state.labels[k] ?? '',
            placeholder: String(merged[k]),
            'aria-label': k,
          })
          i.addEventListener('input', () => {
            state.labels[k] = i.value
            row.classList.toggle('is-set', Boolean(i.value))
            changed('labels')
          })
          const row = h(
            'label',
            { class: `ccfg__label-row${state.labels[k] ? ' is-set' : ''}` },
            h('code', {}, k),
            i,
          )
          return row
        }),
        h(
          'p',
          { class: 'ccfg__note' },
          `${shown.length} of ${ordered.length} labels${shown.length > 60 ? ' - search to find the rest' : ''}`,
        ),
      )
    }
    const search = h('input', {
      type: 'search',
      class: 'ccfg__input',
      placeholder: 'Search 214 labels',
      value: labelFilter,
      'aria-label': 'Search the labels',
    })
    search.addEventListener('input', () => {
      labelFilter = search.value
      draw()
    })
    draw()
    return [
      h(
        'div',
        { class: 'ccfg__labels-head' },
        search,
        h(
          'button',
          {
            type: 'button',
            class: 'ccfg__ghost',
            onclick: () => {
              state.labels = {}
              drawPanel()
              changed('labels')
            },
          },
          'Reset all',
        ),
      ),
      list,
    ]
  }

  const tablist = h('div', { class: 'ccfg__tabs', role: 'tablist', 'aria-label': 'Settings' })
  const panel = h('div', { class: 'ccfg__panel', role: 'tabpanel' })
  const drawPanel = () => {
    for (const b of tablist.children) b.setAttribute('aria-selected', String(b.textContent === tab))
    const body = { Parts: partsPanel, Design: designPanel, Agent: agentPanel, Labels: labelsPanel }[
      tab
    ]()
    panel.replaceChildren(...body)
  }
  for (const t of TABS)
    tablist.append(
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          onclick: () => {
            tab = t
            drawPanel()
          },
        },
        t,
      ),
    )

  // On a phone the controls fold under one button; on a wider screen they are always there.
  const controls = h('section', { class: 'ccfg__controls', 'aria-label': 'Configure the chat' })
  const fold = h(
    'button',
    {
      type: 'button',
      class: 'ccfg__fold',
      'aria-expanded': 'false',
      onclick: () => {
        const open = controls.classList.toggle('is-unfolded')
        fold.setAttribute('aria-expanded', String(open))
      },
    },
    h('span', {}, 'Settings'),
    h('small', {}, 'Parts · Design · Agent · Labels'),
  )
  controls.append(fold, h('div', { class: 'ccfg__controls-body' }, tablist, panel))

  // ── code ─────────────────────────────────────────────────────────────────────────────────
  const codeTabs = h('div', {
    class: 'ccfg__tabs ccfg__tabs--code',
    role: 'tablist',
    'aria-label': 'Code',
  })
  const pre = h('pre', { class: 'ccfg__pre', tabindex: 0 }, h('code', {}))
  const copy = h('button', { type: 'button', class: 'ccfg__ghost ccfg__copy' }, 'Copy')
  copy.addEventListener('click', () => {
    void navigator.clipboard?.writeText(generate(state, framework)).then(() => {
      copy.textContent = 'Copied'
      setTimeout(() => (copy.textContent = 'Copy'), 1500)
    })
  })
  for (const f of FRAMEWORKS)
    codeTabs.append(
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          'data-fw': f.id,
          onclick: () => {
            framework = f.id
            drawCode()
          },
        },
        f.label,
      ),
    )
  const drawCode = () => {
    for (const b of codeTabs.children)
      b.setAttribute('aria-selected', String((b as HTMLElement).dataset.fw === framework))
    pre.firstElementChild!.innerHTML = highlight(generate(state, framework))
  }

  // ── wiring ───────────────────────────────────────────────────────────────────────────────
  let rebuildTimer: ReturnType<typeof setTimeout> | undefined
  function changed(what: 'parts' | 'design' | 'agent' | 'labels' | 'code') {
    if (what === 'design' || what === 'agent') {
      applyDesign()
      if (tab === 'Design') refreshMarks()
    }
    if (what === 'parts') applyParts()
    if (what === 'labels') applyLabels()
    if (what === 'agent') {
      clearTimeout(rebuildTimer)
      rebuildTimer = setTimeout(() => void rebuild(), 300)
    }
    drawCode()
  }

  const wide = h(
    'button',
    { type: 'button', class: 'ccfg__ghost ccfg__wide', 'aria-pressed': 'false' },
    'Wide view',
  )
  // Wide view: the block moves under <body> while it is open - inside Starlight's main column its
  // z-index cannot climb over the sidebars - and back to its place (a placeholder) after.
  const placeholder = document.createComment('chat configurator')
  const setWide = (on: boolean) => {
    if (on && !placeholder.parentNode) {
      root.before(placeholder)
      document.body.append(root)
    } else if (!on && placeholder.parentNode) {
      placeholder.replaceWith(root)
    }
    root.classList.toggle('is-wide', on)
    document.documentElement.classList.toggle('ccfg-wide-open', on)
    wide.setAttribute('aria-pressed', String(on))
    wide.textContent = on ? 'Close wide view' : 'Wide view'
    // Moving the block takes the focus off the button: give it back, so the keyboard stays here.
    wide.focus()
    if (on) document.addEventListener('keydown', onEscape)
    else document.removeEventListener('keydown', onEscape)
  }
  // On the document while wide: Escape closes it wherever the focus is (a click in the chat, or
  // none at all). A key the chat used (its own menu, a dialog) is left to it.
  const onEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && root.classList.contains('is-wide') && !e.defaultPrevented)
      setWide(false)
  }
  wide.addEventListener('click', () => setWide(!root.classList.contains('is-wide')))
  const scrim = h('div', { class: 'ccfg__wide-scrim', onclick: () => setWide(false) })
  preview.append(
    h(
      'div',
      { class: 'ccfg__bar' },
      h('span', { class: 'ccfg__badge' }, 'Scripted · no key'),
      status,
      replay,
      wide,
    ),
    stage,
  )

  root.replaceChildren(
    scrim,
    h(
      'div',
      { class: 'ccfg__frame' },
      h('div', { class: 'ccfg__workbench' }, controls, preview),
      h(
        'section',
        { class: 'ccfg__code', 'aria-label': 'The code' },
        h('div', { class: 'ccfg__code-head' }, codeTabs, copy),
        pre,
      ),
    ),
  )
  root.classList.add('is-open')

  // The docs' support bubble sits over the bottom right corner of the window - over this chat's
  // send button, or a control, while the block is on screen. It steps aside meanwhile
  // (configurator.css), and is back as soon as the block scrolls away; an open support chat is
  // never touched.
  if ('IntersectionObserver' in window)
    new IntersectionObserver((entries) => {
      const on = entries.some((e) => e.isIntersecting)
      document.documentElement.classList.toggle('ccfg-chat-in-view', on)
    }).observe(root)

  drawPanel()
  drawCode()
  applyDesign()
  applyLabels()
  void rebuild()
}
