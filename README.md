# Maaya: a women's health platform with asymmetric encryption

**Department of Computer Science and Engineering**
**CSE447: Cryptography and Cryptanalysis, Lab Project Report**

| | |
|---|---|
| Semester | _[fill in]_ |
| Project title | Maaya: a women's health platform with asymmetric encryption |
| Submitted to | _[instructor name]_ |
| Group no. | _[fill in]_ |
| Section | _[fill in]_ |
| Submission date | _[fill in]_ |

| Member | Student ID | Contribution |
|---|---|---|
| _[name]_ | _[ID]_ | _[fill in]_ |
| _[name]_ | _[ID]_ | _[fill in]_ |

> **Disclaimer:** AI tools helped in making this project.

## Table of contents

1. [Introduction and system overview](#1-introduction-and-system-overview)
2. [Login and registration](#2-login-and-registration)
3. [User data encryption and decryption](#3-user-data-encryption-and-decryption)
4. [Password hashing and salting](#4-password-hashing-and-salting)
5. [Two-factor authentication](#5-two-factor-authentication)
6. [Key management](#6-key-management)
7. [Post and profile management](#7-post-and-profile-management)
8. [Data storage security](#8-data-storage-security)
9. [Message authentication code](#9-message-authentication-code)
10. [Role-based access control](#10-role-based-access-control)
11. [Secure session management](#11-secure-session-management)
12. [GitHub repository and project structure](#12-github-repository-and-project-structure)
13. [Conclusion](#13-conclusion)

---

## 1. Introduction and system overview

### 1.1 Project overview

Maaya is a women's and reproductive health platform. Users learn from articles, track their cycle and symptoms, ask doctors questions, and talk in a community forum. Many of these topics are private, so people often do not ask about them at all.

Maaya itself is an earlier team project: [original repository](https://github.com/Raiyan465-F1/Maaya), with its team in [`docs/srs.md`](docs/srs.md). The lab project adds a security layer to it. All private data is encrypted before it is saved, with RSA and ECC written from scratch. A person who reads the database sees no names, emails, posts, questions or health data. If they change an encrypted row, Maaya detects it and does not show it.

| Area | What Maaya offers |
|---|---|
| Accounts | Registration, login, two-step login, profiles |
| Cycle tracking | Periods, symptoms, mood, onboarding answers, analytics |
| Community forum | Posts, comments, votes, tags, media, anonymous posting, reports |
| Doctor questions | Questions to doctors, answers, ratings, a doctor directory |
| Education | Articles, STI awareness pages, quizzes |
| Notifications | Replies, doctor answers, moderation updates |
| Admin tools | Moderation, account restrictions, doctor onboarding, key rotation |

**Lab requirements**

| Requirement | Implementation | Section |
|---|---|---|
| Login and registration | Email and password | [2](#2-login-and-registration) |
| User information encrypted | ECC, one key pair per user | [3](#3-user-data-encryption-and-decryption) |
| Passwords hashed and salted | bcrypt | [4](#4-password-hashing-and-salting) |
| Two-step authentication | Authenticator app (TOTP) | [5](#5-two-factor-authentication) |
| Key management | Generation, distribution, storage, rotation | [6](#6-key-management) |
| Encrypted posts and profiles | Create, view and edit | [7](#7-post-and-profile-management) |
| Critical data encrypted | 13 tables | [8](#8-data-storage-security) |
| MAC | HMAC-SHA256 on every encrypted row | [9](#9-message-authentication-code) |
| Asymmetric encryption only | RSA and ECC. The AES login cookie of NextAuth is replaced too | [3](#3-user-data-encryption-and-decryption), [11](#11-secure-session-management) |
| Two asymmetric algorithms | RSA-2048 and ECC on curve P-256 | [3](#3-user-data-encryption-and-decryption) |
| Role-based access control | User, doctor and admin | [10](#10-role-based-access-control) |
| Secure sessions | Signed cookie and server-side sessions | [11](#11-secure-session-management) |

### 1.2 Technology stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS, shadcn/ui |
| Backend | Next.js route handlers, NextAuth |
| Crypto service | Python with FastAPI. RSA and ECC use only integer arithmetic; `sympy` finds the primes |
| Database | PostgreSQL on Neon, with Drizzle ORM |
| Hashing | `bcryptjs` for passwords, `hashlib` and `hmac` for HMAC-SHA256 |

### 1.3 System architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTP requests, signed session cookie| N

  subgraph Server
    N["Next.js<br/>pages and API routes"] --> P["lib/private-data.ts<br/>picks the key and the fields"]
    P --> C["lib/crypto/client.ts"]
    C -->|"127.0.0.1:8447, shared secret"| S["Python crypto service<br/>RSA, ECC, HMAC"]
    M[".env.crypto.local<br/>master keys"] --> S
  end

  N -->|encrypted rows and locked keys| D[(PostgreSQL)]
```

- Only the Python service has the master keys. It accepts connections from the same computer only and never uses the database.
- The database holds only ciphertext, MACs and locked private keys.
- The server decrypts data for the users who may see it. This is encryption in the database, not end-to-end encryption.

---

## 2. Login and registration

### 2.1 Registration flow

1. The user enters a name, an email and a password of at least 8 characters. A doctor also needs an access code.
2. The server makes a keyed hash of the email and checks that no account has it.
3. The password is hashed with bcrypt.
4. The crypto service creates an ECC key pair for the user. The private key is locked with the RSA master key and saved in `crypto_keys`.
5. The name, email and other profile fields are encrypted with the user's public key, and a MAC is added.
6. The row is saved. The plain columns stay empty.

### 2.2 Login flow

```mermaid
sequenceDiagram
  actor U as User
  participant M as Maaya
  participant C as Crypto service
  participant D as Database

  U->>M: Email and password
  M->>C: Keyed hash of the email
  M->>D: Find the user by that hash
  M->>M: Compare the password with bcrypt
  M->>C: Check the MAC and decrypt the user
  opt Two-step login is on
    M-->>U: Ask for a code
    U->>M: 6-digit code or backup code
    M->>M: Check the code
  end
  M->>D: Start a session
  M-->>U: Signed cookie
```

Login is refused if the password is wrong, the row was changed in the database, the code is wrong, or the user is banned.

### 2.3 Implementation details

| Component | Implementation |
|---|---|
| Login module | `lib/auth.ts` (`authorize`), `app/login/page.tsx` |
| Registration module | `app/api/auth/register/route.ts`, `lib/users.ts` (`createUser`), `app/register/` |
| Data encrypted before storage | Name, email, age group, gender, location, liked tags, two-step secret, backup codes. Doctors also have their specialty, bio, qualifications, institution and availability |
| Data decrypted on retrieval | The same fields, after the MAC is checked, in `openRow` (`lib/private-data.ts`) |

An encrypted email looks different every time, so the database cannot search for it. `users.email_index` holds a keyed hash of the email instead. It is always the same for the same email, and nobody can test guessed emails against it without the key.

---

## 3. User data encryption and decryption

### 3.1 Fields encrypted

| Table | Encrypted fields | Algorithm |
|---|---|---|
| `users` | Name, email, age group, gender, location, liked tags, two-step secret, backup codes | ECC |
| `doctor_profiles` | Specialty, bio, qualifications, institution, availability | ECC |
| `cycle_logs` | Start and end dates, phase, lengths, predictions, notes | ECC |
| `symptom_logs` | Date, symptoms, severity, mood, water intake, flow, notes | ECC |
| `user_cycle_onboarding` | All 13 health answers | ECC |
| `forum_posts`, `forum_post_media` | Title, content, tags, media links | RSA |
| `comments` | Content | RSA |
| `doctor_questions`, `doctor_answers` | Question and answer | RSA |
| `doctor_ratings`, `reports` | Rating comment, report reason | RSA |
| `alerts` | Title and message | RSA |

### 3.2 RSA implementation

File: [`crypto_service/rsa.py`](crypto_service/rsa.py), based on Lab 6.

- **Key generation:** two random 1024-bit primes `p` and `q`, `n = p*q`, `phi(n) = (p-1)(q-1)`, `e = 65537`, and `d = e^-1 mod phi(n)`.
- **Encryption:** `c = m^e mod n`. **Decryption:** `m = c^d mod n`.
- **Long text** is cut into blocks of 200 bytes, because a message must be smaller than `n`.
- **Each block starts with a 256-bit random number**, so the same text never gives the same ciphertext.

```python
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
```

### 3.3 ECC implementation

File: [`crypto_service/ecc.py`](crypto_service/ecc.py), based on Lab 8.

- **Curve:** P-256, `y^2 = x^3 - 3x + b mod p`. The lab's curve mod 23 has too few points to hold text.
- **Operations:** `point_add` (addition and doubling) and `scalar_mult` (double-and-add), as in the lab.
- **Key generation:** a random number `s` is the private key, and the point `s*G` is the public key.
- **Encryption (EC-ElGamal):** each block of 30 bytes becomes a point `M`. With a new random `k`, the ciphertext is the two points `k*G` and `M + k*Public`.
- **Decryption:** `M = C - s*(k*G)`.

```python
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
```

The Diffie-Hellman shared point is added to the message directly. No symmetric cipher is needed.

### 3.4 How both algorithms are used

| | ECC | RSA |
|---|---|---|
| Protects | A person's own data: account, doctor profile, health data | Shared content: posts, comments, questions, answers, ratings, reports, notifications |
| Key pairs | One per user | One for all content |
| Reason | Key pairs are small and fast to make, so each user can have one | Fewer, larger blocks suit longer text |
| Private key locked with | The RSA master key | The ECC master key |

One user's leaked ECC key does not open another user's data.

---

## 4. Password hashing and salting

### 4.1 Hashing algorithm

Passwords are hashed with **bcrypt**, cost 12, from the `bcryptjs` library. It repeats its work 2^12 times, so guessing passwords from a stolen database is slow. A fast hash such as SHA-256 alone would not give this protection.

### 4.2 Salt generation and storage

bcrypt makes a new random 128-bit salt for each password and stores it inside the hash:

```text
$2b$12$UY4cn2sXU...
 |  |  \-- 22 characters of salt, then 31 characters of hash
 |  \----- cost
 \-------- version
```

Two users with the same password have different hashes. The MAC of the user row covers the hash, so it cannot be replaced in the database.

### 4.3 Verification at login

```typescript
const valid = await compare(credentials.password, row.passwordHash);
if (!valid) return null;
```

`compare` reads the salt from the stored hash, hashes the typed password with it, and compares the results. The password itself is never stored.

---

## 5. Two-factor authentication

### 5.1 Method

The second step is a **time-based one-time password (TOTP, RFC 6238)** from an app such as Google Authenticator. Each user can turn it on in their profile. It is off for a new account.

1. The user enters their password, and Maaya shows a QR code with a new random 160-bit secret.
2. The user scans it and types the first code. Two-step login is now on, and Maaya shows 8 backup codes once.
3. From then on, the right password alone does not log in. The server also asks for a code.

| Rule | Reason |
|---|---|
| The secret and backup codes are encrypted with the user's ECC key | A person who reads the database cannot make codes |
| A code is valid for its 30 seconds and one step before or after | Phone clocks can be a little wrong |
| Each code works once | A code that someone saw cannot be used again |
| After 5 wrong codes, the user waits 15 minutes | 6 digits could otherwise be guessed |
| The check is in the server's login function | It cannot be skipped by calling the API directly |

![Two-step login on the login page](docs/images/two-step.png)

### 5.2 Code snippet

File: [`lib/two-step.ts`](lib/two-step.ts).

```typescript
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac("sha1", Buffer.from(secret, "hex")).update(counter).digest();
  // The last 4 bits of the hash say which 4 bytes to use. The first bit of those is dropped.
  const start = hash[hash.length - 1] & 15;
  const number = hash.readUInt32BE(start) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}
```

---

## 6. Key management

### 6.1 Key generation, storage and distribution

| Key | Made | Stored |
|---|---|---|
| RSA and ECC master keys | Once, by `npm run crypto:keys` | `.env.crypto.local`, never in the database or in git |
| MAC key, email index key | Once, by the same command | `.env.crypto.local` |
| ECC key pair of a user | At registration | `crypto_keys`. The private key is encrypted with the RSA master key |
| RSA content key pair | When the first content is saved | `crypto_keys`. The private key is encrypted with the ECC master key |

- Each stored key has its own MAC, so a key that was swapped in the database is refused.
- **Distribution:** `GET /api/keys/<user id>` and `GET /api/keys/content` return a public key to a logged-in user, after checking its MAC. Private keys are never sent.
- The crypto service gets the master keys when it starts. The Next.js server never has them.

### 6.2 Key rotation policy

- An admin can rotate the content key or a user's key on the page `/admin/keys`.
- The new version is used for new data immediately. The old one is marked `retired`.
- All existing rows are encrypted again with the new key. This happens inside the crypto service, so the plaintext does not leave it.
- The retired key is kept. If the rotation stops halfway, the other rows still open, and the next rotation moves them.
- A row whose MAC is wrong is not moved, and the page shows how many there were.
- A key should be rotated when it may have leaked, and otherwise regularly. Rotation is started by hand, and the master keys are not rotated.

In a test, rotating the content key moved 112 rows in under 5 seconds, and every post and comment was unchanged.

---

## 7. Post and profile management

### 7.1 Creating and viewing posts

- **Create:** `POST /api/forum` encrypts the title, content and tags with the RSA content key, adds a MAC, and saves the row. Media links are encrypted the same way.
- **View:** `getForumSnapshot` in `lib/forum-server.ts` loads the rows, checks each MAC, and decrypts them. A row with a wrong MAC is left out.
- **Edit:** `PATCH /api/forum/posts/<id>` opens the row, applies the change, and encrypts it again. Only the author or an admin can do this.
- **Tags** are encrypted, so the database cannot count them. The server decrypts and counts them.
- Comments, questions, answers and notifications work the same way.

### 7.2 Updating profiles

`PATCH /api/profile` loads the user's own row, checks the MAC, decrypts it, applies the change, and encrypts all private fields again with the user's ECC key. If two requests change the same profile at the same moment, the second is refused, so no edit is lost.

### 7.3 Screenshots

| | |
|---|---|
| **Login**<br/>![Login page](docs/images/login.png) | **Creating a post**<br/>![Creating a post](docs/images/post-create.png) |
| **Viewing posts**<br/>![Forum posts](docs/images/post-list.png) | **Profile**<br/>![Profile page](docs/images/profile.png) |

---

## 8. Data storage security

### 8.1 Evidence of encrypted storage

These are real rows of a test account, with long values cut.

**`users`**

| Column | Value |
|---|---|
| `name`, `email`, `location` | `null` |
| `password_hash` | `$2b$12$UY4cn2sXU...` |
| `role` | `user` |
| `encrypted_data` | `281e92b5878e83fe7b8e92deb0aae8da228fa7de3c105d1c3cce75adf0bd246 813...` |
| `mac` | `f56d596d0cfc266608d493da1bd6649b...` |
| `key_version` | `1` |

**`forum_posts`**

| Column | Value |
|---|---|
| `title`, `content`, `tags` | `null` |
| `status` | `active` |
| `encrypted_data` | `6f4920090d0484427e799ec86922e65dd913a1e15fd6293e3090637712ac3a61183...` |
| `mac` | `8718e03520a8b34c42613cfd7bc9f9bc...` |
| `key_version` | `2` |

**`crypto_keys`**

| Column | Value |
|---|---|
| `owner` | `user:207f73f2-...` |
| `algorithm`, `version`, `status` | `ecc`, `1`, `active` |
| `public_key` | `f7691ca489e1...:f2...` |
| `encrypted_private_key` | `7591ce70c6144de42f96...` |

Every private row is encrypted, also the ones saved before the project. A row without encryption is refused, so nobody can avoid the MAC by adding a plain row.

**Not encrypted:** ids, roles, account status, dates of creation, votes, star ratings, post status, and public articles and quizzes. The server needs these to search and sort. The MAC covers the important ones, such as the role.

---

## 9. Message authentication code

### 9.1 Algorithm

**HMAC-SHA256** with a 256-bit key, from Python's standard library (`crypto_service/mac.py`).

HMAC was chosen over CBC-MAC because CBC-MAC needs a symmetric block cipher, and this project uses only asymmetric encryption. HMAC needs only a hash function. It is also safe for messages of different lengths, which basic CBC-MAC is not.

The MAC covers:

- the ciphertext
- the owner and version of the key
- the table and the row's own id, so a ciphertext cannot be copied to another row
- important plain columns, such as a user's role, status and password hash, or a post's author

### 9.2 Verification flow

```mermaid
flowchart LR
  A[Load the row] --> B[Compute the HMAC again]
  B --> C{Same as the stored MAC?}
  C -->|Yes| D[Decrypt and show]
  C -->|No| E[Do not decrypt, do not show]
```

```python
def open_row(row, key, context):
    parts = (key.owner, key.purpose, key.version, context, row.ciphertext)
    if not verify_mac(row.mac, MAC_KEY, *parts):
        raise TamperedError("the row was modified")
    return decrypt(row.ciphertext, key)
```

`verify_mac` uses `hmac.compare_digest`, which takes the same time for every wrong value. If a user's role is changed to `admin` in the database, the MAC no longer matches and that account cannot log in.

The MAC does not detect a deleted row, or a row that was put back to an older valid version.

---

## 10. Role-based access control

### 10.1 Roles

| Role | How a person gets it | Purpose |
|---|---|---|
| User | Registration | Tracks health, writes posts, asks doctors |
| Doctor | Registration with an access code, or added by an admin | Answers questions and has a public doctor profile |
| Admin | `npm run db:seed-admin` on the server | Moderates content and accounts, onboards doctors, rotates keys |

The server checks the role in each API route. It loads the role from the database on every request, so a change works immediately.

### 10.2 Permission matrix

| Permission | User | Doctor | Admin |
|---|:---:|:---:|:---:|
| View and edit own profile | Yes | Yes | Yes |
| View own health data | Yes | Yes | Yes |
| View another user's health data | No | No | No |
| Create posts, edit own posts | Yes | Yes | Yes |
| Edit or delete any post | No | No | Yes |
| Answer questions from users | No | Yes | Yes |
| View all user accounts | No | No | Yes |
| Suspend or ban users | No | No | Yes |
| Add doctors | No | No | Yes |
| View and rotate keys | No | No | Yes |

There is no page to change a role, and no audit log. A suspended user can read but not write posts or comments, and a banned user cannot log in.

---

## 11. Secure session management

NextAuth normally encrypts its cookie with AES, which is symmetric. Here the cookie is signed instead and holds no private data.

### 11.1 Token signing and verification

```text
cookie = sessionId . userId . HMAC-SHA256(key, "session:" + sessionId + "." + userId)
```

On every request, the server:

1. checks the signature, so changed ids are refused
2. looks for the session in the `sessions` table: not ended, not older than 7 days, and used in the last day
3. opens the user's row and checks its MAC
4. refuses banned users

| Attack | Protection |
|---|---|
| Changing the user id in the cookie | The signature no longer matches |
| Reading the cookie with JavaScript | The cookie is `HttpOnly` |
| Sending it from another website | The cookie is `SameSite=Lax`, and NextAuth uses a CSRF token for login and logout |
| Listening on the network | The cookie is `Secure` when the site uses HTTPS |
| Using a copied cookie after logout | Logging out ends the session on the server |
| Using an old cookie | Sessions end after 7 days, or 1 day without use |

A copied cookie works until the session ends, because it is not tied to one device.

File: [`lib/session.ts`](lib/session.ts).

---

## 12. GitHub repository and project structure

**Repository:** <https://github.com/Raiyan465-F1/maaya-cse447-lab>

### 12.1 Project structure

```text
Maaya/
|-- crypto_service/          Python crypto service
|   |-- rsa.py               RSA from scratch
|   |-- ecc.py               ECC from scratch
|   |-- mac.py               HMAC-SHA256
|   |-- keys.py              Creating, locking and checking keys
|   |-- rows.py              Encrypting and opening rows
|   |-- main.py              HTTP interface
|   |-- setup_keys.py        Creates the master keys
|   `-- tests/
|-- lib/
|   |-- crypto/client.ts     Calls the crypto service
|   |-- keys/                Key storage and rotation
|   |-- private-data.ts      Encrypts rows before saving, opens them after loading
|   |-- users.ts             Creating and finding accounts
|   |-- two-step.ts          TOTP and backup codes
|   |-- session.ts           Signed cookie and sessions
|   |-- auth.ts              NextAuth settings
|   |-- health-data.ts       Cycle, symptom and onboarding data
|   `-- forum-server.ts      Posts and comments
|-- app/
|   |-- (app)/               Pages for logged-in users
|   |-- api/                 API routes
|   |-- login/, register/    Login and registration pages
|   `-- verified-doctors/    Public doctor directory
|-- components/              UI components
|-- src/schema/              Database tables
|-- migrations/              SQL for the encryption tables and columns
|-- scripts/                 Setup and maintenance
|-- tests/                   Tests of the running app
`-- docs/                    Documentation and images
```

### 12.2 Setup

You need Node.js 20.12 or newer, Python 3.11 or newer, and a PostgreSQL database on [Neon](https://neon.tech).

**1. Install**

```bash
git clone <repository-url> Maaya
cd Maaya
npm install
```

**2. Set up Python**

Windows (PowerShell):

```powershell
py -m venv crypto_service/.venv
crypto_service/.venv/Scripts/python -m pip install -r crypto_service/requirements.txt
```

Linux or macOS:

```bash
python3 -m venv crypto_service/.venv
crypto_service/.venv/bin/python -m pip install -r crypto_service/requirements.txt
```

**3. Create the master keys**

```bash
npm run crypto:keys
```

This creates `.env.crypto.local`. Keep a backup and never commit it, because encrypted data cannot be read without it. Everyone who uses the same database needs the same file.

**4. Create `.env`**

```env
DATABASE_URL=
NEXTAUTH_URL=http://localhost:3000
NEXTAUTH_SECRET=
DOCTOR_REGISTRATION_CODE=
```

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Neon connection string |
| `NEXTAUTH_URL` | Address of the site |
| `NEXTAUTH_SECRET` | A long random text that signs the session cookie |
| `DOCTOR_REGISTRATION_CODE` | One or more codes for doctor registration, separated by commas |
| `NEWS_API_KEY`, `GNEWS_API_KEY` | Optional, for the news feed |

**5. Prepare the database**

- Empty database: `npm run db:push`
- Database that already has Maaya's tables: `npm run db:apply-encryption`, then `npm run db:encrypt-old-rows`

**6. Start**

```bash
npm run dev:all
```

This starts the crypto service and Maaya together. Open [http://localhost:3000](http://localhost:3000).

To create an admin, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` as environment variables and run `npm run db:seed-admin`. It starts the crypto service by itself.

### 12.3 Tests

| Command | What it tests |
|---|---|
| `npm run test:crypto` | RSA, ECC, MAC and keys, also with the answers from the labs |
| `npm run test:private-data` | Saving, opening and changing rows |
| `npm run test:accounts` | Registration, login, two-step login, sessions and rotation |
| `npm run test:features` | Each lab requirement in the running app. Needs `npm run dev:all` in another terminal |

All except `test:crypto` use the database in `.env` and remove what they create.

### 12.4 Other commands

| Command | Purpose |
|---|---|
| `npm run dev` | Maaya without the crypto service |
| `npm run build`, `npm run start` | Production build and server |
| `npm run typecheck` | Check the types |
| `npm run db:generate` | Create a Drizzle migration |

Requirements of the original platform: [Software Requirements Specification](https://docs.google.com/document/d/1nK6V33R4gKhP-OBHIWly9k2qFYXSdm7zOr07OiGIqX8/edit?usp=sharing)

---

## 13. Conclusion

Maaya now stores all private data encrypted with two asymmetric algorithms written from scratch. ECC protects accounts and health data, and RSA protects posts and other content. Each algorithm also protects the private keys of the other one. HMAC-SHA256 detects changed data, and two-step login, server-side sessions and roles control who can use an account.

**Limits**

- The server can decrypt data. An attacker who controls the running server can too.
- RSA and ECC here follow the lab code and are for learning. They have not been checked against timing attacks, and a real product should use a tested library.
- Asymmetric encryption is slower than symmetric. The first load of 100 posts and 300 comments takes about 9 seconds, and later loads use a cache.
- Two-step login is a choice of each user.

**Future work:** load the forum in pages, limit wrong password attempts, and rotate the master keys.
