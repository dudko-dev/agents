import { useSyncExternalStore } from 'react'
import { chatPresetOf, type ChatPreset } from '@dudko.dev/agent-web-ui'
import type { Appearance } from '../state/settings.ts'

/**
 * How the app looks (`settings.appearance`, Settings → App and data → Appearance), applied to the
 * document:
 *
 * - `standard`: nothing - the app's own dark look (`app.css`), as it always was.
 * - `glass`: `data-appearance="glass"` on `<html>`; `app.css`' "Glass" section draws the frame
 *   translucent over a static ambient field, and the chat takes the ui package's `glass` skin
 *   (`appearanceSkin`) with the app's palette. Its fallbacks are CSS only (`@supports`,
 *   `prefers-reduced-transparency`, `prefers-contrast`, `forced-colors`): nothing here decides them.
 * - `paper`, `contrast`: two of the chat's presets (`CHAT_PRESETS` of `@dudko.dev/agent-web-ui` -
 *   the same values the docs' configurator shows, never a copy), light. Their tokens go to the
 *   chat, and the app's own tokens (`--c-*`, which its screens are drawn with) are derived from
 *   them (`appTokensOf`), so Settings, the start screen and the dialogs wear the same look. One
 *   `<style>` element of the app's holds them (`appearanceCss`).
 *
 * The meta `theme-color` and `color-scheme` follow (the browser's own bars and form controls).
 */

/** The preset behind a look, by its id in `CHAT_PRESETS`. */
const PRESET_ID: Partial<Record<Appearance, string>> = { paper: 'paper', contrast: 'contrast' }

/** The chat's preset a look is drawn from (`paper`, `contrast`), else `undefined`. */
export const presetOfAppearance = (appearance: Appearance): ChatPreset | undefined => {
  const id = PRESET_ID[appearance]
  return id ? chatPresetOf(id) : undefined
}

/** The scheme the chat is drawn in (`<AgentChat theme>`): the preset's, else the app's dark. */
export const appearanceTheme = (appearance: Appearance): 'light' | 'dark' =>
  presetOfAppearance(appearance)?.theme ?? 'dark'

/** The chat's skin (`<AgentChat skin>`): `glass` for Glass only. */
export const appearanceSkin = (appearance: Appearance): 'default' | 'glass' =>
  appearance === 'glass' ? 'glass' : 'default'

/** The app's own page colour under each dark look (`app.css`' `--c-bg`). */
const APP_BG = '#04070e'

/** The colour the browser's bars take (`<meta name="theme-color">`). */
export const appearanceThemeColor = (appearance: Appearance): string =>
  presetOfAppearance(appearance)?.tokens['--awr-bg'] ?? APP_BG

/**
 * The app's own tokens (`--c-*` of `app.css`) for a preset: its page, panels and cards, its text,
 * accent, states, focus and code - so the screens around the chat are drawn in the same look.
 * Every pair a screen shows (text over the page and panels, the accent's text on the accent) is
 * the preset's own, WCAG AA (`tests/appearance.test.ts`).
 */
export const appTokensOf = (preset: ChatPreset): Record<string, string> => {
  const t = preset.tokens
  const out: Record<string, string> = {
    '--c-bg': t['--awr-bg'],
    '--c-surface': t['--awr-subtle'],
    '--c-surface-2': t['--awr-card-bg'],
    '--c-border': t['--awr-border'],
    '--c-border-strong': t['--awr-card-border'],
    '--c-text': t['--awr-fg'],
    '--c-text-muted': t['--awr-muted'],
    '--c-text-faint': t['--awr-muted'],
    '--c-accent': t['--awr-accent'],
    // Text in the accent's colour (links, a link-button) and a pressed primary button: the
    // preset's link colour, drawn to be read on its page.
    '--c-accent-strong': t['--awr-link'],
    '--c-on-accent': t['--awr-accent-fg'],
    '--c-accent-soft': `color-mix(in srgb, ${t['--awr-accent']} 12%, transparent)`,
    '--c-ok': t['--awr-ok'],
    '--c-warn': t['--awr-warn'],
    '--c-danger': t['--awr-danger'],
    '--c-focus': t['--awr-focus'],
    '--c-code-bg': t['--awr-code-bg'],
    '--c-hover': `color-mix(in srgb, ${t['--awr-fg']} 7%, ${t['--awr-card-bg']})`,
    '--c-bar-bg': t['--awr-composer-bg'],
    '--c-scrim': 'rgb(0 0 0 / 0.42)',
  }
  if (t['--awr-font']) out['--font-sans'] = t['--awr-font']
  return out
}

