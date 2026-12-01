/**
 * Skins: the chat's look as a whole, switched at run time. A skin is a block of `--awr-*` token
 * overrides and a few surface rules under `[data-awr-skin='<name>']` on the chat's root (the
 * "Skins" section of `styles.css`); what a view needs to decide is here, pure - no DOM.
 *
 * - `AgentSkin`: `'default'` (the look of the chat as it always was - no attribute), `'glass'`
 *   (translucent surfaces over a soft backdrop, built in) or a name of the host's own, whose rules
 *   the host's CSS brings. A view puts it on its root as `data-awr-skin` (`skinAttribute`).
 * - The contrast maths a skin with translucent surfaces is held to (`contrastRatio`,
 *   `worstCaseContrast`): text over a surface that lets the page through must stay readable over
 *   ANY page - so it is measured over white and over black, the two extremes.
 */

/** The skins `styles.css` ships. */
export type BuiltInAgentSkin = 'default' | 'glass'

/**
 * The chat's skin (`<AgentChat skin>`, `<dd-agent-chat skin>`, `data-awr-skin`): a built-in name
 * or one of the host's own (its CSS defines it - the ui package's README, "Skins").
 */
export type AgentSkin = BuiltInAgentSkin | (string & {})

/** The skins `styles.css` ships, the default first. */
export const AGENT_SKINS: readonly BuiltInAgentSkin[] = ['default', 'glass']

/** What a skin's name may be: a CSS identifier a selector can name without escaping. */
const SKIN_NAME = /^[a-z][a-z0-9-]{0,63}$/

/**
 * A value (an attribute, a property) as an `AgentSkin`: trimmed and lower-cased; a name of
 * letters, digits and dashes starting with a letter (at most 64) - the built-in ones and any of
 * the host's own. Anything else (empty, a number, `glass!`, a selector) is `undefined`: the next
 * source decides, finally `'default'`.
 */
export const agentSkinOf = (value: unknown): AgentSkin | undefined => {
  if (typeof value !== 'string') return undefined
  const skin = value.trim().toLowerCase()
  return SKIN_NAME.test(skin) ? skin : undefined
}

/** The `data-awr-skin` attribute for a skin: none for `'default'` (and no skin), else the name. */
export const skinAttribute = (skin: AgentSkin | undefined): string | undefined => {
  const name = agentSkinOf(skin)
  return name && name !== 'default' ? name : undefined
}

/** A colour as sRGB channels 0-255 and an alpha 0-1. */
export interface RgbaColor {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly a: number
}

const channel = (text: string): number => {
  const t = text.trim()
  return t.endsWith('%') ? (Number.parseFloat(t) / 100) * 255 : Number.parseFloat(t)
}
const alphaOf = (text: string | undefined): number => {
  if (text === undefined) return 1
  const t = text.trim()
  return t.endsWith('%') ? Number.parseFloat(t) / 100 : Number.parseFloat(t)
}

/**
 * A CSS colour as channels: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()` / `rgba()` in either
 * syntax (`rgb(1 2 3 / 0.5)`, `rgba(1, 2, 3, 0.5)`), `transparent`, `white`, `black`. Anything
 * else (a `var()`, a named colour, `color-mix()`) is `undefined`.
 */
export const parseCssColor = (value: string): RgbaColor | undefined => {
  const v = value.trim().toLowerCase()
  if (v === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  if (v === 'white') return { r: 255, g: 255, b: 255, a: 1 }
  if (v === 'black') return { r: 0, g: 0, b: 0, a: 1 }
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v)?.[1]
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex
    const n = (i: number) => Number.parseInt(full.slice(i, i + 2), 16)
    return { r: n(0), g: n(2), b: n(4), a: full.length === 8 ? n(6) / 255 : 1 }
  }
  const fn = /^rgba?\(([^()]*)\)$/.exec(v)?.[1]
  if (!fn) return undefined
  const [rgb, slash] = fn.split('/')
  const parts = (rgb ?? '').split(/[\s,]+/).filter(Boolean)
  if (parts.length < 3 || parts.length > 4 || (slash !== undefined && parts.length !== 3))
    return undefined
  const color = {
    r: channel(parts[0]!),
    g: channel(parts[1]!),
    b: channel(parts[2]!),
    a: alphaOf(slash ?? parts[3]),
  }
  return Object.values(color).every(Number.isFinite) ? color : undefined
}

/** `top` painted over an opaque `bottom` (source-over): an opaque colour. */
export const compositeOver = (top: RgbaColor, bottom: RgbaColor): RgbaColor => {
  const a = Math.min(1, Math.max(0, top.a))
  return {
    r: top.r * a + bottom.r * (1 - a),
    g: top.g * a + bottom.g * (1 - a),
    b: top.b * a + bottom.b * (1 - a),
    a: 1,
  }
}

const linear = (c: number): number => {
  const s = c / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

/** WCAG 2's relative luminance of an opaque colour. */
export const relativeLuminance = ({ r, g, b }: RgbaColor): number =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)

/** WCAG 2's contrast ratio of two opaque colours (1 to 21). */
export const contrastRatio = (a: RgbaColor, b: RgbaColor): number => {
  const x = relativeLuminance(a)
  const y = relativeLuminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** WCAG AA for body text. */
export const WCAG_AA_TEXT = 4.5

const WHITE: RgbaColor = { r: 255, g: 255, b: 255, a: 1 }
const BLACK: RgbaColor = { r: 0, g: 0, b: 0, a: 1 }

/**
 * The lowest contrast of `text` over `fills` (painted bottom to top, each possibly translucent)
 * whatever lies behind them: the stack composited over white and over black, the worse of the
 * two. A surface that lets the page through is readable over any page when this is at least
 * `WCAG_AA_TEXT`. Translucent text is composited over its background first.
 */
export const worstCaseContrast = (text: RgbaColor, fills: readonly RgbaColor[]): number => {
  let worst = Infinity
  for (const backdrop of [WHITE, BLACK]) {
    const under = fills.reduce((bottom, fill) => compositeOver(fill, bottom), backdrop)
    worst = Math.min(worst, contrastRatio(compositeOver(text, under), under))
  }
  return worst
}
