// Every `--awr-*` token of the chat's stylesheet (@dudko.dev/agent-web-ui's styles.css: its base
// token rule, the glass skin's palette and its knobs), grouped for the Design tab. Pure data.
// tests/configurator-tokens.test.ts reads the stylesheet and fails on a token missing here: a new
// token in the ui package gets a control (or a reason in TOKENS_WITHOUT_CONTROL) in the same change.

/** How a token is edited: a colour (with an alpha slider for `alpha`), a length, a number, text. */
export type TokenKind = 'colour' | 'alpha' | 'length' | 'number' | 'text'

export interface TokenControl {
  name: string
  label: string
  kind: TokenKind
  /** A length's or a number's range, and its unit (`px`, `ms`, `%`). */
  min?: number
  max?: number
  step?: number
  unit?: string
}

export interface TokenGroup {
  id: string
  title: string
  /** Shown with the glass skin only (they change nothing on the standard one). */
  glass?: boolean
  tokens: TokenControl[]
}

const c = (name: string, label: string): TokenControl => ({ name, label, kind: 'colour' })
const a = (name: string, label: string): TokenControl => ({ name, label, kind: 'alpha' })
const px = (name: string, label: string, min: number, max: number, step = 1): TokenControl => ({
  name,
  label,
  kind: 'length',
  min,
  max,
  step,
  unit: 'px',
})
const ms = (name: string, label: string): TokenControl => ({
  name,
  label,
  kind: 'length',
  min: 0,
  max: 800,
  step: 10,
  unit: 'ms',
})
const t = (name: string, label: string): TokenControl => ({ name, label, kind: 'text' })