const rule = (selector: string, tokens: Record<string, string>, extra = ''): string =>
  `${selector} {\n${Object.entries(tokens)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n')}${extra}\n}`

/** The select's arrow in a colour (the app's `.select` draws it as a data: SVG). */
const selectArrow = (color: string): string =>
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='${encodeURIComponent(color)}' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 6l4 4 4-4'/%3E%3C/svg%3E")`

/**
 * The CSS of a preset look: the app's tokens on `:root`, the preset's chat tokens on the chat
 * (`.app .awr-chat`, and `.awr-theme` - the app's sheets drawn on the chat's tokens), the select's
 * arrow in its muted colour. Empty for `standard` and `glass` (their rules are `app.css`').
 */
export const appearanceCss = (appearance: Appearance): string => {
  const preset = presetOfAppearance(appearance)
  if (!preset) return ''
  const root = `:root[data-appearance='${appearance}']`
  return [
    rule(root, appTokensOf(preset), `\n  color-scheme: ${preset.theme};`),
    rule(`${root} :is(.app .awr-chat, .awr-theme)`, { ...preset.tokens }),
    `${root} .select {\n  background-image: ${selectArrow(preset.tokens['--awr-muted'])};\n}`,
  ].join('\n')
}

/** The colours of a look's preview chip in Settings: page, bar, text, accent, answer. */
export interface AppearanceChip {
  bg: string
  bar: string
  text: string
  accent: string
  bubble: string
}

/** Standard's and Glass's chips are the app's palette (`app.css`); a preset's are its own. */
export const appearanceChip = (appearance: Appearance): AppearanceChip => {
  const preset = presetOfAppearance(appearance)
  if (preset) {
    const t = preset.tokens
    return {
      bg: t['--awr-bg'],
      bar: t['--awr-composer-bg'],
      text: t['--awr-fg'],
      accent: t['--awr-accent'],
      bubble: t['--awr-assistant-bg'],
    }
  }
  return appearance === 'glass'
    ? {
        bg: `radial-gradient(90% 80% at 0% 0%, rgb(47 159 224 / 0.55), transparent 65%), radial-gradient(90% 90% at 100% 100%, rgb(124 92 255 / 0.5), transparent 65%), ${APP_BG}`,
        bar: 'rgb(255 255 255 / 0.14)',
        text: '#e8ecf3',
        accent: '#2f9fe0',
        bubble: '#111827',
      }
    : { bg: APP_BG, bar: '#0b101a', text: '#e8ecf3', accent: '#2f9fe0', bubble: '#111827' }
}

// ── on the document ──────────────────────────────────────────────────────────

const STYLE_ID = 'app-appearance'
let current: Appearance = 'standard'
const listeners = new Set<() => void>()

/**
 * Draw the app in a look: `data-appearance` on `<html>` (none for `standard`), the preset's CSS
 * in the app's one `<style>` (removed when there is none), the browser's theme colour and colour
 * scheme. Called at boot before the first paint (`main.tsx`) and whenever the setting changes -
 * in this tab or another (`App.tsx`: its settings follow the other tabs').
 */
export const applyAppearance = (appearance: Appearance, doc: Document = document): void => {
  const html = doc.documentElement
  if (appearance === 'standard') html.removeAttribute('data-appearance')
  else html.setAttribute('data-appearance', appearance)
  const css = appearanceCss(appearance)
  let style = doc.getElementById(STYLE_ID)
  if (css) {
    if (!style) {
      style = doc.createElement('style')
      style.id = STYLE_ID
      doc.head.append(style)
    }
    if (style.textContent !== css) style.textContent = css
  } else style?.remove()
  doc
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', appearanceThemeColor(appearance))
  doc
    .querySelector('meta[name="color-scheme"]')
    ?.setAttribute('content', appearanceTheme(appearance))
  if (appearance !== current) {
    current = appearance
    for (const listener of listeners) listener()
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The look applied now (for the chat's `theme` / `skin`, wherever it is drawn). */
export const useAppearance = (): Appearance =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  )
