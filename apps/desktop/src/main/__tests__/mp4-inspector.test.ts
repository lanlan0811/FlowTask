import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Mp4InspectionError, inspectMp4File } from '../appearance/mp4-inspector'

const fixtures = fileURLToPath(new URL('./fixtures/appearance', import.meta.url))
const fixture = (name: string) => path.join(fixtures, name)
const temporaryDirs: string[] = []

afterEach(async () => {
  for (const dir of temporaryDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('MP4 容器与资源护栏预检', () => {
  it('读取真实 H.264 样本的分辨率、时长、帧率和编码', async () => {
    await expect(inspectMp4File(fixture('sample.mp4'))).resolves.toMatchObject({
      width: 320,
      height: 180,
      durationMs: 1000,
      frameRate: 15
    })
    expect((await inspectMp4File(fixture('sample.mp4'))).codec).toMatch(/^avc1\./)
  })

  it('拒绝非 MP4、截断文件与无视频轨容器', async () => {
    await expect(inspectMp4File(fixture('base.png'))).rejects.toMatchObject({
      reason: 'invalid-mp4'
    })
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-mp4-inspect-'))
    temporaryDirs.push(dir)
    const truncated = path.join(dir, 'truncated.mp4')
    const bytes = await fs.readFile(fixture('sample.mp4'))
    await fs.writeFile(truncated, bytes.subarray(0, 96))
    await expect(inspectMp4File(truncated)).rejects.toMatchObject({ reason: 'invalid-mp4' })
    await expect(inspectMp4File(fixture('audio-only.mp4'))).rejects.toMatchObject({
      reason: 'no-video-track'
    })
  })

  it('拒绝加密、外部数据引用和超过资源护栏的视频', async () => {
    const cases: Array<[string, string]> = [
      ['encrypted.mp4', 'encrypted-video'],
      ['external-reference.mp4', 'external-data-reference'],
      ['long.mp4', 'duration-too-long'],
      ['large-edge.mp4', 'dimensions-too-large'],
      ['high-fps.mp4', 'frame-rate-too-high']
    ]
    for (const [file, reason] of cases) {
      const error = await inspectMp4File(fixture(file)).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(Mp4InspectionError)
      expect((error as Mp4InspectionError).reason).toBe(reason)
    }
  })
})
