import pytest
from nostr_sdk import LocalRelayBuilder


@pytest.fixture
async def relay():
    """テストの間だけ手元で動く Nostr リレー。"""
    local_relay = LocalRelayBuilder().build()
    await local_relay.run()
    yield str(await local_relay.url())
    local_relay.shutdown()
