import { describe, expect, it } from 'vitest'
import { startupTiltForPointer } from './startup-tilt'

describe('启动页景深反馈', () => {
  it('轴边缘旋转为 5°，四角按合成旋转总量约束为 5°，背景视差方向与幅度保持不变', () => {
    expect(startupTiltForPointer(0, 0)).toEqual({
      rotateX: 0,
      rotateY: 0,
      parallaxX: 0,
      parallaxY: 0
    })
    const right = startupTiltForPointer(1, 0)
    expect(right).toEqual({ rotateX: 0, rotateY: 5, parallaxX: -5, parallaxY: 0 })
    const left = startupTiltForPointer(-1, 0)
    expect(left).toEqual({ rotateX: 0, rotateY: -5, parallaxX: 5, parallaxY: 0 })
    const bottom = startupTiltForPointer(0, 1)
    expect(bottom).toEqual({ rotateX: -5, rotateY: 0, parallaxX: 0, parallaxY: -4 })
    const top = startupTiltForPointer(0, -1)
    expect(top).toEqual({ rotateX: 5, rotateY: 0, parallaxX: 0, parallaxY: 4 })

    for (const [x, y] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
      [-0.8, 0.6],
      [Number.POSITIVE_INFINITY, Number.NaN]
    ]) {
      const tilt = startupTiltForPointer(x, y)
      expect(Math.hypot(tilt.rotateX, tilt.rotateY)).toBeLessThanOrEqual(5 + 1e-9)
      expect(Number.isFinite(tilt.rotateX)).toBe(true)
      expect(Number.isFinite(tilt.rotateY)).toBe(true)
      expect(Number.isFinite(tilt.parallaxX)).toBe(true)
      expect(Number.isFinite(tilt.parallaxY)).toBe(true)
      if (x === 0 || y === 0) {
        expect(Math.hypot(tilt.rotateX, tilt.rotateY)).toBe(5)
      }
      expect(Math.abs(tilt.parallaxX)).toBeLessThanOrEqual(5)
      expect(Math.abs(tilt.parallaxY)).toBeLessThanOrEqual(4)
    }

    for (const [x, y, signX, signY] of [
      [1, 1, -1, 1],
      [1, -1, 1, 1],
      [-1, 1, -1, -1],
      [-1, -1, 1, -1]
    ] as const) {
      const corner = startupTiltForPointer(x, y)
      expect(Math.hypot(corner.rotateX, corner.rotateY)).toBeCloseTo(5, 10)
      expect(corner.rotateX).toBeCloseTo(signX * (5 / Math.sqrt(2)), 10)
      expect(corner.rotateY).toBeCloseTo(signY * (5 / Math.sqrt(2)), 10)
      expect(corner.parallaxX).toBe(-x * 5)
      expect(corner.parallaxY).toBe(-y * 4)
    }
  })

  it('越界、非有限输入被钳制，零值与负零全部归一为有限的正零', () => {
    expect(startupTiltForPointer(99, 0)).toEqual(startupTiltForPointer(1, 0))
    expect(startupTiltForPointer(-99, 0)).toEqual(startupTiltForPointer(-1, 0))
    expect(startupTiltForPointer(Number.NaN, 5)).toEqual(startupTiltForPointer(0, 1))
    expect(startupTiltForPointer(-Infinity, 0)).toEqual({
      rotateX: 0,
      rotateY: 0,
      parallaxX: 0,
      parallaxY: 0
    })
    expect(startupTiltForPointer(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toEqual(
      startupTiltForPointer(0, 0)
    )
    expect(startupTiltForPointer(Number.NaN, Number.NaN)).toEqual({
      rotateX: 0,
      rotateY: 0,
      parallaxX: 0,
      parallaxY: 0
    })
    for (const [x, y] of [
      [0, 0],
      [-0, 0],
      [0, -0],
      [-0, -0],
      [Number.NaN, Number.NaN]
    ]) {
      const tilt = startupTiltForPointer(x, y)
      expect(Object.is(tilt.rotateX, -0)).toBe(false)
      expect(Object.is(tilt.rotateY, -0)).toBe(false)
      expect(Object.is(tilt.parallaxX, -0)).toBe(false)
      expect(Object.is(tilt.parallaxY, -0)).toBe(false)
    }
  })
})
