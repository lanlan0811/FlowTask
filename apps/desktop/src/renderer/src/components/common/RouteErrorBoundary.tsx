import { Component, type ErrorInfo, type ReactNode } from 'react'
import { ErrorState } from './EmptyState'

interface RouteErrorBoundaryProps {
  children: ReactNode
  resetKey?: string
}

interface RouteErrorBoundaryState {
  error: Error | null
}

/**
 * Catches lazy-route and render errors inside the content area. The shell and
 * sidebar remain usable; changing route resets the boundary, and retry reloads
 * the renderer to pick up a fresh chunk.
 */
export class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): RouteErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[flowtask] 路由渲染失败:', error, info.componentStack)
  }

  componentDidUpdate(previous: RouteErrorBoundaryProps): void {
    if (previous.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null })
    }
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="ft-content h-full" data-testid="route-error-boundary">
        <ErrorState
          message={`页面加载失败：${this.state.error.message || '未知错误'}`}
          onRetry={() => window.location.reload()}
        />
      </div>
    )
  }
}
