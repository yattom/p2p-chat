import { describe, expect, it } from 'vitest'
import { createIdentity } from '../../src/crypto/identity.ts'
import { generateSecret } from '../../src/crypto/secretKey.ts'
import { buildJoinGrant, buildJoinRequest, readJoinGrant } from '../../src/protocol/joining.ts'
import { readSealedEvent } from '../../src/protocol/sealedEvent.ts'
import type { RoomGrant } from '../../src/protocol/payloads.ts'

const grant: RoomGrant = {
  roomId: 'room-1',
  roomName: '雑談部屋',
  relays: ['wss://relay.example.com'],
  key: 'cd'.repeat(32),
  members: [{ publicKey: 'pk-alice', name: 'アリス' }],
}

describe('参加申請', () => {
  it('参加申請を招待シークレットで作り、同じシークレットで読み戻せる', async () => {
    const bob = createIdentity()
    const inviteSecret = generateSecret()
    const event = await buildJoinRequest(bob, inviteSecret, 'ボブ')

    const read = await readSealedEvent(inviteSecret, event)

    expect(read?.author).toBe(bob.publicKey)
    expect(read?.payload).toEqual({ type: 'join-request', name: 'ボブ' })
  })
})

describe('参加の承認（ルームキーの受け渡し）', () => {
  it('承認は申請者の秘密鍵で読める', async () => {
    const alice = createIdentity()
    const bob = createIdentity()
    const inviteSecret = generateSecret()
    const request = await buildJoinRequest(bob, inviteSecret, 'ボブ')
    const event = await buildJoinGrant(alice, inviteSecret, request, grant)

    expect(await readJoinGrant(bob, inviteSecret, event)).toEqual(grant)
  })

  it('申請者以外は、招待シークレットを知っていても読めない', async () => {
    const alice = createIdentity()
    const bob = createIdentity()
    const eve = createIdentity()
    const inviteSecret = generateSecret()
    const request = await buildJoinRequest(bob, inviteSecret, 'ボブ')
    const event = await buildJoinGrant(alice, inviteSecret, request, grant)

    expect(await readJoinGrant(eve, inviteSecret, event)).toBeNull()
  })
})
