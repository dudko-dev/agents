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
import {
  VaultCredentialStore,
  type AgentEvent,
  type ModelInput,
  PIPELINE_NOTE_MAX_CHARS,
} from '@dudko.dev/agent-web'
import {
  createFileTools,
  DeviceModels,
  deviceModelFitOf,
  useWebLLMModel,
  type AgentLabelsOverride,
  type AgentToolSet,
  type DeviceModelInfo,
  type DeviceModelStatus,
  type UseWebLLMModelReturn,
} from '@dudko.dev/agent-web-react'
import { useMcpServers } from '@dudko.dev/agent-web-react/mcp'
import { Markdown } from '@dudko.dev/agent-web-react/markdown'
import {
  nodeResolver,
  PipelineEditor,
  PipelineResults,
  usePipeline,
  type PipelineController,
  type PipelineDefinition,
  type PipelineNode,
  type PipelineOption,
  type PipelineSelection,
  type PipelineUiState,
  type PipelineVisitView,
  type UsePipelineRunOptions,
} from '@dudko.dev/agent-web-react/pipeline'
import {
  definitionToDocument,
  documentToDefinition,
  emptyPipelineDocument,
  PIPELINE_NAME_PATTERN,
  pipelineDocumentsEqual,
  takeStudioHandoff,
  takeStudioHandoffById,
  validatePipelineDocument,
  type PipelineDocument,
  type PipelineFormatIssue,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import type { LanguageModel } from 'ai'
import {
  LocalStoreError,
  type LocalPipeline,
  type LocalRun,
  type LocalSnapshot,
  type LocalVersionSummary,
} from './local-store.ts'
import { snapshotSource, workspaceSource, type FileSource } from './file-source.ts'
import { entryPagesOf } from './file-tree.ts'
import { downloadZip, FilesView } from './FilesView.tsx'
import { clearWorkspace } from './clear-files.ts'
import {
  buildImageModel,
  buildModel,
  choiceLabel,
  imageProviderFor,
  SEARCH_MODEL,
  DEVICE_MODELS,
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
import { EXAMPLES, exampleDocument, type PipelineExample } from './examples.ts'
import { createDeviceModel } from './device-model.ts'
import { FilesPanel, McpPanel, SkillsPanel } from './capabilities.tsx'
import { effectiveSkills, type StoredSkill } from './skills-store.ts'
import { StorageBanner } from './StorageBanner.tsx'
import { studioData, type StudioData } from './studio-data.ts'
import { studioClientMetadataUrl } from './oauth-client.ts'
import { parseStudioPath, studioPath, type StudioRoute } from './routes.ts'
import { DEPLOY_GUIDE, Issues, Status, timeOf } from './ui.tsx'
import { SitePreview } from './SitePreview.tsx'
import { createDeployTools, deployFolder, type Deployment } from './deploy.ts'
import { restoreWorkspace, takeSnapshot } from './snapshots.ts'
import { holdRun, runIsHeld } from './run-lock.ts'
import { DeployCard } from './DeployCard.tsx'
import { publish, PublishGate, tokenRef, type PublishTarget } from './publish.ts'
import {
  checkNodeOutputs,
  concurrentOutputsOf,
  configureNode,
  type NodeToolContext,
} from './node-tools.ts'

type Tab = 'editor' | 'runs'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const EMPTY: PipelineDefinition = documentToDefinition(
  emptyPipelineDocument('empty'),
) as PipelineDefinition

// ── The draft: the canvas as it is, across a reload ──────────────────────────

const DRAFT_KEY = 'agent-studio:draft'

interface Draft {
  name: string
  definition: PipelineDefinition
  input?: string
  /** The saved pipeline and version it was opened from. */
  selected?: string
  version?: number
}

const readDraft = (): Draft | undefined => {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Draft | null
    if (
      d &&
      typeof d.name === 'string' &&
      Array.isArray(d.definition?.nodes) &&
      Array.isArray(d.definition?.edges)
    )
      return d
  } catch {
    // private mode, or not JSON
  }
  return undefined
}

const writeDraft = (d: Draft | undefined): void => {
  try {
    if (d) localStorage.setItem(DRAFT_KEY, JSON.stringify(d))
    else localStorage.removeItem(DRAFT_KEY)
  } catch {
    // private mode
  }
}

// ── The address: a pipeline's version has a path of its own (routes.ts) ──────

/** Vite's base: `/studio/` on the site. */
const BASE = import.meta.env.BASE_URL

/** How a change of what is shown reaches the address bar. */
type Nav = 'push' | 'replace' | 'none'

/** The address of what is shown: where Back / Forward is turned back to when it may not leave. */
let shownPath = ''

/** Put `path` in the address bar (the history entry's state kept) - unless it is there already. */
const navigate = (path: string, how: Nav): void => {
  if (how === 'none') return
  shownPath = path
  if (window.location.pathname === path) return
  try {
    window.history[how === 'push' ? 'pushState' : 'replaceState'](window.history.state, '', path)
  } catch {
    // a browser that refuses: the canvas is right, the address only stays as it was
  }
}

/** What an address that names nothing here says (the canvas is left as it is). */
export const ROUTE_WORDS = {
  notFound:
    'No pipeline at this address in this browser. Pipelines are kept on the device they were saved on: a link opens one only where it was made.',
  noVersion: (name: string, asked: number, latest: number) =>
    `${name} has no version ${asked} in this browser: showing v${latest}, its latest.`,
  handoffGone:
    'Nothing to open from the app at this address: the graph was opened already, or it waited more than 10 minutes. Open it in Studio again from the app.',
  busy: 'A run is going on: the address stays on its pipeline until it ends.',
} as const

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

/** How a run ended, for its record: a cap of the pipeline is a limit, not a finish. */
const endStatusOf = (s: PipelineUiState): LocalRun['status'] =>
  s.status === 'done' && (s.stoppedBy === 'maxNodeVisits' || s.stoppedBy === 'maxRuns')
    ? 'limit'
    : (STATUS_OF[s.status] ?? 'failed')

/** A visit's snapshot: the workspace right after it finished. */
const snapshotAfter = (snaps: LocalSnapshot[] | undefined, v: { nodeId: string; visit: number }) =>
  snaps?.find((x) => x.nodeId === v.nodeId && x.visit === v.visit)

/** The workspace as it was before a visit: the snapshot before its own (or the run's start). */
const snapshotBefore = (
  snaps: LocalSnapshot[] | undefined,
  v: { nodeId: string; visit: number },
) => {
  if (!snaps?.length) return undefined
  const own = snapshotAfter(snaps, v)
  const before = own ? snaps.filter((x) => x.seq < own.seq) : snaps
  return before[before.length - 1]
}

/** The paths a run's visits wrote so far (and what the cards recorded). */
/** Why "Delete all files" is off while a run goes. */
const RUN_GOING = 'Not while a run is going: it writes into these files.'

const filesOfRunNow = (
  state: Pick<PipelineUiState, 'visits'>,
  produced: Record<string, string[]>,
): string[] => {
  const written = new Set<string>()
  for (const v of state.visits)
    for (const f of v.files ?? []) if (f.change === 'written') written.add(f.path)
  for (const list of Object.values(produced)) for (const p of list) written.add(p)
  return [...written].sort()
}

/** What a run made: its site (the preview), its files - in the final answer, never "Nothing yet". */
const RunOutputCard = ({
  files,
  onPreview,
  onBrowse,
  onZip,
}: {
  /** The paths the run's visits wrote (or its last snapshot holds). */
  files: string[]
  onPreview: (path: string) => void
  onBrowse: () => void
  onZip: () => void
}) => {
  if (!files.length) return null
  const entry = entryPagesOf(files)[0]
  return (
    <div className="st-output" data-testid="run-output">
      {entry ? (
        <p className="st-output__lead">
          <strong>The site is built:</strong> <code>{entry}</code>
        </p>
      ) : (
        <p className="st-output__lead">
          <strong>{files.length} files</strong> were written in this run.
        </p>
      )}
      <div className="st-output__actions">
        {entry ? (
          <button type="button" className="st-btn st-btn--primary" onClick={() => onPreview(entry)}>
            Preview site
          </button>
        ) : null}
        <button type="button" className="st-btn" onClick={onBrowse}>
          Open files ({files.length})
        </button>
        <button type="button" className="st-btn" onClick={onZip}>
          Download .zip
        </button>
      </div>
    </div>
  )
}

// ── The model and its key ────────────────────────────────────────────────────

const ModelPanel = ({
  choice,
  onChoice,
  keyed,
  onSaveKey,
  onRemoveKey,
  ready,
  built,
  disabled,
  device,
}: {
  choice: ModelChoice
  onChoice: (c: ModelChoice) => void
  keyed: ReadonlySet<LocalProvider>
  onSaveKey: (p: LocalProvider, key: string) => Promise<void>
  onRemoveKey: (p: LocalProvider) => Promise<void>
  ready: boolean
  /** The model is built: a Run takes it. */
  built: boolean
  disabled: boolean
  /** The model on this device (WebLLM): loaded only when the person asks. */
  device: UseWebLLMModelReturn
}) => {
  const info = providerInfo(choice.provider)
  const [key, setKey] = useState('')
  // The provider whose stored key is being replaced: it stays until the new one is saved.
  const [replacing, setReplacing] = useState<LocalProvider>()
  const [keyError, setKeyError] = useState('')
  /** Store or remove a key; a vault that refuses is said, and the form stays as it is. */
  const changeKey = async (change: () => Promise<void>) => {
    setKeyError('')
    try {
      await change()
      setKey('')
      setReplacing(undefined)
    } catch (err) {
      setKeyError(errorText(err))
    }
  }
  // Another provider: what was typed or said for the one before is not this one's.
  useEffect(() => {
    setKey('')
    setKeyError('')
    setReplacing(undefined)
  }, [choice.provider])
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
        <span
          className={`st-model__state${ready && built ? ' is-ok' : ''}`}
          data-testid="model-state"
        >
          {ready && built
            ? `${choiceLabel(choice)} ✓`
            : ready || choice.provider === 'device'
              ? 'not loaded'
              : 'add a key'}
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
        {choice.provider === 'device' ? null : (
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
        )}
        {choice.provider === 'device' ? (
          <DeviceModelList
            choice={choice}
            onChoice={onChoice}
            device={device}
            disabled={disabled}
          />
        ) : hasKey && replacing !== choice.provider ? (
          <p className="st-model__key">
            <span>Key saved ✓</span>
            <button
              type="button"
              className="st-link"
              disabled={disabled}
              onClick={() => {
                setKeyError('')
                setReplacing(choice.provider)
              }}
            >
              Replace key
            </button>
            <button
              type="button"
              className="st-link"
              disabled={disabled}
              onClick={() => void changeKey(() => onRemoveKey(choice.provider))}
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
              void changeKey(() => onSaveKey(choice.provider, key.trim()))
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
            {hasKey && (
              <button
                type="button"
                className="st-btn st-btn--small"
                onClick={() => {
                  setKey('')
                  setKeyError('')
                  setReplacing(undefined)
                }}
              >
                Keep the saved key
              </button>
            )}
          </form>
        )}
        {keyError && (
          <p className="st-error" role="alert">
            {keyError}
          </p>
        )}
        {choice.provider === 'device' ? (
          <p className="st-muted st-small">
            Downloaded once from the model hosts and kept in the browser’s cache; then it runs here,
            on your GPU, and no call leaves this device. A small model follows instructions less
            well than a cloud one.
          </p>
        ) : (
          <p className="st-muted st-small">
            Your key ({info.keyHint}) stays in this browser, encrypted in its vault, and goes only
            to {/* A host name breaks at its dots, not inside a word. */}
            {info.host.split('.').map((part, i) => (
              <span key={i}>
                {i ? '.' : ''}
                {i ? <wbr /> : null}
                {part}
              </span>
            ))}
            . Nothing else leaves this device.
          </p>
        )}
      </div>
    </details>
  )
}

