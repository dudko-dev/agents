// Which of one server's (or the gateway's) models the app may use (`models/in-use.ts`): its groups with their model
// counts and a switch each, a search, single models under an open group, All / None. A gateway
// lists thousands, so only the rows on screen (and a few around) are drawn.
import { useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useI18n } from '../i18n/react.tsx'
import {
  choiceRows,
  groupModels,
  groupOfId,
  needsChoice,
  selectionOf,
  withGroup,
  withModel,
  type ChoiceRow,
  type ModelSelection,
} from '../models/in-use.ts'
import { useModels } from '../models/store.ts'
import { PROVIDERS } from '../providers/registry.ts'
import type { ModelUse } from '../providers/servers.ts'
import { isGatewayProvider, type ModelInfo, type ProviderId } from '../providers/types.ts'
import { ErrorText } from './KeyForm.tsx'
import { Switch } from './settings/Switch.tsx'

/** A row's height (`.inuse__row`) and the rows drawn past each edge of the window. */
const ROW = 56
const OVERSCAN = 8

/** The rows of `count` under `list`'s top that are on screen, followed as anything scrolls. */
const useOnScreen = (list: RefObject<HTMLElement | null>, count: number) => {
  const [range, setRange] = useState({ from: 0, to: 24 })
  useLayoutEffect(() => {
    const look = () => {
      if (!list.current) return
      const above = -list.current.getBoundingClientRect().top
      const from = Math.min(count, Math.max(0, Math.floor(above / ROW) - OVERSCAN))
      const to = Math.min(count, Math.ceil((above + window.innerHeight) / ROW) + OVERSCAN)
      setRange((r) => (r.from === from && r.to === to ? r : { from, to }))
    }
    look()
    // Whatever scrolls (the page or an element of it): caught on the way down.
    window.addEventListener('scroll', look, { capture: true, passive: true })
    window.addEventListener('resize', look)
    return () => {
      window.removeEventListener('scroll', look, { capture: true })
      window.removeEventListener('resize', look)
    }
  }, [list, count])
  return range
}

/** What a model's row calls it: the listing's name, else its id without the group. */
const shortName = (model: ModelInfo): string => {
  const group = groupOfId(model.id)
  return model.label !== model.id || !group ? model.label : model.id.slice(group.length + 1)
}

const NONE: ReadonlySet<string> = new Set()

