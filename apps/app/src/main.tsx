import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { host } from '#app-host'
import '@dudko.dev/agent-web-react/styles.css'
import './app.css'
import { App } from './App.tsx'
import { ErrorBoundary } from './ui/ErrorBoundary.tsx'
import { OutdatedPage } from './ui/OutdatedPage.tsx'
import { loadChatLabels } from './i18n/agent-labels.ts'
import { loadCatalog } from './i18n/catalogs.ts'
import { en } from './i18n/en.ts'
import { applyDocumentLanguage, browserLocale, I18nProvider } from './i18n/react.tsx'
import { captureOAuthReturn } from './mcp/oauth-return.ts'
import type { Switched } from './switch/run.tsx'
import { registerServiceWorker } from './pwa/register.ts'
import { watchViewport } from './pwa/viewport.ts'
import { followReplacements, takeReplacedNote } from './state/other-tabs.ts'
import { noteReload, pageOutdated } from './state/outdated.ts'
import { followTyping } from './state/reload-safety.ts'
import {
  followSettings,
  onSettingsWritten,
  readLocalLook,
  readSettings,
  updateSettings,
  type AppSettings,
} from './state/settings.ts'
import { portSide } from './state/side.ts'
import { reloadOnStaleChunks } from './stale-chunks.ts'
import { keepLook, readLook } from './switch/look.ts'
import { answerWhichBuild } from './switch/which-build.ts'
import { applyAppearance } from './ui/appearance.ts'

// For public/recover.js: the page's scripts arrived and run.
document.documentElement.dataset.appStarted = ''
// What the person types is not lost to an update (`state/reload-safety.ts`).
followTyping(document)
// An OAuth answer in the address (a sign-in to an MCP server coming back) is taken out of it
// before anything else runs.
const signedIn = captureOAuthReturn()
// Reloaded because another tab deleted everything or restored a backup: said on this page. And
// from now on such a change in another tab starts this page again (`state/other-tabs.ts`).
const replaced = takeReplacedNote()
followReplacements()
reloadOnStaleChunks(import.meta.env.BASE_URL)
// The PWA's service worker: the web app's only (an extension's files are its own shell).
if (host.features.pwa) registerServiceWorker()
// A worker of a later release asks which build a window is of before it loads one again.
if (host.features.pwa)
  answerWhichBuild(
    __STORAGE_SWITCH__,
    new URL(`${import.meta.env.BASE_URL}sw.js`, location.href).href,
  )
watchViewport()

/**
 * How long a paint waits for the language's chunks. They are not part of the installed shell: on a
 * connection that is up but dead they never come, and must not keep the app blank.
 */
const LANGUAGE_WAIT_MS = 3000

/**
 * The language's chunks - the app's catalog and the chat's labels - of the stored choice; English
 * when they are late, with `late` for when they come.
 */
const spoken = async (language: AppSettings['language']) => {
  const locale = language === 'auto' ? browserLocale() : language
  const words = Promise.all([
    loadCatalog(locale).catch(() => en),
    loadChatLabels(locale).catch(() => ({})),
  ]).then(([catalog, chat]) => ({ language, locale, catalog, chat }))
  let limit: ReturnType<typeof setTimeout> | undefined
  const soon = await Promise.race([
    words,
    new Promise<undefined>(
      (resolve) => (limit = setTimeout(() => resolve(undefined), LANGUAGE_WAIT_MS)),
    ),
  ])
  clearTimeout(limit)
  return soon ?? { language, locale: 'en' as const, catalog: en, chat: {}, late: words }
}

const boot = async () => {
  // As `localStorage` holds them: the look and the language before any database is opened. A
  // build with the storage switch reads them again from the side it chooses; after the move what
  // the last start kept goes over the old copy.
  const local = readLocalLook()
  const stored = __STORAGE_SWITCH__ ? { ...local, ...readLook() } : local
  // The look before the first paint (the static shell above it is the standard one).
  applyAppearance(stored.appearance)
  // The one language chunk the page shows, before the first paint (English is in this bundle).
  // And, before anything opens a database, whether the data is newer than this page: then the app
  // is not started at all.
  const [first, outdated] = await Promise.all([
    spoken(stored.language),
    __STORAGE_SWITCH__
      ? import('./switch/known.ts').then((m) => pageOutdated(m.KNOWN_VERSIONS))
      : pageOutdated(),
  ])
  if (!outdated) noteReload(false)
  const root = createRoot(document.getElementById('root')!)
  // `key`: the app is a tree of its own, not the one the switch's screens were in.
  const paint = (key: 'switch' | 'app', initial: typeof first, page: ReactNode) => {
    applyDocumentLanguage(initial.locale)
    root.render(
      <StrictMode>
        <I18nProvider
          key={key}
          initial={initial}
          onLanguage={(language) => updateSettings({ language })}
          // Not before the side is chosen: following asks which one it is.
          followLanguage={
            key === 'app' ? (apply) => followSettings((s) => apply(s.language)) : undefined
          }
        >
          <ErrorBoundary>{page}</ErrorBoundary>
        </I18nProvider>
      </StrictMode>,
    )
  }
  let switched: Switched = {}
  if (__STORAGE_SWITCH__ && !outdated) {
    const { runSwitch } = await import('./switch/run.tsx')
    switched = await runSwitch({
      locale: first.locale,
      show: (screen) => paint('switch', first, screen),
    })
  }
  let shown = first
  if (__STORAGE_SWITCH__) {
    const settings = readSettings()
    applyAppearance(settings.appearance)
    // On the new store: kept for the next start, and followed while this page runs.
    if (portSide()) {
      keepLook(settings)
      onSettingsWritten(keepLook)
      followSettings(keepLook)
    }
    shown = await spoken(settings.language)
  }
  paint(
    'app',
    shown,
    outdated ? <OutdatedPage /> : <App openMcp={signedIn} replaced={replaced} {...switched} />,
  )
}
void boot()
