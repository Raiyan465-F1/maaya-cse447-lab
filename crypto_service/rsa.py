"""RSA, following Lab 6."""

import secrets

import sympy

e = 65537


# generate large primes p and q (the lab used 128 bits, this uses 1024)
def gen_prime():
    return sympy.randprime(2**1023, 2**1024)


def make_key(p, q):
    # Calculate n = pq
    n = p * q
    # Calculate phi(n) = (p-1)(q-1)
    phi_n = (p - 1) * (q - 1)
    # private key [d*e = 1 (mod phi(n))]
    d = pow(e, -1, phi_n)
    return (n, e), (n, d)  # public key, private key


def generate_key():
    return make_key(gen_prime(), gen_prime())


# One RSA operation only fits a number smaller than n, so long text is cut into blocks.
# Each block starts with a random number, so the same text never looks the same twice.
BLOCK = 200  # bytes of text in one block
RANDOM = 64  # hex digits of the random number


def encrypt(text, public_key):
    n, e = public_key
    data = text.encode("utf-8")
    blocks = []
    for i in range(0, len(data), BLOCK):
        r = 2**255 + secrets.randbits(255)  # always 64 hex digits
        m = int(hex(r)[2:] + data[i : i + BLOCK].hex(), 16)
        c = pow(m, e, n)  # c = m^e (mod n)
        blocks.append(hex(c)[2:])
    return " ".join(blocks)


def decrypt(ciphertext, private_key):
    n, d = private_key
    data = b""
    for block in ciphertext.split():
        c = int(block, 16)
        m = pow(c, d, n)  # m = c^d (mod n)
        data += bytes.fromhex(hex(m)[2:][RANDOM:])
    return data.decode("utf-8")
