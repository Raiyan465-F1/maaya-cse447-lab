import secrets

# Elliptic curve: y^2 = x^3 - 3x + b (mod p)
p = 0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF
a = -3
b = 0x5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B
# starting point (P in the lab) and how many points it generates
G = (
    0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
    0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5,
)
n = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551


# ECC point addition (also handles doubling)
def point_add(P, Q, a, p):
    if P == None:
        return Q
    if Q == None:
        return P

    if P[0] == Q[0] and (P[1] + Q[1]) % p == 0:
        return None

    if P == Q:
        num = (3 * P[0] ** 2 + a) % p
        den = pow(2 * P[1], -1, p)
        m = (num * den) % p
    else:
        num = (Q[1] - P[1]) % p
        den = pow(Q[0] - P[0], -1, p)
        m = (num * den) % p

    x_r = (m**2 - P[0] - Q[0]) % p
    y_r = (m * (P[0] - x_r) - P[1]) % p
    return (x_r, y_r)


# double-and-add scalar multiplication
def scalar_mult(k, P, a, p):
    R = None
    X = P

    while k > 0:
        if k & 1:
            R = point_add(R, X, a, p)
        X = point_add(X, X, a, p)
        k >>= 1

    return R


def public_from(secret):
    return scalar_mult(secret, G, a, p)


def generate_key():
    secret = 1 + secrets.randbelow(n - 1)
    return public_from(secret), secret  # public key, private key


# The lab stops at the Diffie-Hellman shared point. To encrypt without a symmetric cipher,
# the text is turned into a point M and the shared point is added to it (ElGamal).
BLOCK = 30  # bytes of text in one point


def text_to_point(data):
    # Try x values until one is on the curve. The "1" in front protects leading zeros.
    x = int("1" + data.hex(), 16) * 256
    while True:
        y_s = (x**3 + a * x + b) % p
        y = pow(y_s, (p + 1) // 4, p)  # square root mod p
        if y**2 % p == y_s:
            return (x, y)
        x += 1


def point_to_text(M):
    return bytes.fromhex(hex(M[0] // 256)[3:])


def encrypt(text, public_key):
    data = text.encode("utf-8")
    numbers = []
    for i in range(0, len(data), BLOCK):
        M = text_to_point(data[i : i + BLOCK])
        A_pub, a_secret = generate_key()  # new for every block
        shared = scalar_mult(a_secret, public_key, a, p)
        C = point_add(M, shared, a, p)
        numbers += [*A_pub, *C]
    return " ".join(hex(number)[2:] for number in numbers)


def decrypt(ciphertext, private_key):
    numbers = [int(number, 16) for number in ciphertext.split()]
    data = b""
    for i in range(0, len(numbers), 4):
        A_pub, C = (numbers[i], numbers[i + 1]), (numbers[i + 2], numbers[i + 3])
        shared = scalar_mult(private_key, A_pub, a, p)
        M = point_add(C, (shared[0], -shared[1] % p), a, p)  # M = C - shared
        data += point_to_text(M)
    return data.decode("utf-8")
