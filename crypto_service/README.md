# Maaya crypto service

RSA and ECC written from scratch in the style of the CSE447 labs, plus key management.
Maaya (TypeScript) calls it through `lib/crypto/client.ts`.

| File | Contents |
|---|---|
| `rsa.py` | Lab 6 RSA, with 1024-bit primes and text split into blocks |
| `ecc.py` | Lab 8 `point_add` and `scalar_mult`, plus text encryption (ElGamal) |
| `mac.py` | HMAC-SHA256 from the standard library |
| `keys.py` | Creating, protecting and checking keys |
| `rows.py` | Encrypting and decrypting database rows |
| `main.py` | HTTP interface |

## Setup (once)

From the `Maaya` folder, with Python 3.11 or newer:

```bash
py -m venv crypto_service/.venv
crypto_service/.venv/Scripts/python -m pip install -r crypto_service/requirements.txt
npm run crypto:keys
```

On Windows, run these in PowerShell, not in WSL: a `.venv` made in WSL does not work in
Windows. On macOS or Linux, use `python3` instead of `py`, and `bin` instead of `Scripts`.

`crypto:keys` creates `.env.crypto.local` with the master keys. **Back it up and never
commit it.** Without it, encrypted data cannot be read. Everyone who shares a database
needs the same file.

## Use

```bash
npm run dev:all       # Python service and Maaya together
npm run test:crypto   # all crypto tests
```
