"""Encrypting and decrypting database rows, with a MAC on each one."""

from functools import lru_cache

from pydantic import BaseModel

from . import ecc, rsa
from .keys import INDEX_KEY, MAC_KEY, TamperedError, private_key, public_key
from .mac import create_mac, verify_mac

ALGORITHMS = {"ecc": ecc, "rsa": rsa}


class SealedRow(BaseModel):
    ciphertext: str
    mac: str


# context says where the row belongs, such as ["users", "12", "role=user"], so changing the
# role or copying the ciphertext to another row breaks the MAC.
def seal(data, key, context):
    ciphertext = ALGORITHMS[key.algorithm].encrypt(data, public_key(key))
    mac = create_mac(MAC_KEY, key.owner, key.purpose, key.version, context, ciphertext)
    return SealedRow(ciphertext=ciphertext, mac=mac)


def open_row(row, key, context):
    parts = (key.owner, key.purpose, key.version, context, row.ciphertext)
    if not verify_mac(row.mac, MAC_KEY, *parts):
        raise TamperedError("the row was modified")
    return decrypt(row.ciphertext, key)


# Remembers recent results, because the forum reads the same posts again and again.
@lru_cache(maxsize=20_000)
def decrypt(ciphertext, key):
    return ALGORITHMS[key.algorithm].decrypt(ciphertext, private_key(key))


# Encrypting an email gives a different result every time, so login cannot search for it.
# This keyed hash is always the same, so it can.
def blind_index(purpose, value):
    return create_mac(INDEX_KEY, purpose, value)