// ── A model on this device: the shared "Models on this device" list ────────

/** Studio's words over the component's (Studio is in English; the rest are its defaults). */
const DEVICE_LABELS: AgentLabelsOverride = {
  deviceModels: {
    title: 'Models on this device',
    download: 'Download and load',
    ready: (model) => `${model} is loaded: it runs here, on your GPU.`,
    consentText: (size) =>
      `${size} will be downloaded from the model hosts and kept in this browser’s cache, then loaded on your GPU - on a metered connection it costs data.`,
    consentOk: (size) => `Download ${size} and load`,
    progress: (percent) => `Loading… ${percent}%`,
    stop: 'Stop',
  },
}

/**
 * The models WebLLM runs here, drawn by the React package's `<DeviceModels>` (the look the app
 * shares): size, licence, fit for this device, the chosen one marked. Nothing is downloaded until
 * the consent's confirm (its size stated): that picks the model and loads it - `device.load()`
 * once the hook holds the new id.
 */
const DeviceModelList = ({
  choice,
  onChoice,
  device,
  disabled,
}: {
  choice: ModelChoice
  onChoice: (c: ModelChoice) => void
  device: UseWebLLMModelReturn
  disabled: boolean
}) => {
  const [pending, setPending] = useState<string>()
  const { load } = device
  useEffect(() => {
    if (!pending || pending !== choice.model) return
    setPending(undefined)
    void load()
  }, [pending, choice.model, load])
  const memoryBytes =
    typeof navigator !== 'undefined' &&
    typeof (navigator as { deviceMemory?: number }).deviceMemory === 'number'
      ? (navigator as { deviceMemory?: number }).deviceMemory! * 1024 ** 3
      : undefined
  const models = useMemo<DeviceModelInfo[]>(
    () =>
      DEVICE_MODELS.map((m) => ({
        id: m.id,
        name: m.name,
        bytes: m.bytes,
        memoryBytes: m.memoryMB * 1024 ** 2,
        licence: m.licence,
        group: 'chat' as const,
        fit: deviceModelFitOf(
          { bytes: m.bytes, memoryBytes: m.memoryMB * 1024 ** 2 },
          { supported: device.supported, ...(memoryBytes ? { memoryBytes } : {}) },
        ),
      })),
    [device.supported, memoryBytes],
  )
  const statuses = useMemo<Record<string, DeviceModelStatus>>(
    () => ({
      [choice.model]: device.loading
        ? { phase: 'downloading', progress: device.progress }
        : device.ready
          ? { phase: 'ready' }
          : device.error
            ? { phase: 'failed', error: device.error }
            : { phase: 'absent' },
    }),
    [choice.model, device.loading, device.ready, device.error, device.progress],
  )
  return (
    <div className="st-device" data-testid="device-model">
      <DeviceModels
        models={models}
        statuses={statuses}
        selected={[choice.model]}
        labels={DEVICE_LABELS}
        headingLevel={3}
        showTitle={false}
        // A narrow sidebar: the consent opens over the page, not squeezed into the row.
        consent="dialog"
        showPersistence={false}
        hosts={['huggingface.co', 'raw.githubusercontent.com']}
        notice={
          device.supported ? undefined : (
            <small className="st-error">
              This browser has no WebGPU: a model cannot run on this device here.
            </small>
          )
        }
        onDownload={(id) => {
          if (disabled) return
          if (id !== choice.model) onChoice({ ...choice, model: id })
          setPending(id)
        }}
        onStop={() => void device.unload()}
        renderRowActions={(row) =>
          row.onDevice ? (
            <button
              type="button"
              className="awr-btn"
              disabled={disabled}
              onClick={() => void device.unload()}
            >
              Unload
            </button>
          ) : null
        }
      />
    </div>
  )
}

// ── The first screen: the two ways ───────────────────────────────────────────

/** The examples, to start a pipeline from one: a small list of choices. */
const ExampleChooser = ({
  onPick,
  onClose,
}: {
  onPick: (e: PipelineExample) => void
  onClose?: () => void
}) => (
  <div className="st-examples" role="group" aria-label="Examples">
    {EXAMPLES.map((e) => (
      <button key={e.id} type="button" className="st-example" onClick={() => onPick(e)}>
        <span className="st-example__name">{e.label}</span>
        <span className="st-example__question">{e.question}</span>
        <span className="st-muted st-small">
          <b>What you get:</b> {e.deliverable}
        </span>
        <span className="st-example__meta">{e.definition.nodes.length} nodes</span>
      </button>
    ))}
    {onClose ? (
      <button type="button" className="st-btn st-btn--ghost st-btn--small" onClick={onClose}>
        Back
      </button>
    ) : null}
  </div>
)

