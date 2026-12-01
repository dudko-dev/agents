// Pipeline Studio's in-browser mode (the default): pipelines, versions and runs on this device
// (local-store.ts, IndexedDB), runs executed IN this page by the core's pipeline engine through
// the React package's `usePipeline` - one real agent per node, on the model the person picked with
// their own key (local-models.ts, the key in the vault). Nothing leaves the device except the calls
// to that model's provider; nothing here talks to an executor.
//
// What the in-browser engine does not do, and the executor does: a run lives as long as the page
// (a reload marks it interrupted), and a failed run is run again from the start, not resumed at
// the node that failed.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { VaultCredentialStore, type ModelInput } from '@dudko.dev/agent-web'
import {
  nodeResolver,
  PipelineEditor,
  usePipeline,
  type PipelineController,
  type PipelineDefinition,
  type PipelineNode,
  type PipelineOption,
  type PipelineSelection,
  type PipelineUiState,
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
import type { LanguageModel } from 'ai'
import {
  LocalStoreError,
  LocalStudioStore,
  type LocalPipeline,
  type LocalRun,
  type LocalVersionSummary,
} from './local-store.ts'
import {
  buildModel,
  choiceLabel,
  credentialRef,
  nodeModelId,
  parseNodeModel,
  PROVIDERS,
  providerInfo,
  readChoice,
  saveChoice,
  serverUrlProblem,
  type LocalProvider,
  type ModelChoice,
} from './local-models.ts'
import { EXAMPLE, EXAMPLE_REQUEST } from './examples.ts'
import { DEPLOY_GUIDE, Issues, Status, timeOf } from './ui.tsx'

type Tab = 'editor' | 'runs'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const EMPTY: PipelineDefinition = documentToDefinition(
  emptyPipelineDocument('empty'),
) as PipelineDefinition

const NO_MODEL = 'No model yet: pick a provider in the Model panel and save your key.'

/** The run state worth keeping: the canvas of the run, as plain data. */
const snapshotOf = (s: PipelineUiState): PipelineUiState => ({
  status: s.status,
  ...(s.input !== undefined ? { input: s.input } : {}),
  ...(s.name !== undefined ? { name: s.name } : {}),
  nodes: s.nodes,
  edges: s.edges,
  lastFired: s.lastFired,
  visits: s.visits,
  text: s.text,
  usage: s.usage,
  runs: s.runs,
  ...(s.stoppedBy !== undefined ? { stoppedBy: s.stoppedBy } : {}),
  ...(s.error !== undefined ? { error: s.error } : {}),
  ...(s.failedNode !== undefined ? { failedNode: s.failedNode } : {}),
})

const STATUS_OF: Record<string, LocalRun['status']> = {
  done: 'done',
  failed: 'failed',
  stopped: 'cancelled',
}

// ── The model and its key ────────────────────────────────────────────────────

const ModelPanel = ({
  choice,
  onChoice,
  keyed,
  onSaveKey,
  onRemoveKey,
  ready,
  disabled,
}: {
  choice: ModelChoice
  onChoice: (c: ModelChoice) => void
  keyed: ReadonlySet<LocalProvider>
  onSaveKey: (p: LocalProvider, key: string) => Promise<void>
  onRemoveKey: (p: LocalProvider) => Promise<void>
  ready: boolean
  disabled: boolean
}) => {
  const info = providerInfo(choice.provider)
  const [key, setKey] = useState('')
  const [open, setOpen] = useState(!ready)
  // Folded once the model is ready (the key saved): the canvas gets the room.
  const wasReady = useRef(ready)
  useEffect(() => {
    if (ready && !wasReady.current) setOpen(false)
    wasReady.current = ready
  }, [ready])
  const hasKey = keyed.has(choice.provider)
  const serverProblem =
    choice.provider === 'compatible'
      ? choice.baseURL
        ? serverUrlProblem(choice.baseURL)
        : 'required'
      : undefined
  return (
    <details
      className="st-card st-model"
      open={open}
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary className="st-model__summary">
        <span className="st-model__title">Model</span>
        <span className={`st-model__state${ready ? ' is-ok' : ''}`} data-testid="model-state">
          {ready ? `${choiceLabel(choice)} ✓` : 'add a key'}
        </span>
      </summary>
      <div className="st-model__body">
        <label className="st-field">
          <span>Provider</span>
          <select
            name="provider"
            value={choice.provider}
            disabled={disabled}
            onChange={(e) => {
              const p = providerInfo(e.target.value as LocalProvider)
              onChoice({
                provider: p.id,
                model: p.models[0] ?? '',
                ...(p.id === 'compatible'
                  ? { baseURL: choice.baseURL ?? 'http://localhost:11434/v1' }
                  : {}),
              })
              setKey('')
            }}
          >
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {choice.provider === 'compatible' ? (
          <label className="st-field">
            <span>Server address</span>
            <input
              name="server-url"
              type="url"
              inputMode="url"
              spellCheck={false}
              value={choice.baseURL ?? ''}
              disabled={disabled}
              aria-invalid={Boolean(serverProblem)}
              onChange={(e) => onChoice({ ...choice, baseURL: e.target.value.trim() })}
            />
            {serverProblem && choice.baseURL ? (
              <small className="st-error">{serverProblem}</small>
            ) : null}
          </label>
        ) : null}
        <label className="st-field">
          <span>Model id</span>
          <input
            name="model-id"
            list="st-model-ids"
            spellCheck={false}
            value={choice.model}
            disabled={disabled}
            onChange={(e) => onChoice({ ...choice, model: e.target.value.trim() })}
          />
          <datalist id="st-model-ids">
            {info.models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </label>
        {hasKey ? (
          <p className="st-model__key">
            <span>Key saved ✓</span>
            <button
              type="button"
              className="st-link"
              disabled={disabled}
              onClick={() => void onRemoveKey(choice.provider)}
            >
              Remove key
            </button>
          </p>
        ) : (
          <form
            className="st-model__keyform"
            onSubmit={(e) => {
              e.preventDefault()
              if (!key.trim()) return
              void onSaveKey(choice.provider, key.trim()).then(() => setKey(''))
            }}
          >
            <label className="st-field">
              <span>API key{info.keyRequired ? '' : ' (if your server asks for one)'}</span>
              <input
                name="api-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={info.placeholder}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
            <button type="submit" className="st-btn st-btn--small" disabled={!key.trim()}>
              Save key
            </button>
          </form>
        )}
        <p className="st-muted st-small">
          Your key ({info.keyHint}) stays in this browser, encrypted in its vault, and goes only to{' '}
          {/* A host name breaks at its dots, not inside a word. */}
          {info.host.split('.').map((part, i) => (
            <span key={i}>
              {i ? '.' : ''}
              {i ? <wbr /> : null}
              {part}
            </span>
          ))}
          . Nothing else leaves this device.
        </p>
      </div>
    </details>
  )
}

// ── The first screen: the two ways ───────────────────────────────────────────

const Welcome = ({
  onNew,
  onExample,
  onExecutor,
}: {
  onNew: () => void
  onExample: () => void
  onExecutor: () => void
}) => (
  <div className="st-welcome" data-testid="welcome">
    <h2>Two ways to work</h2>
    <div className="st-ways">
      <section className="st-way is-current" aria-labelledby="way-local">
        <div className="st-way__head">
          <h3 id="way-local">Work in this browser</h3>
          <span className="st-chip st-chip--done">Current</span>
        </div>
        <p>
          Pipelines, their versions and the run history are kept on this device. Runs go here, in
          this page, on your own key of the model provider you pick. Nothing leaves the device
          except the calls to that provider.
        </p>
        <div className="st-way__actions">
          <button type="button" className="st-btn st-btn--primary" onClick={onExample}>
            Start from an example
          </button>
          <button type="button" className="st-btn" onClick={onNew}>
            New pipeline
          </button>
        </div>
      </section>
      <section className="st-way" aria-labelledby="way-executor">
        <div className="st-way__head">
          <h3 id="way-executor">Connect your executor</h3>
        </div>
        <p>
          Deploy the pipelines executor (a Cloudflare Worker) with your keys: runs go on with the
          tab closed, a failed node is retried where it failed, secrets stay on the server, and the
          pipelines are shared by everyone with the operator token.
        </p>
        <div className="st-way__actions">
          <button type="button" className="st-btn" onClick={onExecutor}>
            Connect your executor
          </button>
          <a className="st-btn st-btn--ghost" href={DEPLOY_GUIDE}>
            Deploy guide
          </a>
        </div>
      </section>
    </div>
  </div>
)

// ── A run from the history ───────────────────────────────────────────────────

const LocalRunPanel = ({
  run,
  definition,
  live,
  onBack,
  onCancel,
  onRunAgain,
}: {
  run: LocalRun
  definition: PipelineDefinition | undefined
  /** The controller of the run going on now, when this is it. */
  live: PipelineController | undefined
  onBack: () => void
  onCancel: () => void
  onRunAgain: () => void
}) => {
  const state = live ?? run.state
  const controller = useMemo<PipelineController | undefined>(
    () =>
      live ??
      (run.state
        ? { ...run.state, run: async () => undefined, stop: () => {}, isRunning: false }
        : undefined),
    [live, run.state],
  )
  const again =
    run.status === 'failed' || run.status === 'cancelled' || run.status === 'interrupted'
  return (
    <section className="st-run" aria-label={`Run ${run.runId}`}>
      <header className="st-run__head">
        <button type="button" className="st-btn st-btn--ghost" onClick={onBack}>
          ← Runs
        </button>
        <div className="st-run__title">
          <code title={run.runId}>{run.runId.slice(0, 8)}</code>
          <span className="st-muted">
            {run.pipeline} · v{run.version}
            {run.model ? ` · ${run.model}` : ''}
          </span>
          <Status status={live ? 'running' : run.status} />
        </div>
        <div className="st-run__actions">
          {live ? (
            <button type="button" className="st-btn" onClick={onCancel}>
              Cancel run
            </button>
          ) : null}
          {again ? (
            <button type="button" className="st-btn st-btn--primary" onClick={onRunAgain}>
              Run again
            </button>
          ) : null}
        </div>
      </header>
      {again ? (
        <p className="st-muted st-small">
          Run again starts the whole pipeline over in this browser, on the same request. Resuming at
          the node that failed, with the nodes before it answered from their records, takes an
          executor.
        </p>
      ) : null}
      {run.error && !live ? <p className="st-error st-run__error">{run.error}</p> : null}
      <div className="st-run__body">
        <div className="st-run__canvas">
          {definition ? (
            <PipelineEditor
              value={definition}
              onChange={() => {}}
              readOnly
              autoFitMinZoom={0}
              minZoom={0.15}
              {...(controller ? { controller } : {})}
              showToolbar={false}
              showRunBar={false}
              showInspector={false}
              showIssues={false}
              showResults={false}
              fitKey={run.runId}
              theme="dark"
            />
          ) : (
            <p className="st-muted st-pad">Loading the version…</p>
          )}
        </div>
        <div className="st-run__side">
          {run.input ? (
            <div className="st-block">
              <h3>Request</h3>
              <p className="st-text">{run.input}</p>
            </div>
          ) : null}
          <div className="st-block">
            <h3>Nodes</h3>
            <ul className="st-visits">
              {(state?.visits ?? []).map((v) => (
                <li key={`${v.nodeId}.${v.visit}`} className="st-visit" data-node={v.nodeId}>
                  <div className="st-visit__head">
                    <strong>{v.nodeId}</strong>
                    {v.visit > 1 ? <span className="st-muted">visit {v.visit}</span> : null}
                    <Status status={v.status} />
                  </div>
                  {v.route ? <span className="st-muted">route: {v.route}</span> : null}
                  {v.error ? <p className="st-error">{v.error}</p> : null}
                  {v.text ? <p className="st-text st-text--clip">{v.text}</p> : null}
                </li>
              ))}
              {!state?.visits.length ? <li className="st-muted">No node has run.</li> : null}
            </ul>
          </div>
          {run.status === 'done' && run.text ? (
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

// ── The in-browser Studio ────────────────────────────────────────────────────

export const LocalStudio = ({
  onExecutor,
  onBusyChange,
}: {
  /** Switch to the executor mode (the person asked to connect one). */
  onExecutor: () => void
  /** A run is going on (the mode switch waits: leaving would end it). */
  onBusyChange: (busy: boolean) => void
}) => {
  const store = useMemo(() => new LocalStudioStore(), [])
  // The provider keys: the core's vault, the Studio's own database (beside the executor's record).
  const keys = useMemo(() => new VaultCredentialStore({ dbName: 'agent-studio' }), [])
  const [keyVersion, setKeyVersion] = useState(0)
  const [keyed, setKeyed] = useState<ReadonlySet<LocalProvider>>(new Set())
  const [choice, setChoiceState] = useState<ModelChoice>(readChoice)
  const setChoice = (c: ModelChoice) => {
    setChoiceState(c)
    saveChoice(c)
  }
  const [defaultModel, setDefaultModel] = useState<LanguageModel>()

  const [pipelines, setPipelines] = useState<LocalPipeline[]>([])
  const [listed, setListed] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [versions, setVersions] = useState<LocalVersionSummary[]>([])
  const [loaded, setLoaded] = useState<{ doc: PipelineDocument; version?: number }>()
  const [definition, setDefinition] = useState<PipelineDefinition>()
  const [name, setName] = useState('')
  const [selection, setSelection] = useState<PipelineSelection>(null)
  const [tab, setTab] = useState<Tab>('editor')
  const [input, setInput] = useState('')
  const [runs, setRuns] = useState<LocalRun[]>([])
  const [openRun, setOpenRun] = useState<LocalRun>()
  const [openRunDef, setOpenRunDef] = useState<PipelineDefinition>()
  const [notice, setNotice] = useState<string>()
  const [issues, setIssues] = useState<PipelineFormatIssue[]>([])
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [pendingRun, setPendingRun] = useState<string>()
  // A new canvas (an example, an empty one) is fitted once; typing its id does not refit it.
  const [started, setStarted] = useState(0)
  const [, setTick] = useState(0)

  // Which providers have a key: asked of the vault, the keys themselves not kept here.
  useEffect(() => {
    let alive = true
    void Promise.all(
      PROVIDERS.map(async (p) => ((await keys.getApiKey(credentialRef(p.id))) ? p.id : undefined)),
    )
      .then((ids) => alive && setKeyed(new Set(ids.filter((x): x is LocalProvider => !!x))))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [keys, keyVersion])

  const info = providerInfo(choice.provider)
  const ready =
    Boolean(choice.model) &&
    (choice.provider === 'compatible'
      ? Boolean(choice.baseURL) && !serverUrlProblem(choice.baseURL ?? '')
      : keyed.has(choice.provider))

  // The default model, built from the choice and its key whenever either changes.
  useEffect(() => {
    if (!ready) {
      setDefaultModel(undefined)
      return
    }
    let alive = true
    void keys
      .getApiKey(credentialRef(choice.provider))
      .then((key) => buildModel(choice, key))
      .then(
        (m) => alive && setDefaultModel(() => m),
        () => alive && setDefaultModel(undefined),
      )
    return () => {
      alive = false
    }
  }, [ready, choice, keys, keyVersion])

  const saveKey = async (p: LocalProvider, key: string) => {
    await keys.setApiKey(credentialRef(p), key)
    setKeyVersion((n) => n + 1)
  }
  const removeKey = async (p: LocalProvider) => {
    await keys.deleteApiKey(credentialRef(p))
    setKeyVersion((n) => n + 1)
  }

  // ── The store ──────────────────────────────────────────────────────────────
  const refreshPipelines = useCallback(async () => {
    try {
      setPipelines(await store.pipelines())
    } catch (err) {
      setError(errorText(err))
    } finally {
      setListed(true)
    }
  }, [store])

  const liveRun = useRef<{ run: LocalRun; sawRunning: boolean } | undefined>(undefined)

  useEffect(() => {
    // A run this page did not finish is not running any more.
    void store
      .interruptStale((id) => liveRun.current?.run.runId === id)
      .catch(() => {})
      .then(refreshPipelines)
    return () => store.close()
  }, [store, refreshPipelines])

  const loadDoc = (doc: PipelineDocument, version?: number) => {
    setLoaded({ doc, ...(version !== undefined ? { version } : {}) })
    setDefinition(documentToDefinition(doc) as PipelineDefinition)
    setName(doc.name)
    setIssues([])
    setSelection(null)
  }

  const open = useCallback(
    async (pipeline: string, version?: number) => {
      setError(undefined)
      setNotice(undefined)
      try {
        const p = await store.pipeline(pipeline)
        if (!p) return
        const v = await store.version(pipeline, version ?? p.latestVersion)
        if (!v) return
        setSelected(pipeline)
        setVersions(await store.versions(pipeline))
        loadDoc(v.document, v.version)
        setRuns(await store.runs(pipeline))
        setOpenRun(undefined)
      } catch (err) {
        setError(errorText(err))
      }
    },
    [store],
  )

  const freeName = (base: string) => {
    const taken = new Set(pipelines.map((p) => p.name))
    if (!taken.has(base)) return base
    for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`
  }

  const start = (doc: PipelineDocument, request = '') => {
    setStarted((n) => n + 1)
    setSelected(undefined)
    setVersions([])
    setRuns([])
    setOpenRun(undefined)
    setTab('editor')
    setNotice(undefined)
    setError(undefined)
    loadDoc({ ...doc, name: freeName(doc.name) })
    setLoaded(undefined)
    setInput(request)
  }
  const newPipeline = () => start(emptyPipelineDocument('new-pipeline'))
  const fromExample = () => start(EXAMPLE, EXAMPLE_REQUEST)

  // The document of what is on the canvas.
  const docNow = useMemo(
    () =>
      definition
        ? definitionToDocument(definition, {
            name,
            ...(loaded ? { base: loaded.doc } : {}),
          })
        : undefined,
    [definition, name, loaded],
  )
  const dirty = Boolean(docNow && (!loaded?.version || !pipelineDocumentsEqual(docNow, loaded.doc)))
  const localIssues = useMemo(() => {
    if (!docNow) return []
    const v = validatePipelineDocument(docNow)
    return v.ok ? [] : v.errors
  }, [docNow])

  const save = async (): Promise<{ name: string; version: number } | undefined> => {
    if (!docNow) return undefined
    if (localIssues.length) {
      setIssues(localIssues)
      return undefined
    }
    setSaving(true)
    setError(undefined)
    setIssues([])
    try {
      const r = await store.save(docNow)
      setNotice(`Saved ${r.name} v${r.version} in this browser.`)
      setLoaded({ doc: docNow, version: r.version })
      setSelected(r.name)
      setVersions(await store.versions(r.name))
      setRuns(await store.runs(r.name))
      await refreshPipelines()
      return r
    } catch (err) {
      if (err instanceof LocalStoreError && err.issues.length) setIssues(err.issues)
      setError(errorText(err))
      return undefined
    } finally {
      setSaving(false)
    }
  }

  // A pipeline, all its versions and its runs - after the person confirms.
  const removePipeline = async () => {
    if (!selected || pipeline.isRunning) return
    if (
      !window.confirm(`Delete “${selected}”, every version of it and its runs from this browser?`)
    )
      return
    try {
      await store.remove(selected)
      setSelected(undefined)
      setVersions([])
      setRuns([])
      setOpenRun(undefined)
      setLoaded(undefined)
      setDefinition(undefined)
      setIssues([])
      setError(undefined)
      setNotice(undefined)
      await refreshPipelines()
    } catch (err) {
      setError(errorText(err))
    }
  }

  // ── Running, in this page ──────────────────────────────────────────────────
  const modelOptions = useMemo<PipelineOption[]>(
    () =>
      PROVIDERS.filter((p) => p.id !== 'compatible' && keyed.has(p.id)).flatMap((p) =>
        p.models.map((m) => ({ id: nodeModelId(p.id, m), label: `${p.label}: ${m}` })),
      ),
    [keyed],
  )

  const resolveNode = useCallback(
    async (node: PipelineNode) => {
      const models: Record<string, ModelInput> = {}
      if (node.model !== undefined) {
        // A node that names a model: built from that provider's key when the node first runs.
        const named = parseNodeModel(node.model)
        if (!named) throw new Error(`"${node.model}" is not a model this browser can build`)
        const key = await keys.getApiKey(credentialRef(named.provider))
        if (!key) throw new Error(`No ${providerInfo(named.provider).label} key in this browser`)
        models[node.model] = await buildModel(named, key)
      } else if (!defaultModel) {
        throw new Error(NO_MODEL)
      }
      const model = (defaultModel ?? models[node.model as string]) as ModelInput
      return nodeResolver({
        // Nobody is asked: a node here has no tools, only its model.
        base: { model, toolApproval: { mode: 'autopilot' } },
        models,
      })(node)
    },
    [defaultModel, keys],
  )
  const pipeline = usePipeline(definition ?? EMPTY, { resolveNode })

  // A run's end is written once the hook has folded it (it was running, it is not any more).
  useEffect(() => {
    const live = liveRun.current
    if (!live) return
    if (pipeline.status === 'running') {
      live.sawRunning = true
      return
    }
    if (!live.sawRunning) return
    liveRun.current = undefined
    onBusyChange(false)
    const at = Date.now()
    const ended: LocalRun = {
      ...live.run,
      status: STATUS_OF[pipeline.status] ?? 'failed',
      endedAt: at,
      updatedAt: at,
      state: snapshotOf(pipeline),
      ...(pipeline.text ? { text: pipeline.text } : {}),
      ...(pipeline.error ? { error: pipeline.error } : {}),
      ...(pipeline.failedNode ? { failedNode: pipeline.failedNode } : {}),
    }
    void store
      .putRun(ended)
      .then(() => store.runs(ended.pipeline))
      .then((r) => {
        setRuns(r)
        setOpenRun((o) => (o?.runId === ended.runId ? ended : o))
      })
      .catch((err) => setError(errorText(err)))
  }, [pipeline, store, onBusyChange])

  const startRun = async (request: string) => {
    setError(undefined)
    if (pipeline.isRunning || liveRun.current) return undefined
    const needsDefault = (definition?.nodes ?? []).some((n) => n.model === undefined)
    if (needsDefault && !defaultModel) {
      setError(NO_MODEL)
      return undefined
    }
    let target =
      loaded?.version !== undefined && !dirty
        ? { name: loaded.doc.name, version: loaded.version }
        : undefined
    if (!target) target = await save()
    if (!target) return undefined
    const at = Date.now()
    const record: LocalRun = {
      runId: crypto.randomUUID(),
      pipeline: target.name,
      version: target.version,
      input: request,
      status: 'running',
      createdAt: at,
      updatedAt: at,
      model: choiceLabel(choice),
    }
    try {
      await store.putRun(record)
    } catch (err) {
      setError(errorText(err))
      return undefined
    }
    liveRun.current = { run: record, sawRunning: false }
    onBusyChange(true)
    setRuns(await store.runs(target.name).catch(() => [record]))
    setNotice(`Run ${record.runId.slice(0, 8)} started on v${target.version} in this browser.`)
    const result = await pipeline.run(request)
    // A run that could not start (an invalid definition) never showed `running`: it ended all the
    // same, and the effect above writes it now.
    if (liveRun.current?.run.runId === record.runId) {
      liveRun.current.sawRunning = true
      setTick((n) => n + 1)
    }
    return result
  }

  const editorController = useMemo<PipelineController>(
    () => ({ ...pipeline, run: startRun, stop: pipeline.stop }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pipeline, loaded, dirty, docNow, defaultModel, choice],
  )

  // Run again: the run's version back in the editor, then the same request.
  const runAgain = async (run: LocalRun) => {
    await open(run.pipeline, run.version)
    setTab('editor')
    setInput(run.input)
    setPendingRun(run.input)
  }
  useEffect(() => {
    if (pendingRun === undefined || !loaded?.version || dirty) return
    setPendingRun(undefined)
    void startRun(pendingRun)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRun, loaded, dirty])

  const openRunPanel = async (run: LocalRun) => {
    setOpenRun(run)
    setOpenRunDef(undefined)
    try {
      const v = await store.version(run.pipeline, run.version)
      if (v) setOpenRunDef(documentToDefinition(v.document) as PipelineDefinition)
    } catch (err) {
      setError(errorText(err))
    }
  }

  const running = pipeline.isRunning
  const liveId = running ? liveRun.current?.run.runId : undefined

  let work: ReactNode
  if (!definition) {
    work = listed ? (
      <Welcome onNew={newPipeline} onExample={fromExample} onExecutor={onExecutor} />
    ) : (
      <p className="st-muted st-pad">Opening…</p>
    )
  } else {
    work = (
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
                disabled={running}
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
          </div>
          <button
            type="button"
            className="st-btn st-btn--primary"
            onClick={() => void save()}
            disabled={saving || !dirty || running}
          >
            {saving ? 'Saving…' : dirty ? 'Save version' : 'Saved'}
          </button>
          {selected ? (
            <button
              type="button"
              className="st-btn st-btn--ghost st-btn--danger"
              onClick={() => void removePipeline()}
              disabled={running}
            >
              Delete pipeline
            </button>
          ) : null}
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
        {tab === 'editor' ? (
          <div className="st-editor">
            <PipelineEditor
              value={definition}
              onChange={setDefinition}
              autoFitMinZoom={0}
              minZoom={0.15}
              controller={editorController}
              models={modelOptions}
              selection={selection}
              onSelectionChange={setSelection}
              input={input}
              onInputChange={setInput}
              fitKey={`${selected ?? `new-${started}`}:${loaded?.version ?? 0}`}
              showCode={false}
              theme="dark"
            />
          </div>
        ) : openRun ? (
          <LocalRunPanel
            run={openRun}
            definition={openRunDef}
            live={liveId === openRun.runId ? editorController : undefined}
            onBack={() => setOpenRun(undefined)}
            onCancel={pipeline.stop}
            onRunAgain={() => void runAgain(openRun)}
          />
        ) : (
          <div className="st-runs">
            <table className="st-table">
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Version</th>
                  <th>Status</th>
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
                      <Status status={r.runId === liveId ? 'running' : r.status} />
                    </td>
                    <td className="st-hide-narrow">{timeOf(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!runs.length ? (
              <p className="st-muted st-pad">No runs yet: start one from the editor’s Run bar.</p>
            ) : null}
            <p className="st-muted st-small st-pad">
              Kept in this browser: the last 50 runs of each pipeline.
            </p>
          </div>
        )}
      </>
    )
  }

  return (
    <div className="st-layout">
      <div className="st-col">
        <ModelPanel
          choice={choice}
          onChoice={setChoice}
          keyed={keyed}
          onSaveKey={saveKey}
          onRemoveKey={removeKey}
          ready={ready}
          disabled={running}
        />
        <aside className="st-side" aria-label="Pipelines">
          <div className="st-side__head">
            <h2>Pipelines</h2>
            <button
              type="button"
              className="st-btn st-btn--small"
              onClick={newPipeline}
              disabled={running}
            >
              New
            </button>
          </div>
          <ul className="st-list">
            {pipelines.map((p) => (
              <li key={p.name}>
                <button
                  type="button"
                  className={`st-item${selected === p.name ? ' is-active' : ''}`}
                  onClick={() => void open(p.name)}
                  disabled={running}
                  aria-current={selected === p.name ? 'true' : undefined}
                >
                  <span className="st-item__name">{p.title ?? p.name}</span>
                  <span className="st-muted">
                    {p.name} · v{p.latestVersion}
                  </span>
                </button>
              </li>
            ))}
            {listed && !pipelines.length ? (
              <li className="st-muted st-pad">None yet. Saved ones stay on this device.</li>
            ) : null}
          </ul>
        </aside>
      </div>
      <section className="st-main" data-provider={info.id}>
        {work}
      </section>
    </div>
  )
}
