import { useId, useState } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { formatDateTime, formatTokens, type Translate } from '../i18n/format.ts'
import { TIERS, type Tier } from '../models/families.ts'
import { modelLevelsAbove } from '../agent/thinking-levels.ts'
import {
  THINKING_LEVELS,
  canThink,
  type RoleTuning,
  type ThinkingLevel,
  type ThinkingRole,
} from '../agent/tuning.ts'
import { thinkingWordOf } from '../i18n/agent-labels.ts'
import type { ProviderListing, RolePicks } from '../models/rank.ts'
import {
  providerRoles,
  type ProviderSelect,
  type RoleFallback,
  type RoleModel,
  type RoleModels,
} from '../models/roles.ts'
import { useModels } from '../models/store.ts'
import { ChooseModelsNote, ModelsInUseCard } from './ModelsInUseNote.tsx'
import { type PickReason } from '../models/tiers.ts'
import { UNFIT_TEXT, chatList, hiddenModels, type ListedModel } from '../models/fitness.ts'
import { ModelPicker, PICKER_FROM, pickerModelsOf, usePickerLists } from './ModelPicker.tsx'
import { PROVIDERS } from '../providers/registry.ts'
import type { ModelInfo, ProviderId } from '../providers/types.ts'
import { ErrorText } from './KeyForm.tsx'
import { Switch } from './settings/Switch.tsx'

export const TIER_TEXT: Record<
  Tier,
  [
    'tiers.smart' | 'tiers.medium' | 'tiers.cheap',
    'tiers.smartHint' | 'tiers.mediumHint' | 'tiers.cheapHint',
  ]
> = {
  smart: ['tiers.smart', 'tiers.smartHint'],
  medium: ['tiers.medium', 'tiers.mediumHint'],
  cheap: ['tiers.cheap', 'tiers.cheapHint'],
}

/** Why a model got its role, in words. */
export const reasonText = (t: Translate, reason: PickReason): string => {
  switch (reason.code) {
    case 'newest':
      return t(reason.preview ? 'reason.newestPreview' : 'reason.newest', { family: reason.family })
    case 'reused':
      return t('reason.reused', { tier: t(TIER_TEXT[reason.of][0]) })
    case 'cheapest':
      return t('reason.cheapest')
    case 'priciest':
      return t('reason.priciest')
    case 'middle':
      return t('reason.middle')
    case 'nearest':
      return t('reason.nearest')
    case 'only':
      return t('reason.only')
    case 'override':
      return t('reason.override')
    case 'across':
      return t('reason.across', { reason: reasonText(t, reason.of) })
  }
}

/** A role's choice that could not be used, in words: the model (its id when the list is gone) and whose. */
export const fallbackText = (
  t: Translate,
  fallback: RoleFallback,
  listings: readonly ProviderListing[],
): string => {
  const { provider, id } = fallback.choice
  const known = listings.find((l) => l.provider === provider)?.models.find((m) => m.id === id)
  return t('tiers.fallback', { model: known?.label ?? id, provider: PROVIDERS[provider].label })
}

/** The chat's one model in words (its id when no list has it). */
const singleLabel = (single: RoleModel, listings: readonly ProviderListing[]): string =>
  listings.find((l) => l.provider === single.provider)?.models.find((m) => m.id === single.id)
    ?.label ?? single.id

const optionLabel = (m: ModelInfo) => (m.label === m.id ? m.id : `${m.label} · ${m.id}`)

/** A role's choice as the value of its `<select>`; '' is Auto. */
export const choiceValue = (choice: RoleModel | undefined): string =>
  choice ? `${choice.provider}|${choice.id}` : ''

/**
 * The value of a provider's list when the role runs on another provider's model: a placeholder
 * that cannot be chosen (and is not a choice's value), so none of this provider's is shown in use.
 */
const ELSEWHERE = '~'

/** What a provider's list shows as selected, as its value. */
export const providerValue = (provider: ProviderId, select: ProviderSelect): string =>
  select.kind === 'model'
    ? choiceValue({ provider, id: select.id })
    : select.kind === 'auto'
      ? ''
      : ELSEWHERE

const choiceOf = (value: string): RoleModel | undefined => {
  const bar = value.indexOf('|')
  if (bar <= 0) return undefined
  const provider = value.slice(0, bar) as ProviderId
  return PROVIDERS[provider] ? { provider, id: value.slice(bar + 1) } : undefined
}

