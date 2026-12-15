import { expect, test, vi } from 'vitest'

const close = vi.hoisted(() => vi.fn())
vi.mock('nostr-tools/pool', () => ({
  SimplePool: class {
    subscribeMany = () => ({ close })
  },
}))

import { subscribeTags } from '../../src/transport/relays.ts'

test('購読を止める処理を2回呼んでも、閉じるのは1度だけ', () => {
  const stop = subscribeTags(['wss://relay.example.com'], ['tag'], () => {})
  stop()
  stop()
  expect(close).toHaveBeenCalledTimes(1)
})
