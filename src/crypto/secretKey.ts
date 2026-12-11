// 共有シークレット（ルームキー、招待シークレット）による暗号化とタグの導出。
// 形式を変えるときは protocol/ のバージョン番号も上げる。
import { base64ToBytes, bytesToBase64, bytesToHex } from './encoding.ts'

const IV_LENGTH = 12
const TAG_LABEL_PREFIX = 'p2p-chat/v1/tag/'

export type TagPurpose = 'room' | 'invite'

export function generateSecret(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32))
}

function importAesKey(secret: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', secret as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptWithSecret(secret: Uint8Array, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
  const key = await importAesKey(secret)
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext)),
  )
  const combined = new Uint8Array(IV_LENGTH + ciphertext.length)
  combined.set(iv)
  combined.set(ciphertext, IV_LENGTH)
  return bytesToBase64(combined)
}

export async function decryptWithSecret(secret: Uint8Array, encrypted: string): Promise<string> {
  const combined = base64ToBytes(encrypted)
  const key = await importAesKey(secret)
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: combined.slice(0, IV_LENGTH) },
    key,
    combined.slice(IV_LENGTH),
  )
  return new TextDecoder().decode(plaintext)
}

// リレーで検索に使うタグ。シークレットを知らない人には意味のない値になる。
export async function deriveTag(secret: Uint8Array, purpose: TagPurpose): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    secret as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(TAG_LABEL_PREFIX + purpose))
  return bytesToHex(new Uint8Array(mac))
}