/** One provider's list: how many models, from when, and "Refresh the list". */
const ListingLine = ({ provider, named }: { provider: ProviderId; named: boolean }) => {
  const { t, locale } = useI18n()
  const m = useModels(provider)
  if (!m.record) return null
  return (
    <>
      <p className="muted small listing" data-listing={provider}>
        {named ? `${PROVIDERS[provider].label}: ` : ''}
        {t('tiers.count', { count: m.eligible.length })} ·{' '}
        {t('tiers.updated', { date: formatDateTime(locale, m.record.listing.fetchedAt) })}{' '}
        <button
          type="button"
          className="linkbtn"
          onClick={() => void m.refresh()}
          disabled={m.refreshing}
        >
          {t('tiers.refresh')}
        </button>
      </p>
      {m.error && <ErrorText error={m.error} />}
    </>
  )
}

const LEVEL_TEXT = {
  off: 'tune.optOff',
  low: 'tune.optLow',
  medium: 'tune.optMedium',
  high: 'tune.optHigh',
} as const

/**
 * A role's thinking level (`settings.roleTuning`), on the Smart and the Balanced card: over its
 * model's fine setting, under the chat's chip. A level stored before that the role's model does not
 * take is kept, and says what the run uses instead; a model that cannot think takes none.
 */
const RoleThinking = ({
  role,
  nameId,
  provider,
  model,
  level,
  onPick,
}: {
  role: ThinkingRole
  /** The role's name on the card: with the control's own label, its name. */
  nameId: string
  provider: ProviderId
  model: string
  level: ThinkingLevel | undefined
  onPick: (role: ThinkingRole, level: string) => void
}) => {
  const { t, labels } = useI18n()
  const id = useId()
  const can = canThink(provider)
  const above = modelLevelsAbove(provider, model)
  const beyond = (l: ThinkingLevel) => l === 'xhigh' || l === 'max'
  const word = (l: ThinkingLevel) =>
    l === 'xhigh' || l === 'max' ? thinkingWordOf(labels)(l) : t(LEVEL_TEXT[l])
  const option = (l: ThinkingLevel) =>
    // The run's clamp (`tuneConfig`): High on a model without the level.
    can && (l === 'xhigh' || l === 'max') && !above.includes(l)
      ? `${word(l)} → ${word('high')}`
      : word(l)
  return (
    <div className="field tier__thinking">
      <label className="field__label" id={`${id}-label`} htmlFor={id}>
        {t('tune.thinking')}
      </label>
      <select
        id={id}
        className="select"
        data-testid={`thinking-${role}`}
        aria-labelledby={`${nameId} ${id}-label`}
        aria-describedby={`${id}-hint`}
        value={level ?? ''}
        disabled={!can}
        onChange={(e) => onPick(role, e.target.value)}
      >
        <option value="">{t('tune.optAuto')}</option>
        {THINKING_LEVELS.filter((l) => !beyond(l) || above.some((a) => a === l) || l === level).map(
          (l) => (
            <option key={l} value={l}>
              {option(l)}
            </option>
          ),
        )}
      </select>
      <p id={`${id}-hint`} className="hint">
        {t(can ? 'tiers.thinkingHint' : 'tiers.thinkingDevice')}
      </p>
    </div>
  )
}

/**
 * Models: the three roles, the model each runs on and on which provider, why, and a choice for
 * each from every connected provider's list (Auto, then each provider's models in a group of its
 * own). With more than one provider: "Auto across providers". A choice that cannot be used any
 * more says so, and the role runs on Auto.
 */
