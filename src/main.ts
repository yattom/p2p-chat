// 画面の切り替え。URL のフラグメント（# 以降）だけで画面を決めるので、どのサーバーに置いても動く。
import './ui/style.css'
import type { View } from './ui/dom.ts'
import { showHomeView } from './ui/homeView.ts'
import { showJoinView } from './ui/joinView.ts'
import { showRoomView } from './ui/roomView.ts'

const root = document.getElementById('app')!
let current: View | null = null

async function route() {
  current?.dispose()
  current = null
  const hash = location.hash
  const room = /^#\/room\/([0-9a-f]+)$/.exec(hash)
  const join = /^#\/join\/([A-Za-z0-9_-]+)$/.exec(hash)
  if (room) current = await showRoomView(root, room[1])
  else if (join) current = await showJoinView(root, join[1])
  else current = await showHomeView(root)
}

window.addEventListener('hashchange', () => void route())
void route()
