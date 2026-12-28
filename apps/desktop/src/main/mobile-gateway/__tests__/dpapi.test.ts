import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { WindowsDpapiProtector } from '../dpapi'

const windowsIt = process.platform === 'win32' ? it : it.skip

describe('Windows DPAPI 保护', () => {
  windowsIt('加密后可由当前用户解密，密文不含明文', async () => {
    const protector = new WindowsDpapiProtector()
    const plaintext = randomBytes(48)
    const sealed = await protector.protect(plaintext)
    expect(sealed.length).toBeGreaterThan(0)
    expect(sealed.equals(plaintext)).toBe(false)
    expect(sealed.toString('base64')).not.toContain(plaintext.toString('base64'))
    const unsealed = await protector.unprotect(sealed)
    expect(unsealed.equals(plaintext)).toBe(true)
  })

  windowsIt('损坏的 DPAPI 密文 fail closed', async () => {
    const protector = new WindowsDpapiProtector()
    const plaintext = randomBytes(32)
    const sealed = await protector.protect(plaintext)
    const tampered = Buffer.from(sealed)
    tampered[0] = (tampered[0]! + 1) & 0xff
    await expect(protector.unprotect(tampered)).rejects.toMatchObject({
      code: 'TLS_UNAVAILABLE'
    })
  })
})
