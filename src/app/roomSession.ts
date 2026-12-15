// 開いているルーム1つ分の処理。保存、リレー、状態の計算をつなぐ。
import type { Event } from 'nostr-tools/pure'
import { hexToBytes, bytesToHex } from '../crypto/encoding.ts'
import { deriveTag, generateSecret } from '../crypto/secretKey.ts'
import { tagValueOf } from '../crypto/tags.ts'
import { encodeInvite } from '../protocol/inviteLink.ts'
import { buildJoinGrant } from '../protocol/joining.ts'
import type { ImageAttachment, Payload } from '../protocol/payloads.ts'
import { buildSealedEvent, readSealedEvent, type Stamp } from '../protocol/sealedEvent.ts'
import { findPendingJoinRequests, type InviteEntry, type PendingJoinRequest } from '../room/joinRequests.ts'
import { buildRekey, decodeRoomEvents } from '../room/roomEvents.ts'
import { exportRoom, grantForNewMember, identityOf, keyRingOf, withKeyRing, type RoomRecord } from '../room/roomRecord.ts'
import { computeRoomState, type RoomState } from '../room/roomState.ts'
import { store } from '../store/db.ts'
import { publish, subscribeTags } from '../transport/relays.ts'

export type RoomView = {
  record: RoomRecord
  state: RoomState
  pendingRequests: PendingJoinRequest[]
  // リレーに保存されていた分を受け取り終えたか。終わるまで送信は待つ
  synced: boolean
}

export class RoomSession {
  private events: Event[] = []
  private unsubscribe = () => {}
  private subscribedTags = ''
  private view: RoomView | null = null
  private lastSeq = 0
  private synced = false
  private markSynced = () => {}
  // 受け取り終える前に番号を決めると、過去の発言より前に並んでしまうので、送る前にこれを待つ
  private readonly whenSynced = new Promise<void>((resolve) => (this.markSynced = resolve))
  // 受け取って処理している途中のもの
  private receiving: Promise<unknown> = Promise.resolve()

  private constructor(
    private record: RoomRecord,
    private readonly onChange: (view: RoomView) => void,
  ) {}

  static async open(roomId: string, onChange: (view: RoomView) => void): Promise<RoomSession | null> {
    const record = await store.getRoom(roomId)
    if (!record) return null
    const session = new RoomSession(record, onChange)
    session.events = await store.listEvents(roomId)
    await session.refresh()
    return session
  }

  close(): void {
    this.unsubscribe()
  }

  async sendMessage(text: string, image?: ImageAttachment): Promise<number> {
    return this.postToRoom({ type: 'message', text, image })
  }

  // 招待を作ってルームに知らせ、招待リンクに入れる文字列を返す
  async createInvite(durationSeconds: number): Promise<string> {
    const secret = bytesToHex(generateSecret())
    const expiresAt = Math.floor(Date.now() / 1000) + durationSeconds
    await this.postToRoom({ type: 'invite', secret, expiresAt })
    return encodeInvite({ secret, expiresAt, roomName: this.record.name, relays: this.record.relays })
  }

  async approve(request: PendingJoinRequest): Promise<void> {
    await this.whenSynced
    const { state } = this.requireView()
    const currentKeyTag = this.requireCurrentKeyTag()
    const newMember = { publicKey: request.publicKey, name: request.name }
    const grant = grantForNewMember(this.record, state.members, newMember, currentKeyTag)
    const grantEvent = await buildJoinGrant(
      identityOf(this.record),
      hexToBytes(request.inviteSecret),
      { id: request.requestId, pubkey: request.publicKey },
      grant,
    )
    await this.addAndPublish(grantEvent)
    await this.postToRoom({ type: 'member-joined', member: newMember })
  }

