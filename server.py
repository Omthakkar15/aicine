"""Local studio server.

The login password is never written here. On first start it is read once from
the AICINE_BOOT environment variable, turned into a one-way scrypt hash, and
discarded. Leads are JSON sealed with AES-256-GCM. The key for that seal is
protected with Windows DPAPI, so the lead file is not readable in the browser.
"""

import hashlib
import hmac
import json
import os
import secrets
import threading
from datetime import datetime, timedelta, timezone
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse

import ctypes
from ctypes import wintypes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
AUTH_PATH = DATA / "auth.json"
KEY_PATH = DATA / "key.bin"
LEADS_PATH = DATA / "leads.json.enc"
STUDIO_ID = "omthakkar15"
LEAD_TYPES = [
    "Brand film",
    "Product film",
    "Social series",
    "Explainer",
    "Character film",
    "Wedding film",
    "Trailer",
    "Not sure yet",
]
STATUSES = ["New lead", "Contacted", "Qualified", "Negotiation", "Won", "Lost"]
MAX_BODY = 16_384
SESSION_HOURS = 12
LOCK = threading.Lock()
SESSIONS = {}
FAILS = {}

crypt32 = ctypes.windll.crypt32
kernel32 = ctypes.windll.kernel32


class DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


crypt32.CryptProtectData.argtypes = [
    ctypes.POINTER(DATA_BLOB), wintypes.LPCWSTR, ctypes.c_void_p,
    ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(DATA_BLOB),
]
crypt32.CryptProtectData.restype = wintypes.BOOL
crypt32.CryptUnprotectData.argtypes = [
    ctypes.POINTER(DATA_BLOB), ctypes.POINTER(wintypes.LPWSTR), ctypes.c_void_p,
    ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(DATA_BLOB),
]
crypt32.CryptUnprotectData.restype = wintypes.BOOL
kernel32.LocalFree.argtypes = [ctypes.c_void_p]
kernel32.LocalFree.restype = ctypes.c_void_p


def _blob(data):
    buffer = ctypes.create_string_buffer(data, len(data))
    blob = DATA_BLOB(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_char)))
    return blob, buffer


def protect(data):
    incoming, keep = _blob(data)
    outgoing = DATA_BLOB()
    if not crypt32.CryptProtectData(ctypes.byref(incoming), None, None, None, None, 0, ctypes.byref(outgoing)):
        raise OSError("Could not protect the lead key")
    try:
        return ctypes.string_at(outgoing.pbData, outgoing.cbData)
    finally:
        kernel32.LocalFree(outgoing.pbData)
        del keep


def unprotect(data):
    incoming, keep = _blob(data)
    outgoing = DATA_BLOB()
    if not crypt32.CryptUnprotectData(ctypes.byref(incoming), None, None, None, None, 0, ctypes.byref(outgoing)):
        raise OSError("Could not open the lead key")
    try:
        return ctypes.string_at(outgoing.pbData, outgoing.cbData)
    finally:
        kernel32.LocalFree(outgoing.pbData)
        del keep


def b64(raw):
    import base64
    return base64.b64encode(raw).decode("ascii")


def unb64(text):
    import base64
    return base64.b64decode(text.encode("ascii"))


def scrypt_hash(password, salt):
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**15, r=8, p=1, dklen=32, maxmem=128 * 1024 * 1024)


def ensure_secrets():
    DATA.mkdir(exist_ok=True)
    if AUTH_PATH.exists() and KEY_PATH.exists() and LEADS_PATH.exists():
        return
    password = os.environ.get("AICINE_BOOT", "")
    if not password:
        raise SystemExit("Login is not set up. The password is not stored in the program.")
    salt = secrets.token_bytes(16)
    verifier = scrypt_hash(password, salt)
    AUTH_PATH.write_text(json.dumps({
        "id": STUDIO_ID,
        "salt": b64(salt),
        "hash": b64(verifier),
    }), encoding="utf-8")
    key = secrets.token_bytes(32)
    KEY_PATH.write_bytes(protect(key))
    seal({"leads": []}, key)
    del password


