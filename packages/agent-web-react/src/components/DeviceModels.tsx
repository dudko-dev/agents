import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  DEVICE_MODEL_GROUPS,
  deviceModelConsent,
  deviceModelsView,
  type DeviceModelConsent,
  type DeviceModelGroup,
  type DeviceModelInfo,
  type DeviceModelRowView,
  type DeviceModelStatus,
} from '@dudko.dev/agent-web-ui'
import { useLabels, type AgentLabelsOverride } from '../labels.js'

export interface DeviceModelsProps {
  /** The catalogue: each model's name, size, licence and fit for this device (the host's). */
  models: readonly DeviceModelInfo[]
  /** What is on the device now, by model id (the host reads it). */
  statuses?: Readonly<Record<string, DeviceModelStatus | undefined>>
  /** The host has read the device (default true); until then nothing is offered as missing. */
  statusesRead?: boolean
  /** Ids the host marked as chosen (they count towards the total, and carry a badge). */
  selected?: readonly string[]
  /**
   * Starts a download. Called ONLY from the consent's confirm button, after the person was shown
   * the size (and, past the limit, the warning) - never on a render or a click of Download.
   */
  onDownload: (id: string, consent: DeviceModelConsent) => void | Promise<void>
  /** Stops a download (no Stop button without it). */
  onStop?: (id: string) => void
  /** Deletes a model from the device (no Delete button without it). Asked first. */
  onDelete?: (id: string) => void | Promise<void>
  /** The consent of a model opened (a host may read the room the browser states, say). */
  onConsentOpen?: (id: string) => void
  /**
   * A model whose consent opens now, without its Download being pressed: the host's picker asked
   * for it (the person chose a model that is not on the device). Still only the question - its
   * confirm is the one caller of `onDownload`. Ignored for a model that cannot be downloaded.
   */
  consentFor?: string
  /** The person said no to a consent (Cancel, or Esc in the dialog): nothing was downloaded. */
  onConsentCancel?: (id: string) => void
  /** The confirm button is enabled (default: always) - false while the host says there is no room. */
  canConfirm?: (row: DeviceModelRowView) => boolean
  /** The hosts the download comes from, named in the consent. */
  hosts?: readonly string[]
  /** Bytes of other models on this device the host knows of, counted towards the total. */
  extraBytes?: number
  /** The warning's threshold (default 5 GiB, `DEVICE_MODELS_WARN_BYTES`). */
  limitBytes?: number
  /** Overrides of any label (`deviceModels`, merged key by key). */
  labels?: AgentLabelsOverride
  /** The heading's level (default 2). */
  headingLevel?: 2 | 3 | 4
  showTitle?: boolean
  /** The total on the device, under the heading (default true; only when something counts). */
  showTotals?: boolean
  showLicence?: boolean
  showSize?: boolean
  /** The fit's note in a row (heavy, unknown, too big, unsupported). */
  showFit?: boolean
  /** What the browser answered to keeping the files (`navigator.storage.persist()`). */
  showPersistence?: boolean
  /** Start with every model shown (default false: the short list and "Show all"). */
  showAll?: boolean
  /**
   * Where a download's consent opens: `inline` (default) in the model's row - for a list with
   * room; `dialog` in a modal dialog over the page (focus kept in it, Esc closes it) - for a
   * narrow list (a sidebar). The same consent either way; only its confirm calls `onDownload`.
   */
  consent?: 'inline' | 'dialog'
  /** The sections' headings (chat, speech to text, …); default: when there is more than one. */
  showGroupTitles?: boolean
  /** Under the heading: the host's lead. */
  lead?: ReactNode
  /** Above the list: the host's notice (no WebGPU, the memory unknown, …). */
  notice?: ReactNode
  /** Under a section's heading: the host's note on that group (what its models can and cannot do). */
  renderGroupNote?: (group: DeviceModelGroup | 'other') => ReactNode
  /** In a row, after its state: anything of the host's (works offline, …). */
  renderRowExtra?: (row: DeviceModelRowView) => ReactNode
  /** In a row's buttons, after the component's (Continue, Use, Unload, …). */
  renderRowActions?: (row: DeviceModelRowView) => ReactNode
  /** In a consent, before the licence: anything of the host's (a runtime's size, the room, …). */
  renderConsentExtra?: (row: DeviceModelRowView, consent: DeviceModelConsent) => ReactNode
  /** `light` / `dark` (`data-awr-theme`); unset: the host's tokens or the device's scheme. */
  theme?: 'light' | 'dark'
  className?: string
}

