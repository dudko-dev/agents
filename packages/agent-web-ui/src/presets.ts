/**
 * Presets: a whole look of the chat in one value - a theme, a skin and the `--awr-*` tokens that
 * differ from the chat's defaults. Each was drawn as a concept (its `mood`), with surfaces in a
 * clear order (page < panel < card), the accent kept for what acts, states tuned to the palette,
 * and every text colour at WCAG AA or better over every surface it sits on. Pure data: the docs
 * site's configurator (Design → Presets) and `docs/styling.md`'s "Presets" show exactly these.
 *
 * A host applies one by its id: `<AgentChat preset="paper">`, `<dd-agent-chat preset="paper">`
 * (or `data-awr-preset` on the chat's root of a front end of its own, with the preset's `theme` /
 * `skin`). The tokens are `styles.css`' "Presets" section - one rule per preset, of one
 * attribute's weight, at the end of the sheet (`tests/presets.test.ts` holds it equal to these),
 * so a host's own rule on `.awr-chat` after the sheet, or its inline style, wins. The theme and
 * skin: `chatPresetLook` (what the host set explicitly wins). Or, without the attribute,
 * `chatPresetCss` writes a preset as a rule of the host's own.
 */
import type { AgentSkin, BuiltInAgentSkin } from './skin.js'

/** The ids of the presets (`CHAT_PRESETS`), in their order. */
export const CHAT_PRESET_IDS = [
  'graphite',
  'paper',
  'liquid',
  'frost',
  'terminal',
  'contrast',
  'orchid',
] as const

/** A preset's id: `<AgentChat preset>`, `<dd-agent-chat preset>`, `data-awr-preset`. */
export type ChatPresetId = (typeof CHAT_PRESET_IDS)[number]

/** One preset (`CHAT_PRESETS`). */
export interface ChatPreset {
  /** A stable id: `graphite`, `paper`, `liquid`, `frost`, `terminal`, `contrast`, `orchid`. */
  readonly id: ChatPresetId
  /** Its name, in English (a host names it in its own words). */
  readonly name: string
  /** One sentence: what the look is for. */
  readonly mood: string
  /** The skin to set on the chat (`data-awr-skin`; `default`: none). */
  readonly skin: BuiltInAgentSkin
  /** The scheme its colours are drawn for (`data-awr-theme`). */
  readonly theme: 'light' | 'dark'
  /** The `--awr-*` tokens that differ from the chat's defaults, by name. */
  readonly tokens: Readonly<Record<string, string>>
}

const SYSTEM = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const MONO = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace"

