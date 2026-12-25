"""Turns a live microphone into timed words, on this computer, with no account or fee.

An accurate recognizer rereads the last few seconds about twice a second. Words older than
a few seconds are settled and never reread, so the work per read stays small.
"""
import os
import threading
import time

import numpy as np
import sherpa_onnx

RATE = 16000
MODEL = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8"
TYPES = "acid bludgeoning cold fire force lightning necrotic piercing poison psychic radiant slashing thunder".split()
ONES = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()


def spoken(n):
    if n < 20:
        return ONES[n - 1]
    tens = "twenty thirty forty fifty".split()[n // 10 - 2]
    return tens + (" " + ONES[n % 10 - 1] if n % 10 else "")


def phrases(names):
    """What a table says in a fight. The recognizer leans towards these."""
    out = {name for n in names for name in (n, n.lower()) if name}
    for n in range(1, 41):
        for number in (spoken(n), str(n)):
            out.add(f"{number} damage")
            out.update(f"{number} {kind}" for kind in TYPES)
        out.add(f"{spoken(n)} to hit")
    return sorted(out)


class Listener:
    def __init__(self, models, scratch):
        self.dir = os.path.join(models, MODEL)
        self.scratch = scratch
        self.lock = threading.Lock()
        self.names = []
        self.reload = True
        self.status = "loading"
        self.audio = np.zeros(0, dtype=np.float32)
        self.offset = 0  # samples dropped from the front of self.audio
        self.kept = []  # the whole test, for Save
        self.words = []  # settled: [start second, end second, word]
        self.tail = []  # still being reread
        self.edge = 0.0
        self.heard_until = 0.0  # audio covered by the latest read
        self.read_time = 0.0
        self.last_speech = 0.0
        threading.Thread(target=self.run, daemon=True).start()

    # The page calls these.
    def set_names(self, names):
        with self.lock:
            if names != self.names:
                self.names = names
                self.reload = True

    def hear(self, samples):
        with self.lock:
            self.kept.append(samples)
            drop = max(0, len(self.audio) - 20 * RATE)
            self.audio = np.concatenate([self.audio[drop:], samples])
            self.offset += drop

    def restart(self):
        with self.lock:
            self.audio = np.zeros(0, dtype=np.float32)
            self.offset = 0
            self.kept = []
            self.words, self.tail = [], []
            self.edge = self.heard_until = self.last_speech = 0.0

    def view(self, since):
        with self.lock:
            return {
                "status": self.status,
                "heard": round(self.heard_until, 2),
                "clock": round((self.offset + len(self.audio)) / RATE, 2),
                "speech": round(self.last_speech, 2),
                "readTime": round(self.read_time, 2),
                "words": [w for w in self.words + self.tail if w[0] >= since],
            }

    def recording(self):
        with self.lock:
            return np.concatenate(self.kept) if self.kept else np.zeros(0, dtype=np.float32)

    # The rest runs on its own thread.
    def build(self, names):
        path = os.path.join(self.scratch, "combat-words.txt")
        with open(path, "w", encoding="utf-8") as f:
            f.write("\n".join(phrases(names)) + "\n")
        part = lambda name: os.path.join(self.dir, name)
        return sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=part("encoder.int8.onnx"), decoder=part("decoder.int8.onnx"), joiner=part("joiner.int8.onnx"),
            tokens=part("tokens.txt"), num_threads=max(2, min(6, (os.cpu_count() or 4) // 2)),
            model_type="nemo_transducer", decoding_method="modified_beam_search", max_active_paths=4,
            # Above about 1.0 it starts hearing damage that nobody said.
            hotwords_file=path, hotwords_score=1.0, modeling_unit="bpe", bpe_vocab=part("bpe.vocab"))

    def run(self):
        recognizer = None
        while True:
            with self.lock:
                reload, names = self.reload, list(self.names)
                self.reload = False
            if reload or recognizer is None:
                self.status = "loading"
                try:
                    recognizer = self.build(names)
                except Exception as error:  # shown on the page
                    self.status = f"The recognizer didn't start: {error}"
                    return
                self.status = "ready"
            if not self.read(recognizer):
                time.sleep(0.05)

    def read(self, recognizer):
        with self.lock:
            now = (self.offset + len(self.audio)) / RATE
            edge = self.edge
            if now - self.heard_until < 0.45 or now < 0.8:
                return False
            # If reading fell behind (a slow computer), carry on from what is recent.
            start = max(self.offset / RATE, edge - 1.2, now - 14)
            clip = self.audio[int(start * RATE) - self.offset:].copy()
            fresh = clip[-int((now - self.heard_until) * RATE):]
        quiet = float(np.sqrt(np.mean(fresh ** 2))) < 0.0015 if len(fresh) else True
        if quiet and now - self.last_speech > 1.5:
            # Nobody is talking: settle what is there and rest.
            with self.lock:
                self.words += self.tail
                self.tail = []
                self.edge = max(self.edge, now - 0.6)
                self.heard_until = now
            return False
        began = time.perf_counter()
        stream = recognizer.create_stream()
        stream.accept_waveform(RATE, clip)
        recognizer.decode_stream(stream)
        words = []
        for token, at in zip(stream.result.tokens, stream.result.timestamps):
            if token.startswith((" ", "\u2581")) or not words:
                words.append([start + at, start + at, token.replace("\u2581", " ").strip()])
            else:
                words[-1][1] = start + at
                words[-1][2] += token
        words = [[round(a, 2), round(b, 2), w] for a, b, w in words if a >= edge - 0.02 and w]
        with self.lock:
            if self.edge != edge or now < self.heard_until:
                return True  # restarted while reading
            self.read_time = time.perf_counter() - began
            self.heard_until = now
            if words and words[-1][1] > now - 1.2:
                self.last_speech = now
            if now - edge > 6:
                # Settle everything older than about 2.5 seconds, cutting in the widest gap near there.
                gaps = [(b[0] - a[0], b[0]) for a, b in zip(words, words[1:]) if now - 4 < b[0] < now - 1.8]
                cut = max(gaps)[1] - 0.05 if gaps else now - 2.5
                self.words += [w for w in words if w[0] < cut]
                words = [w for w in words if w[0] >= cut]
                self.edge = cut
            self.tail = words
        return True
