// 変更しやすいように、仕様上の定数をここにまとめる。
export const config = {
  // Nostr のイベント種別。1000〜9999 はリレーが保存する通常イベントの範囲。
  eventKind: 4637,
  // ルームや招待を見分けるタグの名前。リレーは1文字のタグで検索できる。
  tagName: 'z',
  // ルーム作成画面に最初から入れておくリレー
  defaultRelays: ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.nostr.band'],
  // 招待の有効期限の選択肢（秒）
  inviteDurations: [
    { label: '1時間', seconds: 60 * 60 },
    { label: '24時間', seconds: 24 * 60 * 60 },
    { label: '7日', seconds: 7 * 24 * 60 * 60 },
  ],
}
