import { describe, expect, it } from 'vitest'
import { startupTiltForPointer } from './startup-tilt'

describe('启动页景深反馈', () => {
  it('光标跟随的旋转总量从不超过 1.5°，中心回正，背景向反方向轻移', () => {
    expect(startupTiltForPointer(0, 0)).toEqual({
      rotateX: 0,
      rotateY: 0,
      parallaxX: 0,
      parallaxY: 0
    })
    for (const [x, y] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
      [1, 1],
      [-0.8, 0.6],
      [Number.POSITIVE_INFINITY, Number.NaN]
    ]) {
      const tilt = startupTiltForPointer(x, y)
      expect(Math.hypot(tilt.rotateX, tilt.rotateY)).toBeLessThanOrEqual(1.5 + 1e-9)
      expect(Math.abs(tilt.parallaxX)).toBeLessThanOrEqual(5)
      expect(Math.abs(tilt.parallaxY)).toBeLessThanOrEqual(4)
    }
    const right = startupTiltForPointer(1, 0)
    expect(right.rotateY).toBe(1.5)
    expect(right.parallaxX).toBeLessThan(0)
    const bottom = startupTiltForPointer(0, 1)
    expect(bottom.rotateX).toBe(-1.5)
    expect(bottom.parallaxY).toBeLessThan(0)
  })
})