export default function ModelsInUseScreen({
  provider,
  onChange,
}: {
  provider: ProviderId
  /** The choice, made from what is stored. */
  onChange: (change: (stored: ModelUse | undefined) => ModelUse) => void
}) {
  const { t } = useI18n()
  const base = useId()
  const { record, listed, use, hand, error } = useModels(provider)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<ReadonlySet<string>>()
  const groups = useMemo(() => groupModels(listed), [listed])
  // With one group only (Ollama's ids name none) it is open.
  const opened = open ?? (groups.length === 1 ? new Set([groups[0].group]) : NONE)
  const used = record?.listing.models
  const usedIds = useMemo(() => new Set(used?.map((m) => m.id)), [used])
  const on = useMemo(() => new Set(selectionOf(listed, use, hand).groups), [listed, use, hand])
  const rows = useMemo(
    () => choiceRows({ groups, used: usedIds, on: (g) => on.has(g), open: opened, query }),
    [groups, usedIds, on, opened, query],
  )
  const list = useRef<HTMLUListElement>(null)
  const { from, to } = useOnScreen(list, rows.length)
  // The row with the focus stays drawn, however far the page is scrolled from it.
  const [focused, setFocused] = useState<string>()
  const drawn: number[] = []
  for (let i = from; i < to; i += 1) drawn.push(i)
  const held = focused ? rows.findIndex((r) => r.key === focused) : -1
  if (held >= 0 && held < from) drawn.unshift(held)
  else if (held >= to) drawn.push(held)

  if (!record) return error ? <ErrorText error={error} /> : <p className="muted">…</p>

  const change = (next: (selection: ModelSelection) => ModelSelection) =>
    onChange((stored) => next(selectionOf(listed, stored, hand)))
  const toggleOpen = (group: string) => {
    const next = new Set(opened)
    if (!next.delete(group)) next.add(group)
    setOpen(next)
  }

  const groupRow = (row: Extract<ChoiceRow, { kind: 'group' }>, at: number) => {
    const name = row.group || t('use.other')
    const countId = `${base}-${at}`
    const content = (
      <>
        {!row.heading && <span className="inuse__caret" aria-hidden="true" />}
        <span className="inuse__name">{name}</span>
        <span
          className={row.used ? 'inuse__count inuse__count--used' : 'inuse__count'}
          id={countId}
        >
          {t('use.count', { used: row.used, total: row.total })}
        </span>
      </>
    )
    return (
      <>
        {row.heading ? (
          <span className="inuse__head">{content}</span>
        ) : (
          <button
            type="button"
            className="inuse__head"
            aria-expanded={row.open}
            onClick={() => toggleOpen(row.group)}
          >
            {content}
          </button>
        )}
        {row.switchable && (
          <Switch
            checked={row.on}
            label={t('use.group', { group: name })}
            describedBy={countId}
            onChange={(value) => change((s) => withGroup(s, row.group, value))}
          />
        )}
      </>
    )
  }

  // Why a model is in use whatever the choice says: the person named it in the server's form;
  // on the gateway, the app calls it for pictures or speech.
  const pinned = isGatewayProvider(provider) ? 'use.pinned' : 'use.named'
  const modelRow = (row: Extract<ChoiceRow, { kind: 'model' }>, at: number) => {
    const { model } = row
    const hintId = `${base}-${at}`
    return (
      <>
        <span className="inuse__model" title={model.id}>
          <span className="inuse__id">{shortName(model)}</span>
          {model.named && (
            <span className="inuse__hint" id={hintId}>
              {t(pinned)}
            </span>
          )}
        </span>
        <Switch
          checked={row.used}
          label={t('use.model', { model: model.id })}
          disabled={model.named}
          {...(model.named ? { describedBy: hintId } : {})}
          onChange={(value) => change((s) => withModel(s, model.id, value, listed))}
        />
      </>
    )
  }

  return (
    <section className="inuse" aria-label={t('use.title')}>
      <p className="lead">{t('use.lead')}</p>
      {needsChoice(listed, use) && (
        <p className="note">
          {t('use.needed', { server: PROVIDERS[provider].label, count: listed.length })}
        </p>
      )}
      <p className="inuse__sum" role="status" data-testid="inuse-count">
        {used === listed
          ? t('use.allUsed', { count: listed.length })
          : t('use.some', { used: usedIds.size, total: listed.length })}
      </p>
      <div className="inuse__tools">
        <input
          type="search"
          className="input inuse__search"
          aria-label={t('picker.search')}
          placeholder={t('picker.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className="btn" onClick={() => onChange(() => ({ use: 'all' }))}>
          {t('use.all')}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => onChange(() => ({ use: 'selected', groups: [], models: [], except: [] }))}
        >
          {t('use.none')}
        </button>
      </div>
      {!rows.length && (
        <p className="muted" role="status">
          {t('picker.none', { query })}
        </p>
      )}
      <ul className="inuse__list" role="list" ref={list} style={{ height: rows.length * ROW }}>
        {drawn.map((i) => {
          const row = rows[i]
          return (
            row && (
              <li
                key={row.key}
                className={`inuse__row inuse__row--${row.kind}`}
                style={{ top: i * ROW }}
                aria-setsize={rows.length}
                aria-posinset={i + 1}
                {...(row.kind === 'group'
                  ? { 'data-group': row.group }
                  : { 'data-model': row.model.id })}
                onFocus={() => setFocused(row.key)}
              >
                {row.kind === 'group' ? groupRow(row, i) : modelRow(row, i)}
              </li>
            )
          )
        })}
      </ul>
    </section>
  )
}