const Welcome = ({
  onNew,
  onExample,
  onExecutor,
  choosing,
  onChoosing,
}: {
  onNew: () => void
  onExample: (e: PipelineExample) => void
  onExecutor: () => void
  choosing: boolean
  onChoosing: (open: boolean) => void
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
          <button
            type="button"
            className="st-btn st-btn--primary"
            aria-expanded={choosing}
            onClick={() => onChoosing(!choosing)}
          >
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
    {choosing ? (
      <>
        <h2>Start from an example</h2>
        <ExampleChooser onPick={onExample} />
      </>
    ) : null}
  </div>
)

// ── A run from the history ───────────────────────────────────────────────────

/** What a person can do to the run going on: hold it between steps, a note, a word to a step. */
export interface RunSteering {
  pause: () => void
  resume: (note?: string) => void
  paused: boolean
  held: string[]
  send: (text: string, nodeId?: string) => boolean
}

/**
 * Pause / Resume (with a note for the steps that start next) and a message to the steps at work.
 * The core's `beforeNode` and `createPipelineControl`, through `usePipeline`.
 */
const RunSteer = ({
  steering,
  nameOf,
}: {
  steering: RunSteering
  nameOf: (nodeId: string) => string
}) => {
  const [note, setNote] = useState('')
  const [message, setMessage] = useState('')
  const [said, setSaid] = useState<string>()
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const pauseRef = useRef<HTMLButtonElement>(null)
  // Pause and Resume replace each other: the focus moves with them, never to the page.
  const moveFocus = useRef(false)
  const { paused, held } = steering
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    ;(paused ? noteRef.current : pauseRef.current)?.focus()
  }, [paused])
  const tell = () => {
    const text = message.trim()
    if (!text) return
    const taken = steering.send(text)
    setSaid(
      taken
        ? 'Sent to the step at work: its agent reads it before its next action (not once it is writing its answer).'
        : paused
          ? 'Not sent: no step is at work while the run is paused. Write it as the note for the steps that start next, then Resume.'
          : 'No step is at work right now: pause, then write a note for the steps that start next.',
    )
    if (taken) setMessage('')
  }
  // One status region: the pause (while there is one) and what Send did, both read out.
  const pauseText = paused
    ? held.length
      ? `Paused before ${held.map(nameOf).join(', ')}.`
      : 'Pausing: the steps at work finish first.'
    : ''
  const status = [pauseText, said].filter(Boolean).join(' ')
  return (
    <div className="st-steer" aria-label="Steer the run" role="group">
      <p className="st-muted st-small st-steer__status" role="status">
        {status}
      </p>
      {paused ? (
        <form
          className="st-steer__row"
          onSubmit={(e) => {
            e.preventDefault()
            moveFocus.current = true
            // What Send said was about the pause: stale once the run goes on.
            setSaid(undefined)
            steering.resume(note)
            setNote('')
          }}
        >
          <label className="st-field st-steer__field">
            <span>Note for the steps that start next (optional)</span>
            <textarea
              ref={noteRef}
              value={note}
              rows={2}
              maxLength={PIPELINE_NOTE_MAX_CHARS}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Use the brand colours from the brief."
            />
          </label>
          <button type="submit" className="st-btn st-btn--primary">
            Resume
          </button>
        </form>
      ) : (
        <div className="st-steer__row">
          <button
            ref={pauseRef}
            type="button"
            className="st-btn"
            onClick={() => {
              moveFocus.current = true
              setSaid(undefined)
              steering.pause()
            }}
          >
            Pause before the next step
          </button>
        </div>
      )}
      <form
        className="st-steer__row"
        onSubmit={(e) => {
          e.preventDefault()
          tell()
        }}
      >
        <label className="st-field st-steer__field">
          <span>Message to the step at work</span>
          <input
            value={message}
            maxLength={PIPELINE_NOTE_MAX_CHARS}
            onChange={(e) => {
              setMessage(e.target.value)
              setSaid(undefined)
            }}
          />
        </label>
        <button type="submit" className="st-btn" disabled={!message.trim()}>
          Send
        </button>
      </form>
    </div>
  )
}

const LocalRunPanel = ({
  run,
  definition,
  live,
  onBack,
  onCancel,
  onRunAgain,
  renderVisitExtra,
  final,
  onOpenFile,
  steering,
}: {
  run: LocalRun
  definition: PipelineDefinition | undefined
  /** The controller of the run going on now, when this is it. */
  live: PipelineController | undefined
  onBack: () => void
  onCancel: () => void
  onRunAgain: () => void
  renderVisitExtra: (visit: PipelineVisitView) => ReactNode
  final: ReactNode
  onOpenFile: (path: string, visit: PipelineVisitView) => void
  /** Pause, a note, a message: the run going on now, when this is it. */
  steering?: RunSteering | undefined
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
  const [focused, setFocused] = useState<string>()
  const again =
    run.status === 'failed' ||
    run.status === 'cancelled' ||
    run.status === 'interrupted' ||
    run.status === 'limit'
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
          Kept for this run: its request, every node visit (what it got, its output, its route and
          why, its tool calls, tokens and cost), and the workspace files after each step. Run again
          starts the whole pipeline over on the same request; “Run again from here” on a visit
          starts at that node, with what it got then and the files as they were before it. A run
          does not continue by itself after the page closes.
        </p>
      ) : null}
      {live && steering ? (
        <RunSteer
          steering={steering}
          nameOf={(id) => definition?.nodes.find((n) => n.id === id)?.name ?? id}
        />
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
              {...(focused ? { highlightNode: focused } : {})}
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
            <details className="st-block">
              <summary>
                <h3>Request</h3>
              </summary>
              <p className="st-text">{run.input}</p>
            </details>
          ) : null}
          {state && definition ? (
            <div className="st-run__results awr-pipeline" data-awr-theme="dark">
              <PipelineResults
                state={state}
                definition={definition}
                renderContent={(text) => <Markdown text={text} />}
                final={final}
                onOpenFile={onOpenFile}
                renderVisitExtra={renderVisitExtra}
                onVisitFocus={(v) => setFocused(v?.nodeId)}
              />
            </div>
          ) : (
            <p className="st-muted">No node has run.</p>
          )}
          {run.status === 'done' && run.text ? (
            <p className="st-text st-visually-hidden" data-testid="run-answer">
              {run.text}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  )
}

// ── The in-browser Studio ────────────────────────────────────────────────────

interface LocalStudioProps {
  /** Switch to the executor mode (the person asked to connect one). */
  onExecutor: () => void
  /** A run is going on (the mode switch waits: leaving would end it). */
  onBusyChange: (busy: boolean) => void
}

/**
 * The in-browser Studio: its data first - opened once a page, moved to the shared storage the
 * first time (studio-data.ts) - then the Studio on it.
 */
export const LocalStudio = (props: LocalStudioProps) => {
  const [opened, setOpened] = useState<{ data: StudioData; skills: StoredSkill[] }>()
  const [status, setStatus] = useState('Opening…')
  const [failed, setFailed] = useState<string>()
  useEffect(() => {
    let alive = true
    void studioData((s) => alive && setStatus(s))
      .then(async (data) => ({ data, skills: await data.store.skills() }))
      .then(
        (o) => alive && setOpened(o),
        (err: unknown) => alive && setFailed(errorText(err)),
      )
    return () => {
      alive = false
    }
  }, [])
  if (failed) {
    return (
      <p className="st-error" role="alert">
        {failed}
      </p>
    )
  }
  if (!opened) {
    return (
      <p className="st-muted st-pad" role="status">
        {status}
      </p>
    )
  }
  return (
    <>
      {opened.data.problem ? <StorageBanner data={opened.data} /> : null}
      <StudioOnData {...props} {...opened} />
    </>
  )
}

