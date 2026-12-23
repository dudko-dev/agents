import { useEffect, useId, useState, useSyncExternalStore, type FormEvent } from 'react'
import { formatDateTime, formatTokens } from '../../i18n/format.ts'
import type { MessageKey } from '../../i18n/en.ts'
import { useI18n } from '../../i18n/react.tsx'
import type { Skill } from '@dudko.dev/agent-web'
import { MEMORY_LIMITS, type Fact } from '../../memory/facts.ts'
import { EMBEDDING_LIMITS, KNOWLEDGE_LIMITS } from '../../knowledge/limits.ts'
import {
  currentProgress,
  onProgress,
  pauseSemantic,
  resumeSemantic,
  retrySemantic,
  type EmbedFailureKind,
  type SemanticState,
} from '../../knowledge/progress.ts'
import {
  canEmbed,
  embeddingEstimate,
  embeddingModels,
  pickEmbeddingModel,
} from '../../models/embeddings.ts'
import { useModels } from '../../models/store.ts'
import { PROVIDERS } from '../../providers/registry.ts'
import type { ProviderId } from '../../providers/types.ts'
import type { SemanticOff } from '../../state/settings.ts'
import { getLessonsStore, useLessons } from '../../memory/lesson-store.ts'
import { LESSON_LIMITS, lessonSources } from '../../memory/lessons.ts'
import { getFactsStore, useFacts, type FactResult } from '../../memory/store.ts'
import { deviceModelsBuilt, useDeviceModel } from '../../device-models/client.ts'
import {
  DEVICE_EMBEDDING_MODELS,
  DEVICE_MODELS,
  browserAbility,
  deviceEmbeddingModelOf,
  deviceFit,
} from '../../device-models/models.ts'
import { Dialog } from '../Dialog.tsx'
import { CapabilityPicker } from '../CapabilityPicker.tsx'
import { useDeviceModelsSource } from './device-source.tsx'
import { memoryProblem } from './memory-text.ts'
import { Switch } from './Switch.tsx'

const store = () => getFactsStore()
const lessonStore = () => getLessonsStore()

/** A problem of a change, in the catalog's words (undefined: it went through). */
const useProblem = () => {
  const { t } = useI18n()
  return (result: FactResult | undefined): string | undefined => {
    if (!result) return t('mem.err.failed')
    if (result.ok) return undefined
    const said = memoryProblem(result.problem)
    return t(said.key, said.params)
  }
}

