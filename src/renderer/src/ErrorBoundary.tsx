import { Component, type ReactNode } from 'react'

/** A render error shows what happened and a way back, not a blank window. Sessions keep running in the main process. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error; copied?: boolean }> {
  override state: { error?: Error; copied?: boolean } = {}
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  override componentDidCatch(error: Error) {
    window.api.reportError(error.stack ?? error.message)
  }
  override render() {
    const { error, copied } = this.state
    if (!error) return this.props.children
    return (
      <div className="crash" role="alert">
        <h1>Something went wrong in this window</h1>
        <p>Your agents are still running. Reload the window to get back to them.</p>
        <pre>{error.message}</pre>
        <div className="row">
          <button className="primary" onClick={() => location.reload()}>Reload</button>
          <button onClick={() => void window.api.diagnostics().then((t) => window.api.copy(t)).then(() => this.setState({ copied: true }))}>
            {copied ? 'Copied' : 'Copy diagnostics'}
          </button>
          <button onClick={() => window.api.openLogs()}>Open log folder</button>
        </div>
      </div>
    )
  }
}
