import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@dudko.dev/agent-web-react/pipeline.css'
import './studio.css'
import { App } from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
