"""Key management: generation, distribution, storage and rotation.

    user data -> ECC, one key pair per user
    content   -> RSA, one shared key pair

Private keys are stored encrypted: ECC keys with the RSA master key, and RSA keys with the
ECC master key. The master keys come from .env.crypto.local, never from the database.
"""

import os
from functools import lru_cache

from pydantic import BaseModel

from . import ecc, rsa
from .mac import create_mac, verify_mac


def to_text(*numbers):
    return ":".join(hex(number)[2:] for number in numbers)


def to_numbers(text):
    return tuple(int(number, 16) for number in text.split(":"))


RSA_PUBLIC, RSA_PRIVATE = rsa.make_key(*to_numbers(os.environ["RSA_MASTER_KEY"]))
ECC_PRIVATE = int(os.environ["ECC_MASTER_KEY"], 16)
ECC_PUBLIC = ecc.public_from(ECC_PRIVATE)
MAC_KEY = bytes.fromhex(os.environ["MAC_KEY"])
INDEX_KEY = bytes.fromhex(os.environ["INDEX_KEY"])


class TamperedError(Exception):
    pass


class KeyRecord(BaseModel, frozen=True):
    """One row of the key table. private_key is encrypted."""

    owner: str
    purpose: str
    algorithm: str
    version: int
    public_key: str
    private_key: str
    mac: str


# Generation. For rotation, call it again with the next version.
def create_key(owner, purpose, version=1):
    if purpose == "user":
        algorithm = "ecc"
        public, private = ecc.generate_key()
        encrypted = rsa.encrypt(to_text(private), RSA_PUBLIC)
    else:
        algorithm = "rsa"
        public, private = rsa.generate_key()
        encrypted = ecc.encrypt(to_text(*private), ECC_PUBLIC)

    fields = (owner, purpose, algorithm, version, to_text(*public), encrypted)
    mac = create_mac(MAC_KEY, *fields)
    return KeyRecord(**dict(zip(KeyRecord.model_fields, (*fields, mac))))


def check_key(key):
    *fields, mac = key.model_dump().values()
    if not verify_mac(mac, MAC_KEY, *fields):
        raise TamperedError("the key was modified")


# Distribution. Public keys can be given to anyone.
def public_key(key):
    check_key(key)
    return to_numbers(key.public_key)


@lru_cache(maxsize=2000)
def private_key(key):
    check_key(key)
    if key.algorithm == "ecc":
        return int(rsa.decrypt(key.private_key, RSA_PRIVATE), 16)
    return to_numbers(ecc.decrypt(key.private_key, ECC_PRIVATE))
