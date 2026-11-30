"""Read a pii-veil cheatsheet backup without the browser extension.

The extension exports an encrypted file (AES-256-GCM, key from your password
via PBKDF2-SHA256). This decrypts it back to the readable Markdown cheatsheet:

    python -m veil cheatsheet pii-veil-cheatsheet-2026-11-30.html
"""
from __future__ import annotations

import base64
import getpass
import hashlib
import json
import re
from pathlib import Path


class WrongPassword(Exception):
    pass


def _extract(file_text: str) -> str:
    t = file_text.strip()
    if not t.startswith("<"):
        return t
    m = re.search(r'<script type="application/json" id="cheatsheet">(.*?)</script>', t, re.S)
    return m.group(1).strip().replace("\\u003c", "<") if m else ""


def decrypt(file_text: str, password: str) -> str:
    try:
        f = json.loads(_extract(file_text))
    except ValueError:
        raise ValueError("This is not a pii-veil cheatsheet file.") from None
    if not isinstance(f, dict) or f.get("format") != "pii-veil-cheatsheet":
        raise ValueError("This is not a pii-veil cheatsheet file.")
    from cryptography.exceptions import InvalidTag
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    key = hashlib.pbkdf2_hmac("sha256", password.encode(), base64.b64decode(f["salt"]), int(f["iterations"]), 32)
    try:
        plain = AESGCM(key).decrypt(base64.b64decode(f["iv"]), base64.b64decode(f["data"]), None)
    except InvalidTag:
        raise WrongPassword("Wrong password (or the file was changed).") from None
    return plain.decode("utf-8")


def main(path: str, out: str | None = None, password: str | None = None) -> int:
    text = Path(path).read_text(encoding="utf-8")
    password = password if password is not None else getpass.getpass("Cheatsheet password: ")
    try:
        md = decrypt(text, password)
    except (WrongPassword, ValueError) as exc:
        print(exc)
        return 1
    p = Path(path)
    target = Path(out) if out else p.with_name(p.name.removesuffix(".enc").removesuffix(".html") + ("" if p.name.endswith(".md.enc") else ".md"))
    target.write_text(md, encoding="utf-8")
    print(f"Decrypted to {target}  (keep it private: it contains your real data)")
    return 0
