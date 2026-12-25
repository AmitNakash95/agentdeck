import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { App } from './App'
import { ErrorBoundary } from './ErrorBoundary'
import { OverviewWindow } from './OverviewWindow'
import { arrowKeys } from './arrows'

window.addEventListener('keydown', arrowKeys)

window.addEventListener('error', (e) => window.api.reportError(String(e.error?.stack ?? e.message)))
window.addEventListener('unhandledrejection', (e) => window.api.reportError(String(e.reason?.stack ?? e.reason)))

// Window chrome differs per OS (macOS draws the traffic lights over the sidebar).
document.documentElement.dataset.platform = window.api.platform

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    {new URLSearchParams(location.search).get('window') === 'overview' ? <OverviewWindow /> : <App />}
  </ErrorBoundary>
)
