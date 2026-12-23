import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DshDesktopStatusService } from '../dsh-desktop-status'

const live = process.env.FLOWTASK_DSH_LIVE_STATUS === '1' ? describe : describe.skip

live('当前机器上真实 DSH Desktop 的只读发现', () => {
  it('从运行 Host 识别同一安装与 profile，不修改任何 DSH 文件', async () => {
    const service = new DshDesktopStatusService({
      pluginDirectory: path.join(process.cwd(), 'packages', 'dsh-brainstorm-plugin')
    })
    const context = await service.inspect({ fresh: true })
    expect(context.status.state).toBe('ready')
    expect(context.status.desktopVersion).toBe('0.3.0-rc.4')
    expect(context.target?.source).toBe('running')
    expect(context.target?.executablePath).toMatch(/DeepSeek Harness\.exe$/i)
    expect(path.basename(context.target?.profileDir ?? '')).toBe('desktop')
    expect(context.target?.cliPath).toContain('dsh-desktop-host')
    console.log('DSH live discovery:', JSON.stringify(context, null, 2))
  })
})
