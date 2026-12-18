import {
  parseVersion,
  compareVersions,
  isCompatible,
  shouldSkipVersion
} from './version'

describe('parseVersion', () => {
  describe('标准 semver 格式', () => {
    test('解析 1.0.0', () => {
      const v = parseVersion('1.0.0')
      expect(v).toEqual({
        major: 1,
        minor: 0,
        patch: 0,
        prerelease: null,
        buildmetadata: null
      })
    })

    test('解析 0.0.0', () => {
      const v = parseVersion('0.0.0')
      expect(v.major).toBe(0)
      expect(v.minor).toBe(0)
      expect(v.patch).toBe(0)
    })

    test('解析大版本号 10.20.30', () => {
      const v = parseVersion('10.20.30')
      expect(v.major).toBe(10)
      expect(v.minor).toBe(20)
      expect(v.patch).toBe(30)
    })
  })

  describe('预发布标签', () => {
    test('解析 1.0.0-beta.1', () => {
      const v = parseVersion('1.0.0-beta.1')
      expect(v.prerelease).toEqual(['beta', 1])
    })

    test('解析 1.0.0-alpha', () => {
      const v = parseVersion('1.0.0-alpha')
      expect(v.prerelease).toEqual(['alpha'])
    })

    test('解析 1.0.0-rc.1.2', () => {
      const v = parseVersion('1.0.0-rc.1.2')
      expect(v.prerelease).toEqual(['rc', 1, 2])
    })

    test('解析 1.0.0-0（数字预发布标识）', () => {
      const v = parseVersion('1.0.0-0')
      expect(v.prerelease).toEqual([0])
    })

    test('解析 1.0.0-alpha.1.beta.2', () => {
      const v = parseVersion('1.0.0-alpha.1.beta.2')
      expect(v.prerelease).toEqual(['alpha', 1, 'beta', 2])
    })
  })

  describe('构建元数据', () => {
    test('解析 1.0.0+build.123', () => {
      const v = parseVersion('1.0.0+build.123')
      expect(v.buildmetadata).toEqual(['build', '123'])
    })

    test('解析 1.0.0+20130313144700', () => {
      const v = parseVersion('1.0.0+20130313144700')
      expect(v.buildmetadata).toEqual(['20130313144700'])
    })

    test('构建元数据不影响版本号解析', () => {
      const v1 = parseVersion('1.0.0+build.1')
      expect(v1.major).toBe(1)
      expect(v1.minor).toBe(0)
      expect(v1.patch).toBe(0)
    })
  })

  describe('组合（预发布 + 构建元数据）', () => {
    test('解析 1.0.0-beta.1+build.123', () => {
      const v = parseVersion('1.0.0-beta.1+build.123')
      expect(v.prerelease).toEqual(['beta', 1])
      expect(v.buildmetadata).toEqual(['build', '123'])
    })
  })

  describe('错误处理', () => {
    test('空字符串抛出错误', () => {
      expect(() => parseVersion('')).toThrow()
    })

    test('非字符串抛出错误', () => {
      expect(() => parseVersion(null as unknown as string)).toThrow()
    })

    test('前导 0 抛出错误（01.0.0）', () => {
      expect(() => parseVersion('01.0.0')).toThrow()
    })

    test('v 前缀抛出错误（v1.0.0）', () => {
      expect(() => parseVersion('v1.0.0')).toThrow()
    })

    test('缺少 patch 抛出错误（1.0）', () => {
      expect(() => parseVersion('1.0')).toThrow()
    })

    test('空格分隔抛出错误', () => {
      expect(() => parseVersion('1. 0.0')).toThrow()
    })

    test('trim 后合法的字符串不抛出', () => {
      expect(() => parseVersion('  1.0.0  ')).not.toThrow()
    })
  })
})

