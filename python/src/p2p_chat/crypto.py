"""共有シークレット（ルームキー、招待シークレット）による暗号化とタグの導出。src/crypto/secretKey.ts と同じ形式。"""
import base64
import hashlib
import hmac
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

IV_LENGTH = 12
TAG_LABEL_PREFIX = "p2p-chat/v1/tag/"


def generate_secret() -> bytes:
    return os.urandom(32)


def encrypt_with_secret(secret: bytes, plaintext: str) -> str:
    iv = os.urandom(IV_LENGTH)
    return base64.b64encode(iv + AESGCM(secret).encrypt(iv, plaintext.encode(), None)).decode()


def decrypt_with_secret(secret: bytes, encrypted: str) -> str:
    combined = base64.b64decode(encrypted)
    return AESGCM(secret).decrypt(combined[:IV_LENGTH], combined[IV_LENGTH:], None).decode()


def derive_tag(secret: bytes, purpose: str) -> str:
    """リレーで検索に使うタグ。purpose は 'room' か 'invite'。"""
    return hmac.digest(secret, (TAG_LABEL_PREFIX + purpose).encode(), hashlib.sha256).hex()
