import { useId, useRef, useState, type ReactNode } from 'react'
import { useLabels, type AgentLabels, type AgentLabelsOverride } from '../index.js'
import { SettledButton } from './SettledButton.js'
import { cx, useIsoLayoutEffect } from './shared.js'
import type { VoiceLimits, VoiceStartChoice, VoiceWay } from './shared.js'

export interface VoiceStartDialogProps {
  open: boolean
  /** Called inside the tap: open the microphone from here. */
  onStart: (choice: VoiceStartChoice) => void
  onCancel: () => void
  ways?: readonly VoiceWay[]
  /** The way chosen (controlled), else the first. */
  way?: string
  onWayChange?: (id: string) => void
  limits?: VoiceLimits
  /** The note that headphones help to interrupt (default true). */
  headphones?: boolean
  /** The conversation turns autopilot on: say so, and offer to start without. */
  warnAutopilot?: boolean
  /** The approval mode's name now (default: the labels' "Ask"). */
  approvalModeName?: string
  /** The dialog of another voice mode (voice turn by turn): its heading, first sentences, what
   * stands under them, and the autopilot warning's words. Each defaults to the conversation's. */
  title?: ReactNode
  lead?: ReactNode
  about?: ReactNode
  autopilotWarning?: string
  autopilotNote?: string
  labels?: AgentLabelsOverride
  className?: string
}

/** The sentences about the conversation's end. */
const notesOf = (limits: VoiceLimits | undefined, headphones: boolean, L: AgentLabels): string => {
  const silence = limits?.silenceMinutes ? L.voice.afterSilence(limits.silenceMinutes) : ''
  const time = limits?.maxMinutes ? L.voice.afterTime(limits.maxMinutes) : ''
  const both = Boolean(silence && time)
  const ends = both
    ? L.voice.endsBoth(silence, time)
    : silence || time
      ? L.voice.endsOne(silence || time)
      : ''
  const settings =
    ends && limits?.inSettings ? (both ? L.voice.bothInSettings : L.voice.oneInSettings) : ''
  return [ends, settings, headphones ? L.voice.headphones : ''].filter(Boolean).join(' ')
}

/** Whether there is more to read under what shows: said on the parent (`data-more`), and the
 * text is then reached by keyboard too. */
const markMore = (text: HTMLElement | null) => {
  if (!text) return
  const more = text.scrollHeight - text.clientHeight - text.scrollTop > 1
  text.parentElement?.toggleAttribute('data-more', more)
  if (text.scrollHeight > text.clientHeight + 1) text.tabIndex = 0
  else text.removeAttribute('tabindex')
}

/** Before a conversation: how to talk and what it costs, its limits, and the autopilot warning.
 * The words scroll where they do not fit; the buttons stay in view. */
export const VoiceStartDialog = ({
  open,
  onStart,
  onCancel,
  ways = [],
  way,
  onWayChange,
  limits,
  headphones = true,
  warnAutopilot,
  approvalModeName,
  title,
  lead,
  about,
  autopilotWarning,
  autopilotNote,
  labels,
  className,
}: VoiceStartDialogProps) => {
  const L = useLabels(labels)
  const id = useId()
  const ref = useRef<HTMLDialogElement>(null)
  const [picked, setPicked] = useState<string>()
  const chosen = way ?? picked ?? ways[0]?.id

  // A modal: the focus moves in and back, and the chat behind is inert.
  useIsoLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal?.()
      // The dialog itself, not the first thing in it that takes a press: nothing is ringed before
      // the person has moved, and a screen reader starts at the title.
      dialog.focus()
    } else if (!open && dialog.open) dialog.close()
  }, [open])
  // After every render (the words may have changed), and as the window changes.
  const textRef = useRef<HTMLDivElement>(null)
  useIsoLayoutEffect(() => markMore(textRef.current))
  useIsoLayoutEffect(() => {
    const text = textRef.current
    if (!text || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => markMore(text))
    watch.observe(text)
    return () => watch.disconnect()
  }, [open])
  // Unmounted while open: closed first, so the focus goes back.
  useIsoLayoutEffect(() => {
    const dialog = ref.current
    return () => {
      if (dialog?.open) dialog.close()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      className={cx('awr-voicedialog', className)}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-lead`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        // Taken here: nothing under the dialog closes with it.
        e.preventDefault()
        e.stopPropagation()
        onCancel()
      }}
      onCancel={(e) => {
        e.preventDefault()
        onCancel()
      }}
      // Closed by the browser itself (its own "back"): the state follows.
      onClose={() => open && onCancel()}
    >
      {open && (
        <div className="awr-voicedialog__in">
          <div
            ref={textRef}
            className="awr-voicedialog__text"
            onScroll={(e) => markMore(e.currentTarget)}
          >
            <h2 className="awr-voicedialog__title" id={`${id}-title`}>
              {title ?? L.voice.title}
            </h2>
            <p className="awr-voicedialog__lead" id={`${id}-lead`}>
              {lead ?? L.voice.lead}
            </p>
            {about}
            {ways.length > 0 && (
              <fieldset className="awr-voicedialog__ways">
                <legend className="awr-voicesr">{L.voice.ways}</legend>
                {ways.map((w) => (
                  <label
                    key={w.id}
                    className={cx(
                      'awr-voiceway',
                      ways.length > 1 && 'is-choice',
                      w.id === chosen && 'is-on',
                    )}
                  >
                    {ways.length > 1 && (
                      <input
                        type="radio"
                        name={`${id}-way`}
                        checked={w.id === chosen}
                        onChange={() => {
                          setPicked(w.id)
                          onWayChange?.(w.id)
                        }}
                      />
                    )}
                    <span className="awr-voiceway__head">
                      <span className="awr-voiceway__title">{w.title}</span>
                      {w.price && <span className="awr-voiceway__price">{w.price}</span>}
                    </span>
                    {w.id === 'gemini-duplex' && (
                      <span className="awr-voiceway__note">{L.voice.duplexBilling}</span>
                    )}
                    {w.note && <span className="awr-voiceway__note">{w.note}</span>}
                  </label>
                ))}
              </fieldset>
            )}
            <p className="awr-voicedialog__notes">{notesOf(limits, headphones, L)}</p>
            {warnAutopilot && (
              <div className="awr-voicedialog__warn">
                <strong>{autopilotWarning ?? L.voice.autopilotWarning}</strong>
                <p>
                  {autopilotNote ??
                    L.voice.autopilotWarningNote(approvalModeName ?? L.modes['ask-writes'].label)}
                </p>
              </div>
            )}
          </div>
          <div className="awr-voicedialog__actions">
            <button type="button" className="awr-btn" onClick={onCancel}>
              {L.voice.cancel}
            </button>
            {warnAutopilot && (
              <SettledButton
                className="awr-btn"
                onClick={() => onStart({ way: chosen, autopilot: false })}
              >
                {L.voice.beginAsking}
              </SettledButton>
            )}
            <SettledButton
              className="awr-btn awr-btn--primary"
              onClick={() => onStart({ way: chosen, autopilot: Boolean(warnAutopilot) })}
            >
              {L.voice.begin}
            </SettledButton>
          </div>
        </div>
      )}
    </dialog>
  )
}
