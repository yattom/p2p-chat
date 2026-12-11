// 招待リンクを受け取った人の参加申請と、メンバーによる承認。
// どちらも招待シークレットで封をし、招待のタグで探せるようにする。
import type { Event } from 'nostr-tools/pure'
import { decryptFromSender, encryptForRecipient, type Identity } from '../crypto/identity.ts'
import type { RoomGrant } from './payloads.ts'
import { buildSealedEvent, readSealedEvent } from './sealedEvent.ts'

export function buildJoinRequest(requester: Identity, inviteSecret: Uint8Array, name: string): Promise<Event> {
  return buildSealedEvent(requester, inviteSecret, 'invite', { type: 'join-request', name })
}

export function buildJoinGrant(
  approver: Identity,
  inviteSecret: Uint8Array,
  request: Pick<Event, 'id' | 'pubkey'>,
  grant: RoomGrant,
): Promise<Event> {
  const wrap = encryptForRecipient(approver, request.pubkey, JSON.stringify(grant))
  return buildSealedEvent(approver, inviteSecret, 'invite', { type: 'join-grant', requestId: request.id, wrap })
}

export async function readJoinGrant(
  requester: Identity,
  inviteSecret: Uint8Array,
  event: Event,
): Promise<RoomGrant | null> {
  const sealed = await readSealedEvent(inviteSecret, event)
  if (sealed?.payload.type !== 'join-grant') return null
  try {
    return JSON.parse(decryptFromSender(requester, sealed.author, sealed.payload.wrap)) as RoomGrant
  } catch {
    return null
  }
}
