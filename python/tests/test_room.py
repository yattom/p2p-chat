import asyncio
import stat

import pytest

from p2p_chat import DeliveryError, create_room, join, open_room

PAGE = "https://chat.example.com/"


async def take(iterator, count):
    async with asyncio.timeout(10):
        return [await anext(iterator) for _ in range(count)]


async def invite_and_approve(room, name, state_file):
    joining = asyncio.create_task(join(await room.create_invite(PAGE), name=name, state_file=state_file))
    [request] = await take(room.join_requests(), 1)
    await room.approve(request)
    return await asyncio.wait_for(joining, 10)


@pytest.fixture
async def gm(relay, tmp_path):
    async with await create_room("卓", name="GM", state_file=tmp_path / "gm.json", relays=[relay]) as room:
        yield room


async def test_複数のプレイヤーからの発言を受け取れる(gm, tmp_path):
    async with (
        await invite_and_approve(gm, "アリス", tmp_path / "a.json") as alice,
        await invite_and_approve(gm, "ボブ", tmp_path / "b.json") as bob,
    ):
        await asyncio.gather(alice.send("右へ"), bob.send("左へ"))
        received = await take(gm.messages(), 2)
        assert {(m.author_name, m.text) for m in received} == {("アリス", "右へ"), ("ボブ", "左へ")}
        assert {m.author for m in received} == {alice.public_key, bob.public_key}


async def test_続けて送ったメッセージの順序が変わらない(gm, tmp_path):
    async with await invite_and_approve(gm, "アリス", tmp_path / "a.json") as alice:
        texts = [str(i) for i in range(10)]
        for text in texts:
            await gm.send(text)
        assert [m.text for m in await take(alice.messages(), 10)] == texts
        assert [m.text for m in alice.history] == texts


async def test_時計が戻っても_開き直しても_同じ人のメッセージの順序が変わらない(gm, tmp_path, monkeypatch):
    now = 2_000_000_000
    monkeypatch.setattr("p2p_chat.room.time.time", lambda: now)
    await gm.send("1")
    now -= 100
    await gm.send("2")
    await gm.close()
    async with await open_room(tmp_path / "gm.json") as reopened:
        await reopened.send("3")
        assert [m.text for m in reopened.history] == ["1", "2", "3"]
        assert {m.created_at for m in reopened.history} == {2_000_000_000}


async def test_止まっていた間のメッセージを開き直したときに古い順に1度だけ受け取る(gm, tmp_path):
    state_file = tmp_path / "a.json"
    async with await invite_and_approve(gm, "アリス", state_file) as alice:
        await gm.send("受け取り済み")
        await take(alice.messages(), 1)
        public_key = alice.public_key
    for text in ["1", "2", "3"]:
        await gm.send(text)

    async with await open_room(state_file) as alice:
        assert alice.public_key == public_key
        assert [m.text for m in await take(alice.messages(), 3)] == ["1", "2", "3"]
    async with await open_room(state_file) as alice:
        assert [m.text for m in alice.history] == ["受け取り済み", "1", "2", "3"]
        await alice.close()
        assert [m async for m in alice.messages()] == []


async def test_承認していない参加申請は開き直しても届き_承認済みは届かない(gm, tmp_path):
    joining = asyncio.create_task(join(await gm.create_invite(PAGE), name="アリス", state_file=tmp_path / "a.json"))
    await take(gm.join_requests(), 1)
    await gm.close()

    async with await open_room(tmp_path / "gm.json") as reopened:
        [request] = await take(reopened.join_requests(), 1)
        await reopened.approve(request)
        await (await asyncio.wait_for(joining, 10)).close()
    async with await open_room(tmp_path / "gm.json") as reopened:
        await reopened.close()
        assert [r async for r in reopened.join_requests()] == []


async def test_どのリレーにも届かなければ例外になり履歴に残らない(tmp_path):
    async with await create_room("卓", name="GM", state_file=tmp_path / "gm.json", relays=["ws://127.0.0.1:9"]) as room:
        with pytest.raises(DeliveryError):
            await room.send("届かない")
        assert room.history == []


async def test_保存ファイルは本人だけが読め_上書きしない(gm, relay, tmp_path):
    state_file = tmp_path / "gm.json"
    assert stat.S_IMODE(state_file.stat().st_mode) == 0o600
    with pytest.raises(FileExistsError):
        await create_room("別の卓", name="GM", state_file=state_file, relays=[relay])


async def test_読めない招待リンクと期限切れの招待では参加できない(gm, tmp_path):
    with pytest.raises(ValueError, match="読めない"):
        await join(PAGE + "#/join/abc", name="アリス", state_file=tmp_path / "a.json")
    with pytest.raises(ValueError, match="期限"):
        await join(await gm.create_invite(PAGE, valid_seconds=-3600), name="アリス", state_file=tmp_path / "a.json")
