import { describe, expect, it } from 'vitest'
import { computeRoomState, type RoomEntry, type RoomStart } from '../../src/room/roomState.ts'
import type { Payload } from '../../src/protocol/payloads.ts'

const alice = { publicKey: 'pk-alice', name: 'アリス' }
const bob = { publicKey: 'pk-bob', name: 'ボブ' }
const carol = { publicKey: 'pk-carol', name: 'キャロル' }

function entry(keyTag: string, id: string, author: string, createdAt: number, payload: Payload, seq = 0): RoomEntry {
  return { keyTag, event: { id, author, createdAt, seq, payload } }
}

const startByAlice: RoomStart = { keyTag: 'key-1', members: [alice], myPublicKey: alice.publicKey }

describe('ルームの状態', () => {
  it('作成直後のメンバーは作成者だけで、現在のキーは最初のキー', () => {
    const state = computeRoomState(startByAlice, [], 0)
    expect(state.members).toEqual([alice])
    expect(state.currentKeyTag).toBe('key-1')
  })

  it('参加の通知でメンバーが増える', () => {
    const entries = [entry('key-1', 'e1', alice.publicKey, 10, { type: 'member-joined', member: bob })]
    expect(computeRoomState(startByAlice, entries, 0).members).toEqual([alice, bob])
  })

  it('番号が同じメッセージは時刻順に並ぶ', () => {
    const entries = [
      entry('key-1', 'e2', bob.publicKey, 20, { type: 'message', text: '二つ目' }),
      entry('key-1', 'e1', alice.publicKey, 10, { type: 'message', text: '一つ目' }),
    ]
    const state = computeRoomState(startByAlice, entries, 0)
    expect(state.messages.map((m) => m.text)).toEqual(['一つ目', '二つ目'])
    expect(state.messages[0]).toEqual({ id: 'e1', author: alice.publicKey, createdAt: 10, text: '一つ目' })
  })

  it('メッセージに添付された画像が入る', () => {
    const image = { mediaType: 'image/webp', data: 'AAAA' }
    const entries = [entry('key-1', 'e1', alice.publicKey, 10, { type: 'message', text: '', image })]
    expect(computeRoomState(startByAlice, entries, 0).messages[0].image).toEqual(image)
  })

  it('添付された画像の形式が正しくなければ、本文だけを扱う', () => {
    for (const image of [null, 'x', { mediaType: 'text/html', data: 'AAAA' }, { mediaType: 'image/png', data: 1 }]) {
      const payload = { type: 'message', text: 'やあ', image } as unknown as Payload
      const [message] = computeRoomState(startByAlice, [entry('key-1', 'e1', alice.publicKey, 10, payload)], 0).messages
      expect(message.text).toBe('やあ')
      expect(message.image).toBeUndefined()
    }
  })

  it('メッセージは、時刻が前後していても番号の順に並ぶ', () => {
    const entries = [
      entry('key-1', 'a', alice.publicKey, 15, { type: 'message', text: 'もう一度質問' }, 10),
      entry('key-1', 'b', bob.publicKey, 5, { type: 'message', text: '返事' }, 9),
      entry('key-1', 'c', alice.publicKey, 10, { type: 'message', text: '質問' }, 8),
    ]
    const state = computeRoomState(startByAlice, entries, 0)
    expect(state.messages.map((m) => m.text)).toEqual(['質問', '返事', 'もう一度質問'])
    expect(state.lastSeq).toBe(10)
  })

  it('同じ時刻の参加通知と切り替えは、送った番号の順に反映する', () => {
    const entries = [
      entry('key-1', 'a', alice.publicKey, 10, {
        type: 'rekey', newKeyTag: 'key-2', members: [alice], wraps: { [alice.publicKey]: 'w' },
      }, 2),
      entry('key-1', 'b', alice.publicKey, 10, { type: 'member-joined', member: bob }, 1),
    ]
    expect(computeRoomState(startByAlice, entries, 0).members).toEqual([alice])
  })
})

describe('キーの切り替え（BAN）', () => {
  const start: RoomStart = { keyTag: 'key-1', members: [alice, bob, carol], myPublicKey: alice.publicKey }

  it('切り替えで現在のキーとメンバーが切り替え後のものになる', () => {
    const entries = [
      entry('key-1', 'r1', alice.publicKey, 10, {
        type: 'rekey', newKeyTag: 'key-2', members: [alice, bob], wraps: { [alice.publicKey]: 'w', [bob.publicKey]: 'w' },
      }),
    ]
    const state = computeRoomState(start, entries, 0)
    expect(state.currentKeyTag).toBe('key-2')
    expect(state.members).toEqual([alice, bob])
  })

  it('同じキーからの切り替えが2つあれば、先に投稿された方を採用する', () => {
    const entries = [
      entry('key-1', 'r-late', bob.publicKey, 20, {
        type: 'rekey', newKeyTag: 'key-late', members: [alice, bob], wraps: { [alice.publicKey]: 'w', [bob.publicKey]: 'w' },
      }),
      entry('key-1', 'r-early', carol.publicKey, 10, {
        type: 'rekey', newKeyTag: 'key-early', members: [alice, carol], wraps: { [alice.publicKey]: 'w', [carol.publicKey]: 'w' },
      }),
    ]
    const state = computeRoomState(start, entries, 0)
    expect(state.currentKeyTag).toBe('key-early')
    expect(state.members).toEqual([alice, carol])
  })

  it('外されたメンバーの名前も、過去のメッセージの表示用に残る', () => {
    const entries = [
      entry('key-1', 'r1', alice.publicKey, 10, {
        type: 'rekey', newKeyTag: 'key-2', members: [alice], wraps: { [alice.publicKey]: 'w' },
      }),
    ]
    expect(computeRoomState(start, entries, 0).names).toEqual({
      [alice.publicKey]: 'アリス', [bob.publicKey]: 'ボブ', [carol.publicKey]: 'キャロル',
    })
  })

  it('採用された切り替えに自分が含まれていなければ、BANされた状態になる', () => {
    const entries = [
      entry('key-1', 'r1', bob.publicKey, 10, {
        type: 'rekey', newKeyTag: 'key-2', members: [bob, carol], wraps: { [bob.publicKey]: 'w', [carol.publicKey]: 'w' },
      }),
    ]
    const state = computeRoomState(start, entries, 0)
    expect(state.currentKeyTag).toBeNull()
    expect(state.banned).toBe(true)
  })
})

describe('不正な切り替え', () => {
  it('切り替え先が前のキーに戻る内容でも、計算が止まる', () => {
    const entries = [
      entry('key-1', 'r1', alice.publicKey, 10, {
        type: 'rekey', newKeyTag: 'key-1', members: [alice], wraps: { [alice.publicKey]: 'w' },
      }),
    ]
    expect(computeRoomState(startByAlice, entries, 0).currentKeyTag).toBe('key-1')
  })
})

describe('招待', () => {
  it('期限内の招待だけを有効な招待として扱う', () => {
    const entries = [
      entry('key-1', 'i1', alice.publicKey, 10, { type: 'invite', secret: 'secret-old', expiresAt: 100 }),
      entry('key-1', 'i2', alice.publicKey, 20, { type: 'invite', secret: 'secret-new', expiresAt: 300 }),
    ]
    const state = computeRoomState(startByAlice, entries, 200)
    expect(state.activeInvites).toEqual([{ secret: 'secret-new', expiresAt: 300, createdBy: alice.publicKey }])
  })
})