const StudioOnData = ({
  data,
  skills: skillsAtStart,
  onExecutor,
  onBusyChange,
}: LocalStudioProps & { data: StudioData; skills: StoredSkill[] }) => {
  const { store, workspace } = data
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
  // With no draft to put back, the first screen is the welcome whatever the list holds: shown at
  // once rather than after the list is read (on a phone it is above the column - an "Opening…"
  // first moved the whole column down when it came: a layout shift of 0.7).
  const [draftAtStart] = useState(() => readDraft() !== undefined)
  // What the page opened on is shown (the address read, the draft put back or not): until then a
  // page with something to put back says "Opening…" - the welcome never flashes before it.
  const [settled, setSettled] = useState(false)
  const [selected, setSelected] = useState<string>()
  // The address this page was opened on (read once: later the address follows the canvas).
  const [startRoute] = useState<StudioRoute>(() => parseStudioPath(window.location.pathname, BASE))
  // What an address that named nothing here says, above whatever is shown.
  const [routeNote, setRouteNote] = useState<string>()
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
  // The example chooser is open (on the first screen, or over the editor from the list's head).
  const [choosing, setChoosing] = useState(false)
  // A page open in the Preview pane: of the workspace, or of a snapshot after a node visit.
  const [preview, setPreview] = useState<{
    path: string
    source?: FileSource
    label?: string
    /** The workspace was emptied while this page of it was open: nothing to show. */
    gone?: boolean
  }>()
  const setPreviewPath = (path: string | undefined) => setPreview(path ? { path } : undefined)
  // The Files view: the workspace, or a snapshot of it after a visit.
  const [browse, setBrowse] = useState<{
    source?: FileSource
    title: string
    path?: string
    zipSuffix?: string
  }>()
  // The snapshots of the workspace after each visit, by run.
  const [snaps, setSnaps] = useState<Record<string, LocalSnapshot[]>>({})
  const [lastRunId, setLastRunId] = useState<string>()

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
  // A model on this device: nothing is downloaded until the person asks (Download and load).
  const deviceChoice = DEVICE_MODELS.find((m) => m.id === choice.model) ?? DEVICE_MODELS[0]!
  const device = useWebLLMModel(deviceChoice.id, {
    create: createDeviceModel,
    contextWindowTokens: deviceChoice.contextWindow,
  })
  const onDevice = choice.provider === 'device'
  const ready =
    Boolean(choice.model) &&
    (onDevice
      ? device.ready
      : choice.provider === 'compatible'
        ? Boolean(choice.baseURL) && !serverUrlProblem(choice.baseURL ?? '')
        : keyed.has(choice.provider))

  // The default model, built from the choice and its key whenever either changes.
  useEffect(() => {
    if (onDevice) {
      setDefaultModel(() =>
        device.ready ? (device.model as LanguageModel | undefined) : undefined,
      )
      return
    }
    if (!ready) {
      setDefaultModel(undefined)
      return
    }
    let alive = true
    // The model of the choice before is not this one's: a Run now is refused, not run on it.
    setDefaultModel(undefined)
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
  }, [ready, choice, keys, keyVersion, onDevice, device.ready, device.model])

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

  const liveRun = useRef<{ run: LocalRun; sawRunning: boolean; release: () => void } | undefined>(
    undefined,
  )

  useEffect(() => {
    // A run no tab is running any more (this one, or another that holds its lock) is interrupted.
    void store
      .interruptStale(
        async (id) =>
          liveRun.current?.run.runId === id || data.unsure.has(id) || (await runIsHeld(id)),
      )
      .catch(() => {})
      .then(refreshPipelines)
  }, [store, data, refreshPipelines])

  const loadDoc = (doc: PipelineDocument, version?: number) => {
    setLoaded({ doc, ...(version !== undefined ? { version } : {}) })
    setDefinition(documentToDefinition(doc) as PipelineDefinition)
    setName(doc.name)
    setIssues([])
    setSelection(null)
  }

  /**
   * Open a version of a saved pipeline (its latest without one) and put its address in the bar
   * (`nav`: a new history entry when the person opened it, the same entry when the page did).
   * Answers the version shown, or undefined when the pipeline is not here.
   */
  const open = useCallback(
    async (pipeline: string, version?: number, nav: Nav = 'push') => {
      setError(undefined)
      setNotice(undefined)
      try {
        const p = await store.pipeline(pipeline)
        if (!p) return undefined
        const v = await store.version(pipeline, version ?? p.latestVersion)
        if (!v) return undefined
        setSelected(pipeline)
        setVersions(await store.versions(pipeline))
        loadDoc(v.document, v.version)
        setRuns(await store.runs(pipeline))
        setOpenRun(undefined)
        setRouteNote(undefined)
        navigate(studioPath({ kind: 'pipeline', id: p.id, version: v.version }, BASE), nav)
        return v.version
      } catch (err) {
        setError(errorText(err))
        return undefined
      }
    },
    [store],
  )

  /**
   * "Open in Studio" from the app (agent.dudko.dev/app/, the same origin): a graph of agents
   * handed through the origin's shared storage - taken once, validated, saved here as a NEW
   * pipeline (a free name, an id of its own) and opened; the address is then that pipeline's.
   */
  const openHanded = async (handed: PipelineDocument): Promise<boolean> => {
    try {
      const r = await store.saveAsNew(handed)
      await refreshPipelines()
      await open(r.name, r.version, 'replace')
      setNotice(`Opened ${r.name} v${r.version} from the app.`)
      return true
    } catch (err) {
      setError(errorText(err))
      return false
    }
  }

  const freeName = (base: string) => {
    const taken = new Set(pipelines.map((p) => p.name))
    if (!taken.has(base)) return base
    for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`
  }

  const start = (doc: PipelineDocument, request = '') => {
    // A new canvas is not a saved pipeline: the Studio's own address (Back returns to the one
    // that was open).
    navigate(BASE, 'push')
    setRouteNote(undefined)
    setPreviewPath(undefined)
    setBrowse(undefined)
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
  const fromExample = (e: PipelineExample) => {
    setChoosing(false)
    start(exampleDocument(e), e.request)
  }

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
      // A new pipeline's first version takes the place of the unsaved canvas's address; a new
      // version of one is a new entry (Back shows the version before it).
      navigate(
        studioPath({ kind: 'pipeline', id: r.id, version: r.version }, BASE),
        selected ? 'push' : 'replace',
      )
      setRouteNote(undefined)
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
  // ── The canvas survives a reload ───────────────────────────────────────────
  // What is on the canvas, saved or not, is kept in localStorage (a draft: not a version) and put
  // back when the page opens - on top of the version it was opened from, if any.
  //
  // The ADDRESS decides first (routes.ts): the draft is shared by every Studio tab of the origin
  // and holds what the tab written last had open - it never replaces the pipeline an address
  // names. It is put back only on the Studio's own address (or one that names nothing here), and
  // over a named version only when it was made on that very version (its unsaved edits).
  const restored = useRef(false)
  useEffect(() => {
    if (!listed || restored.current) return
    restored.current = true
    const draft = readDraft()
    const putDraft = async () => {
      navigate(BASE, 'replace')
      if (!draft) return
      if (draft.selected && draft.version !== undefined)
        await open(draft.selected, draft.version, 'replace')
      else setLoaded(undefined)
      setDefinition(draft.definition)
      setName(draft.name)
      if (draft.input !== undefined) setInput(draft.input)
    }
    const route = startRoute
    const resolve = async () => {
      if (route.kind === 'import') {
        // Exactly the record this address names: no other slot is read.
        let handed: PipelineDocument | undefined
        try {
          handed = takeStudioHandoffById(window.localStorage, route.id, Date.now())
        } catch {
          handed = undefined
        }
        if (handed && (await openHanded(handed))) return
        await putDraft()
        setRouteNote(ROUTE_WORDS.handoffGone)
        return
      }
      if (route.kind === 'pipeline') {
        const p = await store.pipelineById(route.id).catch(() => undefined)
        if (!p) {
          await putDraft()
          setRouteNote(ROUTE_WORDS.notFound)
          return
        }
        const asked = route.version
        const known = asked === undefined || Boolean(await store.version(p.name, asked))
        const shown = await open(p.name, known ? asked : undefined, 'replace')
        if (shown === undefined) return
        if (!known && asked !== undefined) setRouteNote(ROUTE_WORDS.noVersion(p.name, asked, shown))
        // This tab's unsaved edits of this very version (a reload) come back over it.
        if (draft && draft.selected === p.name && draft.version === shown) {
          setDefinition(draft.definition)
          setName(draft.name)
          if (draft.input !== undefined) setInput(draft.input)
        }
        return
      }
      if (route.kind === 'unknown') {
        await putDraft()
        setRouteNote(ROUTE_WORDS.notFound)
        return
      }
      // The Studio's own address. A graph handed by an app of the first version (its one slot,
      // still read): it wins over the draft.
      let handed: PipelineDocument | undefined
      try {
        handed = takeStudioHandoff(window.localStorage, Date.now())
      } catch {
        handed = undefined
      }
      if (handed && (await openHanded(handed))) return
      await putDraft()
    }
    void resolve().finally(() => setSettled(true))
    // Once, when the list is read: the handoff slots are empty after it.
  }, [listed, open])
  const draftNow = useRef<Draft | undefined>(undefined)
  draftNow.current = definition
    ? {
        name,
        definition,
        input,
        ...(selected ? { selected } : {}),
        ...(loaded?.version !== undefined ? { version: loaded.version } : {}),
      }
    : undefined
  useEffect(() => {
    if (!restored.current) return
    // Dragging a node changes the definition on every frame; the disk hears about it once.
    const timer = setTimeout(() => writeDraft(draftNow.current), 250)
    return () => clearTimeout(timer)
  }, [definition, name, input, selected, loaded])
  useEffect(() => {
    // A reload right after an edit must not lose it.
    const flush = () => restored.current && writeDraft(draftNow.current)
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [])

  // Back / Forward: the address names what to show - a version of a pipeline, or the Studio's
  // own page (the welcome). Not while a run goes on (the address goes back to its pipeline), and
  // not over unsaved changes without a yes.
  const here = useRef({ running: false, dirty: false })
  useEffect(() => {
    const onPop = () => {
      const route = parseStudioPath(window.location.pathname, BASE)
      const stay = () => {
        if (shownPath) navigate(shownPath, 'push')
      }
      if (here.current.running) {
        stay()
        setRouteNote(ROUTE_WORDS.busy)
        return
      }
      if (
        here.current.dirty &&
        !window.confirm('Leave the changes on the canvas? They are not saved as a version.')
      ) {
        stay()
        return
      }
      shownPath = window.location.pathname
      void (async () => {
        if (route.kind === 'pipeline') {
          const p = await store.pipelineById(route.id).catch(() => undefined)
          if (!p) return setRouteNote(ROUTE_WORDS.notFound)
          const asked = route.version
          const known = asked === undefined || Boolean(await store.version(p.name, asked))
          // The entry keeps its address when it names a version that is here; else the version
          // shown takes its place.
          const shown = await open(
            p.name,
            known ? asked : undefined,
            known && asked !== undefined ? 'none' : 'replace',
          )
          if (shown !== undefined && !known && asked !== undefined)
            setRouteNote(ROUTE_WORDS.noVersion(p.name, asked, shown))
          return
        }
        if (route.kind === 'home') {
          setSelected(undefined)
          setVersions([])
          setRuns([])
          setOpenRun(undefined)
          setLoaded(undefined)
          setDefinition(undefined)
          setIssues([])
          setNotice(undefined)
          setRouteNote(undefined)
          return
        }
        setRouteNote(ROUTE_WORDS.notFound)
      })()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [store, open])

  const removePipeline = async () => {
    if (!selected || pipeline.isRunning) return
    if (
      !window.confirm(`Delete “${selected}”, every version of it and its runs from this browser?`)
    )
      return
    try {
      await store.remove(selected)
      navigate(BASE, 'replace')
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

  // ── What a node may use besides its model ──────────────────────────────────
  // The workspace on this device, and its fs_* tools for a node that ticks "Workspace files".
  const fileTools = useMemo(() => createFileTools(workspace) as AgentToolSet, [workspace])
  // "Delete all files": the workspace emptied (only it - pipelines, versions, runs and the files
  // each run kept stay). What still pointed into it - a page of it in the Preview, the run's
  // "built a site" note, the deployed folder's preview - says there is nothing any more.
  const [filesEpoch, setFilesEpoch] = useState(0)
  const [workspaceCleared, setWorkspaceCleared] = useState(false)
  const deleteAllFiles = useCallback(async () => {
    await clearWorkspace(workspace)
    setWorkspaceCleared(true)
    setFilesEpoch((n) => n + 1)
    setPreview((p) => (p && !p.source ? { ...p, gone: true } : p))
  }, [workspace])
  // The deploy tool: the human step (deploy.ts). Every call is a question to the person (the
  // card below); approved, the folder is published - its .zip and its preview here.
  // Where it goes besides this browser is the person's choice on that card, handed to the tool
  // for the approved call only (publish.ts, PublishGate); the token is read from the vault there.
  const [deployment, setDeployment] = useState<Deployment>()
  const gate = useMemo(() => new PublishGate(), [])
  const deployTools = useMemo(
    () =>
      createDeployTools(workspace, setDeployment, {
        gate,
        publish: async (target, files) => {
          const token = await keys.getApiKey(tokenRef(target.provider))
          if (!token) throw new Error(`no ${target.provider} token is saved`)
          return publish(target, token, files)
        },
      }),
    [workspace, gate, keys],
  )
  const toolRegistry = useMemo<Record<string, AgentToolSet>>(
    () => ({
      files: fileTools,
      deploy: deployTools,
      // Parts of the agent's config, not tool sets: configureNode switches them on (node-tools.ts).
      images: {} as AgentToolSet,
      search: {} as AgentToolSet,
    }),
    [fileTools, deployTools],
  )
  // The image model of "Generate images": the person's Google (Gemini image) or OpenAI key.
  const imageProvider = imageProviderFor(keyed)
  const [imageModel, setImageModel] = useState<Awaited<ReturnType<typeof buildImageModel>>>()
  useEffect(() => {
    if (!imageProvider) {
      setImageModel(undefined)
      return
    }
    let alive = true
    void keys
      .getApiKey(credentialRef(imageProvider))
      .then((key) => (key ? buildImageModel(imageProvider, key) : undefined))
      .then(
        (m) => alive && setImageModel(() => m),
        () => alive && setImageModel(undefined),
      )
    return () => {
      alive = false
    }
  }, [imageProvider, keys, keyVersion])

  // The questions the deploy tool asks. Deploy nodes side by side ask at the same time: they wait
  // in line, the card shows the first and is answered for that one.
  const [questions, setQuestions] = useState<
    {
      id: string
      folder: string
      files?: string[]
      answer: (approved: boolean, target?: PublishTarget) => void
    }[]
  >([])
  const approval = questions[0]
  const stopRef = useRef<() => void>(() => {})
  const onApproval = useCallback<NodeToolContext['onApproval']>(
    (req, ctx) =>
      new Promise<boolean>((resolve) => {
        const folder =
          (req.input as { folder?: unknown } | undefined)?.folder?.toString() ?? '(a folder)'
        const { id } = req
        const drop = () => setQuestions((q) => q.filter((x) => x.id !== id))
        setQuestions((q) => [
          ...q,
          {
            id,
            folder,
            answer: (approved, target) => {
              drop()
              // For this call only: undefined takes away whatever its id had.
              gate.approve(approved ? target : undefined, req.toolCallId)
              resolve(approved)
              if (!approved) {
                // Rejected: the run stops at this node, and says so.
                setNotice(undefined)
                setError(
                  `Deploy was not approved: the run stopped at Deploy. Nothing was published.`,
                )
                stopRef.current()
              }
            },
          },
        ])
        // The question ended without an answer (a stop): it leaves the line.
        ctx.signal.addEventListener('abort', drop)
        // The files the card lists (what a repository would get), read from the workspace.
        const dir = deployFolder(folder)
        const listed = (files: string[]) =>
          setQuestions((q) => q.map((x) => (x.id === id ? { ...x, files } : x)))
        void (dir ? workspace.list(dir) : Promise.resolve([]))
          .then((list) => listed(list.map((f) => f.path.slice((dir ?? '').length)).sort()))
          .catch(() => listed([]))
      }),
    [gate, workspace],
  )
  const nodeTools = useMemo(
    () => ({
      ...(imageModel ? { imageModel, files: workspace } : {}),
      ...(keyed.has('google')
        ? {
            search: {
              credentialRef: credentialRef('google'),
              model: SEARCH_MODEL,
              credentials: keys,
            },
          }
        : {}),
      onApproval,
    }),
    [imageModel, workspace, keyed, keys, onApproval],
  )
  // The person's own MCP servers: their list under the Studio's own key (not the demo's or the
  // app's, on the same origin), OAuth back to this page.
  const mcp = useMcpServers({
    clientName: 'agent-studio',
    storageKey: 'agent-studio:mcp-servers',
    // Every sign-in comes back to the Studio's own address, whatever pipeline's path this page is
    // on: the one address the site's client document lists (and a registration names).
    redirectUrl: `${window.location.origin}${BASE}`,
    ...(studioClientMetadataUrl() ? { clientMetadataUrl: studioClientMetadataUrl() } : {}),
  })
  const connectedKey = mcp.servers
    .filter((s) => s.status === 'connected')
    .map((s) => s.name)
    .join('|')
  const mcpRegistry = useMemo(
    () =>
      Object.fromEntries(
        connectedKey
          .split('|')
          .filter(Boolean)
          .map((name) => [
            name,
            {
              tools: Object.fromEntries(
                Object.entries(mcp.tools).filter(([tool]) => tool.startsWith(`${name}__`)),
              ) as AgentToolSet,
            },
          ]),
      ),
    [connectedKey, mcp.tools],
  )
  // The person's skills and copies (stored); what nodes get is the built-ins with those merged in.
  const [storedSkills, setSkillsState] = useState(skillsAtStart)
  const setSkills = (next: StoredSkill[]) => {
    setSkillsState(next)
    void store.saveSkills(next).catch((err: unknown) => setError(errorText(err)))
  }
  const skills = useMemo(() => effectiveSkills(storedSkills), [storedSkills])
  const skillRegistry = useMemo(() => Object.fromEntries(skills.map((s) => [s.name, s])), [skills])
  const editorOptions = useMemo(
    () => ({
      tools: [
        {
          id: 'files',
          label: 'Workspace files',
          description: 'Read and write the files of the workspace on this device (fs_* tools).',
        },
        {
          id: 'images',
          label: 'Generate images',
          description: imageProvider
            ? `Make pictures with ${imageProvider === 'google' ? 'Google’s Gemini image model' : 'OpenAI’s image model'} on your key (generate_image), saved into the workspace.`
            : 'Make pictures (generate_image). Not in effect now: no Google or OpenAI key is saved - the node draws SVG illustrations itself instead.',
        },
        {
          id: 'search',
          label: 'Web search',
          description: keyed.has('google')
            ? 'Search the web (web_search) through Google Search grounding, on your Google key.'
            : 'Search the web (web_search). Not in effect now: it needs a Google key - the node says it cannot browse.',
        },
        {
          id: 'deploy',
          label: 'Deploy (asks you)',
          description:
            'Publish a folder: a .zip and a live preview here, and - if you choose it on the card - a commit to your GitHub or GitLab repository. Only after you approve it.',
        },
      ] as PipelineOption[],
      mcpServers: connectedKey
        .split('|')
        .filter(Boolean)
        .map((id) => ({ id })) as PipelineOption[],
      skills: skills.map((s) => ({ id: s.name, description: s.description })) as PipelineOption[],
    }),
    [connectedKey, skills, imageProvider, keyed],
  )

  // ── Running, in this page ──────────────────────────────────────────────────
  const modelOptions = useMemo<PipelineOption[]>(
    () =>
      PROVIDERS.filter(
        (p) => p.id !== 'compatible' && p.id !== 'device' && keyed.has(p.id),
      ).flatMap((p) =>
        p.models.map((m) => ({ id: nodeModelId(p.id, m), label: `${p.label}: ${m}` })),
      ),
    [keyed],
  )

  // The files of the nodes that may run at the same time as each node: its writes to them are
  // refused (node-tools.ts, concurrentOutputsOf).
  const foreignOutputs = useMemo(() => concurrentOutputsOf(definition ?? EMPTY), [definition])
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
        // The tools a node can name are ticked node by node in the inspector; nobody is asked,
        // except for `deploy`, which always is (configureNode).
        base: { model, toolApproval: { mode: 'autopilot' } },
        models,
        tools: toolRegistry,
        mcpServers: mcpRegistry,
        skills: skillRegistry,
        // A node on the model on this device keeps the core's caps (its window is small).
        configure: (config, n) =>
          configureNode(config, n, {
            ...nodeTools,
            onDevice: onDevice && n.model === undefined,
            foreignOutputs: foreignOutputs.get(n.id),
          }),
      })(node)
    },
    [
      defaultModel,
      keys,
      toolRegistry,
      mcpRegistry,
      skillRegistry,
      nodeTools,
      onDevice,
      foreignOutputs,
    ],
  )
  // What each node wrote into the workspace this run (fs_write, generate_image): on its card.
  const [produced, setProduced] = useState<Record<string, string[]>>({})
  // Keeping the run as it goes failed (a full disk, a private window): said once a run.
  const keepFailed = useRef(false)
  const sayKeepFailed = useCallback((err: unknown) => {
    if (keepFailed.current) return
    keepFailed.current = true
    setError(`This browser could not keep the run: ${errorText(err)}. The run itself goes on.`)
  }, [])
  const snapQueue = useRef<Promise<unknown>>(Promise.resolve())
  const snapshotNow = useCallback(
    (runId: string, at: { nodeId?: string; visit?: number }) => {
      // In order, one at a time: the workspace right after the visit that finished.
      snapQueue.current = snapQueue.current
        .then(async () => {
          const all = await takeSnapshot(workspace, store, runId, at)
          setSnaps((m) => ({ ...m, [runId]: all }))
        })
        .catch(sayKeepFailed)
      // The next step writes only once this one's files are kept.
      data.holdWrites(snapQueue.current)
    },
    [workspace, store, data, sayKeepFailed],
  )
  const onEvent = useCallback(
    (event: AgentEvent) => {
      const e = event as AgentEvent & {
        nodeId?: string
        visit?: number
        name?: string
        output?: unknown
        ok?: boolean
        usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number }
      }
      const runId = liveRun.current?.run.runId
      if (e.type === 'pipeline.started') {
        setProduced({})
        if (runId) snapshotNow(runId, {})
      }
      if (e.type === 'pipeline.node.finished' && runId)
        snapshotNow(runId, { nodeId: e.nodeId, visit: e.visit })
      if (e.type !== 'step.tool-result' || !e.ok || !e.nodeId) return
      const out = e.output as { written?: unknown; path?: unknown } | undefined
      const path =
        e.name === 'fs_write' && typeof out?.written === 'string'
          ? out.written
          : e.name === 'generate_image' && typeof out?.path === 'string'
            ? out.path
            : undefined
      if (!path) return
      const id = e.nodeId
      setProduced((p) => ({ ...p, [id]: [...new Set([...(p[id] ?? []), path])] }))
    },
    [snapshotNow],
  )
  // After a node answered: the files it declares (`settings.outputs`) must be in the workspace -
  // the fact, not the node's own account of it. Missing ones are asked for again, once, then put
  // under its output for the review (the core's checkNode).
  const checkNode = useCallback(
    (node: PipelineNode) => checkNodeOutputs(workspace, node),
    [workspace],
  )
  const pipeline = usePipeline(definition ?? EMPTY, { resolveNode, onEvent, checkNode })
  stopRef.current = pipeline.stop
  // A question left open when the run ended (stopped, failed) is not a question any more.
  useEffect(() => {
    if (!pipeline.isRunning) setQuestions([])
  }, [pipeline.isRunning])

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
    const capped = pipeline.capped
    const limitError =
      capped && pipeline.status === 'done'
        ? `Stopped at a limit: ${definition?.nodes.find((n) => n.id === capped.nodeId)?.name ?? capped.nodeId} reached its ${capped.reason === 'maxNodeVisits' ? 'visit limit' : 'run limit'}. The outputs and files below are what the run had then.`
        : undefined
    if (limitError) setError(limitError)
    const ended: LocalRun = {
      ...live.run,
      status: endStatusOf(pipeline),
      endedAt: at,
      updatedAt: at,
      state: snapshotOf(pipeline),
      ...(pipeline.text ? { text: pipeline.text } : {}),
      ...(limitError || pipeline.error ? { error: limitError ?? pipeline.error } : {}),
      ...(pipeline.failedNode ? { failedNode: pipeline.failedNode } : {}),
    }
    void store
      .putRun(ended)
      .then(() => store.runs(ended.pipeline))
      .then((r) => {
        setRuns(r)
        setOpenRun((o) => (o?.runId === ended.runId ? ended : o))
      })
      .catch(sayKeepFailed)
      // Let go once its end is written.
      .finally(live.release)
  }, [pipeline, store, onBusyChange, sayKeepFailed])

  // The run as it goes, after every visit: a page that closes mid-run leaves its outputs.
  useEffect(() => {
    const live = liveRun.current
    if (!live || pipeline.status !== 'running' || !pipeline.visits.length) return
    const timer = setTimeout(() => {
      if (liveRun.current?.run.runId !== live.run.runId) return
      void store.putRun({ ...live.run, state: snapshotOf(pipeline) }).catch(sayKeepFailed)
    }, 300)
    return () => clearTimeout(timer)
  }, [pipeline.runs, pipeline.visits, store, sayKeepFailed])

  const startRun = async (
    request: string,
    options?: UsePipelineRunOptions & { fromRun?: string },
  ) => {
    setError(undefined)
    setDeployment(undefined)
    setProduced({})
    if (pipeline.isRunning || liveRun.current) return undefined
    setWorkspaceCleared(false)
    keepFailed.current = false
    gate.clear()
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
      ...(options?.start && options.fromRun
        ? { startedAt: { nodeId: options.start.nodeId, fromRun: options.fromRun } }
        : {}),
    }
    // Locked before it is written: a tab opened now sees it is live.
    const release = await holdRun(record.runId)
    try {
      await store.putRun(record)
    } catch (err) {
      release()
      setError(errorText(err))
      return undefined
    }
    liveRun.current = { run: record, sawRunning: false, release }
    setLastRunId(record.runId)
    onBusyChange(true)
    setRuns(await store.runs(target.name).catch(() => [record]))
    setNotice(`Run ${record.runId.slice(0, 8)} started on v${target.version} in this browser.`)
    const result = await pipeline.run(
      request,
      options?.start ? { start: options.start } : undefined,
    )
    // A run that could not start (an invalid definition) never showed `running`: it ended all the
    // same, and the effect above writes it now.
    if (liveRun.current?.run.runId === record.runId) {
      liveRun.current.sawRunning = true
      setTick((n) => n + 1)
    }
    return result
  }

  const editorController = useMemo<PipelineController>(
    () => ({ ...pipeline, run: (input: string) => startRun(input), stop: pipeline.stop }),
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
  }, [pendingRun, loaded, dirty])

  // Run again from a visit: the workspace as it was before it, the node handed what it got then.
  const [pendingFrom, setPendingFrom] = useState<{
    run: LocalRun
    nodeId: string
    from: { nodeId: string; name?: string; text: string }[]
  }>()
  const runFrom = async (run: LocalRun, visit: PipelineVisitView) => {
    if (pipeline.isRunning || liveRun.current) return
    // Whether the run can start, BEFORE the workspace is touched: its version, and a model.
    const kept = await store.version(run.pipeline, run.version)
    if (!kept) return setError(`${run.pipeline} v${run.version} is not in this browser any more.`)
    if (
      !defaultModel &&
      documentToDefinition(kept.document).nodes.some((n) => n.model === undefined)
    ) {
      return setError(NO_MODEL)
    }
    const state = run.state
    const all = snaps[run.runId] ?? (await store.snapshots(run.runId))
    const before = snapshotBefore(all, visit)
    const name = (id: string) => openRunDef?.nodes.find((n) => n.id === id)?.name ?? id
    if (
      !window.confirm(
        `Run again from ${name(visit.nodeId)}? The workspace files are put back as they were before it${before ? '' : ' (no snapshot: they stay as they are now)'}, and it starts with what it got in that run.`,
      )
    )
      return
    if (before) {
      try {
        await restoreWorkspace(workspace, store, before)
      } catch (err) {
        return setError(`The workspace was not put back: ${errorText(err)}. No run was started.`)
      }
    }
    const from = (visit.inputs ?? visit.from.map((nodeId) => ({ nodeId }))).map((input) => {
      const v = state?.visits.find(
        (x) => x.nodeId === input.nodeId && 'visit' in input && x.visit === input.visit,
      )
      return { nodeId: input.nodeId, name: name(input.nodeId), text: v?.text ?? '' }
    })
    await open(run.pipeline, run.version)
    setTab('editor')
    setInput(run.input)
    setPendingFrom({ run, nodeId: visit.nodeId, from })
  }
  useEffect(() => {
    if (!pendingFrom || !loaded?.version || dirty) return
    const p = pendingFrom
    setPendingFrom(undefined)
    void startRun(p.run.input, {
      start: { nodeId: p.nodeId, from: p.from },
      fromRun: p.run.runId,
    })
  }, [pendingFrom, loaded, dirty])

  // A visit's extra details: the files after it, and Run again from here.
  const visitExtra = (runId: string | undefined, run: LocalRun | undefined) => {
    const ExtraOf = (visit: PipelineVisitView) => {
      const snap = runId ? snapshotAfter(snaps[runId], visit) : undefined
      const name = definitionOf(visit.nodeId)
      const label = `after ${name}${visit.visit > 1 ? ` · visit ${visit.visit}` : ''}`
      const source = snap ? snapshotSource(store, snap) : undefined
      const entry = snap ? entryPagesOf(snap.files.map((f) => f.path))[0] : undefined
      return (
        <section className="awr-pvisit__part st-visit__extra" data-part="snapshot">
          <h4 className="awr-pvisit__label">Files {label}</h4>
          {snap && source ? (
            <div className="st-output__actions">
              <span className="st-muted st-small">{snap.files.length} files</span>
              {entry ? (
                <button
                  type="button"
                  className="st-btn st-btn--small st-btn--primary"
                  onClick={() => setPreview({ path: entry, source, label })}
                >
                  Preview site
                </button>
              ) : null}
              <button
                type="button"
                className="st-btn st-btn--small"
                onClick={() =>
                  setBrowse({
                    source,
                    title: `Files ${label}`,
                    zipSuffix: `-${visit.nodeId}-${visit.visit}`,
                  })
                }
              >
                Open files
              </button>
              <button
                type="button"
                className="st-btn st-btn--small"
                onClick={() =>
                  void downloadZip(source, '/', `-${visit.nodeId}-${visit.visit}`).catch((e) =>
                    setError(errorText(e)),
                  )
                }
              >
                Download .zip
              </button>
            </div>
          ) : (
            <p className="st-muted st-small">
              {visit.status === 'running' ? 'After it finishes.' : 'No snapshot of this visit.'}
            </p>
          )}
          {run && !pipeline.isRunning && visit.status !== 'running' ? (
            <button
              type="button"
              className="st-btn st-btn--small"
              onClick={() => void runFrom(run, visit)}
            >
              Run again from here
            </button>
          ) : null}
        </section>
      )
    }
    return ExtraOf
  }
  const definitionOf = (id: string) =>
    (openRunDef ?? definition)?.nodes.find((n) => n.id === id)?.name ?? id

  // The files a run wrote: from its visits (the live run) or its last snapshot (a past one).
  const filesOfRun = (state: PipelineUiState | undefined, runId: string | undefined): string[] => {
    const written = new Set<string>()
    for (const v of state?.visits ?? [])
      for (const f of v.files ?? []) if (f.change === 'written') written.add(f.path)
    for (const list of Object.values(produced)) for (const p of list) written.add(p)
    if (!written.size && runId) {
      const last = snaps[runId]?.at(-1)
      for (const f of last?.files ?? []) written.add(f.path)
    }
    return [...written].sort()
  }
  const outputCard = (state: PipelineUiState | undefined, runId: string | undefined) => {
    const files = filesOfRun(state, runId)
    const last = runId ? snaps[runId]?.at(-1) : undefined
    const source =
      last && runId !== liveId ? snapshotSource(store, last) : workspaceSource(workspace)
    return (
      <RunOutputCard
        files={files}
        onPreview={(path) => setPreview({ path, source })}
        onBrowse={() =>
          setBrowse({
            source,
            title: last && runId !== liveId ? 'Files at the end of the run' : 'Workspace',
          })
        }
        onZip={() => void downloadZip(source, '/').catch((e) => setError(errorText(e)))}
      />
    )
  }

  const openRunPanel = async (run: LocalRun) => {
    void store
      .snapshots(run.runId)
      .then((all) => setSnaps((m) => ({ ...m, [run.runId]: all })))
      .catch(() => {})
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
  here.current = { running, dirty }
  const liveId = running ? liveRun.current?.run.runId : undefined
  const entryOfLastRun = entryPagesOf(filesOfRunNow(pipeline, produced))[0]

  let work: ReactNode
  if (preview?.gone) {
    work = (
      <section className="st-preview" aria-label={`Preview of ${preview.path}`}>
        <header className="st-preview__head">
          <button
            type="button"
            className="st-btn st-btn--ghost"
            onClick={() => setPreview(undefined)}
          >
            ← Back
          </button>
          <code className="st-preview__path" title={preview.path}>
            {preview.path}
          </code>
        </header>
        <p className="st-muted st-pad" data-testid="preview-empty">
          No files: the workspace was emptied, so there is no site to preview. A run that writes one
          fills it again; the files each run kept are still on its run page.
        </p>
      </section>
    )
  } else if (preview) {
    work = (
      <SitePreview
        vfs={preview.source ?? workspaceSource(workspace)}
        path={preview.path}
        {...(preview.label ? { label: preview.label } : {})}
        onClose={() => setPreview(undefined)}
      />
    )
  } else if (browse) {
    work = (
      <FilesView
        source={browse.source ?? workspaceSource(workspace)}
        title={browse.title}
        {...(browse.path ? { initialPath: browse.path } : {})}
        {...(browse.zipSuffix ? { zipSuffix: browse.zipSuffix } : {})}
        onClose={() => setBrowse(undefined)}
        onPreview={(path) =>
          setPreview({
            path,
            ...(browse.source ? { source: browse.source, label: browse.title } : {}),
          })
        }
        {...(browse.source
          ? {}
          : {
              onDelete: async (path: string) => void (await workspace.delete(path)),
              onDeleteAll: deleteAllFiles,
              ...(running ? { deleteAllDisabledReason: RUN_GOING } : {}),
            })}
        refreshKey={`${runs.length}:${pipeline.status}:${pipeline.runs}:${filesEpoch}`}
      />
    )
  } else if (!definition) {
    work =
      settled || (!draftAtStart && startRoute.kind === 'home') ? (
        <Welcome
          onNew={newPipeline}
          onExample={fromExample}
          onExecutor={onExecutor}
          choosing={choosing}
          onChoosing={setChoosing}
        />
      ) : (
        <p className="st-muted st-pad">Opening…</p>
      )
  } else if (choosing) {
    // Over the editor: what is on the canvas stays until an example is picked.
    work = (
      <div className="st-welcome">
        <h2>Start from an example</h2>
        <ExampleChooser onPick={fromExample} onClose={() => setChoosing(false)} />
      </div>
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
        {approval ? (
          <DeployCard
            // A form of its own for every question.
            key={approval.id}
            folder={approval.folder}
            files={approval.files}
            runId={liveId}
            keys={keys}
            onApprove={(target) => approval.answer(true, target)}
            onReject={() => approval.answer(false)}
          />
        ) : null}
        {deployment ? (
          <div className="st-deployed" role="status" data-testid="deployed">
            <span>
              Deployed <code>{deployment.folder}</code> ({deployment.files.length} files)
            </span>
            {workspaceCleared ? (
              <span className="st-muted st-small">its files were deleted from the workspace</span>
            ) : (
              <button
                type="button"
                className="st-btn st-btn--small"
                onClick={() => setPreviewPath(`${deployment.folder}index.html`)}
              >
                Open preview
              </button>
            )}
            {deployment.published ? (
              <span data-testid="published">
                Pushed to {deployment.published.provider === 'github' ? 'GitHub' : 'GitLab'}{' '}
                <code>{deployment.published.repo}</code>, branch{' '}
                <code>{deployment.published.branch}</code>:{' '}
                <a href={deployment.published.commitUrl} target="_blank" rel="noreferrer noopener">
                  the commit
                </a>
                {deployment.published.pullRequestUrl ? (
                  <>
                    {', '}
                    <a
                      href={deployment.published.pullRequestUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      the {deployment.published.provider === 'github' ? 'pull' : 'merge'} request
                    </a>
                  </>
                ) : null}
                {deployment.published.pagesUrl ? (
                  <>
                    {', '}
                    <a
                      href={deployment.published.pagesUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      GitHub Pages
                    </a>
                  </>
                ) : null}
              </span>
            ) : null}
            {deployment.publishError ? (
              <span className="st-error-text" role="alert" data-testid="publish-error">
                Not pushed: {deployment.publishError}
              </span>
            ) : null}
          </div>
        ) : null}
        {notice ? (
          <p className="st-notice" role="status">
            {notice}
          </p>
        ) : null}
        {!running && pipeline.status !== 'idle' && entryOfLastRun && !workspaceCleared ? (
          <div className="st-notice st-notice--site" role="status" data-testid="site-ready">
            <span>
              The run built a site: <code>{entryOfLastRun}</code>
            </span>
            <button
              type="button"
              className="st-btn st-btn--small st-btn--primary"
              onClick={() => setPreviewPath(entryOfLastRun)}
            >
              Preview site
            </button>
          </div>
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
        {tab === 'editor' && running ? (
          <RunSteer steering={pipeline} nameOf={(id) => definitionOf(id)} />
        ) : null}
        {tab === 'editor' ? (
          <div className="st-editor">
            <PipelineEditor
              value={definition}
              onChange={setDefinition}
              autoFitMinZoom={0}
              minZoom={0.15}
              controller={editorController}
              // The Studio steers a run in its own panel above the editor (RunSteer).
              showRunSteering={false}
              models={modelOptions}
              allowFullscreen
              onOpenFile={(path, visit) => {
                const snap = lastRunId ? snapshotAfter(snaps[lastRunId], visit) : undefined
                setBrowse({
                  ...(snap ? { source: snapshotSource(store, snap) } : {}),
                  title: snap
                    ? `Files after ${definitionOf(visit.nodeId)}${visit.visit > 1 ? ` · visit ${visit.visit}` : ''}`
                    : 'Workspace',
                  path,
                })
              }}
              renderVisitExtra={visitExtra(
                lastRunId,
                runs.find((r) => r.runId === lastRunId),
              )}
              slots={{
                resultsFinal: outputCard(pipeline, lastRunId),
              }}
              renderContent={(text) => <Markdown text={text} />}
              renderNode={({ node: n, card }) =>
                produced[n.id]?.length ? (
                  <div className="st-node">
                    {card}
                    <ul className="st-node__files" aria-label={`Files ${n.name ?? n.id} wrote`}>
                      {produced[n.id]!.slice(0, 6).map((f) => (
                        <li key={f} title={f}>
                          {f.split('/').pop()}
                        </li>
                      ))}
                      {produced[n.id]!.length > 6 ? (
                        <li>+{produced[n.id]!.length - 6} more</li>
                      ) : null}
                    </ul>
                  </div>
                ) : (
                  card
                )
              }
              tools={editorOptions.tools}
              mcpServers={editorOptions.mcpServers}
              skills={editorOptions.skills}
              selection={selection}
              onSelectionChange={setSelection}
              input={input}
              onInputChange={setInput}
              multilineRequest
              fitKey={`${selected ?? `new-${started}`}:${loaded?.version ?? 0}`}
              theme="dark"
            />
          </div>
        ) : openRun ? (
          <LocalRunPanel
            run={openRun}
            definition={openRunDef}
            live={liveId === openRun.runId ? editorController : undefined}
            steering={liveId === openRun.runId ? pipeline : undefined}
            onBack={() => setOpenRun(undefined)}
            onCancel={pipeline.stop}
            onRunAgain={() => void runAgain(openRun)}
            renderVisitExtra={visitExtra(openRun.runId, openRun)}
            final={outputCard(liveId === openRun.runId ? pipeline : openRun.state, openRun.runId)}
            onOpenFile={(path, visit) => {
              const snap = snapshotAfter(snaps[openRun.runId], visit)
              setBrowse({
                ...(snap ? { source: snapshotSource(store, snap) } : {}),
                title: snap ? `Files after ${definitionOf(visit.nodeId)}` : 'Workspace',
                path,
              })
            }}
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
              Kept in this browser: the last 50 runs of each pipeline - each one’s node visits,
              written after every step (a run a closed page left behind keeps what it had), and the
              workspace files after every step.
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
          built={defaultModel !== undefined}
          disabled={running}
          device={device}
        />
        <McpPanel mcp={mcp} />
        <SkillsPanel skills={storedSkills} onChange={setSkills} />
        <FilesPanel
          vfs={workspace}
          onPreview={setPreviewPath}
          onBrowse={(path) => setBrowse({ title: 'Workspace', ...(path ? { path } : {}) })}
          refreshKey={`${runs.length}:${pipeline.status}:${pipeline.runs}:${filesEpoch}`}
          onDeleteAll={deleteAllFiles}
          {...(running ? { deleteAllDisabledReason: RUN_GOING } : {})}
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
            <button
              type="button"
              className="st-btn st-btn--small st-btn--ghost"
              onClick={() => setChoosing(true)}
              disabled={running}
            >
              Example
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
        {routeNote ? (
          <p className="st-notice st-notice--route" role="status" data-testid="route-note">
            <span>{routeNote}</span>
            <button
              type="button"
              className="st-btn st-btn--small st-btn--ghost"
              onClick={() => setRouteNote(undefined)}
            >
              Dismiss
            </button>
          </p>
        ) : null}
        {work}
      </section>
    </div>
  )
}
