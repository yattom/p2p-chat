# Python API の使い方

`python/` の `p2p_chat` は、P2P Chat のルームに Python のプロセスから1人のメンバーとして参加するための `asyncio` のライブラリ。
リレーに直接つなぐので、ブラウザも Node も要らない。ブラウザ版のメンバーからは、ほかの参加者と同じに見える。

## 導入

Python 3.15 以上が必要。使う側のプロジェクトで、このリポジトリの `python/` を指定して追加する。

```sh
uv add --editable ../p2p-chat/python
```

## 例: ルームを作り、プレイヤーの発言に答える

プレイヤーが複数いて、返答を作るのに時間がかかる場合の例。返答を作っている間に届いた発言は、次の番でまとめて渡す。

```python
import asyncio
from pathlib import Path

from p2p_chat import create_room, open_room

STATE = Path("gm-room.json")
PAGE_URL = "https://chat.example.com/"  # ブラウザ版を置いている URL


def run_gm(messages):
    """時間のかかる同期処理（LLM の呼び出しなど）。"""
    return "\n".join(f"{m.author_name}は「{m.text}」と言った。" for m in messages)


async def approve_players(room):
    async for request in room.join_requests():
        print("参加申請:", request.name)
        await room.approve(request)  # リンクを知っている人を全員入れる。選ぶならここで判断する


async def play(room):
    inbox = []
    arrived = asyncio.Event()

    async def collect():
        async for message in room.messages():
            inbox.append(message)
            arrived.set()

    async def reply():
        while True:
            await arrived.wait()
            arrived.clear()
            messages, inbox[:] = inbox[:], []
            # 別スレッドで動かすので、その間も受信が続く
            await room.send(await asyncio.to_thread(run_gm, messages))

    replying = asyncio.create_task(reply())
    await collect()  # 外されるか、close() されると終わる
    replying.cancel()


async def main():
    if STATE.exists():
        room = await open_room(STATE)
    else:
        room = await create_room("湖底の鐘", name="GM", state_file=STATE)
    async with room, asyncio.TaskGroup() as tasks:
        print("招待リンク:", await room.create_invite(PAGE_URL), flush=True)
        tasks.create_task(approve_players(room))
        tasks.create_task(play(room))


if __name__ == "__main__":
    asyncio.run(main())
```

## ルームを開く

| 関数 | 説明 |
|---|---|
| `await create_room(room_name, *, name, state_file, relays=既定のリレー)` | ルームを作る。`name` はルームで表示する自分の名前 |
| `await join(invite_link, *, name, state_file)` | 招待リンクから参加を申請し、メンバーの誰かが承認するまで待つ。待つ時間を限るなら `asyncio.timeout` で囲む。途中でやめたら、申請からやり直しになる |
| `await open_room(state_file)` | 前に作った状態ファイルから、同じメンバーとして開く。ブラウザ版でエクスポートしたファイルも開ける |

どれも `Room` を返す。使い終わったら `await room.close()` するか、`async with` で囲む。
つながらないリレーがあると、開くのに5秒ほどかかる。

`create_room` と `join` は、`state_file` がすでにあれば `FileExistsError` にする（鍵を上書きして失わないように）。

## Room

| | 説明 |
|---|---|
| `async for message in room.messages()` | 他のメンバーのメッセージ（`Message`）を、届くたびに1度だけ返す。自分の発言は含まない |
| `async for request in room.join_requests()` | 参加申請（`JoinRequest`）を届くたびに返す |
| `await room.approve(request)` | 参加申請を承認する |
| `await room.send(text="", *, image=None)` | メッセージを送る。本文には Markdown の一部を使える。`image` に `Image` を渡すと画像を添付する |
| `await room.create_invite(page_url, *, valid_seconds=86400)` | 招待リンクを作る。期限内なら何人でも使える |
| `room.history` | 読めるすべての `Message` のリスト。自分の発言も含む |
| `room.members` | 今のメンバー（`Member`: `public_key`, `name`）のリスト |
| `room.name` / `room.public_key` | ルームの名前 / 自分の公開鍵 |
| `room.banned` | 自分がルームから外されていれば `True` |

### 画像を送る

```python
from p2p_chat import Image

await room.send("湖の地図だ", image=Image(Path("map.svg").read_bytes(), "image/svg+xml"))
```

- 種類は SVG、WebP、JPEG、PNG、GIF。ファイルの大きさは32KBまで。縮小や圧縮はしないので、先に小さくしておく。
- 文字や線が細かい図には SVG が向く。SVG の中から外部のファイル（画像、フォントなど）は読み込めない。
- 受け取った画像は無視する。本文があれば本文だけを返し、画像だけのメッセージは `messages()` でも `history` でも返さない。
  `history` の自分の発言も同じ。

`Message` の項目は `id`, `author`（公開鍵）, `author_name`, `created_at`（UNIX 時刻、秒）, `text`。
`JoinRequest` で使う項目は `name` と `public_key`。

**名前は重複しうる。** 発言者の区別には `message.author` を使う。承認したときの `request.public_key` と同じ値なので、
プレイヤーとキャラクターの対応づけに使える。

## 例外

| 例外 | いつ |
|---|---|
| `DeliveryError` | `send`、`create_invite`、`approve`、`join` で、どのリレーにも届かなかった。`history` にも残らないので、必要なら送り直す |
| `BannedError` | 外された後に送ろうとした |
| `ValueError` | 画像が大きすぎるか、対応していない種類。招待リンクや状態ファイルを読めない、招待の期限が切れている |
| `FileExistsError` | `create_room` か `join` で、状態ファイルがすでにある |

## 知っておくこと

### 受信
- `messages()` と `join_requests()` は、`close()` したときと、ルームから外されたときに終わる。
- 同じルームの `messages()` を複数の場所で同時に回すと、各メッセージはどれか1つにだけ届く。
- メッセージは、届いてから渡すまでに 0.2 秒ほど待つ。続けて届いた分を並べ直すため。
- リレーとの通信が切れても自動でつなぎ直し、その間のメッセージも受け取る。ただし、リレーが古いイベントを消していれば届かない。

### 終了と再開
- 止まっていた間のメッセージは、次に開いたときに `messages()` で返す。承認していない参加申請も、招待の期限内なら返す。
- メッセージは `messages()` で返す前に受信済みとして保存する。処理の途中でプロセスが終わった分は、次に開いても
  `messages()` では返らない。`history` には残る。

### 順序
- 同じ人のメッセージは、その人が送った順に `history` に並ぶ。
- 別々の人のメッセージは、それぞれの端末の時刻で並ぶ。時計がずれていれば、実際の順序と違うことがある。
- `messages()` は届いた順に返すので、`history` の並びと違うことがある。

### 状態ファイル
- **秘密鍵とルームキーが入る。** 人に渡さず、リポジトリにも入れない。
- 1つの状態ファイルを、同時に複数のプロセスで開かない。

### できないこと
- メンバーを外すことはできない。ブラウザ版のメンバーが外したときは、新しいキーに自動で切り替わる。
- ルームのメンバーが Python のプロセスだけのときは、そのプロセスが動いている間しか参加申請を承認できない。
