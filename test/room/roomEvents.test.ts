import { describe, expect, it } from 'vitest'
import { createIdentity } from '../../src/crypto/identity.ts'
import { deriveTag, generateSecret } from '../../src/crypto/secretKey.ts'
import { buildSealedEvent } from '../../src/protocol/sealedEvent.ts'
import { buildRekey, decodeRoomEvents } from '../../src/room/roomEvents.ts'

describe('ルームのイベントの読み取り', () => {
  it('知っているキーのイベントを読み、どのキーで読めたかを添える', async () => {
    const alice = createIdentity()
    const key = generateSecret()
    const tag = await deriveTag(key, 'room')
    const event = await buildSealedEvent(alice, key, 'room', { type: 'message', text: 'やあ' })

    const { entries } = await decodeRoomEvents(alice, new Map([[tag, key]]), [event])

    expect(entries.map((e) => [e.keyTag, e.event.payload])).toEqual([[tag, { type: 'message', text: 'やあ' }]])
  })
})

describe('キーの切り替え', () => {
  it('残るメンバーは新しいキーを受け取り、新しいキーのメッセージも読める', async () => {
    const alice = createIdentity()
    const bob = createIdentity()
    const oldKey = generateSecret()
    const { event: rekey, newKey } = await buildRekey(alice, oldKey, [
      { publicKey: alice.publicKey, name: 'アリス' },
      { publicKey: bob.publicKey, name: 'ボブ' },
    ])
    const message = await buildSealedEvent(alice, newKey, 'room', { type: 'message', text: '新しいキーで' })

    const { entries, keys } = await decodeRoomEvents(bob, new Map([[await deriveTag(oldKey, 'room'), oldKey]]), [
      message,
      rekey,
    ])

    expect(keys.get(await deriveTag(newKey, 'room'))).toEqual(newKey)
    expect(entries.map((e) => e.event.payload.type).sort()).toEqual(['message', 'rekey'])
  })

  it('外されたメンバーは新しいキーのメッセージを読めない', async () => {
    const alice = createIdentity()
    const carol = createIdentity()
    const oldKey = generateSecret()
    const { event: rekey, newKey } = await buildRekey(alice, oldKey, [{ publicKey: alice.publicKey, name: 'アリス' }])
    const message = await buildSealedEvent(alice, newKey, 'room', { type: 'message', text: '新しいキーで' })

    const { entries, keys } = await decodeRoomEvents(carol, new Map([[await deriveTag(oldKey, 'room'), oldKey]]), [
      message,
      rekey,
    ])

    expect(keys.size).toBe(1)
    expect(entries.map((e) => e.event.payload.type)).toEqual(['rekey'])
  })
})
