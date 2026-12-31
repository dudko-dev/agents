import { DecisionRole, type DecisionRoleProps } from './DecisionRole.tsx'
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import {
  Suspense,
  lazy,
  useRef,
  useState,
  type CSSProperties,
  type ComponentProps,
  type RefObject,
} from 'react'
import type { MessageKey } from '../i18n/en.ts'
import { useI18n } from '../i18n/react.tsx'
import { useLabels } from '@dudko.dev/agent-web-react'
import { TIERS } from '../models/families.ts'
import { canMakeImages, imagesTakeReferences, pickImageModel } from '../models/image.ts'
import { canSearch, pickSearchModel, searchModels } from '../models/search.ts'
import { TAB_LABEL, visibleTabs, type SettingsTab } from './settings/tabs.ts'
import { APPEARANCE_LABEL, PICTURE_LABEL, SEARCH_COST } from './settings/labels.ts'
import { IMAGE_ASK_NOTE, IMAGE_LEAD, mediaMakerOf } from './settings/media-wording.ts'
import type { RolePicks } from '../models/rank.ts'
import type { RoleFallback, RoleModel } from '../models/roles.ts'
import { useListings, useModels } from '../models/store.ts'
import { asProviderError, type ProviderError } from '../providers/errors.ts'
import { PROVIDERS, newServerProvider, providerRows } from '../providers/registry.ts'
import { isOwnEndpoint, isServerProvider, type ProviderId } from '../providers/types.ts'
import { deviceModelsBuilt } from '../device-models/client.ts'
import { DEVICE_MODELS, type DeviceModelId } from '../device-models/models.ts'
import type { useInstall } from '../pwa/use-install.ts'
import {
  APPEARANCES,
  APPROVAL_MODES,
  PICTURE_CHOICES,
  type AppSettings,
  type Appearance,
  type PictureChoice,
} from '../state/settings.ts'
import { appearanceChip } from './appearance.ts'
import type { VoiceSettings } from '../state/use-voice.ts'
import type { TalkSettings } from './settings/ConversationBlock.tsx'
import { Dialog } from './Dialog.tsx'
import { InstallSection } from './Install.tsx'
import { ErrorText } from './KeyForm.tsx'
import { ChooseModelsNote, useChoice } from './ModelsInUseNote.tsx'
import { LanguageSelect } from './LanguageSelect.tsx'
import { LegalLinks } from './Onboarding.tsx'
import { host } from '#app-host'
import { Switch } from './settings/Switch.tsx'
import { askToEnd, endWork, isWorking } from '../state/work.ts'
import { ReadingSitesCard } from './settings/ReadingSitesCard.tsx'
import type { ToolFeatures } from '../agent/features.ts'
import type { SelfCardProps } from './settings/SelfSettingsCard.tsx'
import { TIER_TEXT, fallbackText } from './TiersScreen.tsx'
import type { SemanticSettings } from './settings/MemorySection.tsx'

/** Skills and MCP servers bring the core's parser and the MCP connector: chunks of their own. */
const SkillsSection = lazy(() => import('./settings/SkillsSection.tsx'))
const McpSection = lazy(() => import('./settings/McpSection.tsx'))
/** Backup and restore bring zod, the ZIP reader and the stores' readers: a chunk of their own. */
const BackupSection = lazy(() => import('./settings/BackupSection.tsx'))
/** Voice reads the browser's voices through the React package (in the chat's chunk): lazy too. */
const VoiceSection = lazy(() => import('./settings/VoiceSection.tsx'))
/** Memory brings the core's credential scan and token estimate: a chunk of its own. */
const MemorySection = lazy(() => import('./settings/MemorySection.tsx'))
/** Images' picker brings the React package's model list (in the chat's chunk): lazy too. */
const ImagesPicker = lazy(() => import('./settings/ImagesOnDevice.tsx'))
/** The agent's fine settings (Models → Advanced, collapsed): a chunk of its own. */
const AgentAdvanced = lazy(() => import('./settings/AgentAdvanced.tsx'))

export { SETTINGS_TABS, visibleTabs, type SettingsTab } from './settings/tabs.ts'

/**
 * The roles in use: the model each runs on and on which provider, a choice that fell back to
 * Auto, the one model chosen in the chat's menu, "Auto across providers" (with several), and the
 * way to change them.
 */
