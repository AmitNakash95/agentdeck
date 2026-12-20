import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { App } from './App'

// Window chrome differs per OS (macOS draws the traffic lights over the sidebar).
document.documentElement.dataset.platform = window.api.platform

createRoot(document.getElementById('root')!).render(<App />)
