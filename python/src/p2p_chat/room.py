"""ルームへの参加。このパッケージの使い方の入口。"""
import asyncio
import time
from collections.abc import AsyncIterator, Iterable
from pathlib import Path

from nostr_sdk import Event, Keys

from .crypto import derive_tag, generate_secret
from .protocol import (
    DEFAULT_RELAYS,
    Image,
    Invite,
    InvitePosted,
    JoinRequested,
    Member,
    MemberJoined,
    Payload,
    RoomGrant,
    SealedEvent,
    TextMessage,
    build_join_grant,
    build_sealed_event,
    decode_invite,
    encode_invite,
    read_join_grant,
    read_sealed_event,
)
from .record import RoomRecord, create_record, load_room, record_from_grant, save_room
from .relays import Relays
from .state import JoinRequest, Message, RoomState, compute_room_state, decode_room_events, find_join_requests


class BannedError(Exception):
    """ルームから外されているので送信できない。"""


async def create_room(
    room_name: str, *, name: str, state_file: str | Path, relays: Iterable[str] = DEFAULT_RELAYS
) -> Room:
    """ルームを作る。name はルームで表示する自分の名前。続きは open_room(state_file) で開く。"""
    path = _new_state_file(state_file)
    record = create_record(room_name, name, list(relays))
    save_room(path, record, [])
    return await open_room(path)


async def join(invite_link: str, *, name: str, state_file: str | Path) -> Room:
    """招待リンクから参加を申請し、メンバーの誰かが承認するまで待つ。続きは open_room(state_file) で開く。"""
    path = _new_state_file(state_file)
    invite = decode_invite(invite_link)
    if time.time() >= invite.expires_at:
        raise ValueError("招待の期限が切れている")
    me = Keys.generate()
    connection = await Relays.connect(invite.relays)
    try:
        await connection.subscribe({derive_tag(invite.secret, "invite")})
        request = build_sealed_event(me, invite.secret, "invite", JoinRequested(name), int(time.time()))
        await connection.publish(request)
        grant = await _wait_for_grant(connection, me, invite.secret)
    finally:
        await connection.close()
    save_room(path, record_from_grant(me, name, grant), [])
    return await open_room(path)


async def _wait_for_grant(connection: Relays, me: Keys, invite_secret: bytes) -> RoomGrant:
    async for events in connection.event_batches():
        for event in events:
            if grant := read_join_grant(me, invite_secret, event):
                return grant
    raise ConnectionError("承認を待っている間にリレーとの通信が終わった")


async def open_room(state_file: str | Path) -> Room:
    """create_room や join で作ったファイルから、同じメンバーとしてルームを開く。"""
    path = Path(state_file)
    record, events = load_room(path)
    room = Room(path, record, events, await Relays.connect(record.relays))
    try:
        await room._start()
    except BaseException:
        await room.close()
        raise
    return room


def _new_state_file(state_file: str | Path) -> Path:
    path = Path(state_file)
    if path.exists():
        raise FileExistsError(f"すでにある。続きから始めるなら open_room を使う: {path}")
    return path


