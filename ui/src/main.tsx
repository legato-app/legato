import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './app/App'
import { ErrorBoundary } from './app/ErrorBoundary'
import { startDiagnostics } from './app/diagnostics'
import { PageBoundary } from './app/PageBoundary'
import { LockScreen } from './app/pages'
import { applyCached, languageReady, useSettings } from './app/settings'
import { api } from './shared/api'
import { phoneApp } from './shared/platform'

// First: what goes wrong from here on is kept in the local diagnostics log.
startDiagnostics()
applyCached()
// The interface's language before the first render (its table loads on demand): no flash of English.
await languageReady()

// A profile with a code: its lock screen first, nothing of it read before (Rust refuses the rest meanwhile).
const profiles = phoneApp ? null : await api.profileList().catch(() => null)
if (profiles?.locked) {
  // The lock screen in the app's look and language: its settings, which the lock still answers.
  await useSettings.getState().load()
  await languageReady()
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {profiles?.locked ? (
        <PageBoundary>
          <LockScreen onUnlock={() => location.reload()} />
        </PageBoundary>
      ) : (
        <App />
      )}
    </ErrorBoundary>
  </StrictMode>,
)
