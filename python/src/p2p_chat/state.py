"""イベントからルームの今の状態を計算する。src/room/ に対応する。"""
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field

from nostr_sdk import Event, Keys

from .crypto import derive_tag
from .protocol import (
    InvitePosted,
    JoinGranted,
    JoinRequested,
    Member,
    MemberJoined,
    Rekey,
    SealedEvent,
    TextMessage,
    read_new_key,
    tag_value_of,
)

type Reader = Callable[[bytes, Event], SealedEvent | None]


@dataclass(frozen=True)
class RoomEntry:
    """どのキーで読めたかを添えたイベント。"""

    key_tag: str
    event: SealedEvent


@dataclass(frozen=True)
class Message:
    id: str
    author: str
    """発言者の公開鍵。名前は重複しうるので、発言者の区別にはこちらを使う。"""
    author_name: str
    created_at: int
    text: str


@dataclass(frozen=True)
class JoinRequest:
    id: str
    public_key: str
    name: str
    invite_secret: bytes = field(repr=False)


@dataclass(frozen=True)
class RoomState:
    current_key_tag: str | None
    """外されていれば None。"""
    last_created_at: int
    last_seq: int
    """自分が送ったイベントのうち、最後の時刻と番号。"""
    members: list[Member]
    messages: list[Message]
    active_invites: list[InvitePosted]


def decode_room_events(
    me: Keys, known_keys: dict[str, bytes], events: Iterable[Event], read: Reader
) -> tuple[list[RoomEntry], dict[str, bytes]]:
    """知っているキーで読めるイベントを読む。自分宛ての新しいキーが見つかれば、それで読めるイベントも続けて読む。"""
    by_tag: dict[str | None, list[Event]] = {}
    for event in events:
        by_tag.setdefault(tag_value_of(event), []).append(event)
    keys = dict(known_keys)
    entries = []
    unread_tags = list(keys)
    while unread_tags:
        key_tag = unread_tags.pop(0)
        for event in by_tag.get(key_tag, []):
            sealed = read(keys[key_tag], event)
            if sealed is None:
                continue
            entries.append(RoomEntry(key_tag, sealed))
            if isinstance(sealed.payload, Rekey) and sealed.payload.new_key_tag not in keys:
                new_key = read_new_key(me, sealed.author, sealed.payload)
                if new_key is not None:
                    keys[sealed.payload.new_key_tag] = new_key
                    unread_tags.append(sealed.payload.new_key_tag)
    return entries, keys


def compute_room_state(
    start_key_tag: str, start_members: list[Member], my_public_key: str, entries: list[RoomEntry], now: float
) -> RoomState:
    # イベントだけから決まるので、どの端末でも同じ並びになる
    ordered = sorted(entries, key=lambda e: (e.event.created_at, e.event.author, e.event.seq, e.event.id))
    rekeys = _find_adopted_rekeys(start_key_tag, ordered)
    banned = bool(rekeys) and my_public_key not in rekeys[-1].wraps

    mine = [e.event for e in entries if e.event.author == my_public_key]

    members = {m.public_key: m for m in start_members}
    names = {m.public_key: m.name for m in start_members}  # 外されたメンバーも含む
    for entry in ordered:
        match entry.event.payload:
            case MemberJoined(member):
                members.pop(member.public_key, None)
                members[member.public_key] = member
                names[member.public_key] = member.name
            case Rekey() as rekey:
                names.update({m.public_key: m.name for m in rekey.members})
                if any(rekey is r for r in rekeys):
                    members = {m.public_key: m for m in rekey.members}

    return RoomState(
        current_key_tag=None if banned else (rekeys[-1].new_key_tag if rekeys else start_key_tag),
        last_created_at=max((e.created_at for e in mine), default=0),
        last_seq=max((e.seq for e in mine), default=0),
        members=list(members.values()),
        messages=[
            Message(e.event.id, e.event.author, names.get(e.event.author, e.event.author[:8]), e.event.created_at, p.text)
            for e in ordered
            if isinstance(p := e.event.payload, TextMessage) and p.text  # 本文のない、画像だけのものは除く
        ],
        active_invites=[
            p for e in ordered if isinstance(p := e.event.payload, InvitePosted) and now < p.expires_at
        ],
    )


def _find_adopted_rekeys(start_key_tag: str, ordered: list[RoomEntry]) -> list[Rekey]:
    """最初のキーから、採用された切り替えをたどる。同じキーからの切り替えが複数あれば先に投稿された方を採用し、
    一度通ったキーに戻る切り替えは無視する。"""
    first_rekeys: dict[str, Rekey] = {}
    for entry in ordered:
        if isinstance(entry.event.payload, Rekey):
            first_rekeys.setdefault(entry.key_tag, entry.event.payload)
    adopted = []
    visited = {start_key_tag}
    key_tag = start_key_tag
    while (rekey := first_rekeys.get(key_tag)) and rekey.new_key_tag not in visited:
        adopted.append(rekey)
        key_tag = rekey.new_key_tag
        visited.add(key_tag)
    return adopted


def find_join_requests(
    invites: list[InvitePosted], events: Iterable[Event], members: list[Member], read: Reader
) -> list[JoinRequest]:
    """まだ承認されていない参加申請を探す。期限後の申請とメンバーからの申請は除く。"""
    invites_by_tag = {derive_tag(i.secret, "invite"): i for i in invites}
    granted = set()
    requests = []
    member_keys = {m.public_key for m in members}
    for event in events:
        invite = invites_by_tag.get(tag_value_of(event))
        sealed = invite and read(invite.secret, event)
        if not sealed:
            continue
        match sealed.payload:
            case JoinGranted(request_id):
                granted.add(request_id)
            case JoinRequested(name) if sealed.created_at < invite.expires_at and sealed.author not in member_keys:
                requests.append(JoinRequest(sealed.id, sealed.author, name, invite.secret))
    return [r for r in requests if r.id not in granted]
