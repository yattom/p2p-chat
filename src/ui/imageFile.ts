// 選ばれた画像ファイルを、添付できる大きさにする。
import { config } from '../config.ts'
import { buildImage } from '../protocol/image.ts'
import type { ImageAttachment } from '../protocol/payloads.ts'

const LONG_SIDES = [1600, 1200, 800, 600, 400, 200]
const QUALITIES = [0.8, 0.6]

export async function attachmentFromFile(file: File): Promise<ImageAttachment> {
  // SVG は拡大しても細部が読めるように、そのまま送る
  if (file.type === 'image/svg+xml') return buildImage(file.type, new Uint8Array(await file.arrayBuffer()))
  const blob = await compress(file)
  return buildImage(blob.type, new Uint8Array(await blob.arrayBuffer()))
}

// 上限に収まる中で、できるだけ大きく、画質のよいものを選ぶ。描き直すので、撮影場所などの付加情報は残らない
async function compress(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('画像として読めないファイルです')
  })
  for (const longSide of LONG_SIDES) {
    const canvas = draw(bitmap, Math.min(1, longSide / Math.max(bitmap.width, bitmap.height)))
    for (const quality of QUALITIES) {
      const blob = await encode(canvas, quality)
      if (blob.size <= config.maxImageBytes) return blob
    }
  }
  throw new Error('画像を上限の大きさまで小さくできませんでした')
}

function draw(bitmap: ImageBitmap, scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')!
  // JPEG は透明を扱えず黒になるので、白の上に描く
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas
}

async function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  const toBlob = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
  const webp = await toBlob('image/webp')
  // WebP を作れないブラウザでは PNG が返るので、JPEG にする
  const blob = webp?.type === 'image/webp' ? webp : await toBlob('image/jpeg')
  if (!blob) throw new Error('画像を変換できませんでした')
  return blob
}
