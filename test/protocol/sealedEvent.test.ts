import { describe, expect, it } from 'vitest'
import { finalizeEvent } from 'nostr-tools/pure'
import { createIdentity } from '../../src/crypto/identity.ts'
import { deriveTag, encryptWithSecret, generateSecret } from '../../src/crypto/secretKey.ts'
import { buildSealedEvent, readSealedEvent } from '../../src/protocol/sealedEvent.ts'
import { config } from '../../src/config.ts'

describe('ルームキーで封をしたイベント', () => {
  it('本文メッセージをイベントにして、同じルームキーで読み戻せる', async () => {
    const alice = createIdentity()
    const roomKey = generateSecret()
    const event = await buildSealedEvent(alice, roomKey, 'room', { type: 'message', text: 'やあ' }, { createdAt: 10, seq: 3 })

    const read = await readSealedEvent(roomKey, event)

    expect(read).toEqual({
      id: event.id,
      author: alice.publicKey,
      createdAt: 10,
      seq: 3,
      payload: { type: 'message', text: 'やあ' },
    })
  })

  it('番号のない過去のイベントは、番号を 0 として読む', async () => {
    const roomKey = generateSecret()
    const event = await buildSealedEvent(createIdentity(), roomKey, 'room', { type: 'message', text: 'やあ' })
    expect((await readSealedEvent(roomKey, event))?.seq).toBe(0)
  })

  it('イベントにはルームキーのタグが付き、本文は平文で含まれない', async () => {
    const roomKey = generateSecret()
    const event = await buildSealedEvent(createIdentity(), roomKey, 'room', { type: 'message', text: 'やあ' })

    expect(event.kind).toBe(config.eventKind)
    expect(event.tags).toEqual([[config.tagName, await deriveTag(roomKey, 'room')]])
    expect(event.content).not.toContain('やあ')
  })

  it('違うキーでは読めない', async () => {
    const event = await buildSealedEvent(createIdentity(), generateSecret(), 'room', { type: 'message', text: 'やあ' })
    expect(await readSealedEvent(generateSecret(), event)).toBeNull()
  })

  it('バージョンが違うペイロードは読まずに無視する', async () => {
    const alice = createIdentity()
    const roomKey = generateSecret()
    const content = await encryptWithSecret(roomKey, JSON.stringify({ v: 999, type: 'message', text: 'やあ' }))
    const event = finalizeEvent({ kind: config.eventKind, created_at: 1, tags: [], content }, alice.secretKey)

    expect(await readSealedEvent(roomKey, event)).toBeNull()
  })

  it('署名が正しくないイベントは無視する', async () => {
    const roomKey = generateSecret()
    const event = await buildSealedEvent(createIdentity(), roomKey, 'room', { type: 'message', text: 'やあ' })
    const forged = { ...event, pubkey: createIdentity().publicKey }

    expect(await readSealedEvent(roomKey, forged)).toBeNull()
  })
})
