"""リレーが落ちている間も、つながり直した後に受け取れることを確かめる。"""
import asyncio
import socket

from nostr_sdk import Keys, LocalRelayBuilder

from p2p_chat import relays as relays_module
from p2p_chat.crypto import derive_tag, generate_secret
from p2p_chat.protocol import TextMessage, build_sealed_event, tag_value_of
from p2p_chat.relays import Relays


async def test_落ちていたリレーがつながった後に_最後に指定したタグのイベントを受け取る(monkeypatch):
    monkeypatch.setattr(relays_module, "RESUBSCRIBE_INTERVAL", 0.5)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    url = f"ws://127.0.0.1:{port}"
    secrets = [generate_secret() for _ in range(8)]

    receiver = await Relays.connect([url])
    # 落ちている間に指定を変え続け、リレーに登録を拒否される状態にする
    for secret in secrets:
        await receiver.subscribe({derive_tag(secret, "room")})
        await asyncio.sleep(1)

    relay = LocalRelayBuilder().port(port).build()
    await relay.run()
    sender = await Relays.connect([url])
    for secret in [secrets[0], secrets[-1]]:
        await sender.publish(build_sealed_event(Keys.generate(), secret, "room", TextMessage("やあ"), 1))
    expected = derive_tag(secrets[-1], "room")
    async with asyncio.timeout(40):
        async for events in receiver.event_batches():
            if expected in [tag_value_of(e) for e in events]:
                break
    await sender.close()
    await receiver.close()
    relay.shutdown()
