// Pipeline Studio's executor mode: the pipelines of an executor (examples/pipelines) - drawn in the
// React package's canvas editor, saved as versions of the definition format, run on the executor,
// watched live (its event stream drives the canvas through the ui package's reducer), a failed
// node retried, a run cancelled. The executor's address and operator token are the person's
// (settings.ts). Mounted only in the executor mode (App.tsx): in the in-browser mode nothing of
// this runs, so nothing is sent to an executor.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  PipelineEditor,
  type PipelineController,
  type PipelineDefinition,
  type PipelineOption,
  type PipelineSelection,
} from '@dudko.dev/agent-web-react/pipeline'
import {
  definitionToDocument,
  documentToDefinition,
  emptyPipelineDocument,
  PIPELINE_NAME_PATTERN,
  pipelineDocumentsEqual,
  validatePipelineDocument,
  type PipelineDocument,
  type PipelineFormatIssue,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import {
  createExecutorClient,
  ExecutorError,
  executorUrlProblem,
  type Capabilities,
  type ExecutorClient,
  type PipelineSummary,
  type RunRecord,
  type RunView,
  type VersionSummary,
} from './executor.ts'
import { emptyFold, foldEvent, type RunEvent, type RunFold } from './run-fold.ts'
import { HumanCard, TriggersPanel, useWaiting, WaitingList } from './ExecutorTriggers.tsx'
import { originLabel } from './triggers-view.ts'
import { stackForNarrow } from './run-layout.ts'

/** A phone's width: the run's graph is stacked and the Pipelines list folds away. */
const NARROW = '(max-width: 600px)'
const useNarrow = (): boolean => {
  const [narrow, setNarrow] = useState(
    () => typeof matchMedia === 'function' && matchMedia(NARROW).matches,
  )
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const q = matchMedia(NARROW)
    const on = () => setNarrow(q.matches)
    on()
    q.addEventListener('change', on)
    return () => q.removeEventListener('change', on)
  }, [])
  return narrow
}
import { tokenForAddress, type SavedConnection } from './binding.ts'
import { executorStartup, type StudioMode } from './mode.ts'
import { DEPLOY_GUIDE, Issues, Status, timeOf } from './ui.tsx'
import {
  DEFAULT_EXECUTOR_URL,
  forgetConnection,
  readConnection,
  readStoredExecutorUrl,
  saveConnection,
  saveExecutorUrl,
} from './settings.ts'

type Tab = 'editor' | 'runs' | 'triggers'

const errorText = (err: unknown): string =>
  err instanceof ExecutorError
    ? err.status === 401 || err.status === 403
      ? 'The executor refused the operator token.'
      : err.message
    : err instanceof Error
      ? err.message
      : String(err)

// ── The connection ───────────────────────────────────────────────────────────

