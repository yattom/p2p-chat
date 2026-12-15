// 復号済みのイベントから、ルームの今の状態を計算する。副作用のない関数だけを置く。
import { readImage } from '../protocol/image.ts'
import type { ImageAttachment, Member, RekeyPayload } from '../protocol/payloads.ts'
import type { SealedEvent } from '../protocol/sealedEvent.ts'

// どのキーで読めたかを添えたイベント
export type RoomEntry = { keyTag: string; event: SealedEvent }

// 自分がルームに加わった時点の情報（作成時、または承認を受け取った時）
export type RoomStart = { keyTag: string; members: Member[]; myPublicKey: string }

export type ChatMessage = { id: string; author: string; createdAt: number; text: string; image?: ImageAttachment }
export type ActiveInvite = { secret: string; expiresAt: number; createdBy: string }

export type RoomState = {
  currentKeyTag: string | null
  banned: boolean
  members: Member[]
  // 公開鍵 → 名前。外されたメンバーも含む
  names: Record<string, string>
  messages: ChatMessage[]
  activeInvites: ActiveInvite[]
  // 受け取った中で最大の番号
  lastSeq: number
}

export function computeRoomState(start: RoomStart, entries: RoomEntry[], now: number): RoomState {
  const sorted = [...entries].sort(byPostedOrder)
  const adoptedRekeys = findAdoptedRekeys(start.keyTag, sorted)
  const lastRekey = adoptedRekeys.at(-1)
  const banned = lastRekey !== undefined && !(start.myPublicKey in lastRekey.wraps)

  return {
    currentKeyTag: banned ? null : (lastRekey?.newKeyTag ?? start.keyTag),
    banned,
    members: computeMembers(start.members, sorted, adoptedRekeys),
    names: collectNames(start.members, sorted),
    messages: sorted.flatMap(({ event }) =>
      event.payload.type === 'message'
        ? [{
            id: event.id,
            author: event.author,
            createdAt: event.createdAt,
            text: event.payload.text,
            image: readImage(event.payload.image),
          }]
        : [],
    ),
    activeInvites: sorted.flatMap(({ event }) =>
      event.payload.type === 'invite' && now < event.payload.expiresAt
        ? [{ secret: event.payload.secret, expiresAt: event.payload.expiresAt, createdBy: event.author }]
        : [],
    ),
    lastSeq: sorted.at(-1)?.event.seq ?? 0,
  }
}

// 最初のキーから、採用された切り替えをたどる。
// 同じキーからの切り替えが複数あれば、先に投稿された方（byPostedOrder の順）を採用する。
// 自分が外された切り替えの先は読めないので、そこで止まる。一度通ったキーに戻る切り替えは無視する。
function findAdoptedRekeys(startKeyTag: string, sorted: RoomEntry[]): RekeyPayload[] {
  const adopted: RekeyPayload[] = []
  const visited = new Set<string>()
  let keyTag = startKeyTag
  for (;;) {
    visited.add(keyTag)
    const first = sorted.find((e) => e.keyTag === keyTag && e.event.payload.type === 'rekey')
    if (!first || visited.has((first.event.payload as RekeyPayload).newKeyTag)) return adopted
    const rekey = first.event.payload as RekeyPayload
    adopted.push(rekey)
    keyTag = rekey.newKeyTag
  }
}

function computeMembers(startMembers: Member[], sorted: RoomEntry[], adoptedRekeys: RekeyPayload[]): Member[] {
  let members = [...startMembers]
  for (const { event } of sorted) {
    const payload = event.payload
    if (payload.type === 'member-joined') {
      members = [...members.filter((m) => m.publicKey !== payload.member.publicKey), payload.member]
    } else if (payload.type === 'rekey' && adoptedRekeys.includes(payload)) {
      members = [...payload.members]
    }
  }
  return members
}

function collectNames(startMembers: Member[], sorted: RoomEntry[]): Record<string, string> {
  const everyone = [
    ...startMembers,
    ...sorted.flatMap(({ event }) => {
      if (event.payload.type === 'member-joined') return [event.payload.member]
      if (event.payload.type === 'rekey') return event.payload.members
      return []
    }),
  ]
  return Object.fromEntries(everyone.map((m) => [m.publicKey, m.name]))
}

// 番号、時刻、送信者、IDの順。返事の番号は元の発言より必ず大きいので、端末の時計がずれていても後に並ぶ。
// イベントだけから決まるので、どの端末でも同じ並びになる
function byPostedOrder({ event: a }: RoomEntry, { event: b }: RoomEntry): number {
  return a.seq - b.seq || a.createdAt - b.createdAt || a.author.localeCompare(b.author) || a.id.localeCompare(b.id)
}
