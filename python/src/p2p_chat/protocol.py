"""イベントの形式。src/config.ts と src/protocol/ に対応する。形式を変えるときは両方を直す。"""
import base64
import json
from dataclasses import dataclass

from cryptography.exceptions import InvalidTag
from nostr_sdk import (
    Event,
    EventBuilder,
    Keys,
    Kind,
    NostrSdkError,
    PublicKey,
    Tag,
    Timestamp,
)

from .crypto import decrypt_with_secret, derive_tag, encrypt_with_secret

EVENT_KIND = 4637
TAG_NAME = "z"
PROTOCOL_VERSION = 1
MAX_IMAGE_BYTES = 32 * 1024
IMAGE_MEDIA_TYPES = ("image/svg+xml", "image/webp", "image/jpeg", "image/png", "image/gif")
DEFAULT_RELAYS = ("wss://nos.lol", "wss://relay.primal.net", "wss://nostr.mom", "wss://relay.damus.io")


@dataclass(frozen=True)
class Member:
    public_key: str
    name: str

    def to_json(self) -> dict:
        return {"publicKey": self.public_key, "name": self.name}

    @staticmethod
    def from_json(data: dict) -> Member:
        return Member(_str(data["publicKey"]), _str(data["name"]))


@dataclass(frozen=True)
class Image:
    """メッセージに添付する画像。data はファイルの中身。大きすぎるか、対応していない種類なら ValueError。"""

    data: bytes
    media_type: str

    def __post_init__(self) -> None:
        if self.media_type not in IMAGE_MEDIA_TYPES:
            raise ValueError(f"対応していない画像の種類: {self.media_type}")
        if len(self.data) > MAX_IMAGE_BYTES:
            raise ValueError(f"画像が大きすぎる（{len(self.data)}バイト）。上限は{MAX_IMAGE_BYTES}バイト")

    def to_json(self) -> dict:
        return {"mediaType": self.media_type, "data": base64.b64encode(self.data).decode()}


# ルームキーで封をするもの
@dataclass(frozen=True)
class TextMessage:
    text: str
    image: Image | None = None
    """送るときだけ使う。受け取った画像は読まない。"""


@dataclass(frozen=True)
class MemberJoined:
    member: Member


@dataclass(frozen=True)
class InvitePosted:
    secret: bytes
    expires_at: int


@dataclass(frozen=True)
class Rekey:
    new_key_tag: str
    members: list[Member]
    wraps: dict[str, str]


# 招待シークレットで封をするもの
@dataclass(frozen=True)
class JoinRequested:
    name: str


@dataclass(frozen=True)
class JoinGranted:
    request_id: str
    wrap: str


type Payload = TextMessage | MemberJoined | InvitePosted | Rekey | JoinRequested | JoinGranted


def payload_to_json(payload: Payload) -> dict:
    # Rekey はキーの切り替えを受け取るだけで、作らない
    match payload:
        case TextMessage(text, image):
            message = {"type": "message", "text": text}
            return message if image is None else {**message, "image": image.to_json()}
        case MemberJoined(member):
            return {"type": "member-joined", "member": member.to_json()}
        case InvitePosted(secret, expires_at):
            return {"type": "invite", "secret": secret.hex(), "expiresAt": expires_at}
        case JoinRequested(name):
            return {"type": "join-request", "name": name}
        case JoinGranted(request_id, wrap):
            return {"type": "join-grant", "requestId": request_id, "wrap": wrap}
    raise TypeError(f"送信できない種類: {payload!r}")


def payload_from_json(data: dict) -> Payload:
    match data["type"]:
        case "message":
            return TextMessage(_str(data["text"]))
        case "member-joined":
            return MemberJoined(Member.from_json(data["member"]))
        case "invite":
            return InvitePosted(bytes.fromhex(data["secret"]), int(data["expiresAt"]))
        case "rekey":
            return Rekey(_str(data["newKeyTag"]), [Member.from_json(m) for m in data["members"]], dict(data["wraps"]))
        case "join-request":
            return JoinRequested(_str(data["name"]))
        case "join-grant":
            return JoinGranted(_str(data["requestId"]), _str(data["wrap"]))
    raise ValueError(f"知らない種類: {data['type']!r}")


def _str(value: object) -> str:
    if not isinstance(value, str):
        raise TypeError(f"文字列ではない: {value!r}")
    return value


@dataclass(frozen=True)
class SealedEvent:
    id: str
    author: str
    created_at: int
    seq: int
    """送信者ごとの番号。番号のないイベントは 0。"""
    payload: Payload


