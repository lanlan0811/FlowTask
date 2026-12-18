import { UnauthorizedException } from '@nestjs/common'
import { isAllowedRendererOrigin } from './cors-origin'
import { isValidApiToken } from '../api-token'
import { ApiAuthGuard, FLOWTASK_TOKEN_HEADER } from './guards/api-auth.guard'

describe('isAllowedRendererOrigin', () => {
  test('允许无 Origin、file:// null 与开发模式渲染地址', () => {
    expect(isAllowedRendererOrigin(undefined)).toBe(true)
    expect(isAllowedRendererOrigin(null)).toBe(true)
    expect(isAllowedRendererOrigin('null')).toBe(true)
    expect(isAllowedRendererOrigin('http://localhost:5173', 'http://localhost:5173/')).toBe(true)
  })

  test('拒绝任意网页来源', () => {
    expect(isAllowedRendererOrigin('https://evil.example.com')).toBe(false)
    expect(isAllowedRendererOrigin('http://localhost:5174', 'http://localhost:5173/')).toBe(false)
    expect(isAllowedRendererOrigin('not-a-url', 'http://localhost:5173/')).toBe(false)
  })
})

describe('isValidApiToken', () => {
  test('常量时间比较校验令牌', () => {
    expect(isValidApiToken('abc123', 'abc123')).toBe(true)
    expect(isValidApiToken('abc123', 'abc124')).toBe(false)
    expect(isValidApiToken('abc', 'abcd')).toBe(false)
    expect(isValidApiToken(undefined, 'abc')).toBe(false)
    expect(isValidApiToken('', 'abc')).toBe(false)
    expect(isValidApiToken('abc', '')).toBe(false)
  })
})

describe('ApiAuthGuard', () => {
  const originalEnv = process.env.FLOWTASK_API_TOKEN

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.FLOWTASK_API_TOKEN
    } else {
      process.env.FLOWTASK_API_TOKEN = originalEnv
    }
  })

  function makeContext(headers: Record<string, unknown>, method = 'GET'): any {
    return {
      switchToHttp: () => ({
        getRequest: () => ({ method, headers })
      })
    }
  }

  test('缺少或错误令牌抛出 401，正确令牌放行', () => {
    process.env.FLOWTASK_API_TOKEN = 'test-token'
    const guard = new ApiAuthGuard()

    expect(() => guard.canActivate(makeContext({}))).toThrow(UnauthorizedException)
    expect(() =>
      guard.canActivate(makeContext({ [FLOWTASK_TOKEN_HEADER]: 'wrong' }))
    ).toThrow(UnauthorizedException)
    expect(
      guard.canActivate(makeContext({ [FLOWTASK_TOKEN_HEADER]: 'test-token' }))
    ).toBe(true)
    // OPTIONS 预检直接放行
    expect(guard.canActivate(makeContext({}, 'OPTIONS'))).toBe(true)
  })
})