export const CHAT_PRESETS: readonly ChatPreset[] = [
  {
    id: 'graphite',
    name: 'Graphite',
    mood: 'A quiet desk at night: neutral graphite surfaces, one cool blue for what acts.',
    skin: 'default',
    theme: 'dark',
    tokens: {
      '--awr-bg': '#111317',
      '--awr-subtle': '#181b20',
      '--awr-card-bg': '#1b1f25',
      '--awr-assistant-bg': '#1d2128',
      '--awr-composer-bg': '#15181d',
      '--awr-code-bg': '#0c0e11',
      '--awr-border': '#262a31',
      '--awr-card-border': '#2d323b',
      '--awr-fg': '#e8eaef',
      '--awr-muted': '#a0a7b2',
      '--awr-icon': '#a9b0bb',
      '--awr-accent': '#6b96ff',
      '--awr-accent-fg': '#0a0f1c',
      '--awr-user-bg': '#26324d',
      '--awr-user-fg': '#eef2ff',
      '--awr-link': '#93b4ff',
      '--awr-focus': '#93b4ff',
      '--awr-ok': '#6fd39a',
      '--awr-warn': '#e9bd5f',
      '--awr-danger': '#f47c82',
      '--awr-danger-fg': '#1a0809',
      '--awr-radius': '14px',
      '--awr-radius-card': '12px',
      '--awr-radius-bubble': '16px',
      '--awr-shadow': '0 1px 0 rgb(255 255 255 / 0.03), 0 8px 24px rgb(0 0 0 / 0.25)',
      '--awr-font': SYSTEM,
    },
  },
  {
    id: 'paper',
    name: 'Paper',
    mood: 'A well-set printed page: warm paper and ink, a terracotta accent, a serif to read in.',
    skin: 'default',
    theme: 'light',
    tokens: {
      '--awr-bg': '#fbf7ef',
      '--awr-subtle': '#f4ede0',
      '--awr-card-bg': '#f6efe3',
      '--awr-assistant-bg': '#f2e9da',
      '--awr-composer-bg': '#fffdf8',
      '--awr-code-bg': '#efe6d6',
      '--awr-border': '#e4d8c3',
      '--awr-card-border': '#d9c9ae',
      '--awr-fg': '#2b2118',
      '--awr-muted': '#6b5b4a',
      '--awr-icon': '#6b5b4a',
      '--awr-accent': '#a84a24',
      '--awr-accent-fg': '#fffaf3',
      '--awr-user-bg': '#43342a',
      '--awr-user-fg': '#fbf7ef',
      '--awr-link': '#99401c',
      '--awr-focus': '#a84a24',
      '--awr-ok': '#3d7136',
      '--awr-warn': '#8f5a0b',
      '--awr-danger': '#a8261d',
      '--awr-danger-fg': '#fffaf3',
      '--awr-radius': '10px',
      '--awr-radius-card': '8px',
      '--awr-radius-bubble': '12px',
      '--awr-radius-control': '6px',
      '--awr-shadow': '0 1px 2px rgb(60 40 20 / 0.07)',
      '--awr-font': "'Iowan Old Style', 'Palatino Linotype', Palatino, Charter, Georgia, serif",
      '--awr-font-size': '15px',
    },
  },
  {
    id: 'liquid',
    name: 'Liquid glass',
    mood: 'Dark glass over colour: deep translucent panes, a lilac accent, a bright 1 px rim.',
    skin: 'glass',
    theme: 'dark',
    tokens: {
      '--awr-glass-fg': '#f6f4ff',
      '--awr-glass-muted': '#d4d0ec',
      '--awr-glass-accent': '#c9bcff',
      '--awr-glass-accent-fg': '#170f33',
      '--awr-glass-ok': '#8ff0b4',
      '--awr-glass-warn': '#ffd479',
      '--awr-glass-danger': '#ffb8c0',
      '--awr-glass-fill': 'rgb(16 18 32 / 0.42)',
      '--awr-glass-fill-strong': 'rgb(16 18 32 / 0.66)',
      '--awr-glass-subtle': 'rgb(36 38 64 / 0.5)',
      '--awr-glass-assistant': 'rgb(28 30 52 / 0.56)',
      '--awr-glass-highlight': 'rgb(255 255 255 / 0.3)',
      '--awr-glass-edge': 'rgb(255 255 255 / 0.16)',
      '--awr-glass-line': 'rgb(255 255 255 / 0.11)',
      '--awr-glass-tint-1': 'rgb(124 58 237 / 0.5)',
      '--awr-glass-tint-2': 'rgb(6 182 212 / 0.38)',
      '--awr-glass-canvas': '#0a0b16',
      '--awr-glass-blur': '28px',
      '--awr-glass-saturate': '190%',
      '--awr-radius': '22px',
      '--awr-radius-card': '16px',
      '--awr-radius-bubble': '18px',
      '--awr-radius-control': '10px',
    },
  },
  {
    id: 'frost',
    name: 'Frost',
    mood: 'Morning frost: bright milky panes over a pastel sky, ink-blue text, a cobalt accent.',
    skin: 'glass',
    theme: 'light',
    tokens: {
      '--awr-glass-fg': '#0f172a',
      '--awr-glass-muted': '#334155',
      '--awr-glass-accent': '#1d4ed8',
      '--awr-glass-accent-fg': '#ffffff',
      '--awr-glass-ok': '#166534',
      '--awr-glass-warn': '#854d0e',
      '--awr-glass-danger': '#9f1239',
      '--awr-glass-fill': 'rgb(255 255 255 / 0.55)',
      '--awr-glass-fill-strong': 'rgb(255 255 255 / 0.76)',
      '--awr-glass-subtle': 'rgb(241 245 252 / 0.62)',
      '--awr-glass-assistant': 'rgb(255 255 255 / 0.64)',
      '--awr-glass-highlight': 'rgb(255 255 255 / 0.95)',
      '--awr-glass-edge': 'rgb(255 255 255 / 0.8)',
      '--awr-glass-line': 'rgb(15 23 42 / 0.1)',
      '--awr-glass-tint-1': 'rgb(125 211 252 / 0.55)',
      '--awr-glass-tint-2': 'rgb(244 114 182 / 0.38)',
      '--awr-glass-canvas': '#eef3fb',
      '--awr-glass-blur': '24px',
      '--awr-glass-saturate': '170%',
      '--awr-radius': '20px',
      '--awr-radius-card': '14px',
      '--awr-radius-bubble': '16px',
    },
  },
  {
    id: 'terminal',
    name: 'Terminal',
    mood: 'A tuned terminal: phosphor green on near-black, all monospace, square and dense.',
    skin: 'default',
    theme: 'dark',
    tokens: {
      '--awr-bg': '#0a0e0b',
      '--awr-subtle': '#0f1511',
      '--awr-card-bg': '#0d130f',
      '--awr-assistant-bg': '#101813',
      '--awr-composer-bg': '#0a0e0b',
      '--awr-code-bg': '#060907',
      '--awr-border': '#1c2a21',
      '--awr-card-border': '#24392c',
      '--awr-fg': '#c9f5d2',
      '--awr-muted': '#80b08c',
      '--awr-icon': '#8fd3a0',
      '--awr-accent': '#3ddc63',
      '--awr-accent-fg': '#03140a',
      '--awr-user-bg': '#143322',
      '--awr-user-fg': '#d6fbe0',
      '--awr-link': '#7ef0a6',
      '--awr-focus': '#3ddc63',
      '--awr-ok': '#3ddc63',
      '--awr-warn': '#e6c85e',
      '--awr-danger': '#ff7a7a',
      '--awr-danger-fg': '#1a0505',
      '--awr-radius': '4px',
      '--awr-radius-card': '2px',
      '--awr-radius-bubble': '3px',
      '--awr-radius-control': '2px',
      '--awr-font': MONO,
      '--awr-mono': MONO,
      '--awr-font-size': '13px',
      '--awr-density': '0.8',
    },
  },
  {
    id: 'contrast',
    name: 'High contrast',
    mood: 'Legibility first: black on white, drawn edges, a strong blue and an orange focus ring.',
    skin: 'default',
    theme: 'light',
    tokens: {
      '--awr-bg': '#ffffff',
      '--awr-subtle': '#f1f1f1',
      '--awr-card-bg': '#ffffff',
      '--awr-assistant-bg': '#f1f1f1',
      '--awr-composer-bg': '#ffffff',
      '--awr-code-bg': '#f1f1f1',
      '--awr-border': '#4a4a4a',
      '--awr-card-border': '#000000',
      '--awr-fg': '#000000',
      '--awr-muted': '#2e2e2e',
      '--awr-icon': '#000000',
      '--awr-accent': '#0038b8',
      '--awr-accent-fg': '#ffffff',
      '--awr-user-bg': '#000000',
      '--awr-user-fg': '#ffffff',
      '--awr-link': '#0030a0',
      '--awr-focus': '#c2410c',
      '--awr-ok': '#0a5c28',
      '--awr-warn': '#7a3f00',
      '--awr-danger': '#a3001b',
      '--awr-danger-fg': '#ffffff',
      '--awr-radius': '8px',
      '--awr-radius-card': '6px',
      '--awr-radius-bubble': '10px',
      '--awr-radius-control': '6px',
      '--awr-font-size': '15px',
    },
  },
  {
    id: 'orchid',
    name: 'Orchid',
    mood: 'Friendly and soft: lavender surfaces, a rich violet, round corners and room to breathe.',
    skin: 'default',
    theme: 'light',
    tokens: {
      '--awr-bg': '#fcfaff',
      '--awr-subtle': '#f4effc',
      '--awr-card-bg': '#f6f1fe',
      '--awr-assistant-bg': '#f1eafd',
      '--awr-composer-bg': '#ffffff',
      '--awr-code-bg': '#efe7fb',
      '--awr-border': '#e6dbf6',
      '--awr-card-border': '#dccdf3',
      '--awr-fg': '#24163a',
      '--awr-muted': '#5d4c79',
      '--awr-icon': '#6a5888',
      '--awr-accent': '#7034e0',
      '--awr-accent-fg': '#ffffff',
      '--awr-user-bg': '#7034e0',
      '--awr-user-fg': '#ffffff',
      '--awr-link': '#6527d3',
      '--awr-focus': '#8b5cf6',
      '--awr-ok': '#13743a',
      '--awr-warn': '#94540a',
      '--awr-danger': '#b3203f',
      '--awr-danger-fg': '#ffffff',
      '--awr-radius': '22px',
      '--awr-radius-card': '18px',
      '--awr-radius-bubble': '20px',
      '--awr-radius-control': '12px',
      '--awr-shadow': '0 6px 18px rgb(76 29 149 / 0.08)',
      '--awr-font': "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif",
      '--awr-density': '1.1',
    },
  },
]

