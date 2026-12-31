import { useId, useRef } from 'react'
import { useLabels, type AgentLabelsOverride } from '../index.js'
import { WaveIcon } from '../components/icons.js'
import { useIsoLayoutEffect } from './shared.js'

/** The mode's name with its button's picture, as the dialogs head themselves. */
export const VoiceTurnsHeading = ({ children }: { children: string }) => (
  <span className="awr-turntitle">
    <span className="awr-turntitle__icon">
      <WaveIcon size={20} />
    </span>
    {children}
  </span>
)

export interface VoiceTurnsSetupDialogProps {
  open: boolean
  onClose: () => void
  /** "Set up recognition": without it there is no such button. */
  onSetUp?: () => void
  labels?: AgentLabelsOverride
}

/** Nothing here can turn speech into text: what is missing, and the way to get it. */
export const VoiceTurnsSetupDialog = ({
  open,
  onClose,
  onSetUp,
  labels,
}: VoiceTurnsSetupDialogProps) => {
  const L = useLabels(labels)
  const id = useId()
  const ref = useRef<HTMLDialogElement>(null)
  useIsoLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal?.()
    else if (!open && dialog.open) dialog.close()
  }, [open])
  useIsoLayoutEffect(() => {
    const dialog = ref.current
    return () => {
      if (dialog?.open) dialog.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="awr-voicedialog is-turn"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-lead`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClose={() => open && onClose()}
    >
      {open && (
        <div className="awr-voicedialog__in">
          <div className="awr-voicedialog__text">
            <h2 className="awr-voicedialog__title" id={`${id}-title`}>
              <VoiceTurnsHeading>{L.turns.title}</VoiceTurnsHeading>
            </h2>
            <p className="awr-voicedialog__lead" id={`${id}-lead`}>
              {L.turns.needsRecognition}
            </p>
            <p className="awr-voicedialog__notes">{L.turns.needsRecognitionHint}</p>
          </div>
          <div className="awr-voicedialog__actions">
            <button type="button" className="awr-btn" onClick={onClose}>
              {L.close}
            </button>
            {onSetUp && (
              <button
                type="button"
                className="awr-btn awr-btn--primary"
                onClick={() => {
                  onClose()
                  onSetUp()
                }}
              >
                {L.turns.setUp}
              </button>
            )}
          </div>
        </div>
      )}
    </dialog>
  )
}
