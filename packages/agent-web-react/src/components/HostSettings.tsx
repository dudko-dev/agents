import { useEffect, useId, useRef, useState } from 'react'
import type { HostChangeInfo, HostChangeState, HostSettingsHandle } from '@dudko.dev/agent-web-ui'
import { useLabels, type AgentLabels, type AgentLabelsOverride } from '../labels.js'
import { SlidersIcon } from './icons.js'

/** A setting's value in words: the host's, or "On" / "Off". */
export const hostValueText = (
  v: { value: string | number | boolean; text?: string } | undefined,
  L: Pick<AgentLabels, 'valueOn' | 'valueOff'>,
): string => {
  if (!v) return ''
  if (v.text !== undefined) return v.text
  if (typeof v.value === 'boolean') return v.value ? L.valueOn : L.valueOff
  return String(v.value)
}

/** An address in full, its host set apart: what a person reads before allowing it. */
export const HostAddress = ({ url }: { url: string }) => {
  let parsed: URL | undefined
  try {
    parsed = new URL(url)
  } catch {
    parsed = undefined
  }
  if (!parsed?.host) return <code className="awr-change__url">{url}</code>
  const start = `${parsed.protocol}//`
  return (
    <code className="awr-change__url" dir="ltr">
      {start}
      <strong className="awr-change__host">{parsed.host}</strong>
      {url.slice(start.length + parsed.host.length)}
    </code>
  )
}

export interface HostChangeNoteProps {
  /** The change a tool call made (`hostSettings.changeOf(call.name, call.output)`). */
  change: HostChangeInfo
  /** What made it (`createHostSettings`): asked how the change stands, and for "Undo". */
  hostSettings: HostSettingsHandle
  /** Offer "Undo" where the change can be taken back (default true). */
  allowUndo?: boolean
  labels?: AgentLabelsOverride
  className?: string
}

/**
 * The line under an answer for a change the assistant made: what changed, and the person's own
 * "Undo" while the setting can still go back. How it stands is read from the host at every draw,
 * so it is right after a reload too. Every word is a text node.
 */
export const HostChangeNote = ({
  change,
  hostSettings,
  allowUndo = true,
  labels,
  className,
}: HostChangeNoteProps) => {
  const L = useLabels(labels)
  const [state, setState] = useState<HostChangeState | undefined>()
  const [busy, setBusy] = useState(false)
  // The change whose last "Undo" was refused: another "Undo" of the action was still running.
  const [stillBusy, setStillBusy] = useState<string | undefined>()
  const alive = useRef(true)
  const read = () =>
    void Promise.resolve()
      .then(() => hostSettings.changeState(change))
      .then((next) => {
        if (alive.current) setState(next)
      })
      .catch(() => {})
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  // Read again at every draw: the person may have changed it since, anywhere in the app.
  useEffect(read)
  // The busy words were about the line as it stood.
  useEffect(() => setStillBusy(undefined), [state])
  const undo = () => {
    if (busy) return
    setBusy(true)
    setStillBusy(undefined)
    void Promise.resolve()
      .then(() => hostSettings.undo(change))
      .catch((err: unknown) => {
        // By its name: this package has no runtime import of the core.
        const { name } = (err ?? {}) as { name?: unknown }
        if (alive.current && name === 'UndoStillBusyError') setStillBusy(change.id)
      })
      .finally(() => {
        if (!alive.current) return
        setBusy(false)
        read()
      })
  }
  const setting = change.kind === 'setting'
  const what = setting
    ? `${hostValueText(change.from, L)} → ${hostValueText(change.to, L)}`
    : (change.url ?? '')
  const undoable = allowUndo && change.undoable
  return (
    <div
      className={['awr-hostchange', state === 'undone' ? 'is-undone' : '', className]
        .filter(Boolean)
        .join(' ')}
      data-change={change.id}
      data-state={state ?? 'loading'}
    >
      <SlidersIcon size={14} className="awr-hostchange__icon" />
      <div className="awr-hostchange__body">
        <span className="awr-hostchange__label">{setting ? L.changeMade : L.changeDone}</span>
        <span className="awr-hostchange__text">
          {change.label}
          {what && (
            <>
              {': '}
              <span className="awr-hostchange__what">{what}</span>
            </>
          )}
        </span>
        {setting && change.applies === 'next-message' && state === 'applied' && (
          <span className="awr-hostchange__label">{L.changeNextMessage}</span>
        )}
        {stillBusy === change.id && state === 'applied' && (
          <span className="awr-hostchange__label" role="status">
            {L.changeBusy}
          </span>
        )}
      </div>
      {/* Until the host has said how it stands: the button's room, so the line never grows. */}
      {undoable && state === undefined && (
        <span className="awr-hostchange__done" aria-hidden="true" />
      )}
      {undoable && state === 'undone' && (
        <span className="awr-hostchange__done">{L.memoryUndone}</span>
      )}
      {undoable && state === 'changed' && (
        <span className="awr-hostchange__done">{L.changeSince}</span>
      )}
      {undoable && state === 'applied' && (
        <button
          type="button"
          className="awr-hostchange__undo"
          disabled={busy}
          aria-busy={busy}
          aria-label={`${L.memoryUndo}: ${change.label}`}
          onClick={undo}
        >
          {L.memoryUndo}
        </button>
      )}
    </div>
  )
}

