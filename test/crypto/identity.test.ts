import { describe, expect, it } from 'vitest'
import { createIdentity, decryptFromSender, encryptForRecipient } from '../../src/crypto/identity.ts'

describe('個別の暗号化（相手の公開鍵宛て）', () => {
  it('相手の公開鍵宛てに暗号化したものを、相手の秘密鍵で復号できる', () => {
    const alice = createIdentity()
    const bob = createIdentity()
    const encrypted = encryptForRecipient(alice, bob.publicKey, '秘密の話')
    expect(decryptFromSender(bob, alice.publicKey, encrypted)).toBe('秘密の話')
  })

  it('第三者の秘密鍵では復号できない', () => {
    const alice = createIdentity()
    const bob = createIdentity()
    const eve = createIdentity()
    const encrypted = encryptForRecipient(alice, bob.publicKey, '秘密の話')
    expect(() => decryptFromSender(eve, alice.publicKey, encrypted)).toThrow()
  })
})
