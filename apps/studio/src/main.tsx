// First: zod must not probe for eval under the page's CSP (zod-config.ts).
import './zod-config.ts'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// The chat's sheet for the shared "Models on this device" list (awr-dm); the editor's after it.
import '@dudko.dev/agent-web-react/styles.css'
import '@dudko.dev/agent-web-react/pipeline.css'
import './studio.css'
import { App } from './App.tsx'
import { watchStaleChunks } from './stale-chunks.tsx'

// A tab left open across a deploy: see stale-chunks.tsx.
watchStaleChunks()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
