// 手元に保存するルームの情報。秘密鍵とルームキーを含むので、端末の外に出すときは注意する。
import type { Event } from 'nostr-tools/pure'
import { bytesToHex, hexToBytes } from '../crypto/encoding.ts'
import { createIdentity, identityFromSecretKey, type Identity } from '../crypto/identity.ts'
import { deriveTag, generateSecret } from '../crypto/secretKey.ts'
import type { Member, RoomGrant } from '../protocol/payloads.ts'
import type { KeyRing } from './roomEvents.ts'

export type RoomRecord = {
  id: string
  name: string
  relays: string[]
  myName: string
  secretKey: string
  // タグ → ルームキー（hex）。切り替えで受け取ったキーも残し、過去のメッセージを読めるようにする
  keys: Record<string, string>
  // 自分が加わった時点のキーとメンバー
  start: { keyTag: string; members: Member[] }
}

export async function createRoomRecord(name: string, myName: string, relays: string[]): Promise<RoomRecord> {
  const me = createIdentity()
  const key = generateSecret()
  const keyTag = await deriveTag(key, 'room')
  return {
    id: bytesToHex(crypto.getRandomValues(new Uint8Array(16))),
    name,
    relays,
    myName,
    secretKey: bytesToHex(me.secretKey),
    keys: { [keyTag]: bytesToHex(key) },
    start: { keyTag, members: [{ publicKey: me.publicKey, name: myName }] },
  }
}

export function identityOf(record: RoomRecord): Identity {
  return identityFromSecretKey(hexToBytes(record.secretKey))
}

export function keyRingOf(record: RoomRecord): KeyRing {
  return new Map(Object.entries(record.keys).map(([tag, key]) => [tag, hexToBytes(key)]))
}

export function withKeyRing(record: RoomRecord, keys: KeyRing): RoomRecord {
  return { ...record, keys: Object.fromEntries([...keys].map(([tag, key]) => [tag, bytesToHex(key)])) }
}

// 承認するときに新メンバーへ渡す内容。今のキーだけを渡すので、それより前のキーのメッセージは読めない。
export function grantForNewMember(
  record: RoomRecord,
  currentMembers: Member[],
  newMember: Member,
  currentKeyTag: string,
): RoomGrant {
  return {
    roomId: record.id,
    roomName: record.name,
    relays: record.relays,
    key: record.keys[currentKeyTag],
    members: [...currentMembers.filter((m) => m.publicKey !== newMember.publicKey), newMember],
  }
}

export async function recordFromGrant(me: Identity, myName: string, grant: RoomGrant): Promise<RoomRecord> {
  const keyTag = await deriveTag(hexToBytes(grant.key), 'room')
  return {
    id: grant.roomId,
    name: grant.roomName,
    relays: grant.relays,
    myName,
    secretKey: bytesToHex(me.secretKey),
    keys: { [keyTag]: grant.key },
    start: { keyTag, members: grant.members },
  }
}

const EXPORT_FORMAT = 'p2p-chat-room-export'
const EXPORT_VERSION = 1

export function exportRoom(record: RoomRecord, events: Event[]): string {
  return JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, record, events })
}

export function parseRoomExport(text: string): { record: RoomRecord; events: Event[] } | null {
  try {
    const data = JSON.parse(text)
    if (data.format !== EXPORT_FORMAT || data.version !== EXPORT_VERSION) return null
    if (typeof data.record?.id !== 'string' || !Array.isArray(data.events)) return null
    return { record: data.record, events: data.events }
  } catch {
    return null
  }
}