export const TiersScreen = ({
  provider,
  connected,
  picks,
  fallbacks,
  listings,
  choices,
  onChoice,
  across,
  onAcross,
  onContinue,
  onTune,
  single,
  onChooseModels,
  roleTuning,
  onThinking,
}: {
  /** The provider the screen was opened for (after its key was connected, or from its row). */
  provider: ProviderId
  connected: readonly ProviderId[]
  /** The roles in use (Auto - or Auto across providers - with the choices on top). */
  picks: RolePicks
  fallbacks: readonly RoleFallback[]
  listings: readonly ProviderListing[]
  choices: RoleModels
  onChoice: (tier: Tier, choice: RoleModel | undefined) => void
  across: boolean
  onAcross: (on: boolean) => void
  onContinue: () => void
  /** A model's fine settings (its window, thinking, cap, tools): absent, no link. */
  onTune?: (provider: ProviderId, model: string) => void
  /** The one model the chat is set to: the roles wait for Auto, and the screen says so. */
  single?: RoleModel
  /** One of the person's servers' choice of models in use. */
  onChooseModels: (provider: ProviderId) => void
  /** The roles' thinking levels, and a pick ('': Auto). */
  roleTuning: RoleTuning | undefined
  onThinking: (role: ThinkingRole, level: string) => void
}) => {
  const { t, locale } = useI18n()
  const base = useId()
  const several = connected.length > 1
  // The selects' groups: each connected provider's models, the one the screen is for first.
  // Only models that can run the agent (`models/fitness.ts`), the chosen ones always; "Show all
  // models" lists the others with why.
  const [showAll, setShowAll] = useState(false)
  const groups = [provider, ...connected.filter((p) => p !== provider)].flatMap((p) => {
    const listing = listings.find((l) => l.provider === p)
    const keep = TIERS.flatMap((tier) => (choices[tier]?.provider === p ? [choices[tier]!.id] : []))
    return listing ? [{ provider: p, models: chatList(p, listing.models, { showAll, keep }) }] : []
  })
  const hidden = connected.reduce((n, p) => {
    const listing = listings.find((l) => l.provider === p)
    return n + (listing ? hiddenModels(p, listing.models).length : 0)
  }, 0)
  // A long list (a gateway's thousands): "Search" beside each select opens the picker for it.
  const [picking, setPicking] = useState<Tier | undefined>()
  const lists = usePickerLists()
  const keepAll = TIERS.flatMap((tier) => (choices[tier] ? [choices[tier]!] : []))
  const total = groups.reduce((n, g) => n + g.models.length, 0)
  const options = (models: ListedModel[], p: ProviderId) =>
    models.map(({ model: m, reason }) => (
      <option key={`${p}|${m.id}`} value={choiceValue({ provider: p, id: m.id })}>
        {reason ? `${optionLabel(m)} (${t(UNFIT_TEXT[reason])})` : optionLabel(m)}
      </option>
    ))
  return (
    <section className="tiers" aria-label={t('tiers.title')}>
      <p className="lead">
        {several ? t('tiers.leadAll') : t('tiers.lead', { provider: PROVIDERS[provider].label })}
      </p>
      {single && (
        <p className="note" role="status" data-testid="tiers-single">
          {t('tiers.single', { model: singleLabel(single, listings) })}
        </p>
      )}
      <ModelsInUseCard provider={provider} onChoose={onChooseModels} />
      {connected.map((id) =>
        id === provider ? null : (
          <ChooseModelsNote key={id} provider={id} onChoose={onChooseModels} />
        ),
      )}
      {several && (
        <div className="card across" data-testid="across">
          <div className="across__row">
            <span className="across__name" id={`${base}-across`}>
              {t('chat.autoAcross')}
            </span>
            <Switch checked={across} label={t('chat.autoAcross')} onChange={onAcross} />
          </div>
          <p className="muted small">{t('tiers.acrossHint')}</p>
        </div>
      )}
      <ul className="tierlist" role="list">
        {TIERS.map((tier) => {
          const pick = picks[tier]
          const id = `${base}-${tier}`
          const fallback = fallbacks.find((f) => f.tier === tier)
          // A choice in use is selected; one that fell back to Auto is not (the note says it).
          const value = fallback ? '' : choiceValue(choices[tier])
          return (
            <li key={tier} className="card tier" data-tier={tier} data-provider={pick.provider}>
              <div className="tier__head">
                <label id={`${id}-name`} htmlFor={id} className="tier__name">
                  {t(TIER_TEXT[tier][0])}
                </label>
                <span className="tier__hint">{t(TIER_TEXT[tier][1])}</span>
                {several && (
                  <span className="badge tier__provider">{PROVIDERS[pick.provider].label}</span>
                )}
              </div>
              <p className="tier__model">{pick.model.label}</p>
              <p className="tier__reason">
                {reasonText(t, pick.reason)}
                {pick.model.contextWindow
                  ? ` · ${t('tiers.window', { tokens: formatTokens(locale, pick.model.contextWindow) })}`
                  : ''}
              </p>
              {fallback && (
                <p className="note tier__fallback" role="status">
                  {fallbackText(t, fallback, listings)}
                </p>
              )}
              <select
                id={id}
                className="select tier__pick"
                value={value}
                onChange={(e) => onChoice(tier, choiceOf(e.target.value))}
              >
                <option value="">{t('tiers.auto')}</option>
                {several
                  ? groups.map((g) => (
                      <optgroup key={g.provider} label={PROVIDERS[g.provider].label}>
                        {options(g.models, g.provider)}
                      </optgroup>
                    ))
                  : groups.map((g) => options(g.models, g.provider))}
              </select>
              {onTune && (
                <button
                  type="button"
                  className="btn btn--small btn--ghost tier__tune"
                  data-testid={`tune-${tier}`}
                  onClick={() => onTune(pick.provider, pick.model.id)}
                >
                  {t('tune.openFor', { model: pick.model.label })}
                </button>
              )}
              {total > PICKER_FROM && (
                <button
                  type="button"
                  className="btn tier__search"
                  data-testid={`search-${tier}`}
                  onClick={() => setPicking(tier)}
                >
                  {t('picker.open')}
                </button>
              )}
              {tier !== 'cheap' && (
                <RoleThinking
                  role={tier}
                  nameId={`${id}-name`}
                  provider={pick.provider}
                  model={pick.model.id}
                  level={roleTuning?.[tier]?.thinking}
                  onPick={onThinking}
                />
              )}
            </li>
          )
        })}
      </ul>
      <ShowAllModels hidden={hidden} on={showAll} onChange={setShowAll} />
      {picking && (
        <ModelPicker
          title={t(TIER_TEXT[picking][0])}
          models={pickerModelsOf(connected, listings, showAll, keepAll)}
          value={choices[picking]}
          pinned={lists.pinned}
          recent={lists.recent}
          showAll={showAll}
          hidden={hidden}
          onShowAll={setShowAll}
          onPin={lists.pin}
          onTune={onTune && ((c) => onTune(c.provider, c.id))}
          onPick={(choice) => {
            lists.used(choice)
            onChoice(picking, choice)
            setPicking(undefined)
          }}
          onClose={() => setPicking(undefined)}
        />
      )}
      {picks.distinct < 3 && <p className="note">{t('tiers.reused')}</p>}
      {groups.map((g) => (
        <ListingLine key={g.provider} provider={g.provider} named={several} />
      ))}
      <button type="button" className="btn btn--primary" onClick={onContinue}>
        {t('tiers.continue')}
      </button>
    </section>
  )
}

