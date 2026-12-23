import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

/**
 * DSH 内嵌工作台把 Radix portal 放回自身作用域，避免样式泄漏或丢失。
 * 桌面端未设置该全局值时继续使用 Radix 默认的 document.body。
 */
export function workbenchPortalContainer(): HTMLElement | undefined {
  const value = (globalThis as { __FLOWTASK_WORKBENCH_PORTAL__?: unknown }).__FLOWTASK_WORKBENCH_PORTAL__
  return typeof HTMLElement !== 'undefined' && value instanceof HTMLElement ? value : undefined
}
