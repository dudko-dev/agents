import { StrictMode } from 'react'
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
import { registerServiceWorker } from './pwa/register.ts'
import { watchViewport } from './pwa/viewport.ts'
import { followReplacements, takeReplacedNote } from './state/other-tabs.ts'
import { noteReload, pageOutdated } from './state/outdated.ts'
import { followSettings, readSettings, updateSettings } from './state/settings.ts'
import { reloadOnStaleChunks } from './stale-chunks.ts'
import { applyAppearance } from './ui/appearance.ts'

// An OAuth answer in the address (a sign-in to an MCP server coming back) is taken out of it
// before anything else runs.
const signedIn = captureOAuthReturn()
// Reloaded because another tab deleted everything or restored a backup: said on this page. And
// from now on such a change in another tab starts this page again (`state/other-tabs.ts`).
const replaced = takeReplacedNote()
followReplacements()
reloadOnStaleChunks()
// The PWA's service worker: the web app's only (an extension's files are its own shell).
if (host.features.pwa) registerServiceWorker()
watchViewport()

const boot = async () => {
  const settings = readSettings()
  // The look before the first paint (the static shell above it is the standard one).
  applyAppearance(settings.appearance)
  const locale = settings.language === 'auto' ? browserLocale() : settings.language
  // The one language chunk the page shows - the app's catalog and the chat's labels - before the
  // first paint (English is in this bundle). And, before anything opens a database, whether the
  // data is newer than this page: then the app is not started at all.
  const [catalog, chat, outdated] = await Promise.all([
    loadCatalog(locale).catch(() => en),
    loadChatLabels(locale).catch(() => ({})),
    pageOutdated(),
  ])
  if (!outdated) noteReload(false)
  applyDocumentLanguage(locale)
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <I18nProvider
        initial={{ language: settings.language, locale, catalog, chat }}
        onLanguage={(language) => updateSettings({ language })}
        followLanguage={(apply) => followSettings((s) => apply(s.language))}
      >
        <ErrorBoundary>
          {outdated ? <OutdatedPage /> : <App openMcp={signedIn} replaced={replaced} />}
        </ErrorBoundary>
      </I18nProvider>
    </StrictMode>,
  )
}
void boot()
