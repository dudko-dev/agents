// The executor mode's stage 2: a pipeline's TRIGGERS (list, add, remove, pause - a schedule, a
// webhook, a file upload; a hook's token is a Worker secret the owner sets, so the page shows its
// NAME and whether it is set, never a value) and the HUMAN STEPS that wait for an answer (the runs
// in "Waiting for you", and the card on a run's panel: approve or reject with a note, or fill the
// step's form). Every call is the executor's API with the operator token (executor.ts).
import { useCallback, useEffect, useState } from 'react'
import {
  ExecutorError,
  type ExecutorClient,
  type HumanView,
  type RunRecord,
  type Trigger,
} from './executor.ts'
import {
  answerOf,
  initialValues,
  KIND_WORD,
  onTimeoutText,
  originLabel,
  timeLeft,
  triggerDetail,
  triggerInitOf,
  type FormValues,
} from './triggers-view.ts'
import { Issues, timeOf } from './ui.tsx'
import type { PipelineFormatIssue } from '@dudko.dev/agent-web-ui/pipeline-format'

const errorText = (err: unknown): string =>
  err instanceof ExecutorError
    ? err.status === 401 || err.status === 403
      ? 'The executor refused the operator token.'
      : err.message
    : err instanceof Error
      ? err.message
      : String(err)

// ── Triggers ─────────────────────────────────────────────────────────────────

