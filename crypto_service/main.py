"""HTTP interface used by Maaya (lib/crypto/client.ts)."""

import hmac
import os

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel

from .keys import KeyRecord, TamperedError, check_key, create_key
from .rows import SealedRow, blind_index, open_row, seal

SECRET = os.environ["CRYPTO_SERVICE_SECRET"]


# Only Maaya knows the secret. Without this, anyone who can reach the service could decrypt.
def check_secret(authorization: str = Header("")):
    if not hmac.compare_digest(authorization.encode(), f"Bearer {SECRET}".encode()):
        raise HTTPException(401)


app = FastAPI(dependencies=[Depends(check_secret)], docs_url=None, redoc_url=None, openapi_url=None)


class NewKey(BaseModel):
    owner: str
    purpose: str
    version: int


class SealItem(BaseModel):
    data: str
    key: KeyRecord
    context: list[str]


class OpenItem(SealedRow):
    key: KeyRecord
    context: list[str]


class ResealItem(OpenItem):
    new_key: KeyRecord


class IndexItem(BaseModel):
    purpose: str
    value: str


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/keys")
def new_key(body: NewKey):
    return create_key(body.owner, body.purpose, body.version)


# Distribution: only the public key goes out.
@app.post("/public-key")
def get_public_key(key: KeyRecord):
    check_key(key)
    return {"algorithm": key.algorithm, "version": key.version, "public_key": key.public_key}


@app.post("/seal")
def seal_rows(items: list[SealItem]):
    return [seal(item.data, item.key, item.context) for item in items]


# A row that was tampered with comes back as null.
@app.post("/open")
def open_rows(items: list[OpenItem]):
    results = []
    for item in items:
        try:
            results.append(open_row(item, item.key, item.context))
        except TamperedError:
            results.append(None)
    return results


# Rotation: decrypt with the old key, encrypt with the new one.
@app.post("/reseal")
def reseal_rows(items: list[ResealItem]):
    results = []
    for item in items:
        try:
            data = open_row(item, item.key, item.context)
        except TamperedError:
            results.append(None)
        else:
            results.append(seal(data, item.new_key, item.context))
    return results


@app.post("/index")
def index(items: list[IndexItem]):
    return [blind_index(item.purpose, item.value) for item in items]
