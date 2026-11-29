import { useState } from 'react'
import { useLabels, type AgentLabelsOverride } from '../labels.js'
import { BookmarkIcon } from './icons.js'

export interface MemoryCardProps {
  /** What happened: a fact saved, a fact changed, a fact forgotten. */
  kind: 'saved' | 'updated' | 'forgotten'
  /** The fact: as it was saved or changed to, or as it was when it was forgotten. Drawn as text. */
  text: string
  /**
   * Take it back - the host does the work (delete the fact saved, put back the one forgotten or
   * changed). Absent: no button.
   */
  onUndo?: () => void | Promise<unknown>
  /**
   * It has been taken back: the host knows (its store no longer has the fact saved, or has the one
   * forgotten again) - "Undone" in place of the button, even after a reload.
   */
  undone?: boolean
  /** Why the last Undo did not go through, in the host's words (shown under the text). */
  problem?: string
  labels?: AgentLabelsOverride
  className?: string
}

/**
 * One fact the host's app remembered, changed or forgot about the user, as a card in the answer -
 * its text and an Undo. The package keeps no memory of its own: the host decides which tool calls
 * are memory (`<AgentChat renderToolCard>`), what Undo does and when it is undone. The text is a
 * text node, never markup.
 */
export const MemoryCard = ({
  kind,
  text,
  onUndo,
  undone = false,
  problem,
  labels,
  className,
}: MemoryCardProps) => {
  const L = useLabels(labels)
  const [busy, setBusy] = useState(false)
  const label =
    kind === 'saved' ? L.memorySaved : kind === 'updated' ? L.memoryUpdated : L.memoryForgotten
  const undo = () => {
    if (!onUndo || busy) return
    setBusy(true)
    void Promise.resolve()
      .then(onUndo)
      .catch(() => {})
      .finally(() => setBusy(false))
  }
  return (
    <div
      className={['awr-memory', `awr-memory--${kind}`, undone ? 'is-undone' : '', className]
        .filter(Boolean)
        .join(' ')}
      data-memory={kind}
    >
      <BookmarkIcon size={14} className="awr-memory__icon" />
      <div className="awr-memory__body">
        <span className="awr-memory__label">{label}</span>
        <span className="awr-memory__text">{text}</span>
        {problem && (
          <span className="awr-memory__problem" role="alert">
            {problem}
          </span>
        )}
      </div>
      {undone ? (
        <span className="awr-memory__undone">{L.memoryUndone}</span>
      ) : onUndo ? (
        <button
          type="button"
          className="awr-memory__undo"
          disabled={busy}
          aria-busy={busy}
          aria-label={`${L.memoryUndo}: ${text}`}
          onClick={undo}
        >
          {L.memoryUndo}
        </button>
      ) : null}
    </div>
  )
}
