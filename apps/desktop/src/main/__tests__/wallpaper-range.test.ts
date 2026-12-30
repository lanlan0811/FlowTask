import { describe, expect, it } from 'vitest'
import { parseWallpaperByteRange } from '../appearance/wallpaper-range'
import {
  parseWallpaperAssetRequest,
  parseWallpaperProbeRequest
} from '../appearance/wallpaper-asset-url'

describe('受控壁纸媒体范围与地址', () => {
  it('解析完整、首段、中段、开放尾段与后缀字节范围', () => {
    expect(parseWallpaperByteRange(null, 1000)).toBeNull()
    expect(parseWallpaperByteRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 })
    expect(parseWallpaperByteRange('bytes=400-599', 1000)).toEqual({
      start: 400,
      end: 599
    })
    expect(parseWallpaperByteRange('bytes=900-', 1000)).toEqual({
      start: 900,
      end: 999
    })
    expect(parseWallpaperByteRange('bytes=-100', 1000)).toEqual({
      start: 900,
      end: 999
    })
    expect(parseWallpaperByteRange('bytes=-5000', 1000)).toEqual({
      start: 0,
      end: 999
    })
    expect(parseWallpaperByteRange('bytes=990-2000', 1000)).toEqual({
      start: 990,
      end: 999
    })
  })

  it('拒绝多段、倒置、越界与非字节范围', () => {
    for (const value of [
      'items=0-10',
      'bytes=',
      'bytes=0-1,4-5',
      'bytes=1000-1001',
      'bytes=20-10',
      'bytes=-0',
      'bytes=abc-def',
      'bytes=1'
    ]) {
      expect(parseWallpaperByteRange(value, 1000)).toBe('invalid')
    }
    expect(parseWallpaperByteRange('bytes=0-0', 0)).toBe('invalid')
  })

  it('只解析受控资产地址与一次性探针地址', () => {
    expect(
      parseWallpaperAssetRequest(
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=video'
      )
    ).toEqual({
      id: 'i_0123456789abcdef0123456789abcdef',
      variant: 'video'
    })
    expect(
      parseWallpaperAssetRequest(
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=poster'
      )
    ).toMatchObject({ variant: 'poster' })
    expect(
      parseWallpaperAssetRequest(
        'flowtask-wallpaper://asset/i_0123456789abcdef0123456789abcdef?variant=../../x'
      )
    ).toBeNull()
    expect(
      parseWallpaperProbeRequest(
        `flowtask-wallpaper://probe/${'a'.repeat(32)}?variant=probe`
      )
    ).toEqual({ ticket: 'a'.repeat(32) })
    expect(
      parseWallpaperProbeRequest(
        `flowtask-wallpaper://probe/${'a'.repeat(32)}?variant=full`
      )
    ).toBeNull()
    expect(parseWallpaperProbeRequest('flowtask-wallpaper://probe/short?variant=probe')).toBeNull()
  })
})
