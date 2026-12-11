// ルーム一覧、ルームの作成、インポート、承認待ちの表示。
import { config } from '../config.ts'
import { waitForGrant } from '../app/joinSession.ts'
import { createRoomRecord, parseRoomExport } from '../room/roomRecord.ts'
import { store } from '../store/db.ts'
import { h, type View } from './dom.ts'

export async function showHomeView(root: HTMLElement): Promise<View> {
  const [rooms, joins] = await Promise.all([store.listRooms(), store.listJoins()])
  const stopWaiting = joins.map((join) => waitForGrant(join, (roomId) => (location.hash = `#/room/${roomId}`)))

  const roomName = h('input', { required: true, placeholder: '例: 雑談' }) as HTMLInputElement
  const myName = h('input', { required: true, placeholder: 'ルームで表示する名前' }) as HTMLInputElement
  const relays = h('textarea', { rows: 3, value: config.defaultRelays.join('\n') }) as HTMLTextAreaElement
  const importFile = h('input', { type: 'file', accept: 'application/json' }) as HTMLInputElement
  const message = h('p', { className: 'notice' })

  async function createRoom(event: Event) {
    event.preventDefault()
    const relayList = relays.value.split('\n').map((r) => r.trim()).filter((r) => r.startsWith('wss://'))
    if (relayList.length === 0) {
      message.textContent = 'wss:// で始まるリレーを1つ以上入れてください'
      return
    }
    const record = await createRoomRecord(roomName.value.trim(), myName.value.trim(), relayList)
    await store.putRoom(record)
    location.hash = `#/room/${record.id}`
  }

  async function importRoom() {
    const file = importFile.files?.[0]
    if (!file) return
    const parsed = parseRoomExport(await file.text())
    if (!parsed) {
      message.textContent = 'このファイルは読めませんでした'
      return
    }
    await store.putRoom(parsed.record)
    for (const event of parsed.events) await store.addEvent(parsed.record.id, event)
    location.hash = `#/room/${parsed.record.id}`
  }
  importFile.addEventListener('change', () => void importRoom())

  root.replaceChildren(
    h('main', { className: 'home' },
      h('h1', {}, 'P2P Chat'),
      h('section', {},
        h('h2', {}, 'ルーム'),
        rooms.length === 0
          ? h('p', {}, 'まだルームがありません。')
          : h('ul', {}, ...rooms.map((r) => h('li', {}, h('a', { href: `#/room/${r.id}` }, r.name)))),
        joins.length > 0 &&
          h('ul', { className: 'waiting' }, ...joins.map((j) => h('li', {}, `「${j.roomName}」への参加を承認待ち…`))),
      ),
      h('section', {},
        h('h2', {}, '新しいルームを作る'),
        h('form', { onsubmit: (e: Event) => void createRoom(e) },
          h('label', {}, 'ルームの名前', roomName),
          h('label', {}, 'あなたの名前', myName),
          h('label', {}, '使うリレー（1行に1つ）', relays),
          h('button', { type: 'submit' }, '作る'),
        ),
      ),
      h('section', {},
        h('h2', {}, 'エクスポートしたファイルから戻す'),
        importFile,
      ),
      message,
    ),
  )
  return { dispose: () => stopWaiting.forEach((stop) => stop()) }
}