/** The preset of an id, or `undefined`. */
export const chatPresetOf = (id: string): ChatPreset | undefined =>
  CHAT_PRESETS.find((p) => p.id === id)

/**
 * A preset's id from what a host gave (a prop, an attribute): one of `CHAT_PRESET_IDS`, any case,
 * blanks around ignored; anything else - an unknown name, an empty string, not a string - is
 * `undefined` (no preset: the chat's own look).
 */
export const chatPresetIdOf = (value: unknown): ChatPresetId | undefined => {
  if (typeof value !== 'string') return undefined
  const id = value.trim().toLowerCase()
  return (CHAT_PRESET_IDS as readonly string[]).includes(id) ? (id as ChatPresetId) : undefined
}

/** A chat's scheme (`<AgentChat theme>`, `<dd-agent-chat theme>`). */
export type ChatTheme = 'auto' | 'light' | 'dark'

/**
 * The theme and the skin a chat draws with a preset: what the host set explicitly (`theme`,
 * `skin`: a prop, an attribute) wins over the preset's, and without either the chat's defaults
 * (`'auto'`, `'default'`). The preset's tokens stay under both (a base to tweak).
 */
export const chatPresetLook = (
  preset: Pick<ChatPreset, 'theme' | 'skin'> | undefined,
  explicit: { theme?: ChatTheme | undefined; skin?: AgentSkin | undefined } = {},
): { theme: ChatTheme; skin: AgentSkin } => ({
  theme: explicit.theme ?? preset?.theme ?? 'auto',
  skin: explicit.skin ?? preset?.skin ?? 'default',
})

/** The selector of a preset's rule in `styles.css`' "Presets" section. */
export const chatPresetSelector = (id: ChatPresetId): string =>
  `:where(.awr-chat, .awr-theme)[data-awr-preset='${id}']`

/**
 * A preset as the CSS a page writes: a comment naming its theme (and skin), and one rule on
 * `selector` (default `dd-agent-chat`, the element; `.awr-chat[data-awr-theme]` for `<AgentChat>`
 * or a front end of one's own, after the chat's sheet) with every token. The docs' "Presets"
 * section shows exactly this.
 */
export const chatPresetCss = (p: ChatPreset, selector = 'dd-agent-chat'): string =>
  [
    `/* ${p.name}: <dd-agent-chat theme="${p.theme}"${p.skin === 'default' ? '' : ` skin="${p.skin}"`}> */`,
    `${selector} {`,
    ...Object.entries(p.tokens).map(([k, v]) => `  ${k}: ${v};`),
    '}',
  ].join('\n')
