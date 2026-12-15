// ブラウザ版の RoomSession を Node で動かし、標準入出力の JSON（1行に1つ）で操作する。Python 版との相互運用のテストに使う。
// IndexedDB だけをメモリ上の保存に置き換え、暗号化、形式、リレーとの通信は本物を使う。
import { registerHooks } from 'node:module'
import { createInterface } from 'node:readline'

const rooms = new Map()
const events = new Map()
globalThis.memoryStore = {
  getRoom: async (id) => rooms.get(id),
  putRoom: async (record) => void rooms.set(record.id, record),
  listEvents: async (roomId) => [...(events.get(roomId)?.values() ?? [])],
  addEvent: async (roomId, event) => {
    if (!events.has(roomId)) events.set(roomId, new Map())
    if (events.get(roomId).has(event.id)) return false
    events.get(roomId).set(event.id, event)
    return true
  },
  putJoin: async () => {},
  deleteJoin: async () => {},
}
registerHooks({
  resolve: (specifier, context, next) =>
    specifier.endsWith('/store/db.ts')
      ? { url: 'data:text/javascript,export const store = globalThis.memoryStore', shortCircuit: true }
      : next(specifier, context),
})
const { RoomSession } = await import('../../src/app/roomSession.ts')
const { requestToJoin, waitForGrant } = await import('../../src/app/joinSession.ts')
const { createRoomRecord, parseRoomExport } = await import('../../src/room/roomRecord.ts')

let session
let view
async function open(roomId) {
  session = await RoomSession.open(roomId, (v) => (view = v))
}

const commands = {
  async create({ roomName, name, relays }) {
    const record = await createRoomRecord(roomName, name, relays)
    rooms.set(record.id, record)
    await open(record.id)
  },
  async join({ link, name }) {
    const pending = await requestToJoin(link.split('#/join/')[1], name)
    await open(await new Promise((resolve) => waitForGrant(pending, resolve)))
  },
  async import({ text }) {
    const { record, events } = parseRoomExport(text)
    rooms.set(record.id, record)
    for (const event of events) await globalThis.memoryStore.addEvent(record.id, event)
    await open(record.id)
  },
  invite: () => session.createInvite(3600),
  approve: () => session.approve(view.pendingRequests[0]),
  ban: ({ name }) => session.ban(view.state.members.find((m) => m.name === name).publicKey),
  send: ({ text, image }) => session.sendMessage(text, image),
  export: () => session.exportText(),
  view: () => ({
    roomName: view.record.name,
    members: view.state.members.map((m) => m.name),
    messages: view.state.messages.map((m) => [view.state.names[m.author], m.text]),
    images: view.state.messages.flatMap((m) => (m.image ? [m.image] : [])),
    pending: view.pendingRequests.map((r) => r.name),
  }),
}

for await (const line of createInterface({ input: process.stdin })) {
  const { command, ...args } = JSON.parse(line)
  console.log(JSON.stringify((await commands[command](args)) ?? null))
}
process.exit(0)
