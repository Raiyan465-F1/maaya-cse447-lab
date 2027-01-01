"""Creates .env.crypto.local with new master keys. Run once: npm run crypto:keys"""

import secrets
from pathlib import Path

from . import ecc, rsa

ENV_FILE = Path(__file__).parent.parent / ".env.crypto.local"


def new_environment():
    return {
        "RSA_MASTER_KEY": f"{rsa.gen_prime():x}:{rsa.gen_prime():x}",
        "ECC_MASTER_KEY": f"{ecc.generate_key()[1]:x}",
        "MAC_KEY": secrets.token_hex(32),
        "INDEX_KEY": secrets.token_hex(32),
        "CRYPTO_SERVICE_SECRET": secrets.token_hex(32),
    }


if __name__ == "__main__":
    # "x" fails if the file already exists
    with open(ENV_FILE, "x") as file:
        for name, value in new_environment().items():
            file.write(f"{name}={value}\n")
