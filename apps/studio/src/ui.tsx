// What both modes show alike: a status chip, a list of format issues, a time.
import { useId, type ReactNode } from 'react'
import type { PipelineFormatIssue } from '@dudko.dev/agent-web-ui/pipeline-format'

export const SITE = 'https://agent.dudko.dev/'
/** How to deploy the executor (examples/pipelines on the site's Deploy docs). */
export const DEPLOY_GUIDE = `${SITE}docs/deploy/pipelines/`

export const timeOf = (ms?: number): string =>
  ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'medium' }) : ''

const STATUS_WORD: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  cancelling: 'Cancelling',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
  stopped: 'Stopped',
  pending: 'Pending',
  waiting: 'Waiting for you',
  interrupted: 'Interrupted',
  limit: 'Stopped at a limit',
}

export const Status = ({ status }: { status: string }) => (
  <span className={`st-chip st-chip--${status}`}>{STATUS_WORD[status] ?? status}</span>
)

export const Issues = ({ issues, title }: { issues: PipelineFormatIssue[]; title: string }) =>
  issues.length ? (
    <div className="st-issues" role="alert">
      <strong>{title}</strong>
      <ul>
        {issues.slice(0, 12).map((i, n) => (
          <li key={n}>
            <code>{i.path || '/'}</code> {i.message}
          </li>
        ))}
      </ul>
    </div>
  ) : null

/**
 * A pane that just opened in the work area, brought to where the person is looking: scrolled to
 * the top of the screen (under nothing) and focused, so a screen reader and the keyboard are there
 * too. The focus does not scroll a second time.
 */
export const bringIntoView = (el: HTMLElement | null): void => {
  if (!el) return
  const go = () => {
    el.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior })
    el.focus({ preventScroll: true })
  }
  go()
  // Once more after the frame: the layout that swapped the pane in (the column moved above it on a
  // phone) can still move it, and the browser's scroll anchoring keeps the row that was clicked.
  requestAnimationFrame(() => requestAnimationFrame(go))
}

/**
 * A question before something that cannot be undone, as the React package's device-model consent
 * asks it: a native modal `<dialog>` (the page behind it inert, the focus kept in it), Cancel
 * focused first, Esc and a click on the backdrop cancel. Never `window.confirm`.
 */
export const ConfirmDialog = ({
  title,
  children,
  confirm,
  onConfirm,
  onCancel,
  testId,
}: {
  title: string
  children: ReactNode
  /** The words of the button that does it ("Delete 4 files"). */
  confirm: string
  onConfirm: () => void
  onCancel: () => void
  testId?: string
}) => {
  const titleId = useId()
  return (
    <dialog
      className="st-confirm"
      aria-labelledby={titleId}
      {...(testId ? { 'data-testid': testId } : {})}
      ref={(el) => {
        if (!el || el.open) return
        if (typeof el.showModal === 'function') el.showModal()
        else el.setAttribute('open', '')
        el.querySelector<HTMLElement>('[data-st-cancel]')?.focus()
      }}
      onCancel={(e) => {
        e.preventDefault()
        onCancel()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="st-confirm__body">
        <h2 id={titleId} className="st-confirm__title">
          {title}
        </h2>
        {children}
        <div className="st-confirm__actions">
          <button type="button" className="st-btn" data-st-cancel onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="st-btn st-btn--destructive" onClick={onConfirm}>
            {confirm}
          </button>
        </div>
      </div>
    </dialog>
  )
}
