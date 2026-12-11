import type { Event } from 'nostr-tools/pure'
import { config } from '../config.ts'

// イベントに付いたルーム・招待のタグの値
export function tagValueOf(event: Event): string | undefined {
  return event.tags.find((t) => t[0] === config.tagName)?.[1]
}
