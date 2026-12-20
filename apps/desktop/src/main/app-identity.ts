export const FLOWTASK_APP_USER_MODEL_ID = 'com.flowtask.desktop'
export const FLOWTASK_DEV_APP_USER_MODEL_ID = 'com.flowtask.desktop.dev'

export function resolveAppUserModelId(isPackaged: boolean): string {
  return isPackaged ? FLOWTASK_APP_USER_MODEL_ID : FLOWTASK_DEV_APP_USER_MODEL_ID
}