const RolesRow = ({
  roles,
  single,
  connected,
  across,
  onAcross,
  onModels,
}: {
  roles: { picks: RolePicks | undefined; fallbacks: RoleFallback[] }
  single: RoleModel | undefined
  connected: ProviderId[]
  across: boolean
  onAcross: (on: boolean) => void
  onModels: () => void
}) => {
  const { t } = useI18n()
  const { listings } = useListings(connected)
  const several = connected.length > 1
  const { picks } = roles
  const one = single
    ? listings.find((l) => l.provider === single.provider)?.models.find((m) => m.id === single.id)
    : undefined
  return (
    <li className="card prow" data-roles>
      <div className="prow__head">
        <span className="prow__name">{t('tiers.inUse')}</span>
      </div>
      {picks && (
        <dl className="picks">
          {TIERS.map((tier) => (
            <div key={tier} data-tier={tier}>
              <dt className="muted small">{t(TIER_TEXT[tier][0])}</dt>
              <dd>
                <span className="picks__model">{picks[tier].model.label}</span>
                {several && (
                  <span className="badge tier__provider">
                    {PROVIDERS[picks[tier].provider].label}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {roles.fallbacks.map((f) => (
        <p key={f.tier} className="note" data-fallback={f.tier}>
          {t(TIER_TEXT[f.tier][0])}: {fallbackText(t, f, listings)}
        </p>
      ))}
      {single && one && <p className="note">{t('tiers.single', { model: one.label })}</p>}
      {several && (
        <div className="across__row">
          <span className="across__name">{t('chat.autoAcross')}</span>
          <Switch checked={across} label={t('chat.autoAcross')} onChange={onAcross} />
        </div>
      )}
      <div className="prow__actions">
        <button type="button" className="btn btn--small" onClick={onModels}>
          {t('set.models')}
        </button>
      </div>
    </li>
  )
}

/** A connected provider's own three models (what Auto picks from it), and the way to its models. */
const ModelsRow = ({
  id,
  onModels,
  onChoose,
}: {
  id: ProviderId
  onModels: () => void
  onChoose: (id: ProviderId) => void
}) => {
  const { t } = useI18n()
  const { picks } = useModels(id)
  return (
    <li className="card prow" data-models={id}>
      <div className="prow__head">
        <span className="prow__name">{PROVIDERS[id].label}</span>
      </div>
      {picks && (
        <dl className="picks">
          {TIERS.map((tier) => (
            <div key={tier}>
              <dt className="muted small">{t(TIER_TEXT[tier][0])}</dt>
              <dd>{picks[tier].model.label}</dd>
            </div>
          ))}
        </dl>
      )}
      <ChooseModelsNote provider={id} onChoose={onChoose} />
      <div className="prow__actions">
        <button type="button" className="btn btn--small" onClick={onModels}>
          {t('set.models')}
        </button>
      </div>
    </li>
  )
}

/** One provider's row: connected or not, whether it answers in the chat, and what can be done. */
const ProviderRow = ({
  id,
  connected,
  operator,
  alone,
  onUse,
  onConnect,
  onModels,
  onChoose,
  onRecheck,
  onRemove,
}: {
  id: ProviderId
  connected: boolean
  /** Its models answer in the chat (with another provider's too, unless `alone`). */
  operator: boolean
  alone: boolean
  onUse: () => void
  onConnect: () => void
  onModels: () => void
  /** A server's models, chosen (the button of its note). */
  onChoose: (id: ProviderId) => void
  /** Read the provider's models again with its stored key: the picks everywhere follow. */
  onRecheck: () => Promise<void>
  onRemove: () => Promise<void>
}) => {
  const { t } = useI18n()
  const [state, setState] = useState<'idle' | 'checking' | 'ok'>('idle')
  const [error, setError] = useState<ProviderError | undefined>()
  // The answers are being stopped and the key removed: nothing else is done with the row meanwhile.
  const [removing, setRemoving] = useState(false)
  const onDevice = PROVIDERS[id].onDevice === true
  const server = isServerProvider(id)
  // A server (or the gateway) that cannot answer until its models are chosen is not offered for
  // the chat.
  const waiting = useChoice(connected && isOwnEndpoint(id) ? id : undefined)?.problem
  const recheck = async () => {
    setState('checking')
    setError(undefined)
    try {
      await onRecheck()
      setState('ok')
    } catch (err) {
      setError(asProviderError(err))
      setState('idle')
    }
  }
  return (
    <li className="card prow" data-provider={id}>
      <div className="prow__head">
        <span className="prow__name">{PROVIDERS[id].label}</span>
        {connected ? (
          <span className={operator ? 'badge badge--accent' : 'badge'}>
            {operator ? t('set.operator') : t('set.connected')}
          </span>
        ) : null}
      </div>
      <p className="muted small">{t(server ? 'srv.rowBlurb' : PROVIDERS[id].blurb)}</p>
      {connected && <ChooseModelsNote provider={id} onChoose={onChoose} />}
      {connected ? (
        <div className="prow__actions">
          {!alone && !waiting && (
            <button type="button" className="btn btn--small" onClick={onUse}>
              {t('set.useForChat')}
            </button>
          )}
          <button type="button" className="btn btn--small" onClick={onModels}>
            {t('set.models')}
          </button>
          {server && (
            // One of the person's servers: its form again - the address, the name, the rest.
            <button
              type="button"
              className="btn btn--small"
              data-testid="server-edit"
              onClick={onConnect}
            >
              {t('srv.edit')}
            </button>
          )}
          {onDevice ? (
            // The models on the device: download another, delete one.
            <button
              type="button"
              className="btn btn--small"
              onClick={onConnect}
              disabled={removing}
            >
              {t('device.title')}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--small"
              onClick={() => void recheck()}
              disabled={state === 'checking' || removing}
            >
              {state === 'checking' ? t('key.checking') : t('set.recheck')}
            </button>
          )}
          {!onDevice && !server && (
            // The key's form again: the stored key stays until the new one is checked.
            <button
              type="button"
              className="btn btn--small"
              onClick={onConnect}
              disabled={removing}
            >
              {t('set.replaceKey')}
            </button>
          )}
          <button
            type="button"
            className="btn btn--small btn--danger"
            onClick={() => {
              const question = onDevice
                ? t('device.removeConfirm')
                : server
                  ? t('srv.removeConfirm', { server: PROVIDERS[id].label })
                  : t('set.removeConfirm', { provider: PROVIDERS[id].label })
              // The answers being written may be on this key: they stop first, and are saved.
              if (!askToEnd(question, t('chats.stops'))) return
              setRemoving(true)
              void endWork(onRemove).finally(() => setRemoving(false))
            }}
            disabled={removing}
            aria-busy={removing}
          >
            {t(onDevice ? 'device.remove' : server ? 'common.delete' : 'set.remove')}
          </button>
        </div>
      ) : (
        <div className="prow__actions">
          <button type="button" className="btn btn--small" onClick={onConnect}>
            {t('set.connect')}
          </button>
        </div>
      )}
      {state === 'ok' && (
        <p className="ok" role="status">
          {t('set.keyOk')}
        </p>
      )}
      {error && <ErrorText error={error} />}
    </li>
  )
}

/**
 * "Your server (OpenAI-compatible)": the row that adds one more of the person's servers - each
 * one added is a row of its own above it.
 */
const AddServerRow = ({ onAdd }: { onAdd: () => void }) => {
  const { t } = useI18n()
  return (
    <li className="card prow" data-provider="add-server">
      <div className="prow__head">
        <span className="prow__name">{PROVIDERS.local.label}</span>
      </div>
      <p className="muted small">{t('prov.local')}</p>
      <div className="prow__actions">
        <button type="button" className="btn btn--small" data-testid="add-server" onClick={onAdd}>
          {t('srv.add')}
        </button>
      </div>
    </li>
  )
}

/**
 * Images: which connected provider makes them (or none), and with which of its image models -
 * the app's pick from the listing, or the person's. A provider whose SDK has no image model is
 * not offered, and the section says which can.
 */
/** The model of pictures on this device, as Settings → Images offers it. */
export interface ImageDeviceSettings {
  /** The person chose the device (`settings.imageEngine`). */
  chosen: boolean
  /** Which model of pictures on this device is chosen (`settings.deviceImageModel`). */
  model: DeviceModelId
  /** A model of pictures on this device becomes the maker - only one that is here (the picker). */
  onPick: (id: DeviceModelId) => void
  /** Its model when it can run now (downloaded, a WebGPU adapter). */
  ready: DeviceModelId | undefined
  /** It makes the pictures now (`resolveImageSource`). */
  inUse: boolean
}

const ImagesSection = ({
  connected,
  provider,
  onProvider,
  device,
  pictures,
  onPictures,
}: {
  connected: ProviderId[]
  /** The provider in use (resolved: the person's choice, or the first that can), or none. */
  provider: ProviderId | undefined
  onProvider: (id: ProviderId | undefined) => void
  device: ImageDeviceSettings
  /** When the person asks for a picture: ask, always generate, always draw. */
  pictures: PictureChoice
  onPictures: (choice: PictureChoice) => void
}) => {
  const { t } = useI18n()
  // The local server makes pictures only with an image model in its listing (`onlyListed`).
  const { listings } = useListings(connected)
  const able = connected.filter((id) => canMakeImages(id, listings))
  const models = useModels(provider)
  const pick = models.imagePick
  // What the app would pick by itself (the "Automatic" choice names it).
  const auto =
    provider && models.record ? pickImageModel(provider, models.record.listing.models) : undefined
  // "On this device" is a provider of the picker wherever this build runs models on the device.
  const deviceOffered = deviceModelsBuilt()
  const value = device.inUse || device.chosen ? 'device' : (provider ?? '')
  // Who makes the pictures decides what the words say about money: a provider's key, the
  // person's own server, or this device (free).
  const maker = mediaMakerOf(value)
  const lead = t(IMAGE_LEAD[maker ?? 'off'], {
    server: provider ? PROVIDERS[provider].label : '',
    model: DEVICE_MODELS[device.ready ?? device.model].label,
  })
  // The provider's own image model, attached under it (only for the provider in use).
  const providerModel = (shown: string) =>
    shown && shown === provider ? (
      <>
        {pick && auto && (
          <label className="field capick__attached">
            <span className="field__label">{t('img.model')}</span>
            <select
              className="select"
              data-testid="image-model"
              value={pick.chosen ? pick.model.id : ''}
              onChange={(e) => void models.setImageModel(e.target.value || undefined)}
            >
              <option value="">{t('img.auto', { model: auto.model.label })}</option>
              {models.images.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label === m.id ? m.id : `${m.label} · ${m.id}`}
                </option>
              ))}
            </select>
          </label>
        )}
        {models.loaded && !models.refreshing && !pick && (
          <p className="note">{t('img.noModel', { provider: PROVIDERS[provider].label })}</p>
        )}
        {/* What leaves with a picture of the person: their own picture, to this provider. */}
        {pick && (
          <p className="muted small" data-testid="image-references">
            {imagesTakeReferences(provider, pick.model)
              ? t('img.references', { provider: PROVIDERS[provider].label })
              : t('img.noReferences')}
          </p>
        )}
      </>
    ) : null
  const choices = ((provider && pick && value !== 'device') || device.inUse) && (
    // Only with an image model: without one the assistant always draws.
    <fieldset className="field choice" data-testid="image-pictures">
      <legend>{t('img.pictures')}</legend>
      <div className="choice__options">
        {PICTURE_CHOICES.map((choice) => (
          <label key={choice} className="choice__option">
            <input
              type="radio"
              name="image-pictures"
              value={choice}
              checked={pictures === choice}
              onChange={() => onPictures(choice)}
            />
            <span>{t(PICTURE_LABEL[choice])}</span>
          </label>
        ))}
      </div>
      <p className="muted small" data-testid="image-ask-note">
        {t(IMAGE_ASK_NOTE[maker ?? 'provider'])}
      </p>
    </fieldset>
  )
  return (
    <section className="settings__section" aria-labelledby="set-images">
      <h2 id="set-images" className="section-title">
        {t('img.title')}
      </h2>
      <p className="muted" data-testid="image-lead" data-maker={maker ?? 'off'}>
        {lead}
      </p>
      {able.length === 0 && !deviceOffered && <p className="note">{t('img.none')}</p>}
      {(able.length > 0 || deviceOffered) && (
        // ONE picker: off, the providers that make pictures, and "On this device" with its models
        // and their state (lazy: the React package's model list is in the chat's chunk).
        <Suspense fallback={null}>
          <ImagesPicker
            options={[
              { value: '', label: t('img.off') },
              ...able.map((id) => ({ value: id, label: PROVIDERS[id].label })),
            ]}
            value={value}
            onProvider={(v) => onProvider((v || undefined) as ProviderId | undefined)}
            providerModel={providerModel}
            chosen={device.chosen}
            inUse={device.inUse}
            model={device.model}
            onPick={device.onPick}
            device={deviceOffered}
          >
            {choices}
          </ImagesPicker>
        </Suspense>
      )}
    </section>
  )
}

/**
 * Web search: "Search the web" (OFF until the person turns it on), which connected provider
 * searches and with which of its models (the app's pick from the listing - the cheapest that
 * searches - or the person's), and in plain words what a search sends, to whom, and what it may
 * cost. Only providers that can search are offered.
 */
const SearchSection = ({
  connected,
  enabled,
  onEnabled,
  provider,
  onProvider,
  model,
  onModel,
}: {
  connected: ProviderId[]
  enabled: boolean
  onEnabled: (on: boolean) => void
  /** The provider that searches - or would, once it is on. */
  provider: ProviderId | undefined
  onProvider: (id: ProviderId) => void
  /** The person's search model of that provider (undefined: the app's pick). */
  model: string | undefined
  onModel: (id: string | undefined) => void
}) => {
  const { t } = useI18n()
  const able = connected.filter(canSearch)
  const models = useModels(provider)
  const listed = models.record?.listing.models ?? []
  const pick = provider ? pickSearchModel(provider, listed, model) : undefined
  const auto = provider ? pickSearchModel(provider, listed) : undefined
  const candidates = provider ? searchModels(provider, listed) : []
  const name = provider ? PROVIDERS[provider].label : ''
  const cost = provider ? SEARCH_COST[provider] : undefined
  return (
    <section className="settings__section" aria-labelledby="set-search" data-testid="search">
      <h2 id="set-search" className="section-title">
        {t('search.title')}
      </h2>
      <p className="muted">{t('search.lead')}</p>
      <div className="fields">
        <div className="across__row">
          <span className="across__name">{t('search.on')}</span>
          <Switch checked={enabled} label={t('search.on')} onChange={onEnabled} />
        </div>
        {enabled && able.length > 1 && (
          <label className="field">
            <span className="field__label">{t('chat.provider')}</span>
            <select
              className="select"
              data-testid="search-provider"
              value={provider ?? ''}
              onChange={(e) => onProvider(e.target.value as ProviderId)}
            >
              {able.map((id) => (
                <option key={id} value={id}>
                  {PROVIDERS[id].label}
                </option>
              ))}
            </select>
          </label>
        )}
        {enabled && provider && pick && auto && (
          <label className="field">
            <span className="field__label">{t('search.model')}</span>
            <select
              className="select"
              data-testid="search-model"
              value={pick.chosen ? pick.model.id : ''}
              onChange={(e) => onModel(e.target.value || undefined)}
            >
              <option value="">{t('img.auto', { model: auto.model.label })}</option>
              {candidates.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label === m.id ? m.id : `${m.label} · ${m.id}`}
                </option>
              ))}
            </select>
          </label>
        )}
        {enabled && provider && models.loaded && !models.refreshing && !pick && (
          <p className="note">{t('search.noModel', { provider: name })}</p>
        )}
        {provider && (
          <p className="note" data-testid="search-sends">
            {t('search.sends', { provider: name })}
          </p>
        )}
        {cost && (
          <p className="muted small" data-testid="search-cost">
            {t(cost)} {t('search.tokens')}
          </p>
        )}
      </div>
    </section>
  )
}

/**
 * "Delete everything on this device", after a confirmation that offers a backup first (a new
 * copy of the app, or this one after the deletion, can be given everything back from it).
 */
const DeleteEverything = ({
  onDelete,
  onBackUpFirst,
}: {
  onDelete: (held: () => void) => Promise<void>
  onBackUpFirst: () => void
}) => {
  const { t } = useI18n()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  // Not all of it could be deleted in time (`state/wipe.ts`): said, the dialog staying.
  const [held, setHeld] = useState(false)
  const remove = () => {
    setBusy(true)
    setHeld(false)
    void onDelete(() => setHeld(true)).finally(() => setBusy(false))
  }
  return (
    <>
      <button type="button" className="btn btn--danger" onClick={() => setAsking(true)}>
        {t('set.deleteAll')}
      </button>
      {asking && (
        <Dialog
          title={t('set.deleteAll')}
          onClose={() => setAsking(false)}
          busy={busy}
          testId="delete-dialog"
        >
          {held ? (
            <p role="alert">{t('set.deleteHeld')}</p>
          ) : (
            <p>
              {t('set.deleteAllConfirm')}
              {isWorking() ? ` ${t('chats.stops')}` : ''}
            </p>
          )}
          <div className="prow__actions dialog__actions">
            {held ? (
              <button type="button" className="btn btn--primary" onClick={remove}>
                {t('ks.semRetry')}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={busy}
                  onClick={() => {
                    setAsking(false)
                    onBackUpFirst()
                  }}
                >
                  {t('bk.backUpFirst')}
                </button>
                <button type="button" className="btn btn--danger" disabled={busy} onClick={remove}>
                  {t('set.deleteAllGo')}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => setAsking(false)}
                >
                  {t('common.cancel')}
                </button>
              </>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}

const TOOL_ROWS: readonly {
  feature: keyof ToolFeatures
  testId: string
  name: MessageKey
  lead: MessageKey
}[] = [
  { feature: 'runJs', testId: 'runjs-setting', name: 'set.runJs', lead: 'set.runJsLead' },
  { feature: 'runSql', testId: 'runsql-setting', name: 'set.runSql', lead: 'set.runSqlLead' },
  {
    feature: 'workspace',
    testId: 'workspace-setting',
    name: 'set.workspace',
    lead: 'set.workspaceLead',
  },
]

/**
 * Settings → Tools: what the assistant can do by itself. Reading sites
 * (`settings/ReadingSitesCard.tsx`), the tools that run here, each a switch (off, the assistant
 * does not get the tool at all, `agent/features.ts`; the files are never deleted by it), the
 * questions to the person, and when to ask before an action - the one setting the chat's switch
 * changes too.
 */
const ToolsSection = ({
  features,
  onFeatures,
  egress,
  egressAllow,
  egressFromChat,
  siteKeys,
  sitesBefore,
  onEgress,
  askUser,
  onAskUser,
  approvalMode,
  onApprovalMode,
  selfSettings,
  onSelfSettings,
}: {
  features: ToolFeatures
  onFeatures: (patch: Partial<ToolFeatures>) => void
  egress: boolean
  egressAllow: string
  egressFromChat?: string[] | undefined
  siteKeys?: AppSettings['siteKeys']
  sitesBefore: RefObject<string>
  onEgress: (patch: { egress?: boolean; egressAllow?: string }) => void
  askUser: boolean
  onAskUser: (on: boolean) => void
  approvalMode: ToolApprovalMode
  onApprovalMode: (mode: ToolApprovalMode) => void
  /** The assistant changing settings: switched on the MCP servers tab, where this line leads. */
  selfSettings: boolean
  onSelfSettings: () => void
}) => {
  const { t, labels } = useI18n()
  // The chat's words: the consent modes, and the card this section's last line leads to.
  const words = useLabels(labels)
  return (
    <section className="settings__section" aria-labelledby="set-tools" data-testid="tools-setting">
      <h2 id="set-tools" className="section-title">
        {t('set.tools')}
      </h2>
      <p className="muted">{t('set.toolsLead')}</p>
      <ReadingSitesCard
        on={egress}
        hosts={egressAllow}
        fromChat={egressFromChat}
        keys={siteKeys}
        before={sitesBefore}
        onChange={onEgress}
      />
      {TOOL_ROWS.map((row) => (
        <section key={row.feature} className="card tier" data-testid={row.testId}>
          <div className="across__row">
            <h3 className="across__name tier__name">{t(row.name)}</h3>
            <Switch
              checked={features[row.feature]}
              label={t(row.name)}
              onChange={(on) => onFeatures({ [row.feature]: on })}
            />
          </div>
          <p className="tier__reason">{t(row.lead)}</p>
        </section>
      ))}
      <section className="card tier" data-testid="askuser-setting">
        <div className="across__row">
          <h3 className="across__name tier__name">{t('set.ask')}</h3>
          <Switch checked={askUser} label={t('set.ask')} onChange={onAskUser} />
        </div>
        <p className="tier__reason">{t('set.askLead')}</p>
      </section>
      <section className="card tier" data-testid="approvals-setting">
        <h3 className="across__name tier__name">{t('set.approvals')}</h3>
        <p className="tier__reason">{t('set.approvalsLead')}</p>
        <div className="choice__options" role="radiogroup" aria-label={t('set.approvals')}>
          {APPROVAL_MODES.map((mode) => (
            <label key={mode} className="choice__option">
              <input
                type="radio"
                name="approval-mode"
                value={mode}
                checked={approvalMode === mode}
                onChange={() => onApprovalMode(mode)}
              />
              <span>{words.modes[mode].label}</span>
            </label>
          ))}
        </div>
        <p className="muted small" data-testid="approvals-hint">
          {words.modes[approvalMode].hint}
        </p>
      </section>
      <section className="card tier" data-testid="self-settings-line">
        <div className="across__row">
          <h3 className="across__name tier__name">{words.hostSettingsSwitch}</h3>
          <span className="muted" data-testid="self-settings-state">
            {selfSettings ? words.valueOn : words.valueOff}
          </span>
        </div>
        <p className="tier__reason">{t('self.toolsWhere')}</p>
        <div className="prow__actions">
          <button type="button" className="btn btn--small" onClick={onSelfSettings}>
            {t('mcp.title')}
          </button>
        </div>
      </section>
    </section>
  )
}

/**
 * How the app looks: a radio card per look, each with a small picture of it (its page, the
 * service bar, an answer, the accent) in the look's own colours.
 */
const AppearanceSection = ({
  value,
  onChange,
}: {
  value: Appearance
  onChange: (appearance: Appearance) => void
}) => {
  const { t } = useI18n()
  return (
    <section className="settings__section" aria-labelledby="set-appearance">
      <fieldset className="choice looks" data-testid="appearance">
        <legend id="set-appearance" className="section-title">
          {t('set.appearance')}
        </legend>
        <div className="looks__options">
          {APPEARANCES.map((look) => {
            const chip = appearanceChip(look)
            return (
              <label key={look} className="look" data-look={look}>
                <input
                  type="radio"
                  name="appearance"
                  value={look}
                  checked={value === look}
                  onChange={() => onChange(look)}
                />
                <span
                  className={`look__chip look__chip--${look}`}
                  aria-hidden="true"
                  style={
                    {
                      '--look-bg': chip.bg,
                      '--look-bar': chip.bar,
                      '--look-text': chip.text,
                      '--look-accent': chip.accent,
                      '--look-bubble': chip.bubble,
                    } as CSSProperties
                  }
                >
                  <i className="look__bar" />
                  <i className="look__bubble" />
                  <i className="look__line" />
                  <i className="look__dot" />
                </span>
                <span className="look__name">{t(APPEARANCE_LABEL[look])}</span>
              </label>
            )
          })}
        </div>
        <p className="muted small">{t('set.appearanceNote')}</p>
      </fieldset>
    </section>
  )
}

export const SettingsScreen = ({
  tab: asked,
  onTab,
  connected,
  answering,
  imageProvider,
  onImageProvider,
  imageDevice,
  pictures,
  onPictures,
  appearance,
  onAppearance,
  search,
  voice,
  talk,
  skillsOff,
  onSkillsOff,
  approvalMode,
  memory,
  onMemory,
  subagents,
  onSubagents,
  features,
  onFeatures,
  egress,
  egressAllow,
  egressFromChat,
  siteKeys,
  onEgress,
  askUser,
  onAskUser,
  onApprovalMode,
  localSearch,
  onLocalSearch,
  semantic,
  single,
  roles,
  decision,
  across,
  onAcross,
  install,
  onUse,
  onConnect,
  onRoles,
  onModels,
  onChooseModels,
  onRecheck,
  onRemove,
  onDeleteEverything,
  advanced,
  self,
}: {
  /** The section shown (the app keeps it, so coming back from Models returns to it). */
  tab: SettingsTab
  onTab: (tab: SettingsTab) => void
  connected: ProviderId[]
  /** The providers whose models answer in the chat, as the roles are now. */
  answering: readonly ProviderId[]
  imageProvider: ProviderId | undefined
  onImageProvider: (id: ProviderId | undefined) => void
  /** The model of pictures on this device: chosen, able to run, in use. */
  imageDevice: ImageDeviceSettings
  pictures: PictureChoice
  onPictures: (choice: PictureChoice) => void
  /** How the app looks (App and data → Appearance). */
  appearance: Appearance
  onAppearance: (appearance: Appearance) => void
  /** Web search: on or off, the provider that searches (or would), the person's model. */
  search: {
    enabled: boolean
    onEnabled: (on: boolean) => void
    provider: ProviderId | undefined
    onProvider: (id: ProviderId) => void
    model: string | undefined
    onModel: (id: string | undefined) => void
  }
  /** Voice: speech to text, dictation, read aloud, the voice modes. */
  voice: VoiceSettings
  /** The conversation by voice, where the host offers it. */
  talk?: TalkSettings
  skillsOff: string[]
  onSkillsOff: (names: string[]) => void
  /**
   * The chat's consent mode: Settings → Tools changes it as the chat's switch does, and each MCP
   * tool's row says what happens in it.
   */
  approvalMode: ToolApprovalMode
  onApprovalMode: (mode: ToolApprovalMode) => void
  /** Memory: on or off (what is kept is the memory store's). */
  memory: boolean
  onMemory: (on: boolean) => void
  /** Helper agents (Models): the model may start helpers of its own - on or off. */
  subagents: boolean
  onSubagents: (on: boolean) => void
  /** The tools (Settings → Tools): `run_js`, SQL, the files - each on or off. */
  features: ToolFeatures
  onFeatures: (patch: Partial<ToolFeatures>) => void
  /** Reading sites (Settings → Tools): the switch and the hosts. */
  egress: boolean
  egressAllow: string
  egressFromChat?: string[] | undefined
  /** The sites with a key: the card saves and removes them itself (`state/site-keys.ts`). */
  siteKeys?: AppSettings['siteKeys']
  onEgress: (patch: { egress?: boolean; egressAllow?: string }) => void
  /** Questions to the person (`ask_user`): on or off. */
  askUser: boolean
  onAskUser: (on: boolean) => void
  /** Search my files and chats (under the memory): on or off. */
  localSearch: boolean
  onLocalSearch: (on: boolean) => void
  /** Search by meaning (under the index): on or off, the provider that embeds (or would), its model. */
  semantic: SemanticSettings
  /** The one model chosen in the chat's menu (none: Auto). */
  single: RoleModel | undefined
  /** The roles in use, and the choices that fell back to Auto. */
  /** The Decisions role (off by default): who answers the agent's closed questions. */
  decision?: DecisionRoleProps
  roles: { picks: RolePicks | undefined; fallbacks: RoleFallback[] }
  /** "Auto across providers" (with more than one provider connected). */
  across: boolean
  onAcross: (on: boolean) => void
  install: ReturnType<typeof useInstall>
  onUse: (id: ProviderId) => void
  onConnect: (id: ProviderId) => void
  /** The roles across all providers (the In use card's Models). */
  onRoles: () => void
  /** One provider's own models (its card's Models). */
  onModels: (id: ProviderId) => void
  /** One server's choice of models in use. */
  onChooseModels: (id: ProviderId) => void
  onRecheck: (id: ProviderId) => Promise<void>
  onRemove: (id: ProviderId) => Promise<void>
  onDeleteEverything: (held: () => void) => Promise<void>
  /** The agent's fine settings, at the end of Models (`settings/AgentAdvanced.tsx`). */
  advanced?: ComponentProps<typeof AgentAdvanced>
  /** The assistant changing settings: the built-in card of the MCP servers tab. */
  self: SelfCardProps
}) => {
  const { t } = useI18n()
  const [backingUp, setBackingUp] = useState(false)
  // The list of sites "Any" replaced, for the way back while Settings stays open.
  const sitesBefore = useRef('')
  const hostTab = host.settingsTab
  const tabs = visibleTabs(connected, Boolean(hostTab))
  // A tab that is not shown (Web search, after the last provider that searches was removed) is
  // the first one.
  const tab = tabs.includes(asked) ? asked : tabs[0]
  return (
    <div className="settings">
      <div className="tabs" role="tablist" aria-label={t('set.title')}>
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`set-tab-${id}`}
            aria-selected={tab === id}
            aria-controls="set-panel"
            className="tabs__tab"
            onClick={() => onTab(id)}
          >
            {id === 'host' ? hostTab?.label : t(TAB_LABEL[id])}
          </button>
        ))}
      </div>
      <div
        id="set-panel"
        role="tabpanel"
        aria-labelledby={`set-tab-${tab}`}
        className="settings__panel"
      >
        {tab === 'providers' && (
          <section className="settings__section" aria-labelledby="set-providers">
            <h2 id="set-providers" className="section-title">
              {t('set.providers')}
            </h2>
            <ul className="prows" role="list">
              {providerRows(connected).map((id) =>
                id === 'add-server' ? (
                  <AddServerRow key={id} onAdd={() => onConnect(newServerProvider())} />
                ) : (
                  <ProviderRow
                    key={id}
                    id={id}
                    connected={connected.includes(id)}
                    operator={answering.includes(id)}
                    alone={answering.length === 1 && answering[0] === id}
                    onUse={() => onUse(id)}
                    onConnect={() => onConnect(id)}
                    onModels={() => onModels(id)}
                    onChoose={onChooseModels}
                    onRecheck={() => onRecheck(id)}
                    onRemove={() => onRemove(id)}
                  />
                ),
              )}
            </ul>
          </section>
        )}
        {tab === 'host' && hostTab && <hostTab.Component />}
        {tab === 'models' && (
          <section className="settings__section" aria-labelledby="set-models">
            <h2 id="set-models" className="section-title">
              {t('set.models')}
            </h2>
            {connected.length === 0 ? (
              <p className="note">{t('onb.pick')}</p>
            ) : (
              <ul className="prows" role="list">
                <RolesRow
                  roles={roles}
                  single={single}
                  connected={connected}
                  across={across}
                  onAcross={onAcross}
                  onModels={onRoles}
                />
                {connected.map((id) => (
                  <ModelsRow
                    key={id}
                    id={id}
                    onModels={() => onModels(id)}
                    onChoose={onChooseModels}
                  />
                ))}
              </ul>
            )}
            {decision && <DecisionRole {...decision} />}
            {connected.length > 0 && (
              <section className="card tier" data-testid="subagents-setting">
                <div className="across__row">
                  <h3 className="across__name tier__name">{t('set.subagents')}</h3>
                  <Switch checked={subagents} label={t('set.subagents')} onChange={onSubagents} />
                </div>
                <p className="tier__reason">{t('set.subagentsLead')}</p>
              </section>
            )}
            {connected.length > 0 && advanced && (
              <Suspense fallback={null}>
                <AgentAdvanced {...advanced} />
              </Suspense>
            )}
          </section>
        )}
        {tab === 'images' && (
          <ImagesSection
            connected={connected}
            provider={imageProvider}
            onProvider={onImageProvider}
            device={imageDevice}
            pictures={pictures}
            onPictures={onPictures}
          />
        )}
        {tab === 'search' && (
          <SearchSection
            connected={connected}
            enabled={search.enabled}
            onEnabled={search.onEnabled}
            provider={search.provider}
            onProvider={search.onProvider}
            model={search.model}
            onModel={search.onModel}
          />
        )}
        {tab === 'voice' && (
          <Suspense fallback={<p className="muted">…</p>}>
            <VoiceSection connected={connected} voice={voice} talk={talk} />
          </Suspense>
        )}
        {tab === 'tools' && (
          <ToolsSection
            features={features}
            onFeatures={onFeatures}
            egress={egress}
            egressAllow={egressAllow}
            egressFromChat={egressFromChat}
            siteKeys={siteKeys}
            sitesBefore={sitesBefore}
            onEgress={onEgress}
            askUser={askUser}
            onAskUser={onAskUser}
            approvalMode={approvalMode}
            onApprovalMode={onApprovalMode}
            selfSettings={self.enabled}
            onSelfSettings={() => onTab('mcp')}
          />
        )}
        {tab === 'memory' && (
          <Suspense fallback={<p className="muted">…</p>}>
            <MemorySection
              enabled={memory}
              onEnabled={onMemory}
              localSearch={localSearch}
              onLocalSearch={onLocalSearch}
              connected={connected}
              semantic={semantic}
            />
          </Suspense>
        )}
        {tab === 'skills' && (
          <Suspense fallback={<p className="muted">…</p>}>
            <SkillsSection off={skillsOff} onOff={onSkillsOff} features={features} />
          </Suspense>
        )}
        {tab === 'mcp' && (
          <Suspense fallback={<p className="muted">…</p>}>
            <McpSection approvalMode={approvalMode} self={self} />
          </Suspense>
        )}
        {tab === 'app' && (
          <>
            <section className="settings__section" aria-labelledby="set-language">
              <h2 id="set-language" className="section-title">
                <label htmlFor="settings-language">{t('set.language')}</label>
              </h2>
              <LanguageSelect id="settings-language" />
            </section>
            <AppearanceSection value={appearance} onChange={onAppearance} />
            {(install.installed || install.canInstall || install.iosHint) && (
              <section className="settings__section" aria-labelledby="set-install">
                <h2 id="set-install" className="section-title">
                  {t('pwa.install')}
                </h2>
                <InstallSection install={install} />
              </section>
            )}
            <Suspense fallback={<p className="muted">…</p>}>
              <BackupSection open={backingUp} onOpen={setBackingUp} iosNote={!install.ios} />
            </Suspense>
            <section className="settings__section" aria-labelledby="set-data">
              <h2 id="set-data" className="section-title">
                {t('set.data')}
              </h2>
              <p className="muted">{t('set.dataText')}</p>
              <p className="muted">{t('set.dataFiles')}</p>
              <p className="muted small">{t('set.deleteAllText')}</p>
              <DeleteEverything
                onDelete={onDeleteEverything}
                onBackUpFirst={() => setBackingUp(true)}
              />
            </section>
            <section className="settings__section" aria-label={t('legal.terms')}>
              <LegalLinks />
            </section>
          </>
        )}
      </div>
    </div>
  )
}
