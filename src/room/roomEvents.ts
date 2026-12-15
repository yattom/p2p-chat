// ルームのイベントの読み取りと、キーの切り替えイベントの作成。
import type { Event } from 'nostr-tools/pure'
import { decryptFromSender, encryptForRecipient, type Identity } from '../crypto/identity.ts'
import { bytesToHex, hexToBytes } from '../crypto/encoding.ts'
import { deriveTag, generateSecret } from '../crypto/secretKey.ts'
import { tagValueOf } from '../crypto/tags.ts'
import type { Member, NewKeyGrant, RekeyPayload } from '../protocol/payloads.ts'
import { buildSealedEvent, readSealedEvent, type Stamp } from '../protocol/sealedEvent.ts'
import type { RoomEntry } from './roomState.ts'

// タグ → ルームキー
export type KeyRing = Map<string, Uint8Array>

// 知っているキーで読めるイベントを読む。自分宛ての新しいキーが見つかれば、それで読めるイベントも続けて読む。
export async function decodeRoomEvents(
  me: Identity,
  knownKeys: KeyRing,
  events: Event[],
): Promise<{ entries: RoomEntry[]; keys: KeyRing }> {
  const keys: KeyRing = new Map(knownKeys)
  const entries: RoomEntry[] = []
  const readTags = new Set<string>()
  let unreadTags = [...keys.keys()]
  while (unreadTags.length > 0) {
    const tagsThisRound = unreadTags
    unreadTags = []
    for (const keyTag of tagsThisRound) {
      readTags.add(keyTag)
      for (const event of events.filter((e) => tagValueOf(e) === keyTag)) {
        const sealed = await readSealedEvent(keys.get(keyTag)!, event)
        if (!sealed) continue
        entries.push({ keyTag, event: sealed })
        if (sealed.payload.type !== 'rekey') continue
        const newKey = receiveNewKey(me, sealed.author, sealed.payload)
        if (newKey && !keys.has(sealed.payload.newKeyTag) && (await deriveTag(newKey, 'room')) === sealed.payload.newKeyTag) {
          keys.set(sealed.payload.newKeyTag, newKey)
          unreadTags.push(sealed.payload.newKeyTag)
        }
      }
    }
  }
  return { entries, keys }
}

function receiveNewKey(me: Identity, author: string, rekey: RekeyPayload): Uint8Array | null {
  const wrap = rekey.wraps[me.publicKey]
  if (!wrap) return null
  try {
    const grant = JSON.parse(decryptFromSender(me, author, wrap)) as NewKeyGrant
    return hexToBytes(grant.key)
  } catch {
    return null
  }
}

// 新しいキーを作り、残すメンバーそれぞれに宛てて暗号化する。イベントは今のキーで封をする。
export async function buildRekey(
  me: Identity,
  currentKey: Uint8Array,
  members: Member[],
  stamp?: Stamp,
): Promise<{ event: Event; newKey: Uint8Array }> {
  const newKey = generateSecret()
  const grant: NewKeyGrant = { key: bytesToHex(newKey) }
  const wraps = Object.fromEntries(
    members.map((m) => [m.publicKey, encryptForRecipient(me, m.publicKey, JSON.stringify(grant))]),
  )
  const event = await buildSealedEvent(me, currentKey, 'room', {
    type: 'rekey',
    newKeyTag: await deriveTag(newKey, 'room'),
    members,
    wraps,
  }, stamp)
  return { event, newKey }
}
