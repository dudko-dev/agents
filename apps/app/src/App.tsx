import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import { useI18n } from './i18n/react.tsx'
import { resolveImageProvider } from './models/image.ts'
import { effectivePicks } from './models/quick.ts'
import { useModels } from './models/store.ts'
import type { Credential, ProviderId } from './providers/types.ts'
import { useInstall } from './pwa/use-install.ts'
import { useUpdate } from './pwa/use-update.ts'
import { readSettings, writeSettings, type AppSettings } from './state/settings.ts'
import { useConnections } from './state/use-connections.ts'
import { deleteEverything } from './state/wipe.ts'
import { KeyForm } from './ui/KeyForm.tsx'
import { Mark } from './ui/Mark.tsx'
import { OnboardingIntro, Page, ProviderPicker } from './ui/Onboarding.tsx'
import { SettingsScreen, type SettingsTab } from './ui/Settings.tsx'
import { TiersScreen } from './ui/TiersScreen.tsx'
import { useOnline } from './ui/use-online.ts'

/** The chat and all it needs (core, AI SDK, zod, the React package's chat): a chunk of its own. */
const ChatRoute = lazy(() => import('./ui/ChatRoute.tsx'))

const Splash = () => (
  <div className="splash" aria-busy="true">
    <Mark size={36} />
  </div>
)

type Screen =
  | { name: 'start' }
  | { name: 'connect'; provider: ProviderId; from: 'start' | 'settings' }
  | { name: 'tiers'; provider: ProviderId }
  | { name: 'chat' }
  | { name: 'settings' }

/** The screen in the browser's history, so Back goes back. */
const useScreen = (initial: Screen) => {
  const [screen, setScreen] = useState<Screen>(initial)
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const s = (e.state as { screen?: Screen } | null)?.screen
      if (s) setScreen(s)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const go = useCallback((next: Screen, replace = false) => {
    const url = window.location.pathname
    if (replace) window.history.replaceState({ screen: next }, '', url)
    else window.history.pushState({ screen: next }, '', url)
    setScreen(next)
  }, [])
  return { screen, go }
}

