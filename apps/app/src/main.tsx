import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@dudko.dev/agent-web-react/styles.css'
import './app.css'
import { App } from './App.tsx'
import { ErrorBoundary } from './ui/ErrorBoundary.tsx'
import { loadCatalog } from './i18n/catalogs.ts'
import { en } from './i18n/en.ts'
import { applyDocumentLanguage, browserLocale, I18nProvider } from './i18n/react.tsx'
import { captureOAuthReturn } from './mcp/oauth-return.ts'
import { registerServiceWorker } from './pwa/register.ts'
import { watchViewport } from './pwa/viewport.ts'
import { readSettings, writeSettings } from './state/settings.ts'
import { reloadOnStaleChunks } from './stale-chunks.ts'

// An OAuth answer in the address (a sign-in to an MCP server coming back) is taken out of it
// before anything else runs.
const signedIn = captureOAuthReturn()
reloadOnStaleChunks()
registerServiceWorker()
watchViewport()

const boot = async () => {
  const settings = readSettings()
  const locale = settings.language === 'auto' ? browserLocale() : settings.language
  // The one language chunk the page shows, before the first paint (English is in this bundle).
  const catalog = await loadCatalog(locale).catch(() => en)
  applyDocumentLanguage(locale)
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <I18nProvider
        initial={{ language: settings.language, locale, catalog }}
        onLanguage={(language) => writeSettings({ ...readSettings(), language })}
      >
        <ErrorBoundary>
          <App openMcp={signedIn} />
        </ErrorBoundary>
      </I18nProvider>
    </StrictMode>,
  )
}
void boot()