const Connection = ({
  url: initialUrl,
  saved,
  onConnect,
  error,
  busy,
}: {
  url: string
  // The vault's record: its token is filled in, and sent, for ITS address only.
  saved: SavedConnection | undefined
  onConnect: (url: string, token: string, remember: boolean) => void
  error?: string
  busy: boolean
}) => {
  const [url, setUrl] = useState(initialUrl)
  const [token, setToken] = useState(() => tokenForAddress(saved, initialUrl) ?? '')
  // Whether the field holds the vault's token (filled in), not one the person typed.
  const [fromVault, setFromVault] = useState(() => Boolean(tokenForAddress(saved, initialUrl)))
  const [remember, setRemember] = useState(true)
  const problem = url ? executorUrlProblem(url) : 'required'
  const otherAddress = Boolean(saved && !tokenForAddress(saved, url))
  return (
    <form
      className="st-card st-connect"
      aria-label="Executor"
      onSubmit={(e) => {
        e.preventDefault()
        if (problem || !token) return
        // The saved token never goes to another address, even left in the field.
        if (fromVault && !tokenForAddress(saved, url)) return
        onConnect(url.trim(), token.trim(), remember)
      }}
    >
      <h2>Connect to an executor</h2>
      <p className="st-muted">
        In this mode the Studio edits and runs pipelines on an executor you deploy with your own
        keys (<a href={DEPLOY_GUIDE}>the deploy guide</a>): runs go on with the tab closed, a failed
        node is retried where it failed. Nothing runs in this page: it talks to that executor only.
        Nothing is sent to it until you connect.
      </p>
      <label className="st-field">
        <span>Executor URL</span>
        <input
          name="executor-url"
          type="url"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          value={url}
          onChange={(e) => {
            const next = e.target.value
            setUrl(next)
            // Another address: the saved token is taken out of the field; the same one: put back.
            const bound = tokenForAddress(saved, next)
            if (bound && (!token || fromVault)) {
              setToken(bound)
              setFromVault(true)
            } else if (!bound && fromVault) {
              setToken('')
              setFromVault(false)
            }
          }}
          aria-invalid={Boolean(url && problem)}
        />
        {url && problem ? <small className="st-error">{problem}</small> : null}
      </label>
      <label className="st-field">
        <span>Operator token</span>
        <input
          name="operator-token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(e) => {
            setToken(e.target.value)
            setFromVault(false)
          }}
        />
      </label>
      <label className="st-check">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        <span>Keep the token on this device (encrypted in the browser’s vault)</span>
      </label>
      {saved && otherAddress ? (
        <p className="st-warn" role="status" data-testid="other-address">
          The token saved on this device belongs to <code>{saved.url}</code>, not to this address:
          it is not sent here. Enter the operator token of this executor, or{' '}
          <button
            type="button"
            className="st-link"
            onClick={() => {
              setUrl(saved.url)
              setToken(saved.token)
              setFromVault(true)
            }}
          >
            use {saved.url}
          </button>
          .
        </p>
      ) : null}
      {error ? (
        <p className="st-error" role="alert">
          {error}
        </p>
      ) : null}
      <button
        className="st-btn st-btn--primary"
        type="submit"
        disabled={busy || !!problem || !token}
      >
        {busy ? 'Connecting…' : 'Connect'}
      </button>
    </form>
  )
}

// ── A run, live ──────────────────────────────────────────────────────────────

const useRunFollow = (
  client: ExecutorClient | undefined,
  runId: string | undefined,
  onUnauthorised?: () => void,
) => {
  const [fold, setFold] = useState<RunFold>(emptyFold)
  const [view, setView] = useState<RunView>()
  const [epoch, setEpoch] = useState(0)
  const foldRef = useRef(fold)
  foldRef.current = fold
  const unauthorisedRef = useRef(onUnauthorised)
  unauthorisedRef.current = onUnauthorised
  useEffect(() => {
    setFold(emptyFold())
    setView(undefined)
  }, [runId])
  useEffect(() => {
    if (!client || !runId) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        client.run(runId).then(
          (v) => alive && setView(v),
          () => {},
        )
      }, 150)
    }
    refresh()
    const stop = client.follow(
      runId,
      foldRef.current.seq,
      (e: RunEvent) => {
        if (!alive) return
        setFold((f) => foldEvent(f, e))
        if (
          e.type.startsWith('run.') ||
          e.type === 'pipeline.node.finished' ||
          e.type === 'pipeline.node.failed' ||
          e.type.startsWith('human.')
        )
          refresh()
      },
      {
        onEnd: refresh,
        // A drop while the run goes on: what is shown is read again, then the stream resumes.
        onDrop: refresh,
        onUnauthorised: () => alive && unauthorisedRef.current?.(),
      },
    )
    return () => {
      alive = false
      clearTimeout(timer)
      stop()
    }
  }, [client, runId, epoch])
  return { fold, view, refollow: () => setEpoch((n) => n + 1) }
}

const controllerOf = (
  fold: RunFold,
  run: (input: string) => Promise<unknown>,
  stop: () => void,
): PipelineController => ({
  ...fold.state,
  run,
  stop,
  isRunning: fold.state.status === 'running',
})

