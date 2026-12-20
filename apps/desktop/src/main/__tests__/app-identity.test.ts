import { describe, expect, it } from 'vitest'
import {
  FLOWTASK_APP_USER_MODEL_ID,
  FLOWTASK_DEV_APP_USER_MODEL_ID,
  resolveAppUserModelId
} from '../app-identity'

describe('桌面 AppUserModelID 隔离', () => {
  it('安装版保持正式的 FlowTask AUMID', () => {
    expect(resolveAppUserModelId(true)).toBe(FLOWTASK_APP_USER_MODEL_ID)
    expect(FLOWTASK_APP_USER_MODEL_ID).toBe('com.flowtask.desktop')
  })

  it('dev/E2E 使用独立的开发 AUMID，不抢占正式快捷方式', () => {
    expect(resolveAppUserModelId(false)).toBe(FLOWTASK_DEV_APP_USER_MODEL_ID)
    expect(FLOWTASK_DEV_APP_USER_MODEL_ID).not.toBe(FLOWTASK_APP_USER_MODEL_ID)
    expect(FLOWTASK_DEV_APP_USER_MODEL_ID).toBe('com.flowtask.desktop.dev')
  })
})
