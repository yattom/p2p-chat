import { describe, expect, it } from 'vitest'
import { config } from '../../src/config.ts'
import { createIdentity } from '../../src/crypto/identity.ts'
import { generateSecret } from '../../src/crypto/secretKey.ts'
import { buildImage, imageUrl } from '../../src/protocol/image.ts'
import { buildSealedEvent } from '../../src/protocol/sealedEvent.ts'

describe('添付する画像', () => {
  it('画像を添付の形式にして、表示用の URL にできる', () => {
    const image = buildImage('image/svg+xml', new TextEncoder().encode('<svg/>'))
    expect(image).toEqual({ mediaType: 'image/svg+xml', data: btoa('<svg/>') })
    expect(imageUrl(image)).toBe(`data:image/svg+xml;base64,${btoa('<svg/>')}`)
  })

  it('上限を超える画像は添付できない', () => {
    expect(() => buildImage('image/png', new Uint8Array(config.maxImageBytes))).not.toThrow()
    expect(() => buildImage('image/png', new Uint8Array(config.maxImageBytes + 1))).toThrow()
  })

  it('対応していない種類は添付できない', () => {
    expect(() => buildImage('text/html', new Uint8Array(1))).toThrow()
  })

  it('上限いっぱいの画像と1000文字の本文でも、イベントがリレーの既定の上限に収まる', async () => {
    const image = buildImage('image/svg+xml', new Uint8Array(config.maxImageBytes))
    const payload = { type: 'message', text: 'あ'.repeat(1000), image } as const
    const event = await buildSealedEvent(createIdentity(), generateSecret(), 'room', payload, { createdAt: 1, seq: 1 })
    expect(JSON.stringify(event).length).toBeLessThan(65536)
  })
})