export const App = ({
  openMcp = false,
}: {
  /** A sign-in to an MCP server has just come back: open Settings on its servers. */
  openMcp?: boolean
}) => {
  const { t } = useI18n()
  const connections = useConnections()
  const install = useInstall()
  const online = useOnline()
  const [settings, setSettings] = useState<AppSettings>(readSettings)
  const update = useCallback((patch: Partial<AppSettings>) => {
    setSettings((s) => {
      const next = { ...readSettings(), ...s, ...patch }
      writeSettings(next)
      return next
    })
  }, [])
  const setChatProvider = useCallback(
    (id: ProviderId) => update({ roles: { ...readSettings().roles, chat: id } }),
    [update],
  )
  const setApprovalMode = useCallback(
    (approvalMode: ToolApprovalMode) => update({ approvalMode }),
    [update],
  )
  const { screen, go } = useScreen({ name: 'start' })
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(openMcp ? 'mcp' : 'providers')
  const setSkillsOff = useCallback((skillsOff: string[]) => update({ skillsOff }), [update])

  const { connected } = connections
  // The provider that answers in the chat: the user's choice while it is connected, else the first.
  const chosen = settings.roles.chat
  const operator = chosen && connected.includes(chosen) ? chosen : connected[0]

  // Where to start, once the vault is read: the chat if a provider is connected.
  const [started, setStarted] = useState(false)
  useEffect(() => {
    if (!connections.loaded || started) return
    setStarted(true)
    go(
      openMcp ? { name: 'settings' } : connected.length ? { name: 'chat' } : { name: 'start' },
      true,
    )
  }, [connections.loaded, started, connected.length, go, openMcp])

  const operatorModels = useModels(operator)
  // What answers in the chat: the three tiers (Auto), or the one model chosen in the composer.
  const chosenModel = operator ? settings.chatModel[operator] : undefined
  const answering = useMemo(
    () => effectivePicks(operatorModels.picks, operatorModels.eligible, chosenModel),
    [operatorModels.picks, operatorModels.eligible, chosenModel],
  )
  const setChatModel = useCallback(
    (id: string | undefined) => {
      if (!operator) return
      const { [operator]: _drop, ...rest } = readSettings().chatModel
      update({ chatModel: id ? { ...rest, [operator]: id } : rest })
    },
    [operator, update],
  )
  // Who makes images (Settings: Images), and with which model of its listing.
  const imageProvider = resolveImageProvider({
    enabled: settings.imageGeneration,
    chosen: settings.roles.image,
    operator,
    connected,
  })
  const imageModels = useModels(imageProvider)
  const imageModelId = imageModels.imagePick?.model.id
  const imageVersion = imageProvider ? (connections.versions[imageProvider] ?? 0) : 0
  const image = useMemo(
    () =>
      imageProvider && imageModelId
        ? { provider: imageProvider, modelId: imageModelId, credentialVersion: imageVersion }
        : undefined,
    [imageProvider, imageModelId, imageVersion],
  )
  const setImageProvider = useCallback(
    (id: ProviderId | undefined) =>
      update(
        id
          ? { imageGeneration: true, roles: { ...readSettings().roles, image: id } }
          : { imageGeneration: false },
      ),
    [update],
  )
  const viewed = screen.name === 'tiers' ? screen.provider : undefined
  const viewedModels = useModels(viewed)

  const [running, setRunning] = useState(false)
  const updating = useUpdate(running)

  const connect = async (provider: ProviderId, credential: Credential) => {
    await connections.connect(provider, credential)
    if (!operator) setChatProvider(provider)
    go({ name: 'tiers', provider })
  }

  const banner = (
    <>
      {!online && (
        <p className="offline" role="status">
          {t('pwa.offline')}
        </p>
      )}
      {updating.offer && (
        <p className="offline update" role="status">
          <span>{t('pwa.updateReady')}</span>
          <button type="button" className="btn btn--small" onClick={updating.apply}>
            {t('pwa.reload')}
          </button>
        </p>
      )}
    </>
  )

  if (!connections.loaded || !started) return <Splash />

  if (screen.name === 'connect') {
    return (
      <Page install={install}>
        {banner}
        <KeyForm
          provider={screen.provider}
          onBack={() => window.history.back()}
          onConnect={(credential) => connect(screen.provider, credential)}
        />
      </Page>
    )
  }

  if (screen.name === 'tiers') {
    const m = viewedModels
    return (
      <Page install={install} wide>
        {banner}
        {m.record && m.picks ? (
          <TiersScreen
            provider={screen.provider}
            listing={m.record.listing}
            picks={m.picks}
            eligible={m.eligible}
            overrides={m.record.overrides}
            onOverride={(tier, id) => void m.setOverride(tier, id)}
            onRefresh={() => void m.refresh()}
            refreshing={m.refreshing}
            error={m.error}
            onContinue={() => go({ name: 'chat' })}
          />
        ) : (
          <Splash />
        )}
      </Page>
    )
  }

  if (screen.name === 'settings') {
    return (
      <Page install={install} wide language={false}>
        {banner}
        <SettingsScreen
          tab={settingsTab}
          onTab={setSettingsTab}
          skillsOff={settings.skillsOff}
          onSkillsOff={setSkillsOff}
          chatModels={settings.chatModel}
          connected={connected}
          operator={operator}
          imageProvider={imageProvider}
          onImageProvider={setImageProvider}
          install={install}
          onBack={() => go({ name: connected.length ? 'chat' : 'start' })}
          onUse={setChatProvider}
          onConnect={(id) => go({ name: 'connect', provider: id, from: 'settings' })}
          onModels={(id) => go({ name: 'tiers', provider: id })}
          onRecheck={connections.recheck}
          onRemove={connections.remove}
          onDeleteEverything={deleteEverything}
        />
      </Page>
    )
  }

  if (screen.name === 'chat' && operator) {
    return (
      <Suspense fallback={<Splash />}>
        <ChatRoute
          operator={operator}
          connected={connected}
          credentialVersion={connections.versions[operator] ?? 0}
          picks={answering.picks}
          autoPicks={operatorModels.picks}
          eligible={operatorModels.eligible}
          chatModel={answering.single?.id}
          onChatModel={setChatModel}
          image={image}
          skillsOff={settings.skillsOff}
          approvalMode={settings.approvalMode}
          onApprovalMode={setApprovalMode}
          onOperator={setChatProvider}
          onSettings={() => go({ name: 'settings' })}
          onModels={() => go({ name: 'tiers', provider: operator })}
          onRunning={setRunning}
          install={install}
          banner={banner}
        />
      </Suspense>
    )
  }

  return (
    <Page install={install}>
      {banner}
      <OnboardingIntro />
      <ProviderPicker
        connected={connected}
        onPick={(provider) => go({ name: 'connect', provider, from: 'start' })}
      />
      <p className="muted small">{t('onb.more')}</p>
    </Page>
  )
}
