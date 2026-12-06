import { useId, useMemo, useState, type ReactNode } from 'react'
import {
  deviceModelConsent,
  deviceModelsView,
  type DeviceModelConsent,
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
  /** Under the heading: the host's lead. */
  lead?: ReactNode
  /** Above the list: the host's notice (no WebGPU, the memory unknown, …). */
  notice?: ReactNode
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
  lead,
  notice,
  renderRowExtra,
  renderRowActions,
  renderConsentExtra,
  theme,
  className,
}: DeviceModelsProps) => {
  const L = useLabels(over).deviceModels
  const id = useId()
  const [all, setAll] = useState(showAllAtFirst)
  const [open, setOpen] = useState<Open>()
  const view = useMemo(
    () =>
      deviceModelsView({
        models,
        ...(statuses ? { statuses } : {}),
        ...(statusesRead !== undefined ? { statusesRead } : {}),
        ...(selected ? { selected } : {}),
        showAll: all,
        ...(extraBytes !== undefined ? { extraBytes } : {}),
        ...(limitBytes !== undefined ? { limitBytes } : {}),
      }),
    [models, statuses, statusesRead, selected, all, extraBytes, limitBytes],
  )
  const Heading = `h${headingLevel}` as 'h2'
  const Sub = `h${Math.min(6, headingLevel + 1)}` as 'h3'
  const short = view.rows.filter((r) => !r.model.more)
  const more = view.rows.filter((r) => r.model.more)
  const consent = open?.kind === 'consent' ? deviceModelConsent(view, open.id) : undefined

  const ask = (row: DeviceModelRowView) => {
    setOpen({ kind: 'consent', id: row.model.id })
    onConsentOpen?.(row.model.id)
  }

  const rowItem = (row: DeviceModelRowView) => {
    const m = row.model
    const status = statuses?.[m.id]
    const size = L.bytes(m.bytes)
    const asking = consent && consent.row.model.id === m.id ? consent : undefined
    const deleting = open?.kind === 'delete' && open.id === m.id && row.canDelete
    const fitNote =
      row.fit === 'ok'
        ? undefined
        : (m.fitNote ??
          {
            heavy: L.fitHeavy,
            unknown: L.fitUnknown,
            'too-big': L.fitTooBig,
            unsupported: L.fitUnsupported,
          }[row.fit])
    const consentTitleId = `${id}-${m.id}-consent`
    return (
      <li
        key={m.id}
        className="awr-dm__row"
        data-testid={`device-model-${m.id}`}
        data-device-model={m.id}
        data-phase={row.phase}
        data-fit={row.fit}
        data-selected={row.selected ? 'true' : undefined}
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
        {asking && (
          <div
            className="awr-dm__consent"
            role="group"
            aria-labelledby={consentTitleId}
            data-testid="device-consent"
          >
            <Sub id={consentTitleId} className="awr-dm__consent-title">
              {L.consentTitle(m.name)}
            </Sub>
            <p data-testid="device-consent-text">{L.consentText(size)}</p>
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
              <button type="button" className="awr-btn" onClick={() => setOpen(undefined)}>
                {L.cancel}
              </button>
              <button
                type="button"
                className="awr-btn awr-btn--primary"
                data-testid="device-consent-ok"
                disabled={canConfirm ? !canConfirm(row) : false}
                onClick={() => {
                  setOpen(undefined)
                  void onDownload(m.id, asking)
                }}
              >
                {L.consentOk(size)}
              </button>
            </div>
          </div>
        )}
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
                  void onDelete(m.id)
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
                onClick={() => ask(row)}
              >
                {row.resume ? L.resume : L.download}
              </button>
            )}
            {row.canDelete && onDelete && (
              <button
                type="button"
                className="awr-btn awr-btn--danger"
                data-testid="device-delete"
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
      {(view.hiddenCount > 0 || (all && models.some((m) => m.more))) && (
        <button
          type="button"
          className="awr-btn awr-dm__more"
          aria-expanded={all}
          onClick={() => setAll((a) => !a)}
        >
          {all ? L.showFewer : L.showAll}
        </button>
      )}
    </section>
  )
}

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
