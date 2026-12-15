// イベントの中身（暗号化される部分）の形式。
// 形式を互換性なく変えるときは PROTOCOL_VERSION を上げる。古い版のイベントは読まずに無視される。
export const PROTOCOL_VERSION = 1

export type Member = { publicKey: string; name: string }

// ルームキーで封をするもの
// data は base64
export type ImageAttachment = { mediaType: string; data: string }
export type MessagePayload = { type: 'message'; text: string; image?: ImageAttachment }
export type MemberJoinedPayload = { type: 'member-joined'; member: Member }
export type InvitePayload = { type: 'invite'; secret: string; expiresAt: number }
export type RekeyPayload = {
  type: 'rekey'
  // 切り替え後のキーのタグ。どの切り替えを採用したかを見分けるのに使う
  newKeyTag: string
  // 切り替え後のメンバー
  members: Member[]
  // メンバーの公開鍵 → そのメンバー宛てに暗号化した NewKeyGrant
  wraps: Record<string, string>
}

// 招待シークレットで封をするもの
export type JoinRequestPayload = { type: 'join-request'; name: string }
export type JoinGrantPayload = {
  type: 'join-grant'
  requestId: string
  // 申請者宛てに暗号化した RoomGrant
  wrap: string
}

export type Payload =
  | MessagePayload
  | MemberJoinedPayload
  | InvitePayload
  | RekeyPayload
  | JoinRequestPayload
  | JoinGrantPayload

// 個別に暗号化して渡すもの
export type NewKeyGrant = { key: string }
export type RoomGrant = {
  roomId: string
  roomName: string
  relays: string[]
  key: string
  members: Member[]
}