describe('compareVersions', () => {
  describe('返回值正确（-1/0/1）', () => {
    test('1.0.0 == 1.0.0 返回 0', () => {
      expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    })

    test('1.0.0 < 1.0.1 返回 -1', () => {
      expect(compareVersions('1.0.0', '1.0.1')).toBe(-1)
    })

    test('1.0.1 > 1.0.0 返回 1', () => {
      expect(compareVersions('1.0.1', '1.0.0')).toBe(1)
    })
  })

  describe('major 比较', () => {
    test('1.0.0 < 2.0.0', () => {
      expect(compareVersions('1.0.0', '2.0.0')).toBe(-1)
    })
    test('2.0.0 > 1.0.0', () => {
      expect(compareVersions('2.0.0', '1.0.0')).toBe(1)
    })
  })

  describe('minor 比较', () => {
    test('1.2.0 < 1.10.0', () => {
      expect(compareVersions('1.2.0', '1.10.0')).toBe(-1)
    })
    test('1.10.0 > 1.2.0', () => {
      expect(compareVersions('1.10.0', '1.2.0')).toBe(1)
    })
  })

  describe('patch 比较', () => {
    test('1.0.0 < 1.0.1', () => {
      expect(compareVersions('1.0.0', '1.0.1')).toBe(-1)
    })
    test('1.0.10 > 1.0.2', () => {
      expect(compareVersions('1.0.10', '1.0.2')).toBe(1)
    })
  })

  describe('预发布版本低于正式版本', () => {
    test('1.0.0-beta.1 < 1.0.0', () => {
      expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1)
    })
    test('1.0.0 > 1.0.0-beta.1', () => {
      expect(compareVersions('1.0.0', '1.0.0-beta.1')).toBe(1)
    })
  })

  describe('预发布版本之间比较', () => {
    test('1.0.0-alpha < 1.0.0-beta', () => {
      expect(compareVersions('1.0.0-alpha', '1.0.0-beta')).toBe(-1)
    })
    test('1.0.0-beta.1 < 1.0.0-beta.2', () => {
      expect(compareVersions('1.0.0-beta.1', '1.0.0-beta.2')).toBe(-1)
    })
    test('1.0.0-beta.2 > 1.0.0-beta.1', () => {
      expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.1')).toBe(1)
    })
    test('1.0.0-beta.10 > 1.0.0-beta.2', () => {
      expect(compareVersions('1.0.0-beta.10', '1.0.0-beta.2')).toBe(1)
    })
    test('1.0.0-rc.1 > 1.0.0-beta.10', () => {
      expect(compareVersions('1.0.0-rc.1', '1.0.0-beta.10')).toBe(1)
    })
  })

  describe('构建元数据不参与比较', () => {
    test('1.0.0+build.1 == 1.0.0+build.2', () => {
      expect(compareVersions('1.0.0+build.1', '1.0.0+build.2')).toBe(0)
    })
    test('1.0.0+build == 1.0.0', () => {
      expect(compareVersions('1.0.0+build', '1.0.0')).toBe(0)
    })
  })

  describe('综合边界场景（任务描述要求）', () => {
    test('1.0.0 < 1.0.1', () => {
      expect(compareVersions('1.0.0', '1.0.1')).toBe(-1)
    })
    test('1.2.0 < 1.10.0', () => {
      expect(compareVersions('1.2.0', '1.10.0')).toBe(-1)
    })
    test('1.0.0-beta.1 < 1.0.0', () => {
      expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1)
    })
    test('1.0.0 == 1.0.0', () => {
      expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    })
  })
})

describe('isCompatible', () => {
  test('currentVersion >= minRequiredVersion 返回 true', () => {
    expect(isCompatible('1.0.0', '1.0.0')).toBe(true)
    expect(isCompatible('1.0.1', '1.0.0')).toBe(true)
    expect(isCompatible('2.0.0', '1.0.0')).toBe(true)
  })

  test('currentVersion < minRequiredVersion 返回 false', () => {
    expect(isCompatible('0.9.0', '1.0.0')).toBe(false)
    expect(isCompatible('1.0.0-beta.1', '1.0.0')).toBe(false)
  })

  test('minRequiredVersion 为空时默认兼容', () => {
    expect(isCompatible('1.0.0', '')).toBe(true)
    expect(isCompatible('1.0.0', null)).toBe(true)
    expect(isCompatible('1.0.0', undefined)).toBe(true)
  })

  test('带预发布版本的兼容性判断', () => {
    expect(isCompatible('1.0.0-beta.1', '1.0.0-alpha.1')).toBe(true)
    expect(isCompatible('1.0.0-rc.1', '1.0.0-beta.1')).toBe(true)
  })

  test('minRequiredVersion 为纯空格时默认兼容', () => {
    expect(isCompatible('1.0.0', '   ')).toBe(true)
  })
})

describe('shouldSkipVersion', () => {
  test('版本在跳过列表中返回 true', () => {
    expect(shouldSkipVersion('1.0.0', ['1.0.0'])).toBe(true)
    expect(shouldSkipVersion('1.2.3', ['1.0.0', '1.2.3'])).toBe(true)
  })

  test('版本不在跳过列表中返回 false', () => {
    expect(shouldSkipVersion('1.0.0', ['1.0.1'])).toBe(false)
    expect(shouldSkipVersion('1.2.3', ['1.0.0'])).toBe(false)
  })

  test('空跳过列表返回 false', () => {
    expect(shouldSkipVersion('1.0.0', [])).toBe(false)
    expect(shouldSkipVersion('1.0.0', null)).toBe(false)
    expect(shouldSkipVersion('1.0.0', undefined)).toBe(false)
  })

  test('精确字符串匹配（不解析版本号）', () => {
    // 1.0.0 和 1.0.0+build 是不同字符串但语义相同
    expect(shouldSkipVersion('1.0.0', ['1.0.0'])).toBe(true)
    expect(shouldSkipVersion('1.0.0+build', ['1.0.0'])).toBe(false) // 字符串不同
  })
})
