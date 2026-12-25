import type { BackendStatus } from '@flowtask/contracts'

/** Status snapshots and events share one monotonic revision from the main process. */
export function chooseBackendStatus(
  previous: BackendStatus | null,
  next: BackendStatus
): BackendStatus {
  return !previous || next.revision > previous.revision ? next : previous
}
