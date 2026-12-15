import { describe, expect, it } from 'vitest'
import { findPendingJoinRequests, type InviteEntry } from '../../src/room/joinRequests.ts'
import type { ActiveInvite } from '../../src/room/roomState.ts'

const alice = { publicKey: 'pk-alice', name: 'アリス' }
const invite: ActiveInvite = { secret: 'secret-1', expiresAt: 100, createdBy: alice.publicKey }

function request(id: string, author: string, createdAt: number, name: string): InviteEntry {
  return { inviteSecret: 'secret-1', event: { id, author, createdAt, seq: 0, payload: { type: 'join-request', name } } }
}

describe('保留中の参加申請', () => {
  it('有効な招待への申請が保留一覧に出る', () => {
    const pending = findPendingJoinRequests([invite], [request('q1', 'pk-bob', 50, 'ボブ')], [alice])
    expect(pending).toEqual([{ requestId: 'q1', publicKey: 'pk-bob', name: 'ボブ', inviteSecret: 'secret-1' }])
  })

  it('承認済みの申請は保留一覧に出ない', () => {
    const grant: InviteEntry = {
      inviteSecret: 'secret-1',
      event: { id: 'g1', author: alice.publicKey, createdAt: 60, seq: 0, payload: { type: 'join-grant', requestId: 'q1', wrap: 'w' } },
    }
    expect(findPendingJoinRequests([invite], [request('q1', 'pk-bob', 50, 'ボブ'), grant], [alice])).toEqual([])
  })

  it('期限が過ぎてから出された申請と、有効でない招待への申請は出ない', () => {
    const late = request('q1', 'pk-bob', 100, 'ボブ')
    const otherInvite = { ...request('q2', 'pk-carol', 50, 'キャロル'), inviteSecret: 'secret-expired' }
    expect(findPendingJoinRequests([invite], [late, otherInvite], [alice])).toEqual([])
  })

  it('すでにメンバーの人からの申請は出ない', () => {
    const bob = { publicKey: 'pk-bob', name: 'ボブ' }
    expect(findPendingJoinRequests([invite], [request('q1', 'pk-bob', 50, 'ボブ')], [alice, bob])).toEqual([])
  })
})
