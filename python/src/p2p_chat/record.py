"""手元に保存するルームの情報。ブラウザ版のエクスポートと同じ形式（src/room/roomRecord.ts）なので、互いに読める。
秘密鍵とルームキーを含む。"""
import json
import os
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

from nostr_sdk import Event, Keys, NostrSdkError

from .crypto import derive_tag, generate_secret
from .protocol import Member, RoomGrant

EXPORT_FORMAT = "p2p-chat-room-export"
EXPORT_VERSION = 1


@dataclass
class RoomRecord:
    id: str
    name: str
    relays: list[str]
    my_name: str
    me: Keys
    keys: dict[str, bytes]
    """タグ → ルームキー。切り替えで受け取ったキーも残し、過去のメッセージを読めるようにする。"""
    start_key_tag: str
    start_members: list[Member]


def create_record(name: str, my_name: str, relays: list[str]) -> RoomRecord:
    me = Keys.generate()
    members = [Member(me.public_key().to_hex(), my_name)]
    return record_from_grant(me, my_name, RoomGrant(os.urandom(16).hex(), name, relays, generate_secret(), members))


def record_from_grant(me: Keys, my_name: str, grant: RoomGrant) -> RoomRecord:
    key_tag = derive_tag(grant.key, "room")
    return RoomRecord(
        grant.room_id, grant.room_name, grant.relays, my_name, me, {key_tag: grant.key}, key_tag, grant.members
    )


def save_room(path: Path, record: RoomRecord, events: Iterable[Event]) -> None:
    data = {
        "format": EXPORT_FORMAT,
        "version": EXPORT_VERSION,
        "record": {
            "id": record.id,
            "name": record.name,
            "relays": record.relays,
            "myName": record.my_name,
            "secretKey": record.me.secret_key().to_hex(),
            "keys": {tag: key.hex() for tag, key in record.keys.items()},
            "start": {"keyTag": record.start_key_tag, "members": [m.to_json() for m in record.start_members]},
        },
        "events": [json.loads(e.as_json()) for e in events],
    }
    # 書きかけのファイルが残らないように別名で書いてから置き換える。秘密鍵が入るので本人だけが読めるようにする
    temporary = path.with_name(path.name + ".tmp")
    temporary.unlink(missing_ok=True)
    with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as f:
        json.dump(data, f)
    os.replace(temporary, path)


def load_room(path: Path) -> tuple[RoomRecord, list[Event]]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if data["format"] != EXPORT_FORMAT or data["version"] != EXPORT_VERSION:
            raise ValueError("形式が違う")
        r = data["record"]
        record = RoomRecord(
            r["id"],
            r["name"],
            r["relays"],
            r["myName"],
            Keys.parse(r["secretKey"]),
            {tag: bytes.fromhex(key) for tag, key in r["keys"].items()},
            r["start"]["keyTag"],
            [Member.from_json(m) for m in r["start"]["members"]],
        )
        return record, [Event.from_json(json.dumps(e)) for e in data["events"]]
    except (ValueError, KeyError, TypeError, AttributeError, NostrSdkError) as e:
        raise ValueError(f"ルームのファイルとして読めない: {path}") from e
