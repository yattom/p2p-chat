// 招待リンクを開いたときの画面。名前を入れて参加申請を出し、承認を待つ。
import { requestToJoin, waitForGrant } from '../app/joinSession.ts'
import { decodeInvite, isInviteExpired } from '../protocol/inviteLink.ts'
import { store } from '../store/db.ts'
import { formatTime, h, type View } from './dom.ts'

export async function showJoinView(root: HTMLElement, token: string): Promise<View> {
  let stop = () => {}
  const goToRoom = (roomId: string) => (location.hash = `#/room/${roomId}`)
  const invite = decodeInvite(token)
  const main = h('main', { className: 'join' }, h('h1', {}, 'ルームへの招待'))
  root.replaceChildren(main)

  if (!invite) {
    main.append(h('p', {}, 'この招待リンクは読めません。リンクが途中で切れていないか確かめてください。'))
    return { dispose: () => {} }
  }
  main.append(h('p', {}, `ルーム「${invite.roomName}」に招待されています。`))

  const existing = (await store.listJoins()).find((j) => j.inviteToken === token)
  const status = h('p', { className: 'notice' })
  if (existing) {
    status.textContent = '参加申請を出しました。メンバーの誰かが承認すると、ルームに入れます。'
    main.append(status)
    stop = waitForGrant(existing, goToRoom)
    return { dispose: () => stop() }
  }
  if (isInviteExpired(invite, Math.floor(Date.now() / 1000))) {
    main.append(h('p', {}, `この招待は ${formatTime(invite.expiresAt)} に期限が切れています。`))
    return { dispose: () => {} }
  }

  const name = h('input', { required: true, placeholder: 'ルームで表示する名前' }) as HTMLInputElement
  const button = h('button', { type: 'submit' }, '参加を申請する') as HTMLButtonElement
  async function submit(event: Event) {
    event.preventDefault()
    button.disabled = true
    try {
      const join = await requestToJoin(token, name.value.trim())
      status.textContent = '参加申請を出しました。メンバーの誰かが承認すると、ルームに入れます。このページは開いたままにしてください。'
      stop = waitForGrant(join, goToRoom)
    } catch (e) {
      status.textContent = `申請できませんでした: ${(e as Error).message}`
      button.disabled = false
    }
  }
  main.append(
    h('p', {}, `招待の期限: ${formatTime(invite.expiresAt)}`),
    h('form', { onsubmit: (e: Event) => void submit(e) }, h('label', {}, 'あなたの名前', name), button),
    status,
  )
  return { dispose: () => stop() }
}
