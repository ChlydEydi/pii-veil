import base64
import hashlib
import json
import os
import unittest

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    HAS_CRYPTO = True
except ImportError:
    HAS_CRYPTO = False


def encrypt_like_extension(plain: str, password: str, iterations: int = 1000) -> str:
    salt, iv = os.urandom(16), os.urandom(12)
    key = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations, 32)
    data = AESGCM(key).encrypt(iv, plain.encode(), None)
    b = lambda x: base64.b64encode(x).decode()
    return json.dumps({"format": "pii-veil-cheatsheet", "version": 1, "cipher": "AES-256-GCM",
                       "kdf": "PBKDF2-SHA256", "iterations": iterations, "salt": b(salt), "iv": b(iv), "data": b(data)})


@unittest.skipUnless(HAS_CRYPTO, "optional: pip install cryptography")
class CheatsheetTests(unittest.TestCase):
    def test_decrypts_extension_format(self):
        from veil.cheatsheet import decrypt
        md = "# pii-veil cheatsheet\n\n| Real | Shown to Claude |\n| --- | --- |\n| John | Vaughn |\n"
        self.assertEqual(decrypt(encrypt_like_extension(md, "correct horse"), "correct horse"), md)

    def test_wrong_password_and_wrong_file(self):
        from veil.cheatsheet import WrongPassword, decrypt
        with self.assertRaises(WrongPassword):
            decrypt(encrypt_like_extension("secret", "correct horse"), "nope")
        with self.assertRaises(ValueError):
            decrypt("hello", "x")


if __name__ == "__main__":
    unittest.main()
