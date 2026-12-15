"""リレーを通さずに確かめられる、読み取りと状態の計算。"""
import pytest
from nostr_sdk import Event, EventBuilder, Keys, Kind

from p2p_chat.crypto import encrypt_with_secret, generate_secret
from p2p_chat.protocol import (
    EVENT_KIND,
    MAX_IMAGE_BYTES,
    Image,
    InvitePosted,
    MemberJoined,
    JoinRequested,
    Member,
    Rekey,
    SealedEvent,
    TextMessage,
    build_sealed_event,
    read_sealed_event,
)
from p2p_chat.state import RoomEntry, compute_room_state, find_join_requests

ALICE = Member("a", "アリス")
BOB = Member("b", "ボブ")


def rekey(old_tag, new_tag, members, created_at, id="x", seq=0):
    payload = Rekey(new_tag, members, {m.public_key: "" for m in members})
    return RoomEntry(old_tag, SealedEvent(id, "a", created_at, seq, payload))


def test_署名や鍵や形式が合わないイベントは読まない():
    me, key = Keys.generate(), generate_secret()
    event = build_sealed_event(me, key, "room", TextMessage("やあ"), 1)
    assert read_sealed_event(key, event).payload == TextMessage("やあ")
    assert read_sealed_event(generate_secret(), event) is None
    forged = event.as_json().replace(me.public_key().to_hex(), Keys.generate().public_key().to_hex())
    assert read_sealed_event(key, Event.from_json(forged)) is None
    for body in ['{"v":999,"type":"message","text":"a"}', '{"v":1,"type":"message","text":1}', '{"v":1,"type":"?"}',
                 '{"v":1,"type":"invite","secret":"00","expiresAt":Infinity}', "[]", "not json"]:
        bad = EventBuilder(Kind(EVENT_KIND), encrypt_with_secret(key, body)).finalize(me)
        assert read_sealed_event(key, bad) is None


def test_受け取った画像は無視し_本文だけを読む():
    me, key = Keys.generate(), generate_secret()
    event = build_sealed_event(me, key, "room", TextMessage("やあ", Image(b"a", "image/png")), 1)
    assert read_sealed_event(key, event).payload == TextMessage("やあ")


def test_本文のない画像はメッセージに含めない():
    entries = [RoomEntry("k1", SealedEvent(text, "a", 5, 0, TextMessage(text))) for text in ["", "やあ"]]
    assert [m.text for m in compute_room_state("k1", [ALICE], "a", entries, 0).messages] == ["やあ"]


def test_上限を超える画像と対応していない種類の画像は作れない():
    Image(bytes(MAX_IMAGE_BYTES), "image/png")
    with pytest.raises(ValueError):
        Image(bytes(MAX_IMAGE_BYTES + 1), "image/png")
    with pytest.raises(ValueError):
        Image(b"a", "text/html")


def test_同じキーからの切り替えは先に投稿された方を採用する():
    entries = [rekey("k1", "k3", [ALICE], 20), rekey("k1", "k2", [ALICE, BOB], 10)]
    state = compute_room_state("k1", [ALICE, BOB], "b", entries, 0)
    assert state.current_key_tag == "k2"
    assert state.members == [ALICE, BOB]


def test_前のキーに戻る切り替えがあっても計算が止まる():
    entries = [rekey("k1", "k2", [ALICE], 10), rekey("k2", "k1", [ALICE], 20)]
    assert compute_room_state("k1", [ALICE], "a", entries, 0).current_key_tag == "k2"


def test_採用された切り替えに自分がいなければ外された状態になり_名前は残る():
    said = RoomEntry("k1", SealedEvent("m", "b", 5, 0, TextMessage("やあ")))
    entries = [said, rekey("k1", "k2", [ALICE], 10)]
    assert compute_room_state("k1", [ALICE, BOB], "b", entries, 0).current_key_tag is None
    assert compute_room_state("k1", [ALICE, BOB], "a", entries, 0).messages[0].author_name == "ボブ"


def test_同じ時刻なら同じ人のイベントは番号の順に反映する():
    def said(id, author, seq):
        return RoomEntry("k1", SealedEvent(id, author, 10, seq, TextMessage(f"{author}{seq}")))

    joined = RoomEntry("k1", SealedEvent("z", "a", 10, 1, MemberJoined(BOB)))
    entries = [rekey("k1", "k2", [ALICE], 10, id="y", seq=2), joined, said("1", "a", 10), said("2", "b", 5), said("3", "a", 9)]
    state = compute_room_state("k1", [ALICE], "a", entries, 0)
    assert [m.text for m in state.messages] == ["a9", "a10", "b5"]
    assert state.members == [ALICE]
    assert (state.last_created_at, state.last_seq) == (10, 10)


def test_番号のないイベントは番号を0として読む():
    me, key = Keys.generate(), generate_secret()
    assert read_sealed_event(key, build_sealed_event(me, key, "room", TextMessage("a"), 1)).seq == 0
    assert read_sealed_event(key, build_sealed_event(me, key, "room", TextMessage("a"), 1, 7)).seq == 7


def test_期限後の申請とメンバーからの申請は出ない():
    secret = generate_secret()
    invite = InvitePosted(secret, 100)
    member, newcomer = Keys.generate(), Keys.generate()
    events = [
        build_sealed_event(newcomer, secret, "invite", JoinRequested("期限内"), 99),
        build_sealed_event(newcomer, secret, "invite", JoinRequested("期限後"), 100),
        build_sealed_event(member, secret, "invite", JoinRequested("メンバー"), 99),
    ]
    members = [Member(member.public_key().to_hex(), "メンバー")]
    assert [r.name for r in find_join_requests([invite], events, members, read_sealed_event)] == ["期限内"]
