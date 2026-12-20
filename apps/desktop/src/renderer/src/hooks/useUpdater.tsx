import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import { UpdaterStateSchema, type UpdaterState } from '@flowtask/contracts'

export interface UpdaterContextValue {
  state: UpdaterState | null
  dialogOpen: boolean
  check: () => Promise<UpdaterState>
  download: () => Promise<UpdaterState>
  install: () => Promise<UpdaterState>
  dismiss: () => void
  reopen: () => void
}

const UpdaterContext = createContext<UpdaterContextValue | null>(null)

function parseState(value: unknown): UpdaterState | null {
  const result = UpdaterStateSchema.safeParse(value)
  return result.success ? result.data : null
}

export function UpdaterProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<UpdaterState | null>(null)
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const apply = (value: unknown) => {
      const next = parseState(value)
      if (alive && next) setState(next)
    }
    void window.flowtask.updater
      .status()
      .then(apply)
      .catch(() => undefined)
    window.flowtask.events.onUpdaterState(apply)
    return () => {
      alive = false
    }
  }, [])

  const applyResponse = useCallback((value: UpdaterState): UpdaterState => {
    const next = parseState(value)
    if (next) setState(next)
    return next ?? value
  }, [])

  const check = useCallback(async () => {
    return applyResponse(await window.flowtask.updater.check())
  }, [applyResponse])

  const download = useCallback(async () => {
    return applyResponse(await window.flowtask.updater.download())
  }, [applyResponse])

  const install = useCallback(async () => {
    return applyResponse(await window.flowtask.updater.install())
  }, [applyResponse])

  const dismiss = useCallback(() => {
    if (!state?.update) return
    if (state.phase === 'downloading' || state.phase === 'installing') return
    setDismissedVersion(state.update.version)
  }, [state])

  const reopen = useCallback(() => {
    setDismissedVersion(null)
  }, [])

  const dialogOpen = useMemo(() => {
    if (!state?.update) return false
    const relevant =
      state.phase === 'available' ||
      state.phase === 'downloading' ||
      state.phase === 'downloaded' ||
      state.phase === 'installing' ||
      state.phase === 'error'
    if (!relevant) return false
    if (state.phase === 'downloading' || state.phase === 'installing') return true
    return dismissedVersion !== state.update.version
  }, [dismissedVersion, state])

  const value = useMemo<UpdaterContextValue>(
    () => ({ state, dialogOpen, check, download, install, dismiss, reopen }),
    [state, dialogOpen, check, download, install, dismiss, reopen]
  )

  return <UpdaterContext.Provider value={value}>{children}</UpdaterContext.Provider>
}

export function useUpdater(): UpdaterContextValue {
  const context = useContext(UpdaterContext)
  if (!context) throw new Error('useUpdater 必须在 UpdaterProvider 内使用')
  return context
}
