"""HMAC with SHA-256 from hashlib, as in Lab 5."""

import hashlib
import hmac
import json


def create_mac(key, *parts):
    message = json.dumps(parts).encode("utf-8")
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def verify_mac(mac, key, *parts):
    return hmac.compare_digest(mac, create_mac(key, *parts))
