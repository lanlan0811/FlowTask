export interface StartupTilt {
  rotateX: number
  rotateY: number
  parallaxX: number
  parallaxY: number
}

const MAX_ROTATION_DEG = 5
const MAX_PARALLAX_X_PX = 5
const MAX_PARALLAX_Y_PX = 4

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(-1, value))
}

/**
 * 启动页的轻幅景深只做视觉反馈：总旋转量不超过 5°，
 * 轴边缘约 5°，四角按总旋转量统一缩放；背景光层向鼠标反方向轻微位移，不参与布局。
 */
export function startupTiltForPointer(normalizedX: number, normalizedY: number): StartupTilt {
  const x = clampUnit(normalizedX)
  const y = clampUnit(normalizedY)
  let rotateX = -y * MAX_ROTATION_DEG
  let rotateY = x * MAX_ROTATION_DEG
  const magnitude = Math.hypot(rotateX, rotateY)
  if (magnitude > MAX_ROTATION_DEG) {
    const scale = MAX_ROTATION_DEG / magnitude
    rotateX *= scale
    rotateY *= scale
  }
  const clean = (value: number): number => (value === 0 ? 0 : value)
  return {
    rotateX: clean(rotateX),
    rotateY: clean(rotateY),
    parallaxX: clean(-x * MAX_PARALLAX_X_PX),
    parallaxY: clean(-y * MAX_PARALLAX_Y_PX)
  }
}
