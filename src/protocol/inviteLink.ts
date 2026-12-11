// 招待リンクに入れる情報。リンクのフラグメント（# 以降）に置くので、配信元のサーバーには送られない。
import { base64ToBytes, bytesToBase64 } from '../crypto/encoding.ts'
import { PROTOCOL_VERSION } from './payloads.ts'

export type Invite = {
  secret: string
  expiresAt: number
  roomName: string
  relays: string[]
}

export function encodeInvite(invite: Invite): string {
  const json = JSON.stringify({ v: PROTOCOL_VERSION, ...invite })
  return bytesToBase64(new TextEncoder().encode(json)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeInvite(token: string): Invite | null {
  try {
    const base64 = token.replace(/-/g, '+').replace(/_/g, '/')
    const data = JSON.parse(new TextDecoder().decode(base64ToBytes(base64)))
    if (data.v !== PROTOCOL_VERSION) return null
    if (typeof data.secret !== 'string' || typeof data.expiresAt !== 'number') return null
    if (typeof data.roomName !== 'string' || !isStringArray(data.relays)) return null
    return { secret: data.secret, expiresAt: data.expiresAt, roomName: data.roomName, relays: data.relays }
  } catch {
    return null
  }
}

export function isInviteExpired(invite: Pick<Invite, 'expiresAt'>, now: number): boolean {
  return now >= invite.expiresAt
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
}