const RunPanel = ({
  client,
  runId,
  definition,
  onBack,
  onUnauthorised,
}: {
  client: ExecutorClient
  runId: string
  definition: PipelineDefinition | undefined
  onBack: () => void
  onUnauthorised: () => void
}) => {
  const { fold, view, refollow } = useRunFollow(client, runId, onUnauthorised)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const run = view?.run
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
      refollow()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  const controller = useMemo(
    () =>
      controllerOf(
        fold,
        async () => undefined,
        () => void act(() => client.cancel(runId)),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fold, client, runId],
  )
  const failed = run?.status === 'failed' ? run.failedNode : undefined
  // On a phone the graph is stacked top to bottom (display only) and the canvas takes its shape.
  const narrow = useNarrow()
  const stacked = useMemo(
    () => (narrow && definition ? stackForNarrow(definition) : undefined),
    [narrow, definition],
  )
  return (
    <section className="st-run" aria-label={`Run ${runId}`}>
      <header className="st-run__head">
        <button type="button" className="st-btn st-btn--ghost" onClick={onBack}>
          ← Runs
        </button>
        <div className="st-run__title">
          <code title={runId}>{runId.slice(0, 8)}</code>
          {run ? (
            <>
              <span className="st-muted">
                {run.pipeline} · v{run.version}
                {run.attempt > 1 ? ` · attempt ${run.attempt}` : ''}
              </span>
              <Status status={run.status} />
            </>
          ) : null}
        </div>
        <div className="st-run__actions">
          {run && (run.status === 'running' || run.status === 'queued') ? (
            <button
              type="button"
              className="st-btn"
              disabled={busy}
              onClick={() => void act(() => client.cancel(runId))}
            >
              Cancel run
            </button>
          ) : null}
          {failed ? (
            <button
              type="button"
              className="st-btn st-btn--primary"
              disabled={busy}
              onClick={() => void act(() => client.retry(runId, failed.nodeId))}
            >
              Retry “{failed.nodeId}”
            </button>
          ) : null}
        </div>
      </header>
      {error ? (
        <p className="st-error" role="alert">
          {error}
        </p>
      ) : null}
      {run?.error ? <p className="st-error st-run__error">{run.error}</p> : null}
      <div className="st-run__body">
        <div
          className={`st-run__canvas${stacked ? ' st-run__canvas--fit' : ''}`}
          {...(stacked ? { style: { aspectRatio: `${stacked.width} / ${stacked.height}` } } : {})}
        >
          {definition ? (
            <PipelineEditor
              value={stacked?.definition ?? definition}
              onChange={() => {}}
              readOnly
              // The whole graph on every width: a phone opens on all of it, not on the entry alone.
              autoFitMinZoom={0}
              minZoom={0.15}
              controller={controller}
              showToolbar={false}
              showRunBar={false}
              showInspector={false}
              showIssues={false}
              showResults={false}
              fitKey={`${runId}${stacked ? ':stacked' : ''}`}
              theme="dark"
            />
          ) : (
            <p className="st-muted st-pad">Loading the version…</p>
          )}
        </div>
        <div className="st-run__side">
          {(view?.human ?? [])
            .filter((h) => h.status === 'waiting' && run?.status === 'running')
            .map((h) => (
              <HumanCard
                key={`${h.nodeId}.${h.visit}`}
                client={client}
                runId={runId}
                step={h}
                onAnswered={refollow}
              />
            ))}
          {run?.origin && run.origin.kind !== 'api' ? (
            <p className="st-muted" data-testid="run-origin">
              Started by {originLabel(run.origin)}
            </p>
          ) : null}
          {view?.files?.length ? (
            <div className="st-block">
              <h3>Files</h3>
              <ul className="st-visits">
                {view.files.map((f) => (
                  <li key={f.name} className="st-muted">
                    <code>{f.name}</code> · {f.type} · {f.size} bytes
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {run?.input ? (
            <div className="st-block">
              <h3>Request</h3>
              <p className="st-text">{run.input}</p>
            </div>
          ) : null}
          <div className="st-block">
            <h3>Nodes</h3>
            <ul className="st-visits">
              {(view?.visits ?? []).map((v) => (
                <li key={`${v.nodeId}.${v.visit}`} className="st-visit" data-node={v.nodeId}>
                  <div className="st-visit__head">
                    <strong>{v.nodeId}</strong>
                    {v.visit > 1 ? <span className="st-muted">visit {v.visit}</span> : null}
                    <Status status={v.status} />
                  </div>
                  {v.route ? <span className="st-muted">route: {v.route}</span> : null}
                  {(view?.human ?? [])
                    .filter((h) => h.nodeId === v.nodeId && h.visit === v.visit && h.decision)
                    .map((h) => (
                      <span key="d" className="st-muted">
                        {h.decision === 'approve' ? 'approved' : 'rejected'} by a person
                      </span>
                    ))}
                  {v.error ? <p className="st-error">{v.error}</p> : null}
                  {v.text ? <p className="st-text st-text--clip">{v.text}</p> : null}
                </li>
              ))}
              {view && !view.visits.length ? (
                <li className="st-muted">No node has run yet.</li>
              ) : null}
            </ul>
          </div>
          {run?.status === 'done' && run.text ? (
            <div className="st-block">
              <h3>Answer</h3>
              <p className="st-text" data-testid="run-answer">
                {run.text}
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}

// ── The Studio ───────────────────────────────────────────────────────────────

export const ExecutorStudio = ({ mode }: { mode: StudioMode }) => {
  const [url, setUrl] = useState(() => readStoredExecutorUrl() ?? DEFAULT_EXECUTOR_URL)
  const [saved, setSaved] = useState<SavedConnection>()
  const [vaultRead, setVaultRead] = useState(false)
  const [authLost, setAuthLost] = useState(false)
  const onUnauthorised = useCallback(() => setAuthLost(true), [])
  const [client, setClient] = useState<ExecutorClient>()
  const [caps, setCaps] = useState<Capabilities>()
  const [connectError, setConnectError] = useState<string>()
  const [connecting, setConnecting] = useState(false)
  const [showConnection, setShowConnection] = useState(false)

  const [pipelines, setPipelines] = useState<PipelineSummary[]>([])
  const [selected, setSelected] = useState<string>()
  const [versions, setVersions] = useState<VersionSummary[]>([])
  const [loaded, setLoaded] = useState<{
    /** As the executor stores it: what "unsaved" is judged against. */
    doc: PipelineDocument
    version?: number
    /** `doc` with the secret names typed since: what the canvas is read over. */
    edited?: PipelineDocument
  }>()
  const [definition, setDefinition] = useState<PipelineDefinition>()
  const [name, setName] = useState('')
  const [selection, setSelection] = useState<PipelineSelection>(null)
  const [tab, setTab] = useState<Tab>('editor')
  const [runs, setRuns] = useState<RunRecord[]>([])
  const [openRun, setOpenRun] = useState<string>()
  const [openRunDef, setOpenRunDef] = useState<PipelineDefinition>()
  const [editorRun, setEditorRun] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [issues, setIssues] = useState<PipelineFormatIssue[]>([])
  const [warnings, setWarnings] = useState<PipelineFormatIssue[]>([])
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  // The address of the executor what is on the screen came from.
  const shownFrom = useRef<string>(undefined)
  // Whether the canvas holds what its executor does not have (set below, from `dirty`).
  const unsaved = useRef(false)
  // Asked before a request, answers after it whether another executor was connected meanwhile:
  // its answer is then nothing to show.
  const sinceNow = () => {
    const from = shownFrom.current
    return () => shownFrom.current !== from
  }

  // Another executor: nothing of the one before is shown as this one's. A canvas with changes
  // stays, as a drawing not saved here; a saved version goes with the lists, so Run cannot start
  // this executor's version of the same name and number.
  const leaveExecutor = () => {
    setPipelines([])
    setSelected(undefined)
    setVersions([])
    setRuns([])
    setOpenRun(undefined)
    setEditorRun(undefined)
    setSelection(null)
    setIssues([])
    setWarnings([])
    setError(undefined)
    setTab('editor')
    if (unsaved.current) {
      setLoaded((l) => l && { doc: l.edited ?? l.doc })
      setNotice('Another executor: these changes are not saved on it.')
    } else {
      setLoaded(undefined)
      setDefinition(undefined)
      setName('')
      setNotice(undefined)
    }
  }

  const connect = useCallback(async (u: string, t: string, remember: boolean) => {
    setConnecting(true)
    setConnectError(undefined)
    try {
      const c = createExecutorClient({ url: u, token: t })
      const capabilities = await c.capabilities()
      saveExecutorUrl(u)
      // The token is kept WITH its address: one record, the token bound to that origin.
      const record = { url: u, token: t }
      if (remember) await saveConnection(record)
      else await forgetConnection()
      setSaved(remember ? record : undefined)
      setUrl(u)
      setAuthLost(false)
      const address = u.replace(/\/+$/, '')
      if (shownFrom.current !== undefined && shownFrom.current !== address) leaveExecutor()
      shownFrom.current = address
      setCaps(capabilities)
      setClient(() => c)
      setShowConnection(false)
    } catch (err) {
      setConnectError(errorText(err))
    } finally {
      setConnecting(false)
    }
  }, [])

  // The connection kept in the vault: connect to ITS address at once - unless the address the
  // form last used is another one; then the person is asked (the token is not sent there).
  useEffect(() => {
    let alive = true
    void readConnection().then((c) => {
      if (!alive) return
      setSaved(c)
      const d = executorStartup(mode, c, readStoredExecutorUrl())
      if (d.kind === 'connect') void connect(d.url, d.token, true)
      else if (d.kind === 'ask') setUrl(d.url)
      setVaultRead(true)
    })
    return () => {
      alive = false
    }
  }, [connect, mode])

  const refreshPipelines = useCallback(async () => {
    if (!client) return
    const moved = sinceNow()
    try {
      const list = await client.pipelines()
      if (!moved()) setPipelines(list)
    } catch (err) {
      setError(errorText(err))
    }
  }, [client])

  useEffect(() => {
    void refreshPipelines()
  }, [refreshPipelines])

  const loadDoc = (doc: PipelineDocument, version?: number) => {
    setLoaded({ doc, ...(version !== undefined ? { version } : {}) })
    setDefinition(documentToDefinition(doc) as PipelineDefinition)
    setName(doc.name)
    setIssues([])
    setWarnings([])
    setSelection(null)
    setEditorRun(undefined)
  }

  const open = useCallback(
    async (pipeline: string, version?: number) => {
      if (!client) return
      setError(undefined)
      setNotice(undefined)
      const moved = sinceNow()
      try {
        const p = await client.pipeline(pipeline)
        if (moved()) return
        setSelected(pipeline)
        setVersions(p.versions)
        const v = await client.version(pipeline, version ?? p.latestVersion)
        if (moved()) return
        loadDoc(v.document, v.version)
        const list = await client.runs(pipeline)
        if (moved()) return
        setRuns(list)
        setOpenRun(undefined)
      } catch (err) {
        if (!moved()) setError(errorText(err))
      }
    },
    [client],
  )

  const newPipeline = () => {
    setSelected(undefined)
    setVersions([])
    setRuns([])
    setOpenRun(undefined)
    setTab('editor')
    loadDoc(emptyPipelineDocument('new-pipeline'))
    setLoaded(undefined)
  }

  // The document of what is on the canvas.
  const docNow = useMemo(
    () =>
      definition
        ? definitionToDocument(definition, {
            name,
            ...(loaded ? { base: loaded.edited ?? loaded.doc } : {}),
          })
        : undefined,
    [definition, name, loaded],
  )
  const dirty = Boolean(
    // Compared as the same pipeline, not as the same bytes: a version stored by another tool (keys
    // in another order, a title equal to its name) opens as saved.
    docNow && (!loaded?.version || !pipelineDocumentsEqual(docNow, loaded.doc)),
  )
  unsaved.current = dirty
  const localIssues = useMemo(() => {
    if (!docNow) return []
    const v = validatePipelineDocument(docNow)
    return v.ok ? [] : v.errors
  }, [docNow])

  const save = async (): Promise<{ name: string; version: number } | undefined> => {
    if (!client || !docNow) return undefined
    if (localIssues.length) {
      setIssues(localIssues)
      return undefined
    }
    setSaving(true)
    setError(undefined)
    setIssues([])
    const moved = sinceNow()
    try {
      const r = await client.save(docNow)
      if (moved()) return undefined
      setWarnings(r.warnings)
      setNotice(`Saved ${r.name} v${r.version}.`)
      setLoaded({ doc: docNow, version: r.version })
      setSelected(r.name)
      const p = await client.pipeline(r.name)
      if (moved()) return undefined
      setVersions(p.versions)
      await refreshPipelines()
      return r
    } catch (err) {
      if (moved()) return undefined
      if (err instanceof ExecutorError && err.issues.length) setIssues(err.issues)
      setError(errorText(err))
      return undefined
    } finally {
      setSaving(false)
    }
  }

  const startRun = async (input: string) => {
    if (!client) return undefined
    setError(undefined)
    let target =
      loaded?.version !== undefined && !dirty
        ? { name: loaded.doc.name, version: loaded.version }
        : undefined
    const moved = sinceNow()
    if (!target) target = await save()
    if (!target || moved()) return undefined
    try {
      const r = await client.startRun(target.name, target.version, input)
      if (moved()) return undefined
      setEditorRun(r.run.runId)
      setRuns(await client.runs(target.name))
      setNotice(`Run ${r.run.runId.slice(0, 8)} started on v${target.version}.`)
      return r.run
    } catch (err) {
      if (err instanceof ExecutorError && err.issues.length) setIssues(err.issues)
      setError(errorText(err))
      return undefined
    }
  }

  const editorFollow = useRunFollow(client, editorRun, onUnauthorised)
  const editorController = useMemo(
    () =>
      controllerOf(editorFollow.fold, startRun, () => {
        if (client && editorRun) void client.cancel(editorRun).catch(() => {})
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editorFollow.fold, client, editorRun, loaded, dirty, docNow],
  )

  const openRunPanel = async (run: RunRecord) => {
    if (!client) return
    setOpenRun(run.runId)
    setOpenRunDef(undefined)
    try {
      const v = await client.version(run.pipeline, run.version)
      setOpenRunDef(documentToDefinition(v.document) as PipelineDefinition)
    } catch (err) {
      setError(errorText(err))
    }
  }

  useEffect(() => {
    if (!client || !selected || tab !== 'runs') return
    let alive = true
    const tick = () =>
      client.runs(selected).then(
        (r) => alive && setRuns(r),
        () => {},
      )
    void tick()
    const t = setInterval(tick, 3000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [client, selected, tab])

  const waiting = useWaiting(client)
  // On a phone, the Pipelines list folds away once one is open (wider, it always shows).
  const [listShown, setListShown] = useState(false)
  const openWaiting = async (r: RunRecord) => {
    await open(r.pipeline)
    setTab('runs')
    await openRunPanel(r)
  }

  const toolOptions: PipelineOption[] = useMemo(
    () => (caps?.tools ?? []).map((id) => ({ id })),
    [caps],
  )
  const serverOptions: PipelineOption[] = useMemo(
    () => (caps?.mcpServers ?? []).map((id) => ({ id })),
    [caps],
  )

  // The selected node's secret names (the canvas has no field for them: the document does).
  const selectedNode =
    selection?.kind === 'node' ? docNow?.nodes.find((n) => n.id === selection.id) : undefined
  const setSecrets = (text: string) => {
    if (!selectedNode || !docNow) return
    const names = text
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    // The field only lost the focus.
    if (names.join() === (selectedNode.secrets ?? []).join()) return
    const base = loaded?.edited ?? loaded?.doc ?? docNow
    const secrets = names.length ? names : undefined
    const nodes = base.nodes.some((n) => n.id === selectedNode.id)
      ? base.nodes.map((n) => (n.id === selectedNode.id ? { ...n, secrets } : n))
      : [...base.nodes, { id: selectedNode.id, secrets }]
    // The saved document stays as it is: the names are a change to it.
    const edited = { ...base, nodes } as PipelineDocument
    setLoaded(loaded ? { ...loaded, edited } : { doc: edited })
  }

  let main: ReactNode
  if (!vaultRead) {
    // The vault is read first: the form starts from its record (or the saved address connects).
    main = <p className="st-muted st-pad">Opening…</p>
  } else if (!client || showConnection) {
    main = (
      <Connection
        url={url}
        saved={saved}
        onConnect={(u, t, r) => void connect(u, t, r)}
        busy={connecting}
        {...(connectError ? { error: connectError } : {})}
      />
    )
  } else {
    main = (
      <div className="st-layout">
        {authLost ? (
          <div className="st-issues st-auth" role="alert" data-testid="not-authorised">
            <strong>Not authorised.</strong> The executor refused the operator token, so the live
            view stopped.{' '}
            <button type="button" className="st-link" onClick={() => setShowConnection(true)}>
              Executor settings
            </button>
          </div>
        ) : null}
        <div className="st-sidecol">
          <WaitingList runs={waiting} onOpen={(r) => void openWaiting(r)} />
          <aside
            className="st-side st-side--exec"
            aria-label="Pipelines"
            data-open={!selected || listShown ? '' : undefined}
          >
            <div className="st-side__head">
              <h2>Pipelines</h2>
              {selected ? (
                <button
                  type="button"
                  className="st-btn st-btn--small st-btn--ghost st-side__toggle"
                  aria-expanded={listShown}
                  aria-controls="st-pipeline-list"
                  onClick={() => setListShown((v) => !v)}
                >
                  {listShown ? 'Hide list' : `All ${pipelines.length}`}
                </button>
              ) : null}
              <button type="button" className="st-btn st-btn--small" onClick={newPipeline}>
                New
              </button>
            </div>
            <ul className="st-list" id="st-pipeline-list">
              {pipelines.map((p) => (
                <li key={p.name}>
                  <button
                    type="button"
                    className={`st-item${selected === p.name ? ' is-active' : ''}`}
                    onClick={() => {
                      setListShown(false)
                      void open(p.name)
                    }}
                    aria-current={selected === p.name ? 'true' : undefined}
                  >
                    <span className="st-item__name">{p.title ?? p.name}</span>
                    <span className="st-muted">
                      {p.name} · v{p.latestVersion}
                    </span>
                  </button>
                </li>
              ))}
              {!pipelines.length ? (
                <li className="st-muted st-pad">No pipelines yet: draw one and save it.</li>
              ) : null}
            </ul>
          </aside>
        </div>
        <section className="st-main">
          {definition ? (
            <>
              <div className="st-bar">
                <label className="st-field st-field--inline">
                  <span>Pipeline id</span>
                  <input
                    name="pipeline-name"
                    value={name}
                    spellCheck={false}
                    onChange={(e) => setName(e.target.value)}
                    readOnly={Boolean(selected)}
                    aria-invalid={!PIPELINE_NAME_PATTERN.test(name)}
                  />
                </label>
                {versions.length ? (
                  <label className="st-field st-field--inline">
                    <span>Version</span>
                    <select
                      name="version"
                      value={loaded?.version ?? ''}
                      onChange={(e) => selected && void open(selected, Number(e.target.value))}
                    >
                      {versions.map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version} · {timeOf(v.createdAt)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <div className="st-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'editor'}
                    className={`st-tab${tab === 'editor' ? ' is-active' : ''}`}
                    onClick={() => setTab('editor')}
                  >
                    Editor
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'runs'}
                    className={`st-tab${tab === 'runs' ? ' is-active' : ''}`}
                    onClick={() => setTab('runs')}
                    disabled={!selected}
                  >
                    Runs
                  </button>
                  {caps?.triggers?.length ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'triggers'}
                      className={`st-tab${tab === 'triggers' ? ' is-active' : ''}`}
                      onClick={() => setTab('triggers')}
                      disabled={!selected}
                    >
                      Triggers
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="st-btn st-btn--primary"
                  onClick={() => void save()}
                  disabled={saving || !dirty}
                >
                  {saving ? 'Saving…' : dirty ? 'Save version' : 'Saved'}
                </button>
              </div>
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
              <Issues issues={issues} title="The definition is not valid" />
              {tab === 'editor' && localIssues.length && !issues.length ? (
                <Issues issues={localIssues} title="Before saving" />
              ) : null}
              <Issues issues={warnings} title="Saved, but this executor cannot run it yet" />
              {tab === 'editor' ? (
                <div className="st-editor">
                  <PipelineEditor
                    value={definition}
                    onChange={setDefinition}
                    // The whole graph on every width: a phone opens on all of it, not on the entry alone.
                    autoFitMinZoom={0}
                    minZoom={0.15}
                    controller={editorController}
                    tools={toolOptions}
                    mcpServers={serverOptions}
                    selection={selection}
                    onSelectionChange={setSelection}
                    fitKey={`${selected ?? 'new'}:${loaded?.version ?? 0}`}
                    showCode={false}
                    theme="dark"
                    slots={{
                      inspectorFooter: selectedNode ? (
                        <label className="st-field st-secrets">
                          <span>Secrets (names only)</span>
                          <input
                            name="node-secrets"
                            spellCheck={false}
                            placeholder="GITHUB_TOKEN, SEARCH_KEY"
                            defaultValue={(selectedNode.secrets ?? []).join(', ')}
                            key={selectedNode.id}
                            onBlur={(e) => setSecrets(e.target.value)}
                          />
                          <small className="st-muted">
                            The executor resolves the names; a value never goes into the definition.
                          </small>
                        </label>
                      ) : undefined,
                    }}
                  />
                </div>
              ) : tab === 'triggers' && selected ? (
                <TriggersPanel client={client} pipeline={selected} />
              ) : openRun ? (
                <RunPanel
                  client={client}
                  runId={openRun}
                  definition={openRunDef}
                  onBack={() => setOpenRun(undefined)}
                  onUnauthorised={onUnauthorised}
                />
              ) : (
                <div className="st-runs">
                  <table className="st-table">
                    <thead>
                      <tr>
                        <th>Run</th>
                        <th>Version</th>
                        <th>Status</th>
                        <th className="st-hide-narrow">By</th>
                        <th className="st-hide-narrow">Started</th>
                      </tr>
                    </thead>
                    <tbody>
                      {runs.map((r) => (
                        <tr key={r.runId}>
                          <td>
                            <button
                              type="button"
                              className="st-link"
                              onClick={() => void openRunPanel(r)}
                            >
                              {r.runId.slice(0, 8)}
                            </button>
                          </td>
                          <td>v{r.version}</td>
                          <td>
                            {r.waiting && r.status === 'running' ? (
                              <Status status="waiting" />
                            ) : (
                              <Status status={r.status} />
                            )}
                          </td>
                          <td className="st-hide-narrow">{originLabel(r.origin)}</td>
                          <td className="st-hide-narrow">{timeOf(r.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!runs.length ? (
                    <p className="st-muted st-pad">
                      No runs yet: start one from the editor’s Run bar.
                    </p>
                  ) : null}
                </div>
              )}
            </>
          ) : (
            <div className="st-empty">
              <h2>Pick a pipeline, or draw a new one</h2>
              <p className="st-muted">
                A saved pipeline is a versioned definition on the executor; every save is a new
                version, and a run names the version it ran.
              </p>
              <button type="button" className="st-btn st-btn--primary" onClick={newPipeline}>
                New pipeline
              </button>
            </div>
          )}
        </section>
      </div>
    )
  }

  return (
    <>
      {client ? (
        <div className="st-conn" data-testid="executor-connection">
          <span className="st-dot" aria-hidden="true" />
          <span className="st-conn__url" title={url}>
            Connected to {url.replace(/^https?:\/\//, '')}
          </span>
          <button
            type="button"
            className="st-btn st-btn--small st-btn--ghost"
            onClick={() => setShowConnection((v) => !v)}
          >
            {showConnection ? 'Close' : 'Change'}
          </button>
        </div>
      ) : null}
      {main}
    </>
  )
}
