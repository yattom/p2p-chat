// IndexedDB への保存。ここだけがブラウザの保存領域を扱う。
import type { Event } from 'nostr-tools/pure'
import type { RoomRecord } from '../room/roomRecord.ts'

const DB_NAME = 'p2p-chat'
const DB_VERSION = 1

// 参加申請を出して、承認を待っている状態
export type PendingJoin = {
  inviteToken: string
  secretKey: string
  myName: string
  requestId: string
  roomName: string
}

type StoredEvent = { roomId: string; id: string; event: Event }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('rooms', { keyPath: 'id' })
      db.createObjectStore('events', { keyPath: ['roomId', 'id'] }).createIndex('roomId', 'roomId')
      db.createObjectStore('joins', { keyPath: 'inviteToken' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

const dbPromise = open()

async function run<T>(
  storeName: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await dbPromise
  return new Promise((resolve, reject) => {
    const request = action(db.transaction(storeName, mode).objectStore(storeName))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export const store = {
  listRooms: () => run<RoomRecord[]>('rooms', 'readonly', (s) => s.getAll()),
  getRoom: (id: string) => run<RoomRecord | undefined>('rooms', 'readonly', (s) => s.get(id)),
  putRoom: (record: RoomRecord) => run('rooms', 'readwrite', (s) => s.put(record)),

  async listEvents(roomId: string): Promise<Event[]> {
    const stored = await run<StoredEvent[]>('events', 'readonly', (s) => s.index('roomId').getAll(roomId))
    return stored.map((s) => s.event)
  },
  // 新しいイベントなら保存して true を返す
  async addEvent(roomId: string, event: Event): Promise<boolean> {
    const existing = await run('events', 'readonly', (s) => s.getKey([roomId, event.id]))
    if (existing !== undefined) return false
    const { id, pubkey, created_at, kind, tags, content, sig } = event
    await run('events', 'readwrite', (s) =>
      s.put({ roomId, id, event: { id, pubkey, created_at, kind, tags, content, sig } }),
    )
    return true
  },

  listJoins: () => run<PendingJoin[]>('joins', 'readonly', (s) => s.getAll()),
  putJoin: (join: PendingJoin) => run('joins', 'readwrite', (s) => s.put(join)),
  deleteJoin: (inviteToken: string) => run('joins', 'readwrite', (s) => s.delete(inviteToken)),
}
