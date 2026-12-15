// Nostr リレーとの通信。ここだけがネットワークを扱う。
import { SimplePool } from 'nostr-tools/pool'
import type { Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { config } from '../config.ts'

const pool = new SimplePool({ enableReconnect: true })

// 指定したタグのイベントを、保存済みの分も含めて受け取り続ける。戻り値を呼ぶと止まる。
// onStored は、どのリレーからも保存済みの分を受け取り終えたときに1度呼ぶ。つながらないリレーは待たない。
export function subscribeTags(
  relays: string[],
  tags: string[],
  onEvent: (event: Event) => void,
  onStored?: () => void,
): () => void {
  if (tags.length === 0) return () => {}
  const filter: Filter = { kinds: [config.eventKind] }
  filter[`#${config.tagName}`] = tags
  const closer = pool.subscribeMany(relays, filter, { onevent: onEvent, oneose: onStored })
  // nostr-tools は、同じ購読を2回閉じると使用中の数を1つ少なく数える。すると、ほかの購読が残っていても、
  // 送信の約20秒後に接続が閉じて何も届かなくなる。そのため、2回目からは何もしない
  let closed = false
  return () => {
    if (closed) return
    closed = true
    closer.close()
  }
}

// 受け付けたリレーの数を返す。0 ならどこにも届いていない。
export async function publish(relays: string[], event: Event): Promise<number> {
  const results = await Promise.allSettled(pool.publish(relays, event))
  return results.filter((r) => r.status === 'fulfilled').length
}
