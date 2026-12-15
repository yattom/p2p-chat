"""Nostr リレーとの通信。ここだけがネットワークを扱う。切れたリレーへの再接続は nostr-sdk が行う。"""
import asyncio
from collections.abc import AsyncIterator, Iterable
from datetime import timedelta

from nostr_sdk import ClientBuilder, Event, Filter, Kind, RelayUrl, ReqTarget, SingleLetterTag

from .protocol import EVENT_KIND, TAG_NAME

CONNECT_TIMEOUT = timedelta(seconds=5)
REQUEST_TIMEOUT = timedelta(seconds=10)
RESUBSCRIBE_INTERVAL = 30.0
BATCH_QUIET_SECONDS = 0.2
SUBSCRIPTION_ID = "room"


class DeliveryError(Exception):
    """どのリレーにも届かなかった。"""


class Relays:
    def __init__(self) -> None:
        self._client = ClientBuilder().build()
        self._notifications = self._client.notifications()
        self._tags: set[str] = set()
        self._subscribe_lock = asyncio.Lock()
        self._resubscriber = asyncio.create_task(self._resubscribe_forever())

    @staticmethod
    async def connect(urls: Iterable[str]) -> Relays:
        relays = Relays()
        try:
            for url in urls:
                await relays._client.add_relay(RelayUrl.parse(url))
            await relays._client.connect(and_wait=CONNECT_TIMEOUT)
        except BaseException:
            await relays.close()
            raise
        return relays

    async def close(self) -> None:
        self._resubscriber.cancel()
        await self._client.shutdown()

    async def publish(self, event: Event) -> None:
        output = await self._client.send_event(event, ok_timeout=REQUEST_TIMEOUT)
        if not output.success:
            raise DeliveryError(f"どのリレーにも届かなかった: {list(output.failed.values())}")

    async def fetch(self, tags: Iterable[str]) -> list[Event]:
        """保存済みのイベントをまとめて受け取る。"""
        return await self._client.fetch_events(_target(tags), timeout=REQUEST_TIMEOUT)

    async def subscribe(self, tags: set[str]) -> None:
        """event_batches() で受け取るタグを決める。前の指定は置き換わる。"""
        async with self._subscribe_lock:
            if tags == self._tags:
                return
            self._tags = tags
            # 同じ ID の購読は上書きできないので、先に解除する
            await self._client.unsubscribe(SUBSCRIPTION_ID)
            await self._client.subscribe(_target(tags), id=SUBSCRIPTION_ID)

    async def _resubscribe_forever(self) -> None:
        # つながっていないリレーは購読の登録を拒否することがあり、その後つながっても登録されない。定期的に補う
        while True:
            await asyncio.sleep(RESUBSCRIBE_INTERVAL)
            async with self._subscribe_lock:
                if not self._tags:
                    continue
                subscribed = await self._client.subscription(SUBSCRIPTION_ID)
                for url in await self._client.relays():
                    if url not in subscribed:
                        await self._client.subscribe(ReqTarget.single(url, [_filter(self._tags)]), id=SUBSCRIPTION_ID)

    async def event_batches(self) -> AsyncIterator[list[Event]]:
        """購読しているイベントを受け取り続ける。購読の開始や再接続の直後は、溜まっていた分が新しい順に続けて届く。
        受け取る側で並べられるように、途切れるまでの分をまとめて返す。"""
        batch: list[Event] = []
        next_notification = asyncio.ensure_future(self._notifications.next())
        try:
            while True:
                done, _ = await asyncio.wait([next_notification], timeout=BATCH_QUIET_SECONDS if batch else None)
                if not done:
                    yield batch
                    batch = []
                    continue
                notification = next_notification.result()
                if notification is None or notification.is_shutdown():
                    return
                if notification.is_new_event():
                    batch.append(notification.event)
                next_notification = asyncio.ensure_future(self._notifications.next())
        finally:
            next_notification.cancel()


def _filter(tags: Iterable[str]) -> Filter:
    return Filter().kind(Kind(EVENT_KIND)).custom_tags(SingleLetterTag.from_byte(ord(TAG_NAME)), list(tags))


def _target(tags: Iterable[str]) -> ReqTarget:
    return ReqTarget.auto([_filter(tags)])