/**
 * A provider's models (its card's Models, with more than one provider connected): for each role
 * what THIS provider gives it - the model in use when the role runs on it, else its own pick -,
 * and a list of its own models only. A role that runs on another provider's model (a choice, or
 * Auto across providers) says which, and the list shows none of this provider's as in use.
 * Choosing one makes it the role's model; "Automatic" clears the role's choice, as on the roles
 * screen. "Auto across providers" is global: it is on the roles screen, linked from here.
 */
export const ProviderModelsScreen = ({
  provider,
  picks,
  fallbacks,
  listings,
  choices,
  onChoice,
  onRoles,
  onContinue,
  onTune,
  single,
  onChooseModels,
}: {
  provider: ProviderId
  /** The roles in use (Auto - or Auto across providers - with the choices on top). */
  picks: RolePicks
  fallbacks: readonly RoleFallback[]
  listings: readonly ProviderListing[]
  choices: RoleModels
  onChoice: (tier: Tier, choice: RoleModel | undefined) => void
  /** The roles across all providers (the screen of the In use card's Models). */
  onRoles: () => void
  onContinue: () => void
  /** A model's fine settings (its window, thinking, cap, tools): absent, no link. */
  onTune?: (provider: ProviderId, model: string) => void
  /** The one model the chat is set to: the roles wait for Auto, and the screen says so. */
  single?: RoleModel
  /** One of the person's servers' choice of models in use. */
  onChooseModels: (provider: ProviderId) => void
}) => {
  const { t, locale } = useI18n()
  const base = useId()
  const label = PROVIDERS[provider].label
  // Its own three (what Auto picks from it, as its card in Settings shows them).
  const own = useModels(provider).picks
  const [showAll, setShowAll] = useState(false)
  const listing = listings.find((l) => l.provider === provider)
  const keep = TIERS.flatMap((tier) =>
    choices[tier]?.provider === provider ? [choices[tier]!.id] : [],
  )
  const offered = listing ? chatList(provider, listing.models, { showAll, keep }) : []
  const hidden = listing ? hiddenModels(provider, listing.models).length : 0
  const [picking, setPicking] = useState<Tier | undefined>()
  const lists = usePickerLists()
  const rows = providerRoles({ provider, picks, choices, own })
  return (
    <section className="tiers" aria-label={t('tiers.providerTitle', { provider: label })}>
      <p className="lead">{t('tiers.providerLead', { provider: label })}</p>
      {single && (
        <p className="note" role="status" data-testid="tiers-single">
          {t('tiers.single', { model: singleLabel(single, listings) })}
        </p>
      )}
      <ModelsInUseCard provider={provider} onChoose={onChooseModels} />
      <div className="tiers__roles">
        <button type="button" className="btn" onClick={onRoles}>
          {t('tiers.allRoles')}
        </button>
      </div>
      <ul className="tierlist" role="list">
        {rows.map(({ tier, model, elsewhere, select }) => {
          const id = `${base}-${tier}`
          const fallback = fallbacks.find((f) => f.tier === tier)
          return (
            <li key={tier} className="card tier" data-tier={tier} data-provider={provider}>
              <div className="tier__head">
                <label htmlFor={id} className="tier__name">
                  {t(TIER_TEXT[tier][0])}
                </label>
                <span className="tier__hint">{t(TIER_TEXT[tier][1])}</span>
                {!elsewhere && !single && (
                  <span className="badge badge--accent tier__here">{t('tiers.inUseHere')}</span>
                )}
              </div>
              {model && onTune && !elsewhere && (
                <button
                  type="button"
                  className="btn btn--small btn--ghost tier__tune"
                  data-testid={`tune-${tier}`}
                  onClick={() => onTune(provider, model.model.id)}
                >
                  {t('tune.openFor', { model: model.model.label })}
                </button>
              )}
              {model && (
                <>
                  <p className="tier__model">{model.model.label}</p>
                  <p className="tier__reason">
                    {reasonText(t, model.reason)}
                    {model.model.contextWindow
                      ? ` · ${t('tiers.window', { tokens: formatTokens(locale, model.model.contextWindow) })}`
                      : ''}
                  </p>
                </>
              )}
              {fallback && (
                <p className="note tier__fallback" role="status">
                  {fallbackText(t, fallback, listings)}
                </p>
              )}
              {elsewhere && (
                <p className="note tier__elsewhere" data-elsewhere={elsewhere.provider}>
                  <span className="tier__elsewhere-model">
                    {t('tiers.inUseElsewhere', {
                      model: elsewhere.model.label,
                      provider: PROVIDERS[elsewhere.provider].label,
                    })}
                  </span>{' '}
                  <span className="tier__elsewhere-why">{reasonText(t, elsewhere.reason)}</span>
                </p>
              )}
              <select
                id={id}
                className="select tier__pick"
                value={providerValue(provider, select)}
                onChange={(e) => onChoice(tier, choiceOf(e.target.value))}
              >
                {select.kind === 'elsewhere' && (
                  <option value={ELSEWHERE} disabled>
                    {t('tiers.chooseHere')}
                  </option>
                )}
                <option value="">{t('tiers.auto')}</option>
                {offered.map(({ model: m, reason }) => (
                  <option key={m.id} value={choiceValue({ provider, id: m.id })}>
                    {reason ? `${optionLabel(m)} (${t(UNFIT_TEXT[reason])})` : optionLabel(m)}
                  </option>
                ))}
              </select>
              {offered.length > PICKER_FROM && (
                <button
                  type="button"
                  className="btn tier__search"
                  data-testid={`search-${tier}`}
                  onClick={() => setPicking(tier)}
                >
                  {t('picker.open')}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <ShowAllModels hidden={hidden} on={showAll} onChange={setShowAll} />
      {picking && (
        <ModelPicker
          title={t(TIER_TEXT[picking][0])}
          models={pickerModelsOf(
            [provider],
            listings,
            showAll,
            keep.map((id) => ({ provider, id })),
          )}
          value={choices[picking]}
          pinned={lists.pinned}
          recent={lists.recent}
          showAll={showAll}
          hidden={hidden}
          onShowAll={setShowAll}
          onPin={lists.pin}
          onTune={onTune && ((c) => onTune(c.provider, c.id))}
          onPick={(choice) => {
            lists.used(choice)
            onChoice(picking, choice)
            setPicking(undefined)
          }}
          onClose={() => setPicking(undefined)}
        />
      )}
      {own && own.distinct < 3 && <p className="note">{t('tiers.reused')}</p>}
      <ListingLine provider={provider} named={false} />
      <button type="button" className="btn btn--primary" onClick={onContinue}>
        {t('tiers.continue')}
      </button>
    </section>
  )
}

/**
 * "Show all models": the chat lists show only the models that can run the agent; this lists the
 * others too, each with why (`models/fitness.ts`). Shown only when some are hidden.
 */
const ShowAllModels = ({
  hidden,
  on,
  onChange,
}: {
  hidden: number
  on: boolean
  onChange: (on: boolean) => void
}) => {
  const { t } = useI18n()
  if (hidden === 0) return null
  return (
    <div className="card across" data-testid="show-all-models">
      <div className="across__row">
        <span className="across__name">{t('models.showAll')}</span>
        <Switch checked={on} label={t('models.showAll')} onChange={onChange} />
      </div>
      <p className="muted small">{t('models.hiddenNote', { count: hidden })}</p>
    </div>
  )
}
