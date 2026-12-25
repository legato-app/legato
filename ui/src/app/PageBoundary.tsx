import { Component, type ErrorInfo, type ReactNode, Suspense } from 'react'
import { describe, frames, report } from '../shared/diag'
import { waitFailed } from '../shared/loadTimes'
import { LoadFailed } from '../shared/ui/LoadFailed'

/**
 * Around a lazy page: waiting (Suspense) and a page chunk that failed to load. Only this spot shows the failure, the
 * sidebar and the player carry on. Try again asks for the chunk anew. `fallback` replaces the card where a card would
 * not fit (null = nothing is drawn); `loading` shows while waiting (nothing without it). A page that fails while drawing is still the root ErrorBoundary's.
 */
export class PageBoundary extends Component<{ children: ReactNode; fallback?: ReactNode; loading?: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    waitFailed()
    const said = describe(error, 'A page failed to load')
    report('warn', 'ui', said.message + frames(info.componentStack), said.detail)
  }

  // The page draws again and, its last load having failed, asks for the chunk anew (pages.ts).
  retry = () => this.setState({ failed: false })

  render() {
    if (!this.state.failed) return <Suspense fallback={this.props.loading}>{this.props.children}</Suspense>
    if (this.props.fallback !== undefined) return this.props.fallback
    return <LoadFailed onRetry={this.retry} />
  }
}
