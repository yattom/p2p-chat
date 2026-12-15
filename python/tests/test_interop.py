"""ブラウザ版の処理（TypeScript）と Python 版が、同じルームで会話できることを確かめる。Node が必要。"""
import asyncio
import base64
import json
import time
from contextlib import asynccontextmanager
from pathlib import Path

from p2p_chat import Image, create_room, join, open_room
from p2p_chat.protocol import MAX_IMAGE_BYTES

PAGE = "https://chat.example.com/"


class BrowserPeer:
    def __init__(self, process):
        self._process = process

    async def __call__(self, command, **args):
        self._process.stdin.write(json.dumps({"command": command, **args}).encode() + b"\n")
        line = await asyncio.wait_for(self._process.stdout.readline(), 20)
        assert line, "Node のプロセスが終了した"
        return json.loads(line)

    async def wait_view(self, condition):
        async with asyncio.timeout(10):
            while not condition(view := await self("view")):
                await asyncio.sleep(0.05)
        return view


@asynccontextmanager
async def browser():
    process = await asyncio.create_subprocess_exec(
        "node",
        "--no-warnings",
        "--experimental-transform-types",
        Path(__file__).with_name("browser_peer.mjs"),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        limit=2**24,
    )
    try:
        yield BrowserPeer(process)
    finally:
        process.stdin.close()
        await process.wait()


async def test_Pythonが作ったルームにブラウザから参加して会話できる(relay, tmp_path):
    async with await create_room("卓", name="GM", state_file=tmp_path / "gm.json", relays=[relay]) as room, browser() as alice:
        link = await room.create_invite(PAGE)
        assert link.startswith(PAGE + "#/join/")
        joining = asyncio.create_task(alice("join", link=link, name="アリス"))
        request = await asyncio.wait_for(anext(room.join_requests()), 10)
        assert request.name == "アリス"
        await room.approve(request)
        await joining

        await room.send("ようこそ")
        view = await alice.wait_view(lambda v: v["messages"])
        assert view["roomName"] == "卓"
        assert view["members"] == ["GM", "アリス"]
        assert view["messages"] == [["GM", "ようこそ"]]

        await alice("send", text="扉を調べる🔍")
        message = await asyncio.wait_for(anext(room.messages()), 10)
        assert (message.author_name, message.text) == ("アリス", "扉を調べる🔍")
        assert message.author == request.public_key

        texts = [str(i) for i in range(10)]
        for text in texts:
            await alice("send", text=text)
        async with asyncio.timeout(10):
            assert [(await anext(room.messages())).text for _ in texts] == texts
        assert [m.text for m in room.history if m.author == request.public_key][1:] == texts


async def test_時計がずれていても_返事は元の発言より後に並ぶ(relay, tmp_path, monkeypatch):
    monkeypatch.setattr("p2p_chat.room.time.time", lambda now=time.time: now() - 60)
    async with await create_room("卓", name="GM", state_file=tmp_path / "gm.json", relays=[relay]) as room, browser() as alice:
        joining = asyncio.create_task(alice("join", link=await room.create_invite(PAGE), name="アリス"))
        await room.approve(await asyncio.wait_for(anext(room.join_requests()), 10))
        await joining
        expected = []
        for i in range(3):
            await alice("send", text=f"質問{i}")
            await asyncio.wait_for(anext(room.messages()), 10)
            await room.send(f"返事{i}")
            expected += [["アリス", f"質問{i}"], ["GM", f"返事{i}"]]
            view = await alice.wait_view(lambda v: len(v["messages"]) == len(expected))
            assert view["messages"] == expected
        assert [[m.author_name, m.text] for m in room.history] == expected


async def test_ブラウザは_止まっていた間の発言を受け取り終えてから送る(relay, tmp_path):
    gm_file = tmp_path / "gm.json"
    async with await create_room("卓", name="GM", state_file=gm_file, relays=[relay]) as room:
        before = gm_file.read_text()
        for i in range(5):
            await room.send(str(i))
        async with browser() as same_gm:
            await same_gm("import", text=before)
            await same_gm("send", text="最後")
            assert [text for _, text in (await same_gm("view"))["messages"]] == ["0", "1", "2", "3", "4", "最後"]


async def test_ブラウザが作ったルームに参加し_キーの切り替え後も会話できる(relay, tmp_path):
    async with browser() as alice:
        await alice("create", roomName="卓", name="アリス", relays=[relay])

        async def join_as(name):
            link = PAGE + "#/join/" + await alice("invite")
            joining = asyncio.create_task(join(link, name=name, state_file=tmp_path / f"{name}.json"))
            await alice.wait_view(lambda v: v["pending"] == [name])
            await alice("approve")
            return await asyncio.wait_for(joining, 10)

        async with await join_as("GM") as gm, await join_as("ボブ") as bob:
            await alice("ban", name="ボブ")
            await alice("send", text="ボブには読めない")

            assert (await asyncio.wait_for(anext(gm.messages()), 10)).text == "ボブには読めない"
            await gm.send("新しいキーで返事")
            await alice.wait_view(lambda v: ["GM", "新しいキーで返事"] in v["messages"])

            async with asyncio.timeout(10):
                assert [m async for m in bob.messages()] == []  # 外されると終わる
            assert bob.banned


async def test_Pythonから送った画像がブラウザに届き_ブラウザからの画像は無視する(relay, tmp_path):
    svg = "<svg xmlns='http://www.w3.org/2000/svg'><text y='20'>湖</text></svg>".encode()
    largest = bytes(MAX_IMAGE_BYTES)
    async with await create_room("卓", name="GM", state_file=tmp_path / "gm.json", relays=[relay]) as room, browser() as alice:
        joining = asyncio.create_task(alice("join", link=await room.create_invite(PAGE), name="アリス"))
        await room.approve(await asyncio.wait_for(anext(room.join_requests()), 10))
        await joining

        await room.send("地図だ", image=Image(svg, "image/svg+xml"))
        await room.send(image=Image(largest, "image/png"))
        view = await alice.wait_view(lambda v: len(v["messages"]) == 2)
        assert view["messages"] == [["GM", "地図だ"], ["GM", ""]]
        assert view["images"] == [
            {"mediaType": "image/svg+xml", "data": base64.b64encode(svg).decode()},
            {"mediaType": "image/png", "data": base64.b64encode(largest).decode()},
        ]

        image = {"mediaType": "image/png", "data": "AAAA"}
        await alice("send", text="", image=image)
        await alice("send", text="画像付き", image=image)
        assert (await asyncio.wait_for(anext(room.messages()), 10)).text == "画像付き"


async def test_エクスポートしたファイルを互いに読める(relay, tmp_path):
    gm_file = tmp_path / "gm.json"
    async with await create_room("卓", name="GM", state_file=gm_file, relays=[relay]) as room:
        await room.send("1")
    async with browser() as same_gm:
        await same_gm("import", text=gm_file.read_text())
        await same_gm("send", text="2")
        exported = tmp_path / "exported.json"
        exported.write_text(await same_gm("export"))
    async with await open_room(exported) as room:
        assert {m.text for m in room.history} == {"1", "2"}
