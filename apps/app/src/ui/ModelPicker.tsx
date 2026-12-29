import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
} from 'react'
import { useI18n } from '../i18n/react.tsx'
import { formatTokens } from '../i18n/format.ts'
import { UNFIT_TEXT } from '../models/fitness.ts'
import {
  headingAt,
  highlightsOf,
  pickerRows,
  queryWords,
  type PickerModel,
  type PickerRow,
} from '../models/model-search.ts'
import type { RoleModel } from '../models/roles.ts'
import { chatList } from '../models/fitness.ts'
import { togglePin, withRecent } from '../models/model-search.ts'
import type { ProviderListing } from '../models/rank.ts'
import { PROVIDERS } from '../providers/registry.ts'
import type { ProviderId } from '../providers/types.ts'
import {
  PINNED_MAX,
  RECENT_MAX,
  followSettings,
  readSettings,
  updateSettings,
} from '../state/settings.ts'

/** Every row is this tall (a finger's target): the list is windowed by it. */
export const PICKER_ROW = 44
/**
 * A phone's sheet (app.css, the same width): a taller row - the name on two lines when it is long,
 * what the model can do under it -, so ids that differ at their end can be told apart.
 */
export const PICKER_ROW_NARROW = 60
/**
 * A name's last characters stay in view when it is cut: ids often differ at their end only. On a
 * phone's two lines a name of up to `WHOLE_NARROW` characters is shown as it is.
 */
const NAME_TAIL = 18
const WHOLE_NARROW = 48
const NARROW = '(max-width: 600px)'
const media = () => (typeof matchMedia === 'function' ? matchMedia(NARROW) : undefined)
const onNarrowChange = (changed: () => void) => {
  const query = media()
  query?.addEventListener('change', changed)
  return () => query?.removeEventListener('change', changed)
}
const isNarrow = () => media()?.matches ?? false
/** Rows drawn beyond the screen on each side, so a fast scroll shows no gap. */
const OVERSCAN = 8
/** A list this long gets the picker (the menu and the selects stay for shorter ones). */
export const PICKER_FROM = 20

const same = (a: RoleModel | undefined, b: { provider: string; id: string }) =>
  a !== undefined && a.provider === b.provider && a.id === b.id

/** The label with the query's words marked. */
const Marked = ({ text, words }: { text: string; words: readonly string[] }) => {
  const ranges = highlightsOf(text, words)
  if (!ranges.length) return <>{text}</>
  const parts: React.ReactNode[] = []
  let at = 0
  for (const [s, e] of ranges) {
    if (s < at) continue
    if (s > at) parts.push(text.slice(at, s))
    parts.push(<mark key={s}>{text.slice(s, e)}</mark>)
    at = e
  }
  if (at < text.length) parts.push(text.slice(at))
  return <>{parts}</>
}

/**
 * The model picker: a search over every model of the connected providers (thousands, from a
 * gateway), grouped by vendor with the group's heading kept on top, pinned and recent models
 * first, windowed (only the rows on screen are drawn), arrows / Enter / Escape, a full-height sheet
 * on a phone. Each row: the name (the match marked), its provider, the window when known, tools /
 * vision, and - under "Show all models" - why it is hidden. Pure in what it lists
 * (`models/model-search.ts`).
 */
