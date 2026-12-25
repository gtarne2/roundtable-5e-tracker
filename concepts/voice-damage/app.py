"""Voice damage test: a page with a small fight that listens and offers the hits it heard."""
import hashlib
import json
import os
import sys
import tarfile
import threading
import time
import urllib.request
import wave
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # the bundled Python does not add it by itself
import numpy as np  # noqa: E402
import listener  # noqa: E402

ROOT = os.environ.get("VOICE_TEST_ROOT") or os.path.dirname(HERE)
MODELS = os.path.join(ROOT, "speech-model")
SAVED = os.path.join(ROOT, "saved-tests")
PORT = int(os.environ.get("VOICE_TEST_PORT", "8765"))
URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{listener.MODEL}.tar.bz2"
SHA256 = "32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775"
PAGES = {"/": ("index.html", "text/html"), "/page.js": ("page.js", "text/javascript"),
         "/table-talk.js": ("table-talk.js", "text/javascript"), "/microphone.js": ("microphone.js", "text/javascript")}


class App:
    def __init__(self):
        self.ears = None
        self.names = []
        self.setup = {"step": "checking", "done": 0, "total": 0}
        threading.Thread(target=self.prepare, daemon=True).start()

    def prepare(self):
        try:
            if not os.path.exists(os.path.join(MODELS, listener.MODEL, "ready")):
                self.fetch()
            self.setup = {"step": "ready", "done": 0, "total": 0}
            self.ears = listener.Listener(MODELS, MODELS)
            self.ears.set_names(self.names)
        except Exception as error:
            self.setup = {"step": "failed", "error": str(error), "done": 0, "total": 0}

    def fetch(self):
        os.makedirs(MODELS, exist_ok=True)
        archive = os.path.join(MODELS, "download.tar.bz2")
        digest = hashlib.sha256()
        with urllib.request.urlopen(URL, timeout=60) as source, open(archive, "wb") as target:
            total = int(source.headers.get("Content-Length") or 0)
            done = 0
            while chunk := source.read(1 << 20):
                target.write(chunk)
                digest.update(chunk)
                done += len(chunk)
                self.setup = {"step": "downloading", "done": done, "total": total}
        if digest.hexdigest() != SHA256:
            os.remove(archive)
            raise RuntimeError("The download was damaged. Close this and start it again.")
        self.setup = {"step": "unpacking", "done": 0, "total": 0}
        with tarfile.open(archive, "r:bz2") as tar:
            tar.extractall(MODELS, filter="data")
        os.remove(archive)
        open(os.path.join(MODELS, listener.MODEL, "ready"), "w").close()

    def save(self, notes):
        notes["words"] = self.ears.view(0)["words"]
        os.makedirs(SAVED, exist_ok=True)
        name = os.path.join(SAVED, time.strftime("test-%Y-%m-%d-%H%M%S"))
        with wave.open(name + ".wav", "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(listener.RATE)
            out.writeframes((np.clip(self.ears.recording(), -1, 1) * 32767).astype("<i2").tobytes())
        with open(name + ".json", "w", encoding="utf-8") as out:
            json.dump(notes, out, indent=1)
        return name + ".wav"


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    app = None

    def log_message(self, *_):
        pass

    def allowed(self):
        # Only this page on this computer may use the listener.
        home = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in home and (origin is None or origin.split("//")[-1] in home)

    def answer(self, body, kind="application/json", code=200):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        page = PAGES.get(self.path.split("?")[0])
        if not page or not self.allowed():
            return self.answer({"error": "not found"}, code=404)
        with open(os.path.join(HERE, page[0]), "rb") as f:
            self.answer(f.read(), page[1])

    def do_POST(self):
        size = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(min(size, 4 << 20))
        if not self.allowed() or size > 4 << 20:
            return self.answer({"error": "refused"}, code=403)
        app, path = self.app, self.path.split("?")[0]
        if path == "/fight":
            app.names = json.loads(body)["names"]
            if app.ears:
                app.ears.set_names(app.names)
            return self.answer({})
        if path == "/state":
            return self.answer({"setup": app.setup})
        if not app.ears:
            return self.answer({"error": "not ready"}, code=503)
        if path == "/restart":
            app.ears.restart()
            return self.answer({})
        if path == "/audio":
            app.ears.hear(np.frombuffer(body, dtype="<i2").astype(np.float32) / 32768)
            since = float(self.path.partition("since=")[2] or 0)
            return self.answer(app.ears.view(since))
        if path == "/save":
            return self.answer({"saved": app.save(json.loads(body))})
        return self.answer({"error": "not found"}, code=404)


if __name__ == "__main__":
    address = f"http://127.0.0.1:{PORT}/"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError:
        print("It is already running. Opening its page.")
        webbrowser.open(address)
        sys.exit()
    Handler.app = App()
    print(f"\n  Voice damage test is running at {address}\n  Leave this window open while you test. Close it to stop.\n")
    if "--no-browser" not in sys.argv:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
