// 共有シークレットで中身を暗号化し、署名した Nostr イベント。
// ルームの会話（ルームキー）と、参加申請のやり取り（招待シークレット）の両方に使う。
import { finalizeEvent, verifyEvent, type Event } from 'nostr-tools/pure'
import { config } from '../config.ts'
import type { Identity } from '../crypto/identity.ts'
import { decryptWithSecret, deriveTag, encryptWithSecret, type TagPurpose } from '../crypto/secretKey.ts'
import { PROTOCOL_VERSION, type Payload } from './payloads.ts'

export type SealedEvent = {
  id: string
  author: string
  createdAt: number
  payload: Payload
}

export async function buildSealedEvent(
  author: Identity,
  secret: Uint8Array,
  purpose: TagPurpose,
  payload: Payload,
  createdAt = Math.floor(Date.now() / 1000),
): Promise<Event> {
  const content = await encryptWithSecret(secret, JSON.stringify({ v: PROTOCOL_VERSION, ...payload }))
  return finalizeEvent(
    { kind: config.eventKind, created_at: createdAt, tags: [[config.tagName, await deriveTag(secret, purpose)]], content },
    author.secretKey,
  )
}

export async function readSealedEvent(secret: Uint8Array, event: Event): Promise<SealedEvent | null> {
  if (!hasValidSignature(event)) return null
  let decoded: { v?: unknown } & Record<string, unknown>
  try {
    decoded = JSON.parse(await decryptWithSecret(secret, event.content))
  } catch {
    return null
  }
  if (decoded.v !== PROTOCOL_VERSION) return null
  const { v: _version, ...payload } = decoded
  return { id: event.id, author: event.pubkey, createdAt: event.created_at, payload: payload as Payload }
}

function hasValidSignature(event: Event): boolean {
  // verifyEvent は結果をオブジェクトに記録するので、イベントの項目だけを持つ新しいオブジェクトで確かめる
  const { id, pubkey, created_at, kind, tags, content, sig } = event
  return verifyEvent({ id, pubkey, created_at, kind, tags, content, sig })
}
