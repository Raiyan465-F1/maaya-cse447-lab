"""Run with:  npm run test:crypto"""

import os
import unittest

from crypto_service import ecc, rsa
from crypto_service.setup_keys import new_environment

os.environ.update(new_environment())  # throwaway keys, set before keys.py reads them

from crypto_service import keys, rows  # noqa: E402

SAMPLES = ["", "someone@example.com", "x" * 30, "x" * 31, "x" * 200, "x" * 201, "\0a\0", "আমার প্রশ্ন 🌸 " * 20]


class LabTest(unittest.TestCase):
    def test_lab_6(self):
        m = int("Secret".encode("utf-8").hex(), 16)
        self.assertEqual(m, 91694925243764)
        (n, e), (n, d) = rsa.generate_key()
        c = pow(m, e, n)
        self.assertEqual(pow(c, d, n), m)

    def test_lab_8(self):
        p, a, P = 23, -2, (4, 9)
        self.assertEqual(ecc.scalar_mult(2, P, a, p), (15, 14))
        self.assertEqual(ecc.scalar_mult(3, P, a, p), (12, 2))
        A_pub, B_pub = ecc.scalar_mult(3, P, a, p), ecc.scalar_mult(6, P, a, p)
        self.assertEqual(ecc.scalar_mult(3, B_pub, a, p), (15, 14))
        self.assertEqual(ecc.scalar_mult(6, A_pub, a, p), (15, 14))

    def test_curve_numbers(self):
        self.assertEqual((ecc.G[1] ** 2 - ecc.G[0] ** 3 + 3 * ecc.G[0] - ecc.b) % ecc.p, 0)
        self.assertIsNone(ecc.public_from(ecc.n))


class TextTest(unittest.TestCase):
    def test_encrypt_and_decrypt(self):
        for module in (rsa, ecc):
            public, private = module.generate_key()
            for text in SAMPLES:
                with self.subTest(module=module.__name__, text=text[:20]):
                    self.assertEqual(module.decrypt(module.encrypt(text, public), private), text)
            self.assertNotEqual(module.encrypt("same", public), module.encrypt("same", public))


class RowsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.user = keys.create_key("alice", "user")
        cls.content = keys.create_key("system", "content")
        cls.context = ["users", "1", "role=user"]

    def test_user_data_uses_ecc_and_content_uses_rsa(self):
        for key, algorithm in ((self.user, "ecc"), (self.content, "rsa")):
            self.assertEqual(key.algorithm, algorithm)
            sealed = rows.seal("private text", key, self.context)
            self.assertEqual(rows.open_row(sealed, key, self.context), "private text")

    def test_mac_detects_changes(self):
        row = rows.seal("private text", self.user, self.context)
        other = rows.seal("other text", self.user, self.context)
        rows.open_row(row, self.user, self.context)
        changed = row.model_copy(update={"ciphertext": other.ciphertext})
        for bad_row, context in (
            (changed, self.context),
            (row, ["users", "1", "role=admin"]),
            (row, ["users", "2", "role=user"]),
        ):
            with self.assertRaises(keys.TamperedError):
                rows.open_row(bad_row, self.user, context)

    def test_mac_detects_a_swapped_key(self):
        attacker = keys.create_key("attacker", "user")
        forged = self.user.model_copy(update={"public_key": attacker.public_key})
        with self.assertRaises(keys.TamperedError):
            rows.seal("private text", forged, self.context)

    def test_rotation(self):
        new_key = keys.create_key("alice", "user", version=2)
        old = rows.seal("private text", self.user, self.context)
        new = rows.seal(rows.open_row(old, self.user, self.context), new_key, self.context)
        self.assertEqual(rows.open_row(new, new_key, self.context), "private text")

    def test_blind_index(self):
        self.assertEqual(rows.blind_index("email", "a@b.c"), rows.blind_index("email", "a@b.c"))
        self.assertNotEqual(rows.blind_index("email", "a@b.c"), rows.blind_index("email", "x@b.c"))


if __name__ == "__main__":
    unittest.main()
