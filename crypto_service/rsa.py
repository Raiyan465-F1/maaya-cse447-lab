"""RSA key generation, encryption and decryption."""

import secrets

import sympy

e = 65537


# 1024-bit prime
def gen_prime():
    return sympy.randprime(2**1023, 2**1024)


def make_key(p, q):
    n = p * q
    phi_n = (p - 1) * (q - 1)
    # d*e = 1 (mod phi(n))
    d = pow(e, -1, phi_n)
    return (n, e), (n, d)  # public key, private key


def generate_key():
    return make_key(gen_prime(), gen_prime())


# Each block is a random prefix followed by text
BLOCK = 200  # bytes of text per block
RANDOM = 64  # hex digits of the prefix


def encrypt(text, public_key):
    n, e = public_key
    data = text.encode("utf-8")
    blocks = []
    for i in range(0, len(data), BLOCK):
        r = 2**255 + secrets.randbits(255)
        m = int(hex(r)[2:] + data[i : i + BLOCK].hex(), 16)
        c = pow(m, e, n)
        blocks.append(hex(c)[2:])
    return " ".join(blocks)


def decrypt(ciphertext, private_key):
    n, d = private_key
    data = b""
    for block in ciphertext.split():
        c = int(block, 16)
        m = pow(c, d, n)
        data += bytes.fromhex(hex(m)[2:][RANDOM:])
    return data.decode("utf-8")
