// 招待のやり取りから、まだ承認されていない参加申請を探す。
import type { Member } from '../protocol/payloads.ts'
import type { SealedEvent } from '../protocol/sealedEvent.ts'
import type { ActiveInvite } from './roomState.ts'

// どの招待シークレットで読めたかを添えたイベント
export type InviteEntry = { inviteSecret: string; event: SealedEvent }

export type PendingJoinRequest = { requestId: string; publicKey: string; name: string; inviteSecret: string }

export function findPendingJoinRequests(
  activeInvites: ActiveInvite[],
  entries: InviteEntry[],
  members: Member[],
): PendingJoinRequest[] {
  const grantedRequestIds = new Set(
    entries.flatMap(({ event }) => (event.payload.type === 'join-grant' ? [event.payload.requestId] : [])),
  )
  const memberKeys = new Set(members.map((m) => m.publicKey))
  return entries.flatMap(({ inviteSecret, event }) => {
    const invite = activeInvites.find((i) => i.secret === inviteSecret)
    if (event.payload.type !== 'join-request' || !invite) return []
    if (event.createdAt >= invite.expiresAt) return []
    if (grantedRequestIds.has(event.id) || memberKeys.has(event.author)) return []
    return [{ requestId: event.id, publicKey: event.author, name: event.payload.name, inviteSecret }]
  })
}
