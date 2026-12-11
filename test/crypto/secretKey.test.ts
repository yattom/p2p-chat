import { describe, expect, it } from 'vitest'
import { decryptWithSecret, deriveTag, encryptWithSecret, generateSecret } from '../../src/crypto/secretKey.ts'

describe('ルームキー（共有シークレット）での暗号化', () => {
  it('暗号化したものを同じキーで復号できる', async () => {
    const key = generateSecret()
    const encrypted = await encryptWithSecret(key, 'こんにちは')
    expect(await decryptWithSecret(key, encrypted)).toBe('こんにちは')
  })

  it('違うキーでは復号できない', async () => {
    const encrypted = await encryptWithSecret(generateSecret(), 'こんにちは')
    await expect(decryptWithSecret(generateSecret(), encrypted)).rejects.toThrow()
  })

  it('同じ平文でも暗号文は毎回変わる', async () => {
    const key = generateSecret()
    const first = await encryptWithSecret(key, 'こんにちは')
    const second = await encryptWithSecret(key, 'こんにちは')
    expect(first).not.toBe(second)
  })
})

describe('シークレットから導くタグ', () => {
  it('同じキーなら同じタグ、違うキーなら違うタグになる', async () => {
    const key = generateSecret()
    expect(await deriveTag(key, 'room')).toBe(await deriveTag(key, 'room'))
    expect(await deriveTag(key, 'room')).not.toBe(await deriveTag(generateSecret(), 'room'))
  })

  it('用途が違えば同じシークレットでも違うタグになる', async () => {
    const secret = generateSecret()
    expect(await deriveTag(secret, 'room')).not.toBe(await deriveTag(secret, 'invite'))
  })
})
