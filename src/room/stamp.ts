// ルームに送るイベントの時刻と番号。同じ人が送ったものの順序を、端末の時計が戻っても守る。
import type { Stamp } from '../protocol/sealedEvent.ts'
import type { RoomEntry } from './roomState.ts'

export function nextStamp(last: Stamp, now: number): Stamp {
  return { createdAt: Math.max(now, last.createdAt), seq: last.seq + 1 }
}

// 自分が送ったイベントのうち、最後の時刻と番号
export function lastStampOf(publicKey: string, entries: RoomEntry[], initial: Stamp = { createdAt: 0, seq: 0 }): Stamp {
  return entries
    .filter(({ event }) => event.author === publicKey)
    .reduce(
      (last, { event }) => ({ createdAt: Math.max(last.createdAt, event.createdAt), seq: Math.max(last.seq, event.seq) }),
      initial,
    )
}
