// 招待リンクから参加申請を出し、承認を待つ処理。
import { bytesToHex, hexToBytes } from '../crypto/encoding.ts'
import { createIdentity, identityFromSecretKey } from '../crypto/identity.ts'
import { deriveTag } from '../crypto/secretKey.ts'
import { decodeInvite } from '../protocol/inviteLink.ts'
import { buildJoinRequest, readJoinGrant } from '../protocol/joining.ts'
import { recordFromGrant } from '../room/roomRecord.ts'
import { store, type PendingJoin } from '../store/db.ts'
import { publish, subscribeTags } from '../transport/relays.ts'

export async function requestToJoin(inviteToken: string, myName: string): Promise<PendingJoin> {
  const invite = decodeInvite(inviteToken)
  if (!invite) throw new Error('招待リンクを読めない')
  const me = createIdentity()
  const request = await buildJoinRequest(me, hexToBytes(invite.secret), myName)
  const join: PendingJoin = {
    inviteToken,
    secretKey: bytesToHex(me.secretKey),
    myName,
    requestId: request.id,
    roomName: invite.roomName,
  }
  await store.putJoin(join)
  const accepted = await publish(invite.relays, request)
  if (accepted === 0) throw new Error('どのリレーにも参加申請を届けられなかった')
  return join
}

// 承認が届いたらルームを保存し、ルームの ID を onJoined に渡す。戻り値を呼ぶと待つのをやめる。
export function waitForGrant(join: PendingJoin, onJoined: (roomId: string) => void): () => void {
  const invite = decodeInvite(join.inviteToken)
  if (!invite) return () => {}
  const me = identityFromSecretKey(hexToBytes(join.secretKey))
  const secret = hexToBytes(invite.secret)
  let stop = () => {}
  let done = false
  void deriveTag(secret, 'invite').then((tag) => {
    stop = subscribeTags(invite.relays, [tag], async (event) => {
      if (done) return
      const grant = await readJoinGrant(me, secret, event)
      if (!grant) return
      done = true
      stop()
      await store.putRoom(await recordFromGrant(me, join.myName, grant))
      await store.deleteJoin(join.inviteToken)
      onJoined(grant.roomId)
    })
  })
  return () => stop()
}