def build_sealed_event(
    author: Keys, secret: bytes, purpose: str, payload: Payload, created_at: int, seq: int | None = None
) -> Event:
    """seq はルームキーで封をするものにだけ付ける。"""
    envelope = {"v": PROTOCOL_VERSION} if seq is None else {"v": PROTOCOL_VERSION, "seq": seq}
    content = encrypt_with_secret(secret, _dump({**envelope, **payload_to_json(payload)}))
    return (
        EventBuilder(Kind(EVENT_KIND), content)
        .tags([Tag.parse([TAG_NAME, derive_tag(secret, purpose)])])
        .custom_created_at(Timestamp.from_secs(created_at))
        .finalize(author)
    )


def read_sealed_event(secret: bytes, event: Event) -> SealedEvent | None:
    """署名、鍵、版、形式のどれかが合わないイベントは None にする。"""
    if not event.verify():
        return None
    try:
        data = json.loads(decrypt_with_secret(secret, event.content()))
        if data["v"] != PROTOCOL_VERSION:
            return None
        payload = payload_from_json(data)
    except (InvalidTag, ValueError, KeyError, TypeError, OverflowError):
        return None
    seq = data.get("seq")
    return SealedEvent(
        event.id().to_hex(),
        event.author().to_hex(),
        event.created_at().as_secs(),
        seq if type(seq) is int and abs(seq) < 2**53 else 0,
        payload,
    )


def tag_value_of(event: Event) -> str | None:
    for tag in event.tags():
        values = tag.to_vec()
        if values[0] == TAG_NAME and len(values) > 1:
            return values[1]
    return None


@dataclass(frozen=True)
class RoomGrant:
    """承認された人に渡すルームの情報。"""

    room_id: str
    room_name: str
    relays: list[str]
    key: bytes
    members: list[Member]


def build_join_grant(
    approver: Keys, invite_secret: bytes, request_id: str, requester: str, grant: RoomGrant, created_at: int
) -> Event:
    plaintext = _dump(
        {
            "roomId": grant.room_id,
            "roomName": grant.room_name,
            "relays": grant.relays,
            "key": grant.key.hex(),
            "members": [m.to_json() for m in grant.members],
        }
    )
    wrap = approver.nip44_encrypt(PublicKey.parse(requester), plaintext)
    return build_sealed_event(approver, invite_secret, "invite", JoinGranted(request_id, wrap), created_at)


def read_join_grant(requester: Keys, invite_secret: bytes, event: Event) -> RoomGrant | None:
    sealed = read_sealed_event(invite_secret, event)
    if sealed is None or not isinstance(sealed.payload, JoinGranted):
        return None
    try:
        data = json.loads(requester.nip44_decrypt(PublicKey.parse(sealed.author), sealed.payload.wrap))
        return RoomGrant(
            data["roomId"],
            data["roomName"],
            data["relays"],
            bytes.fromhex(data["key"]),
            [Member.from_json(m) for m in data["members"]],
        )
    except (NostrSdkError, ValueError, KeyError, TypeError):
        return None


def read_new_key(me: Keys, author: str, rekey: Rekey) -> bytes | None:
    """キーの切り替えから、自分宛ての新しいキーを取り出す。"""
    wrap = rekey.wraps.get(me.public_key().to_hex())
    if wrap is None:
        return None
    try:
        key = bytes.fromhex(json.loads(me.nip44_decrypt(PublicKey.parse(author), wrap))["key"])
    except (NostrSdkError, ValueError, KeyError, TypeError):
        return None
    return key if derive_tag(key, "room") == rekey.new_key_tag else None


@dataclass(frozen=True)
class Invite:
    secret: bytes
    expires_at: int
    room_name: str
    relays: list[str]


def encode_invite(invite: Invite) -> str:
    data = {
        "v": PROTOCOL_VERSION,
        "secret": invite.secret.hex(),
        "expiresAt": invite.expires_at,
        "roomName": invite.room_name,
        "relays": invite.relays,
    }
    return base64.urlsafe_b64encode(_dump(data).encode()).decode().rstrip("=")


def decode_invite(link: str) -> Invite:
    """招待リンク、またはその中のトークンを読む。読めなければ ValueError。"""
    token = link.strip().rpartition("#/join/")[2]
    try:
        data = json.loads(base64.urlsafe_b64decode(token + "=" * (-len(token) % 4)))
        if data["v"] != PROTOCOL_VERSION:
            raise ValueError("版が違う")
        relays = [_str(r) for r in data["relays"]]
        return Invite(bytes.fromhex(data["secret"]), int(data["expiresAt"]), _str(data["roomName"]), relays)
    except (ValueError, KeyError, TypeError, OverflowError) as e:
        raise ValueError("招待リンクを読めない") from e


def _dump(data: dict) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))
