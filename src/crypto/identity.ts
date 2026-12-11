// 各メンバーの鍵ペアと、相手の公開鍵宛ての暗号化（NIP-44）。
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'

export type Identity = {
  secretKey: Uint8Array
  publicKey: string
}

export function createIdentity(): Identity {
  const secretKey = generateSecretKey()
  return { secretKey, publicKey: getPublicKey(secretKey) }
}

export function identityFromSecretKey(secretKey: Uint8Array): Identity {
  return { secretKey, publicKey: getPublicKey(secretKey) }
}

export function encryptForRecipient(sender: Identity, recipientPublicKey: string, plaintext: string): string {
  return nip44.encrypt(plaintext, nip44.getConversationKey(sender.secretKey, recipientPublicKey))
}

export function decryptFromSender(recipient: Identity, senderPublicKey: string, encrypted: string): string {
  return nip44.decrypt(encrypted, nip44.getConversationKey(recipient.secretKey, senderPublicKey))
}
