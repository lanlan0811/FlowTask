import { ref, readonly } from 'vue'

export interface ContextMenuItem {
  label?: string
  action?: string
  type?: 'normal' | 'separator'
  enabled?: boolean
}

const visible = ref(false)
const x = ref(0)
const y = ref(0)
const items = ref<ContextMenuItem[]>([])
let resolveCallback: ((action: string | null) => void) | null = null

export function useContextMenu() {
  function show(event: MouseEvent, menuItems: ContextMenuItem[]): Promise<string | null> {
    event.preventDefault()
    event.stopPropagation()

    if (visible.value) {
      close()
    }

    items.value = menuItems
    x.value = event.clientX
    y.value = event.clientY
    visible.value = true

    return new Promise<string | null>((resolve) => {
      resolveCallback = resolve
    })
  }

  function close(): void {
    visible.value = false
    if (resolveCallback) {
      resolveCallback(null)
      resolveCallback = null
    }
  }

  function select(action: string | null): void {
    visible.value = false
    if (resolveCallback) {
      resolveCallback(action)
      resolveCallback = null
    }
  }

  return {
    visible: readonly(visible),
    x: readonly(x),
    y: readonly(y),
    items: readonly(items),
    show,
    close,
    select
  }
}

export const contextMenu = useContextMenu()