def load_key():
    return unprotect(KEY_PATH.read_bytes())


def seal(payload, key):
    nonce = secrets.token_bytes(12)
    token = AESGCM(key).encrypt(nonce, json.dumps(payload, ensure_ascii=False).encode("utf-8"), b"aicine-leads-v1")
    LEADS_PATH.write_bytes(nonce + token)


def open_store(key):
    blob = LEADS_PATH.read_bytes()
    raw = AESGCM(key).decrypt(blob[:12], blob[12:], b"aicine-leads-v1")
    data = json.loads(raw.decode("utf-8"))
    data.setdefault("leads", [])
    return data


def client_ip(handler):
    return handler.client_address[0]


def locked_out(ip):
    record = FAILS.get(ip)
    if not record:
        return False
    if record["until"] and datetime.now(timezone.utc) < record["until"]:
        return True
    if record["until"] and datetime.now(timezone.utc) >= record["until"]:
        FAILS.pop(ip, None)
    return False


def note_failure(ip):
    record = FAILS.setdefault(ip, {"count": 0, "until": None})
    record["count"] += 1
    if record["count"] >= 8:
        record["until"] = datetime.now(timezone.utc) + timedelta(minutes=2)
        record["count"] = 0


def clear_failures(ip):
    FAILS.pop(ip, None)


def clean_text(value, limit):
    text = " ".join(str(value or "").split())
    return text[:limit]


def new_lead(fields, source):
    lead_type = clean_text(fields.get("leadType"), 40)
    if lead_type not in LEAD_TYPES:
        return None, "Choose a lead type."
    name = clean_text(fields.get("name"), 80)
    email = clean_text(fields.get("email"), 120)
    message = str(fields.get("message") or "").strip()[:2000]
    runtime = clean_text(fields.get("runtime"), 40)
    if not name or not email or "@" not in email or not message:
        return None, "Name, email, lead type, and a brief are required."
    status = clean_text(fields.get("status"), 24)
    if status not in STATUSES:
        status = "New lead"
    if source != "Studio":
        status = "New"
        source = "Website"
    return {
        "id": secrets.token_hex(8),
        "name": name,
        "email": email,
        "leadType": lead_type,
        "runtime": runtime,
        "message": message,
        "status": status,
        "source": source,
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }, None


class StudioHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):
        return

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def blocked(self):
        path = urlparse(self.path).path
        parts = [part.lower() for part in path.split("/") if part]
        if not parts:
            return False
        if parts[0] in {"data", "server.py"}:
            return True
        name = parts[-1]
        return name in {"server.py", "auth.json", "key.bin", "leads.json.enc"}

    def send_json(self, code, payload, extra_headers=None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        for header in extra_headers or []:
            self.send_header(header[0], header[1])
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > MAX_BODY:
            return None
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None
        return data if isinstance(data, dict) else None

    def cookie_token(self):
        header = self.headers.get("Cookie", "")
        for part in header.split(";"):
            name, _, value = part.strip().partition("=")
            if name == "aicine_session" and value:
                return value
        return ""

    def session_ok(self):
        token = self.cookie_token()
        record = SESSIONS.get(token)
        if not record:
            return False
        if datetime.now(timezone.utc) >= record["until"]:
            SESSIONS.pop(token, None)
            return False
        return True

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/session":
            self.send_json(200, {"ok": self.session_ok()})
            return
        if path == "/api/leads":
            if not self.session_ok():
                self.send_json(401, {"error": "Sign in first."})
                return
            with LOCK:
                store = open_store(load_key())
            self.send_json(200, {
                "leads": store["leads"],
                "leadTypes": LEAD_TYPES,
                "statuses": STATUSES,
            })
            return
        if self.blocked():
            self.send_error(404)
            return
        super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/login":
            self.login()
            return
        if path == "/api/logout":
            self.logout()
            return
        if path == "/api/leads":
            self.save_lead(public=True)
            return
        if path == "/api/leads/studio":
            self.save_lead(public=False)
            return
        if path == "/api/leads/status":
            self.change_status()
            return
        if path == "/api/leads/delete":
            self.delete_lead()
            return
        self.send_error(404)

    def login(self):
        ip = client_ip(self)
        if locked_out(ip):
            self.send_json(429, {"error": "Too many tries. Wait a minute and try again."})
            return
        data = self.read_json()
        if not data:
            self.send_json(400, {"error": "Sign in from the form."})
            return
        auth = json.loads(AUTH_PATH.read_text(encoding="utf-8"))
        user_ok = hmac.compare_digest(clean_text(data.get("id"), 40), auth["id"])
        trial = scrypt_hash(str(data.get("password") or "")[:128], unb64(auth["salt"]))
        pass_ok = hmac.compare_digest(trial, unb64(auth["hash"]))
        if not (user_ok and pass_ok):
            note_failure(ip)
            self.send_json(401, {"error": "That login does not match."})
            return
        clear_failures(ip)
        token = secrets.token_urlsafe(32)
        SESSIONS[token] = {"until": datetime.now(timezone.utc) + timedelta(hours=SESSION_HOURS)}
        cookie = "aicine_session=%s; HttpOnly; SameSite=Strict; Path=/; Max-Age=%d" % (token, SESSION_HOURS * 3600)
        self.send_json(200, {"ok": True}, [("Set-Cookie", cookie)])

    def logout(self):
        SESSIONS.pop(self.cookie_token(), None)
        cookie = "aicine_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"
        self.send_json(200, {"ok": True}, [("Set-Cookie", cookie)])

    def save_lead(self, public):
        if not public and not self.session_ok():
            self.send_json(401, {"error": "Sign in first."})
            return
        data = self.read_json()
        if not data:
            self.send_json(400, {"error": "The brief could not be read."})
            return
        lead, error = new_lead(data, "Website" if public else "Studio")
        if error:
            self.send_json(400, {"error": error})
            return
        with LOCK:
            key = load_key()
            store = open_store(key)
            store["leads"].insert(0, lead)
            seal(store, key)
        self.send_json(201, {"ok": True})

    def change_status(self):
        if not self.session_ok():
            self.send_json(401, {"error": "Sign in first."})
            return
        data = self.read_json() or {}
        status = clean_text(data.get("status"), 24)
        lead_id = clean_text(data.get("id"), 32)
        if status not in STATUSES or not lead_id:
            self.send_json(400, {"error": "Choose a status."})
            return
        with LOCK:
            key = load_key()
            store = open_store(key)
            found = False
            for lead in store["leads"]:
                if lead["id"] == lead_id:
                    lead["status"] = status
                    found = True
                    break
            if found:
                seal(store, key)
        if not found:
            self.send_json(404, {"error": "That lead is gone."})
            return
        self.send_json(200, {"ok": True})

    def delete_lead(self):
        if not self.session_ok():
            self.send_json(401, {"error": "Sign in first."})
            return
        data = self.read_json() or {}
        lead_id = clean_text(data.get("id"), 32)
        with LOCK:
            key = load_key()
            store = open_store(key)
            before = len(store["leads"])
            store["leads"] = [lead for lead in store["leads"] if lead["id"] != lead_id]
            if len(store["leads"]) != before:
                seal(store, key)
        self.send_json(200, {"ok": True})

    def list_directory(self, path):
        self.send_error(404)
        return None


def main():
    ensure_secrets()
    server = ThreadingHTTPServer(("127.0.0.1", 8765), StudioHandler)
    print("AICine is running at http://127.0.0.1:8765/")
    server.serve_forever()


if __name__ == "__main__":
    main()
