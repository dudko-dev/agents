/**
 * Motion: how the chat's parts come and go. The look of it is `styles.css` (the `--awr-motion-*`
 * tokens and the "Motion" section); what a view needs to decide is here, pure - no DOM, no clock.
 *
 * - `AgentMotion`: `'auto'` (the default: soft motion, and only a short fade with no movement when
 *   the device asks for reduced motion), `'reduced'` (that fade always), `'none'` (nothing moves:
 *   every duration 0). A view puts it on its root as `data-awr-motion` (`motionAttribute`).
 * - `enteringMessageIds`: which messages of the transcript arrive live (and so fade in) - never the
 *   messages already there when the transcript is first drawn, nor a saved chat opened.
 * - `exitDurationMs`: how long an element's closing animation runs, from its computed style (0:
 *   remove it now).
 */

/** How the chat moves (`<AgentChat motion>`, `<dd-agent-chat motion>`, `data-awr-motion`). */
export type AgentMotion = 'auto' | 'reduced' | 'none'

/** Every value of `AgentMotion`. */
export const AGENT_MOTIONS: readonly AgentMotion[] = ['auto', 'reduced', 'none']

/**
 * A value (an attribute, a property) as an `AgentMotion`: the three names, any case, surrounding
 * blanks ignored; anything else is `undefined` (the next source decides, finally `'auto'`).
 */
export const agentMotionOf = (value: unknown): AgentMotion | undefined => {
  if (typeof value !== 'string') return undefined
  const motion = value.trim().toLowerCase()
  return (AGENT_MOTIONS as readonly string[]).includes(motion) ? (motion as AgentMotion) : undefined
}

/**
 * The `data-awr-motion` attribute for a motion: none for `'auto'` (the stylesheet's default,
 * which follows `prefers-reduced-motion`), else the name.
 */
export const motionAttribute = (motion: AgentMotion | undefined): 'reduced' | 'none' | undefined =>
  motion === 'reduced' || motion === 'none' ? motion : undefined

/** What `enteringMessageIds` reads of a message. */
export interface MotionMessage {
  readonly id: string
  readonly pending?: boolean
}

/**
 * The messages that arrive live between two drawings of the transcript, which a view lets fade in.
 * `previous` is the ids drawn before (`undefined`: the transcript's first drawing - nothing
 * enters, whatever is there). Live means a turn begun: one or two messages added AFTER every
 * message already drawn (in their order), at least one of them still being written (`pending`).
 * A saved chat opened, a transcript replaced or cut, a reload - nothing enters.
 */
export const enteringMessageIds = (
  previous: readonly string[] | undefined,
  messages: readonly MotionMessage[],
): string[] => {
  if (previous === undefined) return []
  const added = messages.length - previous.length
  if (added < 1 || added > 2) return []
  for (let i = 0; i < previous.length; i += 1) if (messages[i]?.id !== previous[i]) return []
  const fresh = messages.slice(previous.length)
  if (!fresh.some((m) => m.pending === true)) return []
  return fresh.map((m) => m.id)
}

/** What `exitDurationMs` reads of an element's computed style. */
export interface MotionStyle {
  readonly animationName: string
  readonly animationDuration: string
  readonly animationDelay: string
}

const seconds = (time: string): number => {
  const t = time.trim()
  const n = Number.parseFloat(t)
  if (!Number.isFinite(n)) return 0
  return t.endsWith('ms') ? n : n * 1000
}

/**
 * How long (ms) an element's animation runs: the longest of its animations' delay + duration, 0
 * when it has none (`animation-name: none`: a host without the stylesheet, `motion: 'none'`).
 * A view removes a closing element after that, at once for 0.
 */
export const exitDurationMs = (style: MotionStyle): number => {
  const names = style.animationName.split(',').map((n) => n.trim())
  if (names.every((n) => n === '' || n === 'none')) return 0
  const durations = style.animationDuration.split(',')
  const delays = style.animationDelay.split(',')
  let longest = 0
  names.forEach((name, i) => {
    if (name === 'none') return
    const duration = seconds(durations[i % durations.length] ?? '0s')
    const delay = seconds(delays[i % delays.length] ?? '0s')
    longest = Math.max(longest, Math.max(0, duration) + delay)
  })
  return Math.max(0, longest)
}
