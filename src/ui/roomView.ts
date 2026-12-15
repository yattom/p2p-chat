// ルームの画面。会話、メンバー、招待、参加申請、エクスポート。
import { config } from '../config.ts'
import { RoomSession, type RoomView } from '../app/roomSession.ts'
import { imageUrl } from '../protocol/image.ts'
import type { ImageAttachment } from '../protocol/payloads.ts'
import { identityOf } from '../room/roomRecord.ts'
import type { ChatMessage } from '../room/roomState.ts'
import { formatTime, h, pageUrlWithoutHash, replaceChildren, shortKey, type View } from './dom.ts'
import { attachmentFromFile } from './imageFile.ts'
import { renderMarkdown } from './markdownView.ts'

export async function showRoomView(root: HTMLElement, roomId: string): Promise<View> {
  const title = h('h1', {})
  const banner = h('p', { className: 'notice' })
  const messages = h('ol', { className: 'messages' })
  const members = h('ul', { className: 'members' })
  const requests = h('ul', { className: 'requests' })
  const inviteLink = h('input', { readOnly: true, className: 'invite-link' }) as HTMLInputElement
  const duration = h('select', {}, ...config.inviteDurations.map((d, i) => h('option', { value: String(i) }, d.label))) as HTMLSelectElement
  const text = h('textarea', { rows: 2, disabled: true }) as HTMLTextAreaElement
  const imageButton = h('button', { onclick: () => imageInput.click() }, '画像') as HTMLButtonElement
  const sendButton = h('button', { onclick: () => void send() }, '送信') as HTMLButtonElement
  const sendStatus = h('span', { className: 'send-status' })
  const imageInput = h('input', { type: 'file', accept: 'image/*', hidden: true }) as HTMLInputElement
  const attachmentPreview = h('div', { className: 'attachment' })
  let attachment: ImageAttachment | undefined
  // 本文と画像は変わらないので、一度作った要素を使い回す。作り直すと画像の読み込みのたびに表示位置がずれる
  const messageBodies = new Map<string, HTMLElement>()
  // 直前の表示のとき、いちばん下まで見ていたか
  let atBottom = true

  let session: RoomSession | null = null
  session = await RoomSession.open(roomId, render)
  if (!session) {
    root.replaceChildren(h('main', {}, h('p', {}, 'このルームはこのブラウザに保存されていません。'), h('a', { href: '#/' }, 'ルーム一覧へ')))
    return { dispose: () => {} }
  }
  const opened = session

  async function send() {
    const body = text.value.trim()
    const image = attachment
    if (!body && !image) return
    text.value = ''
    setAttachment(undefined)
    const accepted = await opened.sendMessage(body, image)
    sendStatus.textContent = accepted === 0 ? 'どのリレーにも届きませんでした（手元には保存済み）' : ''
  }
  function setAttachment(image: ImageAttachment | undefined) {
    attachment = image
    replaceChildren(attachmentPreview,
      image && h('img', { src: imageUrl(image), alt: '添付する画像' }),
      image && h('button', { onclick: () => setAttachment(undefined) }, '画像を外す'),
    )
  }

  async function attach(file: File) {
    try {
      setAttachment(await attachmentFromFile(file))
      sendStatus.textContent = ''
    } catch (e) {
      sendStatus.textContent = (e as Error).message
    }
  }
  imageInput.addEventListener('change', () => {
    const file = imageInput.files?.[0]
    if (file) void attach(file)
    imageInput.value = '' // 同じファイルを続けて選べるようにする
  })
  text.addEventListener('paste', (e) => {
    const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'))
    // 表計算などからのコピーは文字と画像の両方を含むので、文字を優先する
    if (!file || e.clipboardData?.getData('text/plain')) return
    e.preventDefault()
    void attach(file)
  })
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

  function messageBody(message: ChatMessage): HTMLElement {
    const existing = messageBodies.get(message.id)
    if (existing) return existing
    const body = h('div', { className: 'body' }, ...renderMarkdown(message.text))
    if (message.image) {
      const image = h('img', { alt: '添付された画像' })
      image.addEventListener('load', () => {
        if (atBottom) messages.scrollTop = messages.scrollHeight
      })
      image.setAttribute('src', imageUrl(message.image))
      body.append(image)
    }
    messageBodies.set(message.id, body)
    return body
  }

  function render(view: RoomView) {
    const me = identityOf(view.record).publicKey
    const nameOf = (publicKey: string) => view.state.names[publicKey] ?? shortKey(publicKey)
    title.textContent = view.record.name
    banner.textContent = view.state.banned ? 'このルームから外されました。これまでのメッセージは読めますが、新しいメッセージは届きません。' : ''
    text.disabled = imageButton.disabled = sendButton.disabled = !view.synced
    text.placeholder = view.synced ? 'メッセージ（Enterで送信、Shift+Enterで改行）' : 'これまでの発言を受け取っています…'
    atBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 40
    replaceChildren(messages, ...view.state.messages.map((m) =>
      h('li', { className: m.author === me ? 'mine' : '' },
        h('span', { className: 'author' }, nameOf(m.author)),
        h('time', {}, formatTime(m.createdAt)),
        messageBody(m),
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
          attachmentPreview,
          h('div', { className: 'composer' },
            text,
            imageInput,
            imageButton,
            sendButton,
            sendStatus,
          ),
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