/** One note: its text, who wrote it and when, Edit (in place) and Delete. */
const FactRow = ({ fact }: { fact: Fact }) => {
  const { t, locale } = useI18n()
  const id = useId()
  const problemOf = useProblem()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const when = formatDateTime(locale, fact.edited ?? fact.at)
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = (event.currentTarget.elements.namedItem('fact') as HTMLTextAreaElement).value
    setBusy(true)
    const result = await store()
      .update(fact.id, text)
      .catch(() => undefined)
    setBusy(false)
    const said = problemOf(result)
    setProblem(said)
    if (!said) setEditing(false)
  }
  return (
    <li className="card prow fact" data-fact={fact.id}>
      {editing ? (
        <form className="fields" onSubmit={(e) => void save(e)}>
          <label className="field__label" htmlFor={`${id}-text`}>
            {t('mem.editLabel')}
          </label>
          <textarea
            id={`${id}-text`}
            name="fact"
            className="input"
            rows={2}
            maxLength={MEMORY_LIMITS.maxChars * 2}
            defaultValue={fact.text}
            autoFocus
            aria-invalid={problem ? true : undefined}
          />
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          <div className="prow__actions">
            <button type="submit" className="btn btn--small btn--primary" disabled={busy}>
              {t('mem.save')}
            </button>
            <button
              type="button"
              className="btn btn--small"
              disabled={busy}
              onClick={() => {
                setProblem(undefined)
                setEditing(false)
              }}
            >
              {t('common.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <>
          {/* What the assistant or the person wrote: text, never markup. */}
          <p className="fact__text">{fact.text}</p>
          <p className="muted small">
            {t(fact.by === 'person' ? 'mem.byYou' : 'mem.byAssistant', { date: when })}
          </p>
          <div className="prow__actions">
            <button
              type="button"
              className="btn btn--small"
              aria-label={`${t('mem.edit')}: ${fact.text}`}
              onClick={() => setEditing(true)}
            >
              {t('mem.edit')}
            </button>
            <button
              type="button"
              className="btn btn--small btn--danger"
              aria-label={`${t('common.delete')}: ${fact.text}`}
              onClick={() => void store().remove(fact.id)}
            >
              {t('common.delete')}
            </button>
          </div>
        </>
      )}
    </li>
  )
}

/**
 * One lesson: its name, when it applies, its revision and date, where it came from; Open shows
 * its steps (as text: nothing of a lesson is drawn as markup or run), Delete forgets it.
 */
const LessonRow = ({ lesson }: { lesson: Skill }) => {
  const { t, locale } = useI18n()
  const [open, setOpen] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const revision = lesson.origin?.revision ?? 1
  const at = lesson.origin?.at ?? 0
  const when = at > 0 ? formatDateTime(locale, at) : ''
  const sources = lessonSources(lesson)
  return (
    <li className="card prow lesson" data-lesson={lesson.name}>
      <div className="prow__head">
        <span className="prow__name mono">{lesson.name}</span>
      </div>
      {/* What the assistant wrote: text, never markup. */}
      <p className="lesson__when">{lesson.description}</p>
      <p className="muted small">
        {revision > 1
          ? t('mem.lessonRevised', { revision, date: when })
          : t('mem.lessonBy', { date: when })}
      </p>
      {sources.length > 0 && (
        <p className="hint wrap">{t('mem.lessonFrom', { sources: sources.join(', ') })}</p>
      )}
      <div className="prow__actions">
        <button
          type="button"
          className="btn btn--small"
          aria-expanded={open}
          aria-label={`${open ? t('key.hide') : t('sk.view')}: ${lesson.name}`}
          onClick={() => setOpen(!open)}
        >
          {open ? t('key.hide') : t('sk.view')}
        </button>
        <button
          type="button"
          className="btn btn--small btn--danger"
          aria-label={`${t('common.delete')}: ${lesson.name}`}
          onClick={() => {
            setProblem(undefined)
            void lessonStore()
              .remove(lesson.name)
              .catch(() => setProblem(t('mem.err.failed')))
          }}
        >
          {t('common.delete')}
        </button>
      </div>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {open && <pre className="skill-view__text">{lesson.content}</pre>}
    </li>
  )
}

/**
 * "Tell the assistant something to remember": a note of the person's own, at the bottom and
 * behind a button - the memory is the assistant's to write, this is the exception. A button that
 * opens the form (not a link: nothing is navigated to), so the section reads as what the
 * assistant keeps, not as a form to fill in. Every note goes through the store's checks.
 */
const AddNote = ({ full }: { full: boolean }) => {
  const { t } = useI18n()
  const id = useId()
  const problemOf = useProblem()
  const [open, setOpen] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const input = form.elements.namedItem('fact') as HTMLInputElement
    const text = input.value
    setBusy(true)
    const result = await store()
      .add(text, 'person')
      .catch(() => undefined)
    setBusy(false)
    const said = problemOf(result)
    setProblem(said)
    // What was typed while this one was saved is the next note: cleared only if it is this one.
    if (!said && input.value === text) input.value = ''
  }

  return (
    <div className="fields memory-tell">
      <div className="prow__actions">
        <button
          type="button"
          className="btn btn--small btn--ghost"
          aria-expanded={open}
          aria-controls={`${id}-form`}
          onClick={() => {
            setProblem(undefined)
            setOpen(!open)
          }}
          data-testid="memory-tell"
        >
          {t('mem.addOpen')}
        </button>
      </div>
      {open && (
        <form id={`${id}-form`} className="fields" onSubmit={(e) => void add(e)}>
          <label className="field__label" htmlFor={`${id}-add`}>
            {t('mem.addLabel')}
          </label>
          <div className="field__row memory-add">
            <input
              id={`${id}-add`}
              name="fact"
              className="input"
              autoComplete="off"
              autoFocus
              maxLength={MEMORY_LIMITS.maxChars * 2}
              disabled={full}
              aria-invalid={problem ? true : undefined}
              onInput={() => setProblem(undefined)}
            />
            <button type="submit" className="btn btn--primary" disabled={busy || full}>
              {t('mem.add')}
            </button>
          </div>
          <p className="hint">{t('mem.addHint', { max: MEMORY_LIMITS.maxChars })}</p>
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
        </form>
      )}
    </div>
  )
}