export const ModelPicker = ({
  title,
  models,
  value,
  pinned,
  recent,
  showAll,
  hidden,
  onShowAll,
  onPin,
  onPick,
  onClose,
  onTune,
}: {
  title: string
  models: readonly PickerModel[]
  value: RoleModel | undefined
  pinned: readonly RoleModel[]
  recent: readonly RoleModel[]
  showAll: boolean
  /** How many models "Show all models" would add (0: no switch). */
  hidden: number
  onShowAll: (on: boolean) => void
  onPin: (choice: RoleModel) => void
  onPick: (choice: RoleModel) => void
  onClose: () => void
  /** A row's "Fine settings" (the model's window, thinking, cap, tools): absent, no button. */
  onTune?: (choice: RoleModel) => void
}) => {
  const { t, locale } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const [query, setQuery] = useState('')
  const [top, setTop] = useState(0)
  const [height, setHeight] = useState(600)
  const rows = useMemo(
    () => pickerRows(models, { query, pinned, recent }),
    [models, query, pinned, recent],
  )
  const words = useMemo(() => queryWords(query), [query])
  const narrow = useSyncExternalStore(onNarrowChange, isNarrow, () => false)
  const rowHeight = narrow ? PICKER_ROW_NARROW : PICKER_ROW
  const selectable = useMemo(() => rows.flatMap((r, i) => (r.kind === 'model' ? [i] : [])), [rows])
  const [active, setActive] = useState(-1)
  // The first match is the one Enter takes, and a new query starts from it.
  useEffect(() => setActive(selectable[0] ?? -1), [selectable])

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    // A desktop gets the search focused; a phone gets no keyboard over the list until it asks.
    if (window.matchMedia?.('(pointer: fine)').matches) input.current?.focus()
    return () => dialog?.close()
  }, [])
  useEffect(() => {
    const el = list.current
    if (!el) return
    const measure = () => setHeight(el.clientHeight || 600)
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [])

  const reveal = (index: number) => {
    const el = list.current
    if (!el || index < 0) return
    const y = index * rowHeight
    // The sticky heading covers the first row's place.
    if (y < el.scrollTop + rowHeight) el.scrollTop = Math.max(0, y - rowHeight)
    else if (y + rowHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = y + rowHeight - el.clientHeight
  }
  const move = (by: number) => {
    if (!selectable.length) return
    const at = selectable.indexOf(active)
    const next = selectable[Math.max(0, Math.min(selectable.length - 1, (at < 0 ? -1 : at) + by))]
    setActive(next)
    reveal(next)
  }
  const pick = (row: PickerRow | undefined) => {
    if (row?.kind !== 'model') return
    onPick({ provider: row.item.provider, id: row.item.model.id })
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') move(1)
    else if (e.key === 'ArrowUp') move(-1)
    else if (e.key === 'PageDown') move(Math.max(1, Math.floor(height / rowHeight) - 1))
    else if (e.key === 'PageUp') move(-Math.max(1, Math.floor(height / rowHeight) - 1))
    else if (e.key === 'Enter') pick(rows[active])
    else return
    e.preventDefault()
  }

  const first = Math.max(0, Math.floor(top / rowHeight) - OVERSCAN)
  const last = Math.min(rows.length, Math.ceil((top + height) / rowHeight) + OVERSCAN)
  const heading = headingAt(rows, Math.floor(top / rowHeight))
  const headingText = (row: PickerRow | undefined) =>
    row?.kind !== 'head'
      ? ''
      : row.special === 'pinned'
        ? t('picker.pinned')
        : row.special === 'recent'
          ? t('picker.recent')
          : row.label

  return (
    <dialog
      ref={ref}
      className="dialog picker"
      aria-labelledby={`${id}-title`}
      data-testid="model-picker"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div className="dialog__head">
        <h2 className="dialog__title" id={`${id}-title`}>
          {title}
        </h2>
        <button type="button" className="btn dialog__close" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
      <div className="picker__search">
        <input
          ref={input}
          type="search"
          className="input"
          placeholder={t('picker.search')}
          aria-label={t('picker.search')}
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={active >= 0 ? `${id}-r${active}` : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            if (list.current) list.current.scrollTop = 0
            setTop(0)
          }}
          onKeyDown={onKey}
          enterKeyHint="go"
        />
        {hidden > 0 && (
          <button
            type="button"
            className="btn btn--small picker__all"
            aria-pressed={showAll}
            onClick={() => onShowAll(!showAll)}
          >
            {t(showAll ? 'models.hideUnfit' : 'models.showAll')}
          </button>
        )}
      </div>
      <div
        ref={list}
        className="picker__list"
        id={`${id}-list`}
        role="listbox"
        aria-label={title}
        tabIndex={-1}
        style={{ '--picker-row': `${rowHeight}px` } as CSSProperties}
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
        onKeyDown={onKey}
      >
        {heading && (
          <div className="picker__sticky" aria-hidden="true" data-testid="picker-sticky">
            {headingText(heading)}
          </div>
        )}
        <div className="picker__space" style={{ height: rows.length * rowHeight }}>
          {rows.slice(first, last).map((row, k) => {
            const i = first + k
            const style = { top: i * rowHeight }
            if (row.kind === 'head')
              return (
                <div key={row.key} className="picker__head" role="presentation" style={style}>
                  {headingText(row)}
                </div>
              )
            const { model, provider, providerLabel, reason } = row.item
            const choice = { provider, id: model.id }
            const split = model.label.length > (narrow ? WHOLE_NARROW : NAME_TAIL)
            const meta = [
              providerLabel,
              ...(model.contextWindow && !model.windowAssumed
                ? [formatTokens(locale, model.contextWindow)]
                : []),
              ...(model.tools ? [t('picker.tools')] : []),
              ...(model.vision ? [t('picker.vision')] : []),
              ...(reason ? [t(UNFIT_TEXT[reason])] : []),
            ].join(' · ')
            const isPinned = pinned.some((p) => same(p, choice))
            return (
              <div
                key={row.key}
                id={`${id}-r${i}`}
                role="option"
                aria-selected={same(value, choice)}
                data-model={model.id}
                title={model.label === model.id ? model.id : `${model.label} · ${model.id}`}
                // A name in two pieces is still one name to a screen reader.
                aria-label={split ? `${model.label} ${meta}` : undefined}
                className={`picker__row${i === active ? ' is-active' : ''}${reason ? ' is-hidden' : ''}`}
                style={style}
                onPointerMove={() => i !== active && setActive(i)}
                onClick={() => pick(row)}
              >
                <span className="picker__text">
                  {split ? (
                    <span className="picker__name picker__name--split">
                      <span className="picker__start">
                        <Marked text={model.label.slice(0, -NAME_TAIL)} words={words} />
                      </span>
                      <span className="picker__end">
                        <Marked text={model.label.slice(-NAME_TAIL)} words={words} />
                      </span>
                    </span>
                  ) : (
                    <span className="picker__name">
                      <Marked text={model.label} words={words} />
                    </span>
                  )}
                  <span className="picker__meta">{meta}</span>
                </span>
                <button
                  type="button"
                  className="picker__pin"
                  aria-pressed={isPinned}
                  aria-label={t(isPinned ? 'picker.unpin' : 'picker.pin', { model: model.label })}
                  onClick={(e) => {
                    e.stopPropagation()
                    onPin(choice)
                  }}
                >
                  {isPinned ? '★' : '☆'}
                </button>
                {onTune && (
                  <button
                    type="button"
                    className="picker__pin picker__tune"
                    aria-label={t('tune.openFor', { model: model.label })}
                    title={t('tune.openFor', { model: model.label })}
                    data-testid="picker-tune"
                    onClick={(e) => {
                      e.stopPropagation()
                      onClose()
                      onTune(choice)
                    }}
                  >
                    <span aria-hidden="true">⋯</span>
                  </button>
                )}
              </div>
            )
          })}
        </div>
        {!selectable.length && (
          <p className="picker__none" role="status">
            {t('picker.none', { query })}
          </p>
        )}
      </div>
    </dialog>
  )
}

