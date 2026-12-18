/// <reference types="vite/client" />

import type { FlowTaskApi } from '@flowtask/contracts'

declare global {
  interface Window {
    flowtask: FlowTaskApi
  }
}

export {}
