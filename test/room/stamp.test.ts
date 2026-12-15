import { describe, expect, it } from 'vitest'
import { lastStampOf, nextStamp } from '../../src/room/stamp.ts'
import type { RoomEntry } from '../../src/room/roomState.ts'

function message(author: string, createdAt: number, seq: number): RoomEntry {
  return { keyTag: 'key-1', event: { id: `${author}-${seq}`, author, createdAt, seq, payload: { type: 'message', text: '' } } }
}

describe('送信するイベントの時刻と番号', () => {
  it('番号は1ずつ増え、時刻は今の時刻になる', () => {
    expect(nextStamp({ createdAt: 10, seq: 3 }, 20)).toEqual({ createdAt: 20, seq: 4 })
  })

  it('時計が戻っても、前に送った時刻より前にはならない', () => {
    expect(nextStamp({ createdAt: 10, seq: 3 }, 5)).toEqual({ createdAt: 10, seq: 4 })
  })

  it('開き直したときは、自分が送ったイベントの続きから始める', () => {
    const entries = [message('me', 10, 2), message('me', 12, 1), message('other', 99, 99)]
    expect(lastStampOf('me', entries)).toEqual({ createdAt: 12, seq: 2 })
    expect(lastStampOf('me', [])).toEqual({ createdAt: 0, seq: 0 })
  })
})