/** The pinned and recent models (the settings, followed in every tab) and their setters. */
export const usePickerLists = () => {
  const [lists, setLists] = useState(() => {
    const s = readSettings()
    return { pinned: s.pinnedModels ?? [], recent: s.recentModels ?? [] }
  })
  useEffect(
    () =>
      followSettings((s) =>
        setLists({ pinned: s.pinnedModels ?? [], recent: s.recentModels ?? [] }),
      ),
    [],
  )
  const pin = useCallback((choice: RoleModel) => {
    const has = (list: readonly RoleModel[]) => list.some((p) => same(p, choice))
    // Which way is settled now: the same change made twice (a start that finds it not yet in the
    // store, `storage/unwritten.ts`) leaves the list the same, where a toggle would undo it.
    const on = !has(readSettings().pinnedModels ?? [])
    const stored = updateSettings((s) => {
      const list = s.pinnedModels ?? []
      return { pinnedModels: has(list) === on ? list : togglePin(list, choice, PINNED_MAX) }
    })
    setLists((l) => ({ ...l, pinned: stored.pinnedModels ?? [] }))
  }, [])
  const used = useCallback((choice: RoleModel) => {
    const stored = updateSettings((s) => ({
      recentModels: withRecent(s.recentModels ?? [], choice, RECENT_MAX),
    }))
    setLists((l) => ({ ...l, recent: stored.recentModels ?? [] }))
  }, [])
  return { ...lists, pin, used }
}

/** Every connected provider's chat list as the picker lists it (`chatList`, the chosen kept). */
export const pickerModelsOf = (
  connected: readonly ProviderId[],
  listings: readonly ProviderListing[],
  showAll: boolean,
  keep: readonly RoleModel[],
): PickerModel[] =>
  connected.flatMap((provider) => {
    const listing = listings.find((l) => l.provider === provider)
    if (!listing) return []
    const ids = keep.flatMap((k) => (k.provider === provider ? [k.id] : []))
    return chatList(provider, listing.models, { showAll, keep: ids }).map(({ model, reason }) => ({
      provider,
      providerLabel: PROVIDERS[provider].label,
      model,
      ...(reason ? { reason } : {}),
    }))
  })
