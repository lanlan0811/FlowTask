import { describe, expect, it } from 'vitest'
import {
  checkForUpdate,
  compareVersions,
  createUpdateSources,
  probeSource
} from '../updater-core'

/**
 * 真实网络验证（默认跳过，仅在显式设置 FLOWTASK_UPDATER_LIVE=1 时运行）：
 * FLOWTASK_UPDATER_LIVE=1 npx vitest run apps/desktop/src/main/__tests__/updater-live.test.ts
 * 用于人工核实现网 GitHub / GitCode Release 响应结构、可达性与选源结果。
 */
const runLive = process.env.FLOWTASK_UPDATER_LIVE === '1'

describe.skipIf(!runLive)('真实 GitHub / GitCode 更新源探测', () => {
  it('探测两源真实 Release、解析字段并按可达最高版本选择', async () => {
    const sources = createUpdateSources()
    const fetchImpl = (url: string, init?: RequestInit) => fetch(url, init)
    const [github, gitcode] = await Promise.all([
      probeSource(sources.github, fetchImpl, 15_000),
      probeSource(sources.gitcode, fetchImpl, 15_000)
    ])
    console.log('[updater-live] github', JSON.stringify({ ...github, releases: github.releases.length }))
    console.log('[updater-live] gitcode', JSON.stringify({ ...gitcode, releases: gitcode.releases.length }))
    // GitHub 未认证 API 存在共享 IP 限流（HTTP 403），此时应能回退到另一个源。
    expect(github.available || gitcode.available).toBe(true)
    if (github.available) {
      expect(github.releases.every((release) => /^\d+\.\d+\.\d+$/.test(release.version))).toBe(true)
      const githubLatest = github.releases.find((release) => release.version === '2.2.2')
      expect(githubLatest?.notes).toContain('v2.2.2')
      expect(githubLatest?.assets.some((asset) => asset.name === 'FlowTask-2.2.2-x64.exe')).toBe(true)
    }
    if (gitcode.available) {
      expect(gitcode.releases.every((release) => /^\d+\.\d+\.\d+$/.test(release.version))).toBe(true)
      expect(
        gitcode.releases.every((release) =>
          release.assets.every((asset) => !asset.url.includes('/archive/'))
        )
      ).toBe(true)
      expect(gitcode.releases.some((release) => release.version === '2.2.2')).toBe(true)
    }

    let highest: string | null = null
    for (const probe of [github, gitcode]) {
      for (const release of probe.releases) {
        if (!highest || compareVersions(release.version, highest) > 0) {
          highest = release.version
        }
      }
    }
    expect(highest).not.toBeNull()
    const upToDate = await checkForUpdate({
      currentVersion: highest!,
      preference: 'auto',
      fetchImpl,
      timeoutMs: 15_000
    })
    expect(upToDate.probes).toHaveLength(2)
    expect(upToDate.plan).toBeNull()
    expect(upToDate.error).toBeNull()
    console.log('[updater-live] highest reachable stable version =', highest)
  })
})
