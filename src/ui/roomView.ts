// ルームの画面。会話、メンバー、招待、参加申請、エクスポート。
import { config } from '../config.ts'
import { RoomSession, type RoomView } from '../app/roomSession.ts'
import { identityOf } from '../room/roomRecord.ts'
import { formatTime, h, pageUrlWithoutHash, replaceChildren, shortKey, type View } from './dom.ts'

export async function showRoomView(root: HTMLElement, roomId: string): Promise<View> {
  const title = h('h1', {})
  const banner = h('p', { className: 'notice' })
  const messages = h('ol', { className: 'messages' })
  const members = h('ul', { className: 'members' })
  const requests = h('ul', { className: 'requests' })
  const inviteLink = h('input', { readOnly: true, className: 'invite-link' }) as HTMLInputElement
  const duration = h('select', {}, ...config.inviteDurations.map((d, i) => h('option', { value: String(i) }, d.label))) as HTMLSelectElement
  const text = h('textarea', { rows: 2, placeholder: 'メッセージ（Enterで送信、Shift+Enterで改行）' }) as HTMLTextAreaElement
  const sendStatus = h('span', { className: 'send-status' })

  let session: RoomSession | null = null
  session = await RoomSession.open(roomId, render)
  if (!session) {
    root.replaceChildren(h('main', {}, h('p', {}, 'このルームはこのブラウザに保存されていません。'), h('a', { href: '#/' }, 'ルーム一覧へ')))
    return { dispose: () => {} }
  }
  const opened = session

  async function send() {
    const body = text.value.trim()
    if (!body) return
    text.value = ''
    const accepted = await opened.sendMessage(body)
    sendStatus.textContent = accepted === 0 ? 'どのリレーにも届きませんでした（手元には保存済み）' : ''
  }
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      void send()
    }
  })

  async function createInvite() {
    const token = await opened.createInvite(config.inviteDurations[Number(duration.value)].seconds)
    inviteLink.value = `${pageUrlWithoutHash()}#/join/${token}`
    inviteLink.select()
  }

  function exportRoom() {
    const blob = new Blob([opened.exportText()], { type: 'application/json' })
    const a = h('a', { href: URL.createObjectURL(blob), download: `p2p-chat-${roomId}.json` })
    a.click()
    URL.revokeObjectURL((a as HTMLAnchorElement).href)
  }

  function render(view: RoomView) {
    const me = identityOf(view.record).publicKey
    const nameOf = (publicKey: string) => view.state.names[publicKey] ?? shortKey(publicKey)
    title.textContent = view.record.name
    banner.textContent = view.state.banned ? 'このルームから外されました。これまでのメッセージは読めますが、新しいメッセージは届きません。' : ''
    const atBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 40
    replaceChildren(messages, ...view.state.messages.map((m) =>
      h('li', { className: m.author === me ? 'mine' : '' },
        h('span', { className: 'author' }, nameOf(m.author)),
        h('time', {}, formatTime(m.createdAt)),
        h('p', {}, m.text),
      ),
    ))
    if (atBottom) messages.scrollTop = messages.scrollHeight
    replaceChildren(members, ...view.state.members.map((m) =>
      h('li', {},
        m.name,
        m.publicKey === me
          ? ' （あなた）'
          : !view.state.banned &&
            h('button', {
              className: 'danger',
              onclick: () => confirm(`${m.name} さんを外して、キーを切り替えますか？`) && void opened.ban(m.publicKey),
            }, '外す'),
      ),
    ))
    replaceChildren(requests, ...view.pendingRequests.map((r) =>
      h('li', {}, `${r.name}（${shortKey(r.publicKey)}）`,
        h('button', { onclick: () => void opened.approve(r) }, '承認'),
      ),
    ))
  }

  root.replaceChildren(
    h('main', { className: 'room' },
      h('header', {}, h('a', { href: '#/' }, '← ルーム一覧'), title),
      banner,
      h('div', { className: 'room-body' },
        h('section', { className: 'chat' },
          messages,
          h('div', { className: 'composer' }, text, h('button', { onclick: () => void send() }, '送信'), sendStatus),
        ),
        h('aside', {},
          h('h2', {}, 'メンバー'), members,
          h('h2', {}, '参加申請'), requests,
          h('h2', {}, '招待'),
          h('div', {}, duration, h('button', { onclick: () => void createInvite() }, '招待リンクを作る')),
          inviteLink,
          h('h2', {}, 'バックアップ'),
          h('button', { onclick: exportRoom }, 'エクスポート'),
          h('p', { className: 'hint' }, 'ファイルには秘密鍵とルームキーが入ります。人に渡さないでください。'),
        ),
      ),
    ),
  )
  return { dispose: () => opened.close() }
}