/** Who embeds: a connected provider, or the model on this device (`device-models/`). */
export type Embeds = ProviderId | 'device'

/** Search by meaning, as Settings shows and sets it (`App`). */
export interface SemanticSettings {
  enabled: boolean
  /** On - with the provider (or the device) and the model shown, which are saved and alone embed - or off. */
  onEnabled: (on: boolean, chosen?: { provider: Embeds; model: string }) => void
  /** Off: the provider Settings suggests (undefined: none can); on: the one saved. */
  provider: Embeds | undefined
  /** Off: the provider shown - with the device, the model of it shown (one that is here). */
  onProvider: (id: Embeds, model?: string) => void
  /** Off: the person's model of that provider (undefined: the app's pick); on: the one saved. */
  model: string | undefined
  onModel: (id: string | undefined) => void
  /** On: the person switches to another provider or model - everything is embedded again. */
  onSwitch: (provider: Embeds, model: string) => void
  /** Why it turned itself off (until it is turned on again). */
  stopped?: SemanticOff
}

const STATE_TEXT: Record<SemanticState, MessageKey | undefined> = {
  off: undefined,
  starting: 'ks.semStarting',
  building: 'ks.semBuilding',
  waiting: 'ks.semWaiting',
  done: 'ks.semDone',
  paused: 'ks.semPaused',
  failed: undefined,
  full: 'ks.semFull',
}

const FAILURE_TEXT: Record<EmbedFailureKind, MessageKey> = {
  refused: 'ks.semFail.refused',
  quota: 'ks.semFail.quota',
  'no-balance': 'ks.semFail.noBalance',
  'not-offered': 'ks.semFail.notOffered',
  network: 'ks.semFail.network',
  unusable: 'ks.semFail.unusable',
  failed: 'ks.semFail.failed',
  'device-missing': 'ks.semFail.deviceMissing',
  'device-failed': 'ks.semFail.deviceFailed',
}

/**
 * "Search by meaning", under the index's switch: OFF until the person turns it on - it sends the
 * text of the indexed files and chats to a connected provider and costs money. Before the switch:
 * the suggested provider and model, what is sent where, the estimate from the index's size and
 * the model's price, that the vectors stay on this device and are not in a backup. Turning it on
 * saves the provider and the model shown: only they embed, whatever the chat uses or whatever is
 * connected later. On: the progress, Stop / Resume / Try again; another provider or model is a
 * switch the person confirms (what is sent where, what it costs - everything is sent again). Why
 * it turned itself off (the provider or the model gone), until it is turned on again. Without a
 * provider that embeds, why it cannot be turned on.
 */
