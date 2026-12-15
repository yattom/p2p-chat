// メッセージに添付する画像。リレーの制限に収まるよう、大きさに上限がある。
import { config } from '../config.ts'
import { bytesToBase64 } from '../crypto/encoding.ts'
import type { ImageAttachment } from './payloads.ts'

const MEDIA_TYPES = ['image/svg+xml', 'image/webp', 'image/jpeg', 'image/png', 'image/gif']

export function buildImage(mediaType: string, bytes: Uint8Array): ImageAttachment {
  if (!MEDIA_TYPES.includes(mediaType)) throw new Error(`対応していない画像の種類: ${mediaType}`)
  if (bytes.length > config.maxImageBytes) {
    throw new Error(`画像が大きすぎます（${Math.ceil(bytes.length / 1024)}KB）。上限は${config.maxImageBytes / 1024}KBです`)
  }
  return { mediaType, data: bytesToBase64(bytes) }
}

// 受け取った添付を確かめる。形式が正しくなければ undefined
export function readImage(received: unknown): ImageAttachment | undefined {
  const { mediaType, data } = (received ?? {}) as Partial<ImageAttachment>
  if (typeof mediaType !== 'string' || !MEDIA_TYPES.includes(mediaType) || typeof data !== 'string') return undefined
  return { mediaType, data }
}

export function imageUrl(image: ImageAttachment): string {
  return `data:${image.mediaType};base64,${image.data}`
}
