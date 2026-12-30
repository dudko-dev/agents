import { memo, useRef, type CSSProperties } from 'react'
import { AlertIcon } from '../components/icons.js'
import { useVoiceLevel, type VoiceLevels } from './shared.js'

export type VoiceOrbMode = 'listening' | 'thinking' | 'speaking' | 'idle' | 'error'

/** The bars' heights in the circle, of 168. */
const HEIGHTS: Record<VoiceOrbMode, readonly number[]> = {
  listening: [18, 42, 28, 50, 22],
  speaking: [30, 54, 40, 60, 26],
  thinking: [9, 9, 9],
  idle: [8, 14, 22, 14, 8],
  error: [],
}

export interface VoiceOrbProps {
  mode: VoiceOrbMode
  level?: number
  levels?: VoiceLevels
}

/** The circle of the voice screen. A picture only: the state is said in words beside it. */
export const VoiceOrb = ({ mode, level = 0, levels }: VoiceOrbProps) => {
  const ref = useRef<HTMLDivElement>(null)
  useVoiceLevel(ref, level, levels)
  return (
    <div ref={ref} className={`awr-voiceorb is-${mode}`} aria-hidden="true">
      <span className="awr-voiceorb__ring" />
      <span className="awr-voiceorb__halo" />
      <span className="awr-voiceorb__core">
        {mode === 'error' ? (
          <AlertIcon />
        ) : (
          HEIGHTS[mode].map((h, i) => (
            <i key={i} style={{ '--awr-voice-bar': h, '--awr-voice-i': i } as CSSProperties} />
          ))
        )}
      </span>
    </div>
  )
}

export type VoiceWaveMode = 'listening' | 'speaking' | 'thinking' | 'flat'

/** Enough bars for the widest bar; what does not fit is not shown. */
const BARS = Array.from({ length: 160 }, (_, i) =>
  Math.round(18 + 82 * Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.23))),
)

const Bars = memo(() => (
  <span className="awr-voicewave__bars">
    {BARS.map((h, i) => (
      <i key={i} style={{ height: `${h}%`, '--awr-voice-i': i % 7 } as CSSProperties} />
    ))}
  </span>
))

export interface VoiceWaveProps {
  mode: VoiceWaveMode
  level?: number
  levels?: VoiceLevels
}

/** The bar's wave. */
export const VoiceWave = ({ mode, level = 0, levels }: VoiceWaveProps) => {
  const ref = useRef<HTMLSpanElement>(null)
  useVoiceLevel(ref, level, levels)
  return (
    <span ref={ref} className={`awr-voicewave is-${mode}`} aria-hidden="true">
      <Bars />
    </span>
  )
}