  // 指定したメンバーを外してキーを切り替える
  async ban(publicKey: string): Promise<void> {
    await this.whenSynced
    const { state } = this.requireView()
    const remaining = state.members.filter((m) => m.publicKey !== publicKey)
    const currentKey = keyRingOf(this.record).get(this.requireCurrentKeyTag())!
    const { event } = await buildRekey(identityOf(this.record), currentKey, remaining, this.takeStamp())
    await this.addAndPublish(event)
  }

  exportText(): string {
    return exportRoom(this.record, this.events)
  }

  private async postToRoom(payload: Payload): Promise<number> {
    await this.whenSynced
    const key = keyRingOf(this.record).get(this.requireCurrentKeyTag())!
    return this.addAndPublish(await buildSealedEvent(identityOf(this.record), key, 'room', payload, this.takeStamp()))
  }

  private takeStamp(): Stamp {
    this.lastSeq += 1
    return { createdAt: Math.floor(Date.now() / 1000), seq: this.lastSeq }
  }

  private async addAndPublish(event: Event): Promise<number> {
    await this.receive(event)
    return publish(this.record.relays, event)
  }

  private async receive(event: Event): Promise<void> {
    if (!(await store.addEvent(this.record.id, event))) return
    this.events.push(event)
    await this.refresh()
  }

  private async refresh(): Promise<void> {
    const me = identityOf(this.record)
    const { entries, keys } = await decodeRoomEvents(me, keyRingOf(this.record), this.events)
    if (keys.size !== Object.keys(this.record.keys).length) {
      this.record = withKeyRing(this.record, keys)
      await store.putRoom(this.record)
    }
    const state = computeRoomState(
      { keyTag: this.record.start.keyTag, members: this.record.start.members, myPublicKey: me.publicKey },
      entries,
      Math.floor(Date.now() / 1000),
    )
    this.lastSeq = Math.max(this.lastSeq, state.lastSeq)
    const inviteTags = await Promise.all(state.activeInvites.map((i) => deriveTag(hexToBytes(i.secret), 'invite')))
    const inviteEntries = await this.decodeInviteEvents(state, inviteTags)
    this.view = {
      record: this.record,
      state,
      pendingRequests: findPendingJoinRequests(state.activeInvites, inviteEntries, state.members),
      synced: this.synced,
    }
    this.resubscribe([...keys.keys(), ...inviteTags])
    this.onChange(this.view)
  }

  private async decodeInviteEvents(state: RoomState, inviteTags: string[]): Promise<InviteEntry[]> {
    const entries: InviteEntry[] = []
    for (const [i, invite] of state.activeInvites.entries()) {
      for (const event of this.events.filter((e) => tagValueOf(e) === inviteTags[i])) {
        const sealed = await readSealedEvent(hexToBytes(invite.secret), event)
        if (sealed) entries.push({ inviteSecret: invite.secret, event: sealed })
      }
    }
    return entries
  }

  private resubscribe(tags: string[]): void {
    const key = [...tags].sort().join(',')
    if (key === this.subscribedTags) return
    this.subscribedTags = key
    this.unsubscribe()
    this.unsubscribe = subscribeTags(
      this.record.relays,
      tags,
      (event) => {
        this.receiving = Promise.allSettled([this.receiving, this.receive(event)])
      },
      () => void this.finishSync(key),
    )
  }

  private async finishSync(subscribedTags: string): Promise<void> {
    await this.receiving
    // 受け取った中に新しいキーなどがあって購読し直していれば、そちらが終わるのを待つ
    if (this.synced || subscribedTags !== this.subscribedTags) return
    this.synced = true
    this.markSynced()
    this.view = { ...this.requireView(), synced: true }
    this.onChange(this.view)
  }

  private requireView(): RoomView {
    if (!this.view) throw new Error('ルームの状態がまだ計算されていない')
    return this.view
  }

  private requireCurrentKeyTag(): string {
    const tag = this.requireView().state.currentKeyTag
    if (!tag) throw new Error('このルームから外されているため、送信できない')
    return tag
  }
}
