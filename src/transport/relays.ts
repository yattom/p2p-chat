// Nostr リレーとの通信。ここだけがネットワークを扱う。
import { SimplePool } from 'nostr-tools/pool'
import type { Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { config } from '../config.ts'

const pool = new SimplePool({ enableReconnect: true })

// 指定したタグのイベントを、保存済みの分も含めて受け取り続ける。戻り値を呼ぶと止まる。
export function subscribeTags(relays: string[], tags: string[], onEvent: (event: Event) => void): () => void {
  if (tags.length === 0) return () => {}
  const filter: Filter = { kinds: [config.eventKind] }
  filter[`#${config.tagName}`] = tags
  const closer = pool.subscribeMany(relays, filter, { onevent: onEvent })
  return () => closer.close()
}

// 受け付けたリレーの数を返す。0 ならどこにも届いていない。
export async function publish(relays: string[], event: Event): Promise<number> {
  const results = await Promise.allSettled(pool.publish(relays, event))
  return results.filter((r) => r.status === 'fulfilled').length
}