const SemanticSearch = ({
  connected,
  semantic,
}: {
  connected: ProviderId[]
  semantic: SemanticSettings
}) => {
  const { t, locale } = useI18n()
  const progress = useSyncExternalStore(onProgress, currentProgress, currentProgress)
  const on = semantic.enabled
  // While on: a switch the person is choosing - nothing changes until it is confirmed.
  const [draft, setDraft] = useState<{ provider: Embeds; model?: string } | undefined>()
  useEffect(() => {
    if (!on) setDraft(undefined)
  }, [on])
  const able = connected.filter(canEmbed)
  // The model on this device is offered beside the providers where the browser can run it.
  const deviceModels = DEVICE_EMBEDDING_MODELS.filter(
    (id) => deviceFit(id, browserAbility()) !== 'unsupported',
  )
  const deviceOffered = deviceModelsBuilt() && deviceModels.length > 0
  const embeds = draft?.provider ?? semantic.provider
  const onDevice = embeds === 'device'
  // The device's model shown: the one being switched to, else the one saved (on) or shown (off) -
  // e5 unless the person chose another.
  const deviceModel = deviceEmbeddingModelOf(
    draft?.provider === 'device'
      ? draft.model
      : semantic.provider === 'device'
        ? semantic.model
        : undefined,
  )
  const deviceStatus = useDeviceModel(deviceModel)
  const deviceSource = useDeviceModelsSource('embeddings', DEVICE_EMBEDDING_MODELS)
  const deviceLabel = DEVICE_MODELS[deviceModel].label
  const provider: ProviderId | undefined = embeds === 'device' ? undefined : embeds
  const models = useModels(provider)
  const listed =
    models.record && models.record.provider === provider ? models.record.listing.models : []
  const pick = provider
    ? pickEmbeddingModel(provider, listed, draft ? draft.model : semantic.model)
    : undefined
  // The app's own pick - none when no listed model may be a default (`defaultable`): the person
  // then chooses one, and the switch waits for that choice.
  const auto = provider ? pickEmbeddingModel(provider, listed) : undefined
  const candidates = provider ? embeddingModels(provider, listed) : []
  // The provider's embedding models could not be read this time (its request failed): not "it
  // lists none" - nothing is known yet, and they are read again with its models.
  const unread =
    models.record?.provider === provider && models.record?.listing.embeddingsUnread === true
  const settled = models.loaded && !models.refreshing
  const name = provider ? PROVIDERS[provider].label : ''
  // On: what is left to send; a switch, or off: all of the index.
  const tokens = on && !draft && progress.state !== 'off' ? progress.pendingTokens : progress.tokens
  const estimate =
    provider && pick ? embeddingEstimate(provider, pick.model.id, tokens, pick.model) : undefined
  const usd = (n: number) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(n)
  // A few cents or less: "< $0.01", never "$0.00".
  const cost =
    estimate?.usd === undefined
      ? undefined
      : estimate.usd < 0.01
        ? `< ${usd(0.01)}`
        : usd(estimate.usd)
  const unable = able.length === 0 && !deviceOffered
  const deviceReady = deviceStatus.state === 'ready'
  const stateText = on ? STATE_TEXT[progress.state] : undefined
  const choose = (next: { provider: Embeds; model?: string }) => {
    if (!on) return
    const same =
      next.provider === semantic.provider && (next.model ?? semantic.model) === semantic.model
    setDraft(same ? undefined : next)
  }
  const stopped = !on ? semantic.stopped : undefined
  return (
    <div
      className="fields"
      role="group"
      aria-label={t('ks.semTitle')}
      data-testid="semantic-search"
    >
      <p className="muted small">{t('ks.semLead')}</p>
      <div className="across__row">
        <span className="across__name">{t('ks.semOn')}</span>
        <Switch
          checked={on && !unable}
          label={t('ks.semOn')}
          disabled={unable || (!on && !(onDevice ? deviceReady : provider && pick))}
          onChange={(next) =>
            next
              ? onDevice
                ? deviceReady &&
                  semantic.onEnabled(true, { provider: 'device', model: deviceModel })
                : provider && pick && semantic.onEnabled(true, { provider, model: pick.model.id })
              : semantic.onEnabled(false)
          }
        />
      </div>
      {stopped && (
        <p className="note" data-testid="semantic-stopped" data-reason={stopped.reason}>
          {stopped.reason === 'unsaved'
            ? t('ks.semOffUnsaved')
            : stopped.reason === 'device'
              ? t('ks.semOffDevice')
              : stopped.reason === 'model'
                ? t('ks.semOffModel', {
                    provider: PROVIDERS[stopped.provider].label,
                    model: stopped.model ?? '',
                  })
                : t('ks.semOffProvider', { provider: PROVIDERS[stopped.provider].label })}
        </p>
      )}
      {/* No provider that embeds: said - and the model on this device is still offered below. */}
      {able.length === 0 && (
        <p className="note" data-testid="semantic-unable">
          {t('ks.semNoProvider')}
        </p>
      )}
      {!unable && (
        // ONE picker: the providers that embed and "On this device" with every model and its
        // state - a model that is not here is downloaded first (its consent at the picker), and
        // only one that is here is shown, switched to (asked first, while on) or turned on.
        <CapabilityPicker
          testId="semantic"
          label={t('chat.provider')}
          options={(provider && !able.includes(provider) ? [provider, ...able] : able).map(
            (id) => ({ value: id, label: PROVIDERS[id].label }),
          )}
          value={embeds ?? ''}
          onProvider={(id) => {
            if (on) choose({ provider: id as ProviderId })
            else semantic.onProvider(id as ProviderId)
          }}
          providerModel={(shown) =>
            shown && shown === provider ? (
              <>
                {candidates.length > 0 && (
                  <label className="field capick__attached">
                    <span className="field__label">{t('ks.semModel')}</span>
                    <select
                      className="select"
                      data-testid="semantic-model"
                      value={pick && (on || pick.chosen) ? pick.model.id : ''}
                      onChange={(e) => {
                        const id = e.target.value || undefined
                        if (on) choose({ provider, model: id ?? auto?.model.id })
                        else semantic.onModel(id)
                      }}
                    >
                      {(!on || !pick) && (
                        <option value="">
                          {auto
                            ? t('img.auto', { model: auto.model.label })
                            : t('tiers.chooseHere')}
                        </option>
                      )}
                      {candidates.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label === m.id ? m.id : `${m.label} · ${m.id}`}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {candidates.length > 0 && !auto && !pick && (
                  <p className="note" data-testid="semantic-no-auto">
                    {t('ks.semNoAuto', { provider: name })}
                  </p>
                )}
                {settled && candidates.length === 0 && !unread && (
                  <p className="note" data-testid="semantic-no-model">
                    {t('ks.semNoModel', { provider: name })}
                  </p>
                )}
                {settled && unread && (
                  <div className="fields" data-testid="semantic-unread">
                    <p className="note">{t('ks.semUnread', { provider: name })}</p>
                    <div className="prow__actions">
                      <button type="button" className="btn" onClick={() => void models.refresh()}>
                        {t('tiers.refresh')}
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : null
          }
          {...(deviceOffered
            ? {
                device: {
                  // Only a model that is here is the one shown (off) or switched to (on).
                  model: onDevice && (deviceReady || on) ? deviceModel : undefined,
                  modelLabel: t('ks.semModel'),
                  source: deviceSource,
                  onPick: (id: string) => {
                    const m = deviceEmbeddingModelOf(id)
                    if (on) choose({ provider: 'device', model: m })
                    else semantic.onProvider('device', m)
                  },
                  modelTestId: 'semantic-device-model',
                  // Off, the provider is only shown: "On this device" with no model here yet
                  // turns on nothing (its switch waits for a model that is here).
                  onShown: () => {
                    if (!on) semantic.onProvider('device')
                  },
                },
              }
            : {})}
          note={(shown) =>
            shown !== 'device' ? null : onDevice && deviceReady ? (
              <p className="note" data-testid="semantic-sends" data-engine="device">
                {t('od.semNote', { model: deviceLabel })}
              </p>
            ) : (
              <p className="muted small" data-testid="semantic-device-first">
                {t('pick.deviceLead')}
              </p>
            )
          }
        />
      )}
      {!unable && provider && pick && !draft && (
        <p className="note" data-testid="semantic-sends">
          {t('ks.semSends', { provider: name, model: pick.model.label })}
        </p>
      )}
      {!unable && draft && provider && pick && (
        <p className="note" data-testid="semantic-switch">
          {t('ks.semSwitchAsk', { provider: name, model: pick.model.label })}
        </p>
      )}
      {!unable && draft && onDevice && (
        <p className="note" data-testid="semantic-switch">
          {t('od.semSwitchAsk', { model: deviceLabel })}
        </p>
      )}
      {!unable && estimate && tokens > 0 && (
        <p className="muted small" data-testid="semantic-estimate">
          {cost
            ? t('ks.semCost', { tokens: formatTokens(locale, estimate.tokens), cost })
            : t('ks.semCostUnknown', { tokens: formatTokens(locale, estimate.tokens) })}
        </p>
      )}
      {on && draft && (
        <div className="prow__actions">
          <button
            type="button"
            className="btn btn--primary"
            data-testid="semantic-switch-confirm"
            disabled={onDevice ? !deviceReady : !(provider && pick)}
            onClick={() => {
              if (onDevice) {
                if (!deviceReady) return
                semantic.onSwitch('device', deviceModel)
              } else {
                if (!provider || !pick) return
                semantic.onSwitch(provider, pick.model.id)
              }
              setDraft(undefined)
            }}
          >
            {onDevice ? t('od.semSwitch') : t('ks.semSwitch')}
          </button>
          <button type="button" className="btn" onClick={() => setDraft(undefined)}>
            {t('common.cancel')}
          </button>
        </div>
      )}
      {on && !unable && !draft && (
        <div data-testid="semantic-progress">
          {progress.state !== 'off' && progress.state !== 'starting' && (
            <p className="small" data-testid="semantic-count">
              {t('ks.semProgress', { embedded: progress.embedded, chunks: progress.chunks })}
            </p>
          )}
          {stateText && (
            <p className="muted small" data-testid="semantic-state" data-state={progress.state}>
              {t(stateText, { max: EMBEDDING_LIMITS.maxVectors })}
            </p>
          )}
          {progress.state === 'failed' && (
            <p className="note" data-testid="semantic-state" data-state="failed">
              {t('ks.semFailed', { reason: t(FAILURE_TEXT[progress.failure ?? 'failed']) })}
            </p>
          )}
          {progress.queryFailed && <p className="note">{t('ks.semQueryFailed')}</p>}
          {progress.sentTokens > 0 && (
            <p className="muted small" data-testid="semantic-sent">
              {t(progress.estimated ? 'ks.semSentAbout' : 'ks.semSent', {
                tokens: formatTokens(locale, progress.sentTokens),
              })}
            </p>
          )}
          <div className="prow__actions">
            {(progress.state === 'building' || progress.state === 'waiting') && (
              <button type="button" className="btn" onClick={pauseSemantic}>
                {t('ks.semStop')}
              </button>
            )}
            {progress.state === 'paused' && (
              <button type="button" className="btn" onClick={resumeSemantic}>
                {t('ks.semResume')}
              </button>
            )}
            {progress.state === 'failed' && (
              <button type="button" className="btn" onClick={retrySemantic}>
                {t('ks.semRetry')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * The memory's index: search over the person's files and chats, under the notes and lessons -
 * what is searched, that the index is on this device only and free, and the switch (on by
 * default). Off: no search tools, and the index is deleted (`knowledge/drop.ts`, by the app's
 * setter). Under it, with the index on, "Search by meaning".
 */
const LocalSearch = ({
  enabled,
  onEnabled,
  connected,
  semantic,
}: {
  enabled: boolean
  onEnabled: (on: boolean) => void
  connected: ProviderId[]
  semantic: SemanticSettings
}) => {
  const { t } = useI18n()
  return (
    <section
      className="settings__section"
      aria-labelledby="set-local-search"
      data-testid="local-search"
    >
      <h2 id="set-local-search" className="section-title">
        {t('ks.title')}
      </h2>
      <p className="muted">{t('ks.lead', { max: KNOWLEDGE_LIMITS.maxFileBytes / 1024 / 1024 })}</p>
      <p className="muted">{t('ks.scans')}</p>
      <div className="fields">
        <div className="across__row">
          <span className="across__name">{t('ks.on')}</span>
          <Switch checked={enabled} label={t('ks.on')} onChange={onEnabled} />
        </div>
        {!enabled && (
          <p className="note" data-testid="local-search-off">
            {t('ks.off')}
          </p>
        )}
      </div>
      {enabled && <SemanticSearch connected={connected} semantic={semantic} />}
    </section>
  )
}

/**
 * Settings → Memory: the assistant's own memory on this device - what it is and what goes to the
 * model, the switch (on by default: "Remember between chats", notes and lessons together), what
 * it remembers (its notes, newest first, each edited or deleted here), what it has learned (its
 * lessons, each opened or deleted), "Forget everything" (both), and - at the bottom, behind a
 * button - a note of the person's own; then its index of the files and chats. Every change goes
 * through the stores' checks and is seen in the other tabs. A lazy chunk: it brings the core's
 * credential scan and token estimate.
 */
export default function MemorySection({
  enabled,
  onEnabled,
  localSearch,
  onLocalSearch,
  connected,
  semantic,
}: {
  enabled: boolean
  onEnabled: (on: boolean) => void
  localSearch: boolean
  onLocalSearch: (on: boolean) => void
  connected: ProviderId[]
  semantic: SemanticSettings
}) {
  const { t } = useI18n()
  const memory = store()
  const notebook = lessonStore()
  const { facts, loaded } = useFacts(memory)
  const learned = useLessons(notebook)
  useEffect(() => void memory.load().catch(() => {}), [memory])
  useEffect(() => void notebook.load().catch(() => {}), [notebook])
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [forgetProblem, setForgetProblem] = useState<string | undefined>()
  const full = facts.length >= MEMORY_LIMITS.maxFacts
  const lessons = learned.lessons

  return (
    <>
      <section className="settings__section" aria-labelledby="set-memory" data-testid="memory">
        <h2 id="set-memory" className="section-title">
          {t('mem.title')}
        </h2>
        <p className="muted">{t('mem.lead')}</p>
        <div className="fields">
          <div className="across__row">
            <span className="across__name">{t('mem.on')}</span>
            <Switch checked={enabled} label={t('mem.on')} onChange={onEnabled} />
          </div>
          {!enabled && (
            <p className="note" data-testid="memory-off">
              {t('mem.off')}
            </p>
          )}
        </div>

        <h3 id="set-notes" className="subsection-title">
          {t('mem.notesTitle')}
        </h3>
        <p className="muted small">{t('mem.notesLead')}</p>
        <p className="small muted" data-testid="memory-count">
          {t('mem.count', { count: facts.length, max: MEMORY_LIMITS.maxFacts })}
        </p>
        {full && <p className="note">{t('mem.err.full')}</p>}
        {loaded && facts.length === 0 && <p className="muted">{t('mem.none')}</p>}
        <ul className="prows" role="list" aria-labelledby="set-notes" data-testid="memory-notes">
          {facts.map((fact) => (
            <FactRow key={`${fact.id}:${fact.text}`} fact={fact} />
          ))}
        </ul>

        <h3 id="set-lessons" className="subsection-title">
          {t('mem.lessonsTitle')}
        </h3>
        <p className="muted small">{t('mem.lessonsLead')}</p>
        <p className="small muted" data-testid="lessons-count">
          {t('mem.lessonsCount', { count: lessons.length, max: LESSON_LIMITS.maxLessons })}
        </p>
        {learned.loaded && lessons.length === 0 && <p className="muted">{t('mem.lessonsNone')}</p>}
        <ul
          className="prows"
          role="list"
          aria-labelledby="set-lessons"
          data-testid="memory-lessons"
        >
          {lessons.map((lesson) => (
            <LessonRow
              key={`${lesson.name}:${lesson.origin?.revision ?? 1}:${lesson.origin?.at ?? 0}`}
              lesson={lesson}
            />
          ))}
        </ul>

        <AddNote full={full} />

        {(facts.length > 0 || lessons.length > 0) && (
          <div className="prow__actions">
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => {
                setForgetProblem(undefined)
                setAsking(true)
              }}
            >
              {t('mem.forgetAll')}
            </button>
          </div>
        )}
        <p className="hint">{t('mem.data')}</p>
        {asking && (
          <Dialog
            title={t('mem.forgetAll')}
            onClose={() => setAsking(false)}
            busy={busy}
            testId="forget-dialog"
          >
            <p>{t('mem.forgetAllConfirm')}</p>
            {forgetProblem && (
              <p className="note" role="alert">
                {forgetProblem}
              </p>
            )}
            <div className="prow__actions dialog__actions">
              <button
                type="button"
                className="btn btn--danger"
                disabled={busy}
                onClick={() => {
                  setBusy(true)
                  setForgetProblem(undefined)
                  // Both are tried; the dialog stays, and says so, when either could not.
                  void Promise.allSettled([memory.clear(), notebook.clear()]).then((done) => {
                    setBusy(false)
                    if (done.every((d) => d.status === 'fulfilled')) setAsking(false)
                    else setForgetProblem(t('mem.err.forget'))
                  })
                }}
              >
                {t('mem.forgetAll')}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => setAsking(false)}
              >
                {t('common.cancel')}
              </button>
            </div>
          </Dialog>
        )}
      </section>
      <LocalSearch
        enabled={localSearch}
        onEnabled={onLocalSearch}
        connected={connected}
        semantic={semantic}
      />
    </>
  )
}