export const TOKEN_GROUPS: TokenGroup[] = [
  {
    id: 'surfaces',
    title: 'Surfaces',
    tokens: [
      c('--awr-bg', 'Page (the chat)'),
      c('--awr-subtle', 'Panels and quiet surfaces'),
      c('--awr-card-bg', 'Activity box (plan and steps)'),
      c('--awr-assistant-bg', 'Assistant bubble'),
      c('--awr-user-bg', 'Your bubble'),
      c('--awr-composer-bg', 'Message box'),
      c('--awr-code-bg', 'Code blocks'),
      a('--awr-scrim', 'Shade beside a side panel'),
    ],
  },
  {
    id: 'text',
    title: 'Text and icons',
    tokens: [
      c('--awr-fg', 'Text'),
      c('--awr-muted', 'Secondary text'),
      c('--awr-icon', 'Icons'),
      c('--awr-link', 'Links'),
      c('--awr-user-fg', 'Text on your bubble'),
      c('--awr-accent-fg', 'Text on the accent'),
    ],
  },
  {
    id: 'borders',
    title: 'Borders',
    tokens: [c('--awr-border', 'Lines and edges'), c('--awr-card-border', 'Card edges')],
  },
  {
    id: 'states',
    title: 'Accent and states',
    tokens: [
      c('--awr-accent', 'Accent'),
      c('--awr-focus', 'Focus ring'),
      c('--awr-ok', 'Success'),
      c('--awr-warn', 'Warning'),
      c('--awr-danger', 'Danger'),
      c('--awr-danger-fg', 'Text on danger'),
      c('--awr-turn', 'Voice turn by turn: listening'),
      c('--awr-turn-answer', 'Voice turn by turn: reading aloud'),
    ],
  },
  {
    id: 'shape',
    title: 'Corners and shadow',
    tokens: [
      px('--awr-radius', 'Chat corners', 0, 32),
      px('--awr-radius-card', 'Card corners', 0, 28),
      px('--awr-radius-bubble', 'Bubble corners', 0, 28),
      px('--awr-radius-control', 'Button corners', 0, 20),
      t('--awr-shadow', 'Card shadow'),
    ],
  },
  {
    id: 'type',
    title: 'Type and spacing',
    tokens: [
      t('--awr-font', 'Font'),
      t('--awr-mono', 'Monospace font'),
      px('--awr-font-size', 'Text size', 12, 18),
      {
        name: '--awr-density',
        label: 'Spacing (density)',
        kind: 'number',
        min: 0.5,
        max: 1.5,
        step: 0.05,
      },
      px('--awr-sidebar-width', 'Saved chats panel', 180, 360, 10),
      px('--awr-sidebar-min-width', 'Saved chats panel: narrowest', 160, 320, 10),
      px('--awr-sidebar-max-width', 'Saved chats panel: widest', 240, 640, 10),
      px('--awr-files-width', 'Files panel', 220, 420, 10),
      px('--awr-files-min-width', 'Files panel: narrowest', 200, 360, 10),
      px('--awr-files-max-width', 'Files panel: widest', 320, 800, 10),
      px('--awr-chat-min-width', 'Chat column: narrowest beside the panels', 280, 560, 10),
    ],
  },
  {
    id: 'motion',
    title: 'Motion',
    tokens: [
      ms('--awr-motion-duration-fast', 'Fast'),
      ms('--awr-motion-duration-base', 'Base'),
      ms('--awr-motion-duration-slow', 'Slow'),
      ms('--awr-motion-duration-exit', 'Exit'),
      t('--awr-motion-ease-out', 'Ease out'),
      t('--awr-motion-ease-in-out', 'Ease in-out'),
      t('--awr-motion-ease-in', 'Ease in'),
      px('--awr-motion-rise', 'Rise', 0, 24),
      px('--awr-motion-shift', 'Shift', 0, 48),
      t('--awr-motion-sheet', 'Sheet travel'),
      {
        name: '--awr-motion-scale',
        label: 'Scale from',
        kind: 'number',
        min: 0.8,
        max: 1,
        step: 0.01,
      },
    ],
  },
  {
    id: 'glass',
    title: 'Glass',
    glass: true,
    tokens: [
      a('--awr-glass-fill', 'Surface (and its opacity)'),
      a('--awr-glass-fill-strong', 'Surface on a surface'),
      a('--awr-glass-subtle', 'Quiet surface'),
      a('--awr-glass-assistant', 'Assistant bubble'),
      px('--awr-glass-blur', 'Blur', 0, 48),
      {
        name: '--awr-glass-saturate',
        label: 'Saturation',
        kind: 'number',
        min: 100,
        max: 250,
        step: 5,
        unit: '%',
      },
      a('--awr-glass-highlight', 'Top highlight'),
      a('--awr-glass-edge', 'Edge (1px)'),
      a('--awr-glass-line', 'Lines'),
      a('--awr-glass-tint-1', 'Backdrop tint 1'),
      a('--awr-glass-tint-2', 'Backdrop tint 2'),
      c('--awr-glass-canvas', 'Backdrop canvas'),
      t('--awr-glass-backdrop', 'Backdrop (the picture behind)'),
      t('--awr-glass-depth', 'Depth shadow'),
      a('--awr-glass-shade', 'Shade beside a panel'),
    ],
  },
  {
    id: 'glass-text',
    title: 'Glass: text and states',
    glass: true,
    tokens: [
      c('--awr-glass-fg', 'Text'),
      c('--awr-glass-muted', 'Secondary text'),
      c('--awr-glass-accent', 'Accent'),
      c('--awr-glass-accent-fg', 'Text on the accent'),
      c('--awr-glass-ok', 'Success'),
      c('--awr-glass-warn', 'Warning'),
      c('--awr-glass-danger', 'Danger'),
      c('--awr-glass-danger-fg', 'Text on danger'),
      c('--awr-glass-line-strong', 'Strong lines (more contrast)'),
    ],
  },
  {
    id: 'glass-solid',
    title: 'Glass: when it cannot be glass',
    glass: true,
    tokens: [
      c('--awr-glass-solid', 'Solid surface'),
      c('--awr-glass-subtle-solid', 'Solid quiet surface'),
      c('--awr-glass-assistant-solid', 'Solid assistant bubble'),
    ],
  },
]

/**
 * Tokens of the stylesheet that are not a control of their own, and why. The glass skin's
 * mapping derives these from the palette above; setting one would cut that link.
 */
export const TOKENS_WITHOUT_CONTROL: Record<string, string> = {
  '--awr-glass-surface': 'the glass surface: --awr-glass-fill (or the solid one where blur is off)',
  '--awr-glass-surface-strong': 'a surface on a surface: --awr-glass-fill-strong',
  '--awr-glass-filter': 'built from --awr-glass-blur and --awr-glass-saturate',
  '--awr-glass-ring': 'the edge: --awr-glass-edge (the strong line with more contrast)',
  '--awr-motion-travel': 'set by the motion mode: 0 with reduced motion, where only fades are left',
}

export const ALL_TOKEN_CONTROLS: TokenControl[] = TOKEN_GROUPS.flatMap((g) => g.tokens)