class Room:
    """開いているルーム。create_room、join、open_room で作る。"""

    def __init__(self, path: Path, record: RoomRecord, events: list[Event], relays: Relays) -> None:
        self._path = path
        self._record = record
        self._relays = relays
        self._events = {e.id().to_hex(): e for e in events}
        self._read_results: dict[str, SealedEvent | None] = {}
        self._messages: asyncio.Queue[Message] = asyncio.Queue()
        self._join_requests: asyncio.Queue[JoinRequest] = asyncio.Queue()
        self._announced_requests: set[str] = set()
        self._receiver: asyncio.Task | None = None
        self._stopped = False
        self._error: Exception | None = None
        self._state = self._compute_state()
        self._known_messages = {m.id for m in self._state.messages}
        self._last_created_at = self._state.last_created_at
        self._last_seq = self._state.last_seq

    @property
    def name(self) -> str:
        return self._record.name

    @property
    def public_key(self) -> str:
        """自分の公開鍵。"""
        return self._record.me.public_key().to_hex()

    @property
    def members(self) -> list[Member]:
        return list(self._state.members)

    @property
    def history(self) -> list[Message]:
        """読めるすべてのメッセージ。自分の発言も含み、投稿された順に並ぶ。"""
        return list(self._state.messages)

    @property
    def banned(self) -> bool:
        return self._state.current_key_tag is None

    async def messages(self) -> AsyncIterator[Message]:
        """他のメンバーのメッセージを、届くたびに1度だけ返す。止まっていた間に投稿されたものも、次に開いたときに返す。
        close() したとき、ルームから外されたときに終わる。同時に複数の場所で回すと、どれか1つにだけ届く。"""
        async for message in self._drain(self._messages):
            yield message

    async def join_requests(self) -> AsyncIterator[JoinRequest]:
        """参加申請を届くたびに返す。approve() に渡すと承認できる。承認していない申請は、次に開いたときにも返す。"""
        async for request in self._drain(self._join_requests):
            yield request

    async def send(self, text: str = "", *, image: Image | None = None) -> None:
        """メッセージを送る。画像だけでも送れる。どのリレーにも届かなければ DeliveryError。"""
        await self._post(TextMessage(text, image))

    async def create_invite(self, page_url: str, *, valid_seconds: int = 24 * 60 * 60) -> str:
        """招待リンクを作る。page_url はブラウザ版の画面を置いている URL。"""
        secret = generate_secret()
        expires_at = int(time.time()) + valid_seconds
        await self._post(InvitePosted(secret, expires_at))
        token = encode_invite(Invite(secret, expires_at, self._record.name, self._record.relays))
        return f"{page_url.partition('#')[0]}#/join/{token}"

    async def approve(self, request: JoinRequest) -> None:
        """参加申請を承認する。"""
        member = Member(request.public_key, request.name)
        others = [m for m in self._state.members if m.public_key != member.public_key]
        grant = RoomGrant(
            self._record.id, self._record.name, self._record.relays, self._current_key(), [*others, member]
        )
        await self._publish(
            build_join_grant(
                self._record.me, request.invite_secret, request.id, request.public_key, grant, int(time.time())
            )
        )
        await self._post(MemberJoined(member))

    async def close(self) -> None:
        if self._receiver:
            self._receiver.cancel()
            await asyncio.wait([self._receiver])
        self._stop_queues()
        await self._relays.close()

    async def __aenter__(self) -> Room:
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.close()

    async def _start(self) -> None:
        self._announce()
        # 購読では新しい順に届くので、溜まっていた分は先にまとめて受け取って並べる。
        # 受け取った中に新しいキーや招待があれば、そのタグの分も受け取る。
        fetched: set[str] = set()
        while missing := self._tags() - fetched:
            self._receive(await self._relays.fetch(missing))
            fetched |= missing
        await self._relays.subscribe(self._tags())
        self._receiver = asyncio.create_task(self._receive_forever())

    async def _receive_forever(self) -> None:
        try:
            async for events in self._relays.event_batches():
                self._receive(events)
                await self._relays.subscribe(self._tags())
        except Exception as e:
            self._error = e  # messages() などを回している側に伝える
        finally:
            self._stop_queues()

    async def _post(self, payload: Payload) -> None:
        key = self._current_key()
        # 同じ人が送ったものの順序を守るため、時計が戻っても前の時刻より前にはせず、番号を1ずつ増やす
        self._last_created_at = max(int(time.time()), self._last_created_at, self._state.last_created_at)
        self._last_seq = max(self._last_seq, self._state.last_seq) + 1
        await self._publish(
            build_sealed_event(self._record.me, key, "room", payload, self._last_created_at, self._last_seq)
        )

    async def _publish(self, event: Event) -> None:
        await self._relays.publish(event)
        self._receive([event])
        await self._relays.subscribe(self._tags())

    def _receive(self, events: list[Event]) -> None:
        new_events = {i: e for e in events if (i := e.id().to_hex()) not in self._events}
        if not new_events:
            return
        self._events.update(new_events)
        self._state = self._compute_state()
        save_room(self._path, self._record, self._events.values())
        self._announce()

    def _compute_state(self) -> RoomState:
        record = self._record
        entries, record.keys = decode_room_events(record.me, record.keys, self._events.values(), self._read)
        return compute_room_state(record.start_key_tag, record.start_members, self.public_key, entries, time.time())

    def _read(self, secret: bytes, event: Event) -> SealedEvent | None:
        event_id = event.id().to_hex()
        if event_id not in self._read_results:
            self._read_results[event_id] = read_sealed_event(secret, event)
        return self._read_results[event_id]

    def _announce(self) -> None:
        """新しく分かったメッセージと参加申請を、待っている側に渡す。"""
        if self._stopped:
            return
        for message in self._state.messages:
            if message.id not in self._known_messages:
                self._known_messages.add(message.id)
                if message.author != self.public_key:
                    self._messages.put_nowait(message)
        for request in find_join_requests(
            self._state.active_invites, self._events.values(), self._state.members, self._read
        ):
            if request.id not in self._announced_requests:
                self._announced_requests.add(request.id)
                self._join_requests.put_nowait(request)
        if self.banned:
            self._stop_queues()

    def _stop_queues(self) -> None:
        # 溜まっている分は、止めた後も取り出せる
        self._stopped = True
        self._messages.shutdown()
        self._join_requests.shutdown()

    async def _drain[T](self, queue: asyncio.Queue[T]) -> AsyncIterator[T]:
        while True:
            try:
                item = await queue.get()
            except asyncio.QueueShutDown:
                if self._error:
                    raise self._error
                return
            yield item

    def _current_key(self) -> bytes:
        if self._state.current_key_tag is None:
            raise BannedError("このルームから外されているため、送信できない")
        return self._record.keys[self._state.current_key_tag]

    def _tags(self) -> set[str]:
        return {*self._record.keys, *(derive_tag(i.secret, "invite") for i in self._state.active_invites)}
