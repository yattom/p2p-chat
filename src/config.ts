// 変更しやすいように、仕様上の定数をここにまとめる。
export const config = {
  // Nostr のイベント種別。1000〜9999 はリレーが保存する通常イベントの範囲。
  eventKind: 4637,
  // ルームや招待を見分けるタグの名前。リレーは1文字のタグで検索できる。
  tagName: 'z',
  // ルーム作成画面に最初から入れておくリレー
  defaultRelays: ['wss://nos.lol', 'wss://relay.primal.net', 'wss://nostr.mom', 'wss://relay.damus.io'],
  // 添付する画像の上限。リレーの多くが使う strfry は、既定でイベントを 64KB までに制限している。
  // 画像は base64 と暗号化で約1.8倍になるので、本文の分の余裕も残してこの大きさにする
  maxImageBytes: 32 * 1024,
  // 招待の有効期限の選択肢（秒）
  inviteDurations: [
    { label: '1時間', seconds: 60 * 60 },
    { label: '24時間', seconds: 24 * 60 * 60 },
    { label: '7日', seconds: 7 * 24 * 60 * 60 },
  ],
}