type Open = { kind: 'consent' | 'delete'; id: string } | undefined

/**
 * "Models on this device": the models a host can run IN the browser - each with its size, licence
 * and fit for this device -, what is on the device, and the total (warned past 5 GB). Nothing is
 * downloaded but from the consent's confirm button: Download opens the consent (the size, where
 * from, the licence, the total with it), and only its confirm calls `onDownload`. Then the
 * progress with Stop, a model on the device with Delete (asked first), and whether the browser
 * keeps it. The engines are the host's (WebLLM, transformers.js): this component imports none.
 */
export const DeviceModels = ({
  models,
  statuses,
  statusesRead,
  selected,
  onDownload,
  onStop,
  onDelete,
  onConsentOpen,
  consentFor,
  onConsentCancel,
  canConfirm,
  hosts,
  extraBytes,
  limitBytes,
  labels: over,
  headingLevel = 2,
  showTitle = true,
  showTotals = true,
  showLicence = true,
  showSize = true,
  showFit = true,
  showPersistence = true,
  showAll: showAllAtFirst = false,
  consent: consentMode = 'inline',
  showGroupTitles,
  lead,
  notice,
  renderGroupNote,
  renderRowExtra,
  renderRowActions,
  renderConsentExtra,
  theme,
  className,
}: DeviceModelsProps) => {
  const L = useLabels(over).deviceModels
  const id = useId()
  const [expanded, setExpanded] = useState<readonly (DeviceModelGroup | 'other')[]>(() =>
    showAllAtFirst ? [...DEVICE_MODEL_GROUPS, 'other'] : [],
  )
  // A consent the host's picker asked for is open from the first render.
  const [open, setOpen] = useState<Open>(() =>
    consentFor !== undefined ? { kind: 'consent', id: consentFor } : undefined,
  )
  // Models whose deletion the host is still at (`onDelete` answered a promise): nothing is pressed
  // twice, and nothing is downloaded meanwhile.
  const [removing, setRemoving] = useState<readonly string[]>([])
  // What opened the dialog: the focus goes back there when it closes.
  const opener = useRef<HTMLElement | null>(null)
  const view = useMemo(
    () =>
      deviceModelsView({
        models,
        ...(statuses ? { statuses } : {}),
        ...(statusesRead !== undefined ? { statusesRead } : {}),
        ...(selected ? { selected } : {}),
        showAll: expanded,
        ...(extraBytes !== undefined ? { extraBytes } : {}),
        ...(limitBytes !== undefined ? { limitBytes } : {}),
      }),
    [models, statuses, statusesRead, selected, expanded, extraBytes, limitBytes],
  )
  const Heading = `h${headingLevel}` as 'h2'
  const Sub = `h${Math.min(6, headingLevel + 1)}` as 'h3'
  const consent = open?.kind === 'consent' ? deviceModelConsent(view, open.id) : undefined
  const inDialog = consentMode === 'dialog'

  const ask = (row: DeviceModelRowView, from: HTMLElement) => {
    opener.current = from
    setOpen({ kind: 'consent', id: row.model.id })
    onConsentOpen?.(row.model.id)
  }
  /** Closes the consent; a dialog gives the focus back to the Download that opened it. */
  const close = () => {
    setOpen(undefined)
    const back = opener.current
    opener.current = null
    if (inDialog && back?.isConnected) queueMicrotask(() => back.focus())
  }
  /** The person said no: closed, and the host told (its picker keeps what was chosen before). */
  const cancel = () => {
    const was = open?.kind === 'consent' ? open.id : undefined
    close()
    if (was !== undefined) onConsentCancel?.(was)
  }
  // The host's picker asks for a model's consent: opened as its Download would open it - ONCE per
  // request (a download that then fails or stops is not asked again by itself).
  const askedFor = consentFor
    ? view.groups.flatMap((g) => g.rows).find((r) => r.model.id === consentFor && r.canDownload)
    : undefined
  const asked = useRef<string | undefined>(consentFor)
  useEffect(() => {
    if (!askedFor) return
    if (asked.current === askedFor.model.id && open?.kind === 'consent') {
      onConsentOpen?.(askedFor.model.id)
      return
    }
    if (asked.current === askedFor.model.id) return
    asked.current = askedFor.model.id
    setOpen({ kind: 'consent', id: askedFor.model.id })
    onConsentOpen?.(askedFor.model.id)
    // Once per request: a new `consentFor`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consentFor, askedFor !== undefined])

  const fitNoteOf = (row: DeviceModelRowView): string | undefined =>
    row.fit === 'ok'
      ? undefined
      : (row.model.fitNote ??
        {
          heavy: L.fitHeavy,
          unknown: L.fitUnknown,
          'too-big': L.fitTooBig,
          unsupported: L.fitUnsupported,
        }[row.fit])

  /**
   * A model's consent - the same markup in its row and in the dialog: the size, where from, the
   * host's note, the licence, the fit, the total with it past the limit. Its confirm is the ONE
   * caller of `onDownload`.
   */
  const consentOf = (asking: DeviceModelConsent) => {
    const row = asking.row
    const m = row.model
    const size = L.bytes(m.bytes)
    const fitNote = fitNoteOf(row)
    const consentTitleId = `${id}-${m.id}-consent`
    const text = L.consentText(size)
    return (
      <div
        className="awr-dm__consent"
        role="group"
        aria-labelledby={consentTitleId}
        data-testid="device-consent"
      >
        <Sub id={consentTitleId} className="awr-dm__consent-title">
          {L.consentTitle(m.name)}
        </Sub>
        {text ? <p data-testid="device-consent-text">{text}</p> : null}
        {m.consentNote ? <p data-testid="device-consent-note">{m.consentNote}</p> : null}
        {hosts && hosts.length > 0 && (
          <p className="awr-dm__line" data-testid="device-consent-from">
            {L.consentFrom(hosts.join(', '))}
          </p>
        )}
        {renderConsentExtra?.(row, asking)}
        {m.licence && (
          <p className="awr-dm__line" data-testid="device-licence">
            {L.consentLicence} <LicenceLink licence={m.licence} onCard={L.licenceOnCard} />
          </p>
        )}
        {m.licence?.commercial && (
          <p
            className="awr-dm__note"
            data-testid="device-consent-commercial"
            data-commercial={m.licence.commercial}
          >
            {m.licence.commercial === 'no' ? L.nonCommercial : L.commercialLimited}
          </p>
        )}
        {fitNote && (
          <p className="awr-dm__note" data-testid="device-consent-fit">
            {fitNote}
          </p>
        )}
        {asking.overLimit && (
          <p className="awr-dm__warn" role="alert" data-testid="device-consent-over-limit">
            {L.overLimitAfter(L.bytes(asking.totalAfter), L.bytes(view.limitBytes))}
          </p>
        )}
        <div className="awr-dm__actions">
          <button type="button" className="awr-btn" data-awr-cancel="" onClick={cancel}>
            {L.cancel}
          </button>
          <button
            type="button"
            className="awr-btn awr-btn--primary"
            data-testid="device-consent-ok"
            disabled={canConfirm ? !canConfirm(row) : false}
            onClick={() => {
              close()
              void onDownload(m.id, asking)
            }}
          >
            {L.consentOk(size)}
          </button>
        </div>
      </div>
    )
  }

  const rowItem = (row: DeviceModelRowView) => {
    const m = row.model
    const status = statuses?.[m.id]
    const size = L.bytes(m.bytes)
    // Its consent in the row (inline mode only: the dialog is the list's).
    const asking = !inDialog && consent && consent.row.model.id === m.id ? consent : undefined
    const deleting = open?.kind === 'delete' && open.id === m.id && row.canDelete
    const fitNote = fitNoteOf(row)
    return (
      <li
        key={m.id}
        className="awr-dm__row"
        data-testid={`device-model-${m.id}`}
        data-device-model={m.id}
        data-phase={row.phase}
        data-fit={row.fit}
        data-selected={row.selected ? 'true' : undefined}
        aria-busy={removing.includes(m.id) || undefined}
      >
        <div className="awr-dm__head">
          <span className="awr-dm__name">{m.name}</span>
          {row.selected && (
            <span className="awr-dm__badge awr-dm__badge--selected">{L.selected}</span>
          )}
          {row.onDevice && <span className="awr-dm__badge awr-dm__badge--ok">{L.onDevice}</span>}
          {row.phase === 'partial' && <span className="awr-dm__badge">{L.partial}</span>}
        </div>
        {m.notes && m.notes.length > 0 && (
          <p className="awr-dm__meta" data-testid="device-notes">
            {m.notes.join(' · ')}
          </p>
        )}
        {showSize && (
          <p className="awr-dm__meta" data-testid="device-size">
            {m.memoryBytes ? L.sizeMemory(size, L.bytes(m.memoryBytes)) : L.size(size)}
          </p>
        )}
        {showLicence && m.licence && (
          <p className="awr-dm__meta" data-testid="device-licence-row">
            {L.licence} <LicenceLink licence={m.licence} onCard={L.licenceOnCard} />
          </p>
        )}
        {showLicence && m.licence?.commercial && (
          <p
            className="awr-dm__note"
            data-testid="device-commercial"
            data-commercial={m.licence.commercial}
          >
            {m.licence.commercial === 'no' ? L.nonCommercial : L.commercialLimited}
          </p>
        )}
        {showFit && fitNote && (
          <p className="awr-dm__note" data-testid="device-fit" data-fit={row.fit}>
            {fitNote}
          </p>
        )}
        {row.phase === 'downloading' && (
          <div className="awr-dm__progress" role="status" data-testid="device-progress">
            <progress
              max={1}
              value={row.progress ?? 0}
              aria-label={m.name}
              aria-valuetext={
                row.loaded !== undefined && row.total
                  ? L.progressBytes(L.bytes(row.loaded), L.bytes(row.total))
                  : L.progress(Math.floor((row.progress ?? 0) * 100))
              }
            />
            <span className="awr-dm__progress-text">
              {row.loaded !== undefined && row.total
                ? L.progressBytes(L.bytes(row.loaded), L.bytes(row.total))
                : L.progress(Math.floor((row.progress ?? 0) * 100))}
            </span>
          </div>
        )}
        {row.phase === 'stopped' && !asking && (
          <p className="awr-dm__note" role="status" data-testid="device-stopped">
            {L.stopped}
          </p>
        )}
        {row.phase === 'failed' && !asking && (
          <p className="awr-dm__error" role="alert" data-testid="device-failed">
            {status?.error ?? L.failed}
          </p>
        )}
        {row.onDevice && (
          <p className="awr-dm__ok" role="status" data-testid="device-ready">
            {L.ready(m.name, size)}
          </p>
        )}
        {showPersistence &&
          row.onDevice &&
          (status?.persistence === 'kept' || status?.persistence === 'may-evict') && (
            <p
              className="awr-dm__line"
              data-testid="device-persistence"
              data-state={status.persistence}
            >
              {status.persistence === 'kept' ? L.kept : L.mayEvict}
            </p>
          )}
        {renderRowExtra?.(row)}
        {asking && consentOf(asking)}
        {deleting && onDelete && (
          <div className="awr-dm__confirm" role="group" data-testid="device-delete-dialog">
            <p>{L.deleteAsk(m.name, size)}</p>
            <div className="awr-dm__actions">
              <button type="button" className="awr-btn" onClick={() => setOpen(undefined)}>
                {L.cancel}
              </button>
              <button
                type="button"
                className="awr-btn awr-btn--danger"
                data-testid="device-delete-confirm"
                onClick={() => {
                  setOpen(undefined)
                  const deleted = onDelete(m.id)
                  if (!deleted) return
                  setRemoving((ids) => [...ids, m.id])
                  void deleted.finally(() => setRemoving((ids) => ids.filter((id) => id !== m.id)))
                }}
              >
                {L.delete}
              </button>
            </div>
          </div>
        )}
        {!asking && !deleting && (
          <div className="awr-dm__actions">
            {row.canStop && onStop && (
              <button
                type="button"
                className="awr-btn"
                data-testid="device-stop"
                onClick={() => onStop(m.id)}
              >
                {L.stop}
              </button>
            )}
            {row.canDownload && (
              <button
                type="button"
                className="awr-btn awr-btn--primary"
                data-testid="device-download"
                onClick={(e) => ask(row, e.currentTarget)}
                disabled={removing.length > 0}
              >
                {row.resume ? L.resume : L.download}
              </button>
            )}
            {row.canDelete && onDelete && (
              <button
                type="button"
                className="awr-btn awr-btn--danger"
                data-testid="device-delete"
                disabled={removing.length > 0}
                onClick={() => setOpen({ kind: 'delete', id: m.id })}
              >
                {L.delete}
              </button>
            )}
            {renderRowActions?.(row)}
          </div>
        )}
      </li>
    )
  }

  const titleId = `${id}-title`
  // What is on the device (the warning also counts what is chosen, not here yet).
  const counted = view.onDeviceBytes > 0
  return (
    <section
      className={['awr-theme', 'awr-dm', className].filter(Boolean).join(' ')}
      data-testid="device-models"
      data-awr-theme={theme}
      {...(showTitle ? { 'aria-labelledby': titleId } : { 'aria-label': L.title })}
    >
      {showTitle && (
        <Heading id={titleId} className="awr-dm__title">
          {L.title}
        </Heading>
      )}
      {lead ? <div className="awr-dm__lead">{lead}</div> : null}
      {notice ? <div className="awr-dm__notice">{notice}</div> : null}
      {showTotals && counted && (
        <p className="awr-dm__total" data-testid="device-models-total">
          {L.total(L.bytes(view.onDeviceBytes))}
        </p>
      )}
      {view.overLimit && (
        <p className="awr-dm__warn" role="alert" data-testid="device-models-over-limit">
          {L.overLimit(L.bytes(view.totalBytes), L.bytes(view.limitBytes))}
        </p>
      )}
      {view.groups.map((g) => {
        const titled = showGroupTitles ?? view.groups.length > 1
        const groupTitleId = `${id}-group-${g.key}`
        const short = g.rows.filter((r) => !r.model.more)
        const more = g.rows.filter((r) => r.model.more)
        const open = expanded.includes(g.key)
        return (
          <section
            key={g.key}
            className="awr-dm__group"
            data-testid={`device-group-${g.key}`}
            {...(titled ? { 'aria-labelledby': groupTitleId } : {})}
          >
            {titled && (
              <Sub id={groupTitleId} className="awr-dm__group-title">
                {GROUP_TITLE[g.key](L)}
              </Sub>
            )}
            {(() => {
              const note = renderGroupNote?.(g.key)
              return note ? (
                <div className="awr-dm__group-note" data-testid="device-group-note">
                  {note}
                </div>
              ) : null
            })()}
            {short.length > 0 && (
              <ul className="awr-dm__list" role="list" data-testid="device-shortlist">
                {short.map(rowItem)}
              </ul>
            )}
            {more.length > 0 && (
              <ul className="awr-dm__list" role="list" data-testid="device-all">
                {more.map(rowItem)}
              </ul>
            )}
            {g.hasMore && (g.hiddenCount > 0 || open) && (
              <button
                type="button"
                className="awr-btn awr-dm__more"
                aria-expanded={open}
                onClick={() =>
                  setExpanded((x) => (open ? x.filter((k) => k !== g.key) : [...x, g.key]))
                }
              >
                {open ? L.showFewer : L.showAll}
              </button>
            )}
          </section>
        )
      })}
      {inDialog && consent && (
        <dialog
          className="awr-dm__dialog"
          data-testid="device-consent-dialog"
          aria-labelledby={`${id}-${consent.row.model.id}-consent`}
          // Modal at once: the page behind it inert, the focus kept in it (the browser's own trap).
          ref={(el) => {
            if (!el || el.open) return
            el.showModal()
            el.querySelector<HTMLElement>('[data-awr-cancel]')?.focus()
          }}
          onCancel={(e) => {
            // Esc: the consent closes, nothing is downloaded.
            e.preventDefault()
            cancel()
          }}
        >
          {consentOf(consent)}
        </dialog>
      )}
    </section>
  )
}

const GROUP_TITLE: Record<DeviceModelGroup | 'other', (l: DeviceModelsLabelsOf) => string> = {
  chat: (l) => l.groupChat,
  images: (l) => l.groupImages,
  'speech-to-text': (l) => l.groupSpeechToText,
  'text-to-speech': (l) => l.groupTextToSpeech,
  embeddings: (l) => l.groupEmbeddings,
  other: (l) => l.groupOther,
}

type DeviceModelsLabelsOf = ReturnType<typeof useLabels>['deviceModels']

const LicenceLink = ({
  licence,
  onCard,
}: {
  licence: NonNullable<DeviceModelInfo['licence']>
  onCard: string
}) => {
  // A link only to an http(s) address: a host's data never becomes a `javascript:` link.
  const words = licence.linkText ?? licence.name ?? onCard
  const named = licence.linkText && licence.name ? `${licence.name} ` : ''
  return (
    <>
      {named}
      {licence.url && /^https?:\/\//i.test(licence.url) ? (
        <a href={licence.url} target="_blank" rel="noopener noreferrer">
          {words}
        </a>
      ) : (
        words
      )}
    </>
  )
}