export interface HostSettingsCardProps {
  /** `createHostSettings(...).entries`: the tools and actions, whether or not they are off. */
  entries: HostSettingsHandle['entries']
  /** The switch of the whole feature. */
  enabled: boolean
  onEnabledChange: (enabled: boolean) => void
  /** The names that are off (`createHostSettings(declaration, { off })`). */
  off: readonly string[]
  onOffChange: (name: string, off: boolean) => void
  labels?: AgentLabelsOverride
  className?: string
}

/**
 * The built-in "App settings" card beside a list of MCP servers: the switch, and each tool with
 * "Ask every time" or "Off" - never "Allow", and the card says why. It is not a server: no
 * address, no connect, no delete.
 */
export const HostSettingsCard = ({
  entries,
  enabled,
  onEnabledChange,
  off,
  onOffChange,
  labels,
  className,
}: HostSettingsCardProps) => {
  const L = useLabels(labels)
  const id = useId()
  const wordsOf = (e: HostSettingsCardProps['entries'][number]) =>
    e.label !== undefined
      ? { name: e.label, text: e.description }
      : e.changes
        ? { name: L.hostSettingsSet, text: L.hostSettingsSetText }
        : { name: L.hostSettingsLook, text: L.hostSettingsLookText }
  return (
    <section
      className={['awr-hostsettings', className].filter(Boolean).join(' ')}
      aria-labelledby={`${id}-title`}
      data-hostsettings={enabled ? 'on' : 'off'}
    >
      <div className="awr-hostsettings__head">
        <SlidersIcon size={16} className="awr-hostsettings__icon" />
        <h3 className="awr-hostsettings__title" id={`${id}-title`}>
          {L.hostSettingsTitle}
        </h3>
        <span className="awr-hostsettings__badge">{L.hostSettingsBuiltIn}</span>
        <label className="awr-hostsettings__switch" title={L.hostSettingsSwitch}>
          <input
            type="checkbox"
            role="switch"
            aria-label={L.hostSettingsSwitch}
            checked={enabled}
            onChange={(e) => onEnabledChange(e.target.checked)}
          />
          <span className="awr-hostsettings__track" aria-hidden="true" />
        </label>
      </div>
      <p className="awr-hostsettings__lead">{L.hostSettingsLead}</p>
      <p className="awr-hostsettings__lead">{L.hostSettingsNote}</p>
      {/* The list folds by height (styles.css), so what is under the card slides, never jumps.
          Without the styles, `hidden` alone takes it away. */}
      <div className="awr-hostsettings__fold" hidden={!enabled}>
        <ul className="awr-hostsettings__list" role="list">
          {entries.map((entry) => {
            const { name, text } = wordsOf(entry)
            return (
              <li key={entry.name} className="awr-hostsettings__tool" data-tool={entry.name}>
                <div className="awr-hostsettings__words">
                  <span className="awr-hostsettings__name">{name}</span>
                  {text && <span className="awr-hostsettings__text">{text}</span>}
                </div>
                <select
                  className="awr-hostsettings__select"
                  aria-label={L.hostSettingsPermission(name)}
                  value={off.includes(entry.name) ? 'off' : 'on'}
                  onChange={(e) => onOffChange(entry.name, e.target.value === 'off')}
                >
                  <option value="on">
                    {entry.changes ? L.hostSettingsAsk : L.hostSettingsReads}
                  </option>
                  <option value="off">{L.valueOff}</option>
                </select>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