export const TriggersPanel = ({
  client,
  pipeline,
}: {
  client: ExecutorClient
  pipeline: string
}) => {
  const [triggers, setTriggers] = useState<Trigger[]>()
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [warnings, setWarnings] = useState<PipelineFormatIssue[]>([])
  const [busy, setBusy] = useState(false)
  const [kind, setKind] = useState<Trigger['kind']>('schedule')
  const [name, setName] = useState('')
  const [cron, setCron] = useState('0 6 * * 1-5')
  const [input, setInput] = useState('')

  const refresh = useCallback(async () => {
    try {
      setTriggers((await client.triggers()).filter((t) => t.pipeline === pipeline))
    } catch (err) {
      setError(errorText(err))
    }
  }, [client, pipeline])
  useEffect(() => {
    void refresh()
  }, [refresh])

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await fn()
      if (done) setNotice(done)
      await refresh()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const add = () => {
    const made = triggerInitOf({ name, kind, pipeline, cron, input })
    if (!made.ok) {
      setError(made.problem)
      return
    }
    void act(async () => {
      const r = await client.addTrigger(made.init)
      setWarnings(r.warnings)
      setName('')
    }, `Added ${KIND_WORD[made.init.kind].toLowerCase()} “${made.init.name}”.`)
  }

  return (
    <div className="st-triggers" data-testid="triggers">
      <div className="st-block">
        <h3>Triggers</h3>
        <p className="st-muted">
          What starts a run of <code>{pipeline}</code> (its latest version) besides you. A schedule
          fires on the executor (UTC; a run still going skips its next slot). A webhook or a file
          upload is called at its own URL with its own token: set it as the Worker secret named
          beside it - the token never comes here.
        </p>
        {triggers?.length ? (
          <ul className="st-trigger-list">
            {triggers.map((t) => (
              <li key={t.name} className="st-trigger" data-trigger={t.name}>
                <div className="st-trigger__head">
                  <strong>{t.name}</strong>
                  <span className="st-chip">{KIND_WORD[t.kind]}</span>
                  {t.paused ? <span className="st-chip st-chip--stopped">Paused</span> : null}
                  {t.lastOutcome ? (
                    <span className="st-muted">
                      last: {t.lastOutcome}
                      {t.lastFiredAt ? ` · ${timeOf(t.lastFiredAt)}` : ''}
                    </span>
                  ) : null}
                </div>
                <p className="st-muted st-trigger__detail">{triggerDetail(t)}</p>
                {t.kind === 'schedule' && t.input ? (
                  <p className="st-text st-text--clip">{t.input}</p>
                ) : null}
                <div className="st-trigger__actions">
                  <button
                    type="button"
                    className="st-btn st-btn--small"
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => client.pauseTrigger(t.name, !t.paused),
                        `${t.paused ? 'Resumed' : 'Paused'} “${t.name}”.`,
                      )
                    }
                  >
                    {t.paused ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    className="st-btn st-btn--small st-btn--ghost"
                    disabled={busy}
                    aria-label={`Remove ${t.name}`}
                    onClick={() =>
                      void act(() => client.removeTrigger(t.name), `Removed “${t.name}”.`)
                    }
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : triggers ? (
          <p className="st-muted">No triggers yet: runs start by hand only.</p>
        ) : (
          <p className="st-muted">Loading…</p>
        )}
      </div>
      <form
        className="st-block st-trigger-form"
        aria-label="Add a trigger"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <h3>Add a trigger</h3>
        <div className="st-trigger-form__row">
          <label className="st-field">
            <span>Kind</span>
            <select
              name="trigger-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as Trigger['kind'])}
            >
              <option value="schedule">Schedule</option>
              <option value="webhook">Webhook</option>
              <option value="file">File upload</option>
            </select>
          </label>
          <label className="st-field">
            <span>Name</span>
            <input
              name="trigger-name"
              value={name}
              spellCheck={false}
              placeholder={kind === 'schedule' ? 'weekday-report' : 'deploys'}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </div>
        {kind === 'schedule' ? (
          <>
            <label className="st-field">
              <span>Cron (UTC)</span>
              <input
                name="trigger-cron"
                value={cron}
                spellCheck={false}
                onChange={(e) => setCron(e.target.value)}
              />
              <small className="st-muted">
                minute hour day month weekday - at most hourly unless the executor allows more.
              </small>
            </label>
            <label className="st-field">
              <span>Request each run gets</span>
              <textarea
                name="trigger-input"
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
            </label>
          </>
        ) : (
          <p className="st-muted">
            Its URL is <code>/v1/hooks/{name || '<name>'}</code> on the executor; its token, the
            Worker secret{' '}
            <code>PIPELINE_HOOK_{(name || '<name>').toUpperCase().replace(/-/g, '_')}</code> (32+
            characters).{' '}
            {kind === 'file'
              ? 'The body is the file; the run reads it with read_run_file.'
              : 'The body becomes the run’s request, as data.'}
          </p>
        )}
        <button type="submit" className="st-btn st-btn--primary" disabled={busy}>
          Add trigger
        </button>
      </form>
      {notice ? (
        <p className="st-notice" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="st-error" role="alert">
          {error}
        </p>
      ) : null}
      <Issues issues={warnings} title="Added, but its runs would be refused now" />
    </div>
  )
}

// ── A human step waiting ─────────────────────────────────────────────────────

export const HumanCard = ({
  client,
  runId,
  step,
  onAnswered,
}: {
  client: ExecutorClient
  runId: string
  step: HumanView
  onAnswered: () => void
}) => {
  const [note, setNote] = useState('')
  const [values, setValues] = useState<FormValues>(() => initialValues(step.spec.fields))
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const form = step.spec.kind === 'form'
  const send = async (decision: 'approve' | 'reject') => {
    const a = answerOf(step, decision, note, values)
    if (!a.ok) {
      setError(a.problem)
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      await client.answer(runId, step.nodeId, step.visit, a.answer)
      onAnswered()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  const id = `human-${step.nodeId}-${step.visit}`
  return (
    <form
      className="st-card st-human"
      aria-labelledby={`${id}-title`}
      data-testid="human-step"
      onSubmit={(e) => {
        e.preventDefault()
        void send('approve')
      }}
    >
      <h3 id={`${id}-title`}>
        Waiting for you: <code>{step.nodeId}</code>
      </h3>
      <p className="st-human__prompt">{step.spec.prompt}</p>
      <p className="st-muted">
        {timeLeft(step.deadline, Date.now())} · if nobody answers, {onTimeoutText(step)}.
      </p>
      {step.context ? (
        <details className="st-human__context" open>
          <summary>What it was given</summary>
          <p className="st-text">{step.context}</p>
        </details>
      ) : null}
      {step.spec.fields.map((f) => (
        <label key={f.id} className={f.type === 'checkbox' ? 'st-check' : 'st-field'}>
          {f.type === 'checkbox' ? (
            <>
              <input
                type="checkbox"
                name={`field-${f.id}`}
                checked={values[f.id] === true}
                onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.checked }))}
              />
              <span>{f.label}</span>
            </>
          ) : (
            <>
              <span>
                {f.label}
                {f.required ? ' *' : ''}
              </span>
              {f.type === 'select' ? (
                <select
                  name={`field-${f.id}`}
                  value={String(values[f.id] ?? '')}
                  onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}
                >
                  {(f.options ?? []).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea
                  name={`field-${f.id}`}
                  rows={3}
                  maxLength={f.maxLength}
                  value={String(values[f.id] ?? '')}
                  onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}
                />
              ) : (
                <input
                  name={`field-${f.id}`}
                  type={f.type === 'number' ? 'number' : 'text'}
                  maxLength={f.maxLength}
                  value={String(values[f.id] ?? '')}
                  onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}
                />
              )}
            </>
          )}
        </label>
      ))}
      <label className="st-field">
        <span>Note (optional)</span>
        <textarea
          name="human-note"
          rows={2}
          maxLength={4000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      {error ? (
        <p className="st-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="st-human__actions">
        <button type="submit" className="st-btn st-btn--primary" disabled={busy}>
          {form ? 'Submit' : 'Approve'}
        </button>
        <button
          type="button"
          className="st-btn"
          disabled={busy}
          onClick={() => void send('reject')}
        >
          Reject
        </button>
      </div>
    </form>
  )
}

// ── Waiting for you (every pipeline) ─────────────────────────────────────────

export const useWaiting = (client: ExecutorClient | undefined, everyMs = 5000) => {
  const [runs, setRuns] = useState<RunRecord[]>([])
  useEffect(() => {
    if (!client) return
    let alive = true
    // Nothing of the client before is shown meanwhile.
    setRuns([])
    const tick = () =>
      client.waiting().then(
        (r) => alive && setRuns(r),
        () => {},
      )
    void tick()
    const t = setInterval(tick, everyMs)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [client, everyMs])
  return runs
}

export const WaitingList = ({
  runs,
  onOpen,
}: {
  runs: RunRecord[]
  onOpen: (run: RunRecord) => void
}) =>
  runs.length ? (
    <section className="st-waiting" aria-label="Waiting for you" data-testid="waiting">
      <h2>
        Waiting for you <span className="st-count">{runs.length}</span>
      </h2>
      <ul className="st-list">
        {runs.map((r) => (
          <li key={r.runId}>
            <button type="button" className="st-item" onClick={() => onOpen(r)}>
              <span className="st-item__name">
                {r.pipeline} · <code>{r.runId.slice(0, 8)}</code>
              </span>
              <span className="st-muted">
                {r.waiting ?? 1} step{(r.waiting ?? 1) > 1 ? 's' : ''} · {originLabel(r.origin)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  ) : null
