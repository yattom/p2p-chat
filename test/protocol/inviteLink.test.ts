import { describe, expect, it } from 'vitest'
import { decodeInvite, encodeInvite, isInviteExpired, type Invite } from '../../src/protocol/inviteLink.ts'

const invite: Invite = {
  secret: 'ab'.repeat(32),
  expiresAt: 2_000_000_000,
  roomName: '雑談部屋',
  relays: ['wss://relay.example.com'],
}

describe('招待リンク', () => {
  it('招待情報をリンク用の文字列にして読み戻せる', () => {
    const token = encodeInvite(invite)
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeInvite(token)).toEqual(invite)
  })

  it('壊れた文字列は読めないと判定する', () => {
    expect(decodeInvite('壊れた')).toBeNull()
    expect(decodeInvite(encodeInvite(invite).slice(0, 10))).toBeNull()
  })

  it('期限を過ぎた招待は期限切れと判定する', () => {
    expect(isInviteExpired(invite, invite.expiresAt - 1)).toBe(false)
    expect(isInviteExpired(invite, invite.expiresAt)).toBe(true)
  })
})
