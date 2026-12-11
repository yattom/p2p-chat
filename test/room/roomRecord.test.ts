import { describe, expect, it } from 'vitest'
import { createIdentity } from '../../src/crypto/identity.ts'
import { buildSealedEvent } from '../../src/protocol/sealedEvent.ts'
import {
  createRoomRecord,
  exportRoom,
  grantForNewMember,
  identityOf,
  keyRingOf,
  parseRoomExport,
  recordFromGrant,
} from '../../src/room/roomRecord.ts'

describe('ルームの作成', () => {
  it('作成者だけがメンバーで、最初のキーを持つ', async () => {
    const record = await createRoomRecord('雑談部屋', 'アリス', ['wss://relay.example.com'])
    const me = identityOf(record)

    expect(record.start.members).toEqual([{ publicKey: me.publicKey, name: 'アリス' }])
    expect([...keyRingOf(record).keys()]).toEqual([record.start.keyTag])
  })
})

describe('承認を受け取って参加する', () => {
  it('承認者のメンバー一覧とキーから、参加後のルームができる', async () => {
    const alice = await createRoomRecord('雑談部屋', 'アリス', ['wss://relay.example.com'])
    const bob = createIdentity()
    const grant = grantForNewMember(alice, alice.start.members, { publicKey: bob.publicKey, name: 'ボブ' }, alice.start.keyTag)

    const record = await recordFromGrant(bob, 'ボブ', grant)

    expect(record.id).toBe(alice.id)
    expect(record.start.keyTag).toBe(alice.start.keyTag)
    expect(record.start.members.map((m) => m.name)).toEqual(['アリス', 'ボブ'])
  })
})

describe('エクスポートとインポート', () => {
  it('書き出したルームとイベントを読み戻せる', async () => {
    const record = await createRoomRecord('雑談部屋', 'アリス', ['wss://relay.example.com'])
    const key = keyRingOf(record).get(record.start.keyTag)!
    const event = await buildSealedEvent(identityOf(record), key, 'room', { type: 'message', text: 'やあ' })

    const parsed = parseRoomExport(exportRoom(record, [event]))

    expect(parsed?.record).toEqual(record)
    expect(parsed?.events.map((e) => e.id)).toEqual([event.id])
  })

  it('形式の違うファイルは読めないと判定する', () => {
    expect(parseRoomExport('{"format":"something-else"}')).toBeNull()
    expect(parseRoomExport('壊れたJSON')).toBeNull()
  })
})

