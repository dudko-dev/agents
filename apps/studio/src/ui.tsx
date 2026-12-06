// What both modes show alike: a status chip, a list of format issues, a time.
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
