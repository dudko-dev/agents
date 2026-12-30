// Pipeline Studio: two ways to work, always shown in the header. IN THIS BROWSER (the default,
// LocalStudio.tsx): pipelines, versions and runs on this device, runs executed in the page on the
// person's own provider key. ON AN EXECUTOR (ExecutorStudio.tsx): the pipelines of an executor the
// person deployed (examples/pipelines), reached with its operator token. Only the current mode's
// component is mounted: in the in-browser mode nothing of the executor's runs, so nothing is sent
// to an executor (not even with a saved connection in the vault) until the person switches.
import { useEffect, useState } from 'react'
import { ExecutorStudio } from './ExecutorStudio.tsx'
import { LocalStudio } from './LocalStudio.tsx'
import { initialMode, readStoredMode, saveMode, type StudioMode } from './mode.ts'
import { parseStudioPath } from './routes.ts'
import { readConnection } from './settings.ts'
import { StaleNotice } from './stale-chunks.tsx'
import { SITE } from './ui.tsx'

const MODES: { id: StudioMode; label: string; short: string; title: string }[] = [
  {
    id: 'local',
    label: 'This browser',
    short: 'Browser',
    title: 'Work in this browser: pipelines and runs on this device, your own provider key',
  },
  {
    id: 'executor',
    label: 'Your executor',
    short: 'Executor',
    title: 'Connect your executor: pipelines and runs on the executor you deployed',
  },
]

/**
 * Whether this page was opened on an address of the in-browser mode: a pipeline of this browser
 * (`/studio/pipeline/…`) or a graph handed from the app (`/studio/import/…`). Such an address opens
 * that mode for this visit, whatever mode was chosen before (the choice stays as it was). The
 * executor's pipelines have no address of their own: they are on a server, reached with a token.
 */
const localAddress = (): boolean => {
  const kind = parseStudioPath(window.location.pathname, import.meta.env.BASE_URL).kind
  return kind === 'pipeline' || kind === 'import'
}

export const App = () => {
  // A stored choice is known at once; without one, the vault is asked whether an executor
  // connection was saved before (the person worked on one) - nothing is mounted until then.
  const [mode, setModeState] = useState<StudioMode | undefined>(() => {
    if (localAddress()) return 'local'
    const stored = readStoredMode()
    return stored === undefined ? undefined : initialMode(stored, false)
  })
  useEffect(() => {
    if (mode !== undefined) return
    let alive = true
    void readConnection().then((saved) => {
      if (!alive) return
      const m = initialMode(undefined, saved !== undefined)
      saveMode(m)
      setModeState(m)
    })
    return () => {
      alive = false
    }
  }, [mode])
  const [busy, setBusy] = useState(false)
  const setMode = (m: StudioMode) => {
    if (busy || m === mode) return
    saveMode(m)
    // The executor's screens have no address: the bar shows the Studio's own (a pipeline's path
    // names one of this browser's).
    if (m === 'executor' && window.location.pathname !== import.meta.env.BASE_URL) {
      try {
        window.history.replaceState(window.history.state, '', import.meta.env.BASE_URL)
      } catch {
        // the address stays; the executor's screens do not read it
      }
    }
    setModeState(m)
  }
  return (
    <div className="st-app" data-mode={mode ?? 'opening'}>
      <header className="st-header">
        <a className="st-brand" href={SITE} aria-label="Pipeline Studio">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width="22" height="22" />
          <span>
            Pipeline <b>Studio</b>
          </span>
        </a>
        <div className="st-mode" role="group" aria-label="Where pipelines run">
          <span className="st-mode__label">Runs in</span>
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`st-mode__btn${mode === m.id ? ' is-active' : ''}`}
              aria-pressed={mode === m.id}
              aria-label={m.label}
              title={busy && mode !== m.id ? 'A run is going on in this browser' : m.title}
              disabled={busy && mode !== m.id}
              onClick={() => setMode(m.id)}
            >
              <span className="st-mode__long" aria-hidden="true">
                {m.label}
              </span>
              <span className="st-mode__short" aria-hidden="true">
                {m.short}
              </span>
            </button>
          ))}
        </div>
      </header>
      {/* The page's one h1, for screen readers and crawlers; the brand above says it on screen. */}
      <h1 className="st-sr">Pipeline Studio</h1>
      <main className="st-body">
        <StaleNotice running={busy} />
        {mode === undefined ? (
          <p className="st-muted st-pad">Opening…</p>
        ) : mode === 'local' ? (
          <LocalStudio onExecutor={() => setMode('executor')} onBusyChange={setBusy} />
        ) : (
          <ExecutorStudio mode={mode} />
        )}
      </main>
    </div>
  )
}
