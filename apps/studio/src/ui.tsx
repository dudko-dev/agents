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
  interrupted: 'Interrupted',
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
