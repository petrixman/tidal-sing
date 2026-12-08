"""
TIDAL Sing helper: AI vocal separation for the TIDAL Sing plugin.

Runs a small HTTP server on 127.0.0.1 that splits songs into vocals and instrumental with an
MDX-Net model (via the audio-separator package) and caches the results per TIDAL track id.

    POST /separate {"trackId": "123", "priority": true}   queue a track; the plugin has saved
                                                           its audio to <cache>/<id>/source.flac
    GET  /status/<id>                                      {"state", "progress", "error"}
    GET  /stems/<id>/<vocals|instrumental>                 the separated audio (FLAC)
    GET  /health                                           {"ok", "version", "model", "cacheDir"}

Only listens on localhost and only answers TIDAL's page origins.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import shutil
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VERSION = "1.0.0"
DEFAULT_PORT = 47823
DEFAULT_MODEL = "UVR-MDX-NET-Inst_HQ_3.onnx"
ALLOWED_ORIGINS = {"https://desktop.tidal.com", "https://listen.tidal.com"}
STEMS = ("vocals", "instrumental")
TRACK_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

log = logging.getLogger("tidal-sing")


def default_cache_dir() -> Path:
    base = os.environ.get("LOCALAPPDATA") or os.path.join(Path.home(), ".cache")
    return Path(base) / "tidal-sing" / "stems"


class Separator:
    """Owns the model and a single worker thread. Jobs run one at a time, newest priority first."""

    def __init__(self, cache: Path, model: str, max_songs: int):
        self.cache = cache
        self.model = model
        self.max_songs = max_songs
        self.lock = threading.Condition()
        self.queue: list[str] = []
        self.jobs: dict[str, dict] = {}
        # Seconds of processing per second of audio, refined after every job
        self.speed = 0.25
        self._separator = None
        # audio-separator fixes its output folder when the model loads, so results land here first
        self.work = cache.parent / "work"
        threading.Thread(target=self._worker, daemon=True).start()

    def dir(self, track_id: str) -> Path:
        return self.cache / track_id

    def stem_path(self, track_id: str, stem: str) -> Path:
        return self.dir(track_id) / f"{stem}.flac"

    def is_done(self, track_id: str) -> bool:
        return all(self.stem_path(track_id, s).exists() for s in STEMS)

    def status(self, track_id: str) -> dict:
        if self.is_done(track_id):
            return {"state": "done", "progress": 1}
        with self.lock:
            job = self.jobs.get(track_id)
            if not job:
                return {"state": "missing", "progress": 0}
            out = {k: v for k, v in job.items() if k in ("state", "error")}
            if job["state"] == "running":
                expected = max(1.0, job.get("duration", 180) * self.speed)
                out["progress"] = min(0.97, (time.time() - job["started"]) / expected)
                out["eta"] = max(0, round(expected - (time.time() - job["started"])))
            else:
                out["progress"] = 0
            return out

    def submit(self, track_id: str, priority: bool) -> dict:
        if self.is_done(track_id):
            return self.status(track_id)
        if not (self.dir(track_id) / "source.flac").exists():
            return {"state": "error", "error": "source.flac not found", "progress": 0}
        with self.lock:
            job = self.jobs.get(track_id)
            if job and job["state"] in ("queued", "running"):
                if priority and job["state"] == "queued":
                    self.queue.remove(track_id)
                    self.queue.insert(0, track_id)
            else:
                self.jobs[track_id] = {"state": "queued"}
                if priority:
                    self.queue.insert(0, track_id)
                else:
                    self.queue.append(track_id)
            self.lock.notify()
        return self.status(track_id)

    def _load(self):
        if self._separator is None:
            from audio_separator.separator import Separator as AS

            log.info("Loading model %s", self.model)
            self.work.mkdir(parents=True, exist_ok=True)
            sep = AS(
                output_format="FLAC",
                output_dir=str(self.work),
                model_file_dir=str(self.cache.parent / "models"),
                log_level=logging.WARNING,
                # Lower overlap is ~10% faster on CPU with no audible difference
                mdx_params={"hop_length": 1024, "segment_size": 256, "overlap": 0.15, "batch_size": 1, "enable_denoise": False},
            )
            sep.load_model(model_filename=self.model)
            self._separator = sep
        return self._separator

    def _worker(self):
        while True:
            with self.lock:
                while not self.queue:
                    self.lock.wait()
                track_id = self.queue.pop(0)
                job = self.jobs[track_id]
                job.update(state="running", started=time.time())
            try:
                self._separate(track_id, job)
                with self.lock:
                    job["state"] = "done"
                self._prune()
            except Exception as e:  # noqa: BLE001 - report any failure to the plugin
                log.exception("Separation failed for %s", track_id)
                with self.lock:
                    job.update(state="error", error=str(e))

    def _separate(self, track_id: str, job: dict):
        import soundfile as sf

        folder = self.dir(track_id)
        source = folder / "source.flac"
        info = sf.info(str(source))
        job["duration"] = info.duration
        sep = self._load()
        started = time.time()
        outputs = sep.separate(str(source), {"Vocals": f"{track_id}-vocals", "Instrumental": f"{track_id}-instrumental"})
        for out in outputs:
            path = Path(out) if os.path.isabs(out) else self.work / out
            stem = "vocals" if path.name.lower().endswith("-vocals.flac") else "instrumental"
            os.replace(path, self.stem_path(track_id, stem))
        took = time.time() - started
        if info.duration > 0:
            self.speed = 0.5 * self.speed + 0.5 * (took / info.duration)
        log.info("Separated %s (%.0fs audio) in %.1fs", track_id, info.duration, took)
        source.unlink(missing_ok=True)

    def _prune(self):
        """Keep the most recently used songs, drop the rest."""
        dirs = [d for d in self.cache.iterdir() if d.is_dir()]
        if len(dirs) <= self.max_songs:
            return
        dirs.sort(key=lambda d: d.stat().st_mtime, reverse=True)
        for d in dirs[self.max_songs :]:
            shutil.rmtree(d, ignore_errors=True)


class Activity:
    """Exit after a while without requests, so the helper never outlives TIDAL (the plugin pings it)."""

    def __init__(self, idle_minutes: float):
        self.last = time.time()
        self.idle = idle_minutes * 60

    def touch(self):
        self.last = time.time()

    def watch(self, server: ThreadingHTTPServer, sep: "Separator"):
        while True:
            time.sleep(15)
            with sep.lock:
                busy = bool(sep.queue) or any(j["state"] == "running" for j in sep.jobs.values())
            if not busy and time.time() - self.last > self.idle:
                log.info("Idle for %d min, exiting", self.idle // 60)
                server.shutdown()
                return


def make_handler(sep: Separator, activity: Activity):
    class Handler(BaseHTTPRequestHandler):
        server_version = f"TidalSingHelper/{VERSION}"

        def log_message(self, fmt, *args):
            log.debug(fmt, *args)

        def _origin_ok(self) -> bool:
            origin = self.headers.get("Origin")
            return origin is None or origin in ALLOWED_ORIGINS

        def _cors(self):
            origin = self.headers.get("Origin")
            if origin in ALLOWED_ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Private-Network", "true")

        def _json(self, code: int, body: dict):
            data = json.dumps(body).encode()
            self.send_response(code)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def handle_one_request(self):
            activity.touch()
            super().handle_one_request()

        def do_OPTIONS(self):
            self.send_response(204 if self._origin_ok() else 403)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()

        def do_GET(self):
            if not self._origin_ok():
                return self._json(403, {"error": "origin not allowed"})
            parts = [p for p in self.path.split("?")[0].split("/") if p]
            if parts == ["health"]:
                return self._json(200, {"ok": True, "version": VERSION, "model": sep.model, "cacheDir": str(sep.cache)})
            if len(parts) == 2 and parts[0] == "status" and TRACK_ID.match(parts[1]):
                return self._json(200, sep.status(parts[1]))
            if len(parts) == 3 and parts[0] == "stems" and TRACK_ID.match(parts[1]) and parts[2] in STEMS:
                path = sep.stem_path(parts[1], parts[2])
                if not path.exists():
                    return self._json(404, {"error": "not separated yet"})
                os.utime(sep.dir(parts[1]))  # mark as recently used
                size = path.stat().st_size
                self.send_response(200)
                self._cors()
                self.send_header("Content-Type", "audio/flac")
                self.send_header("Content-Length", str(size))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                with open(path, "rb") as f:
                    shutil.copyfileobj(f, self.wfile)
                return None
            return self._json(404, {"error": "not found"})

        def do_POST(self):
            if not self._origin_ok():
                return self._json(403, {"error": "origin not allowed"})
            if self.path.split("?")[0] != "/separate":
                return self._json(404, {"error": "not found"})
            try:
                length = min(int(self.headers.get("Content-Length", 0)), 10_000)
                body = json.loads(self.rfile.read(length) or b"{}")
                track_id = str(body.get("trackId", ""))
            except (ValueError, json.JSONDecodeError):
                return self._json(400, {"error": "bad request"})
            if not TRACK_ID.match(track_id):
                return self._json(400, {"error": "bad trackId"})
            sep.dir(track_id).mkdir(parents=True, exist_ok=True)
            return self._json(200, sep.submit(track_id, bool(body.get("priority"))))

    return Handler


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--model", default=DEFAULT_MODEL, help="audio-separator model filename")
    ap.add_argument("--cache", type=Path, default=default_cache_dir())
    ap.add_argument("--max-songs", type=int, default=150, help="separated songs to keep on disk")
    ap.add_argument("--idle-minutes", type=float, default=10, help="exit after this long without requests")
    ap.add_argument("--separate", type=Path, help="separate one file and exit (for testing)")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(asctime)s %(message)s")

    args.cache.mkdir(parents=True, exist_ok=True)
    sep = Separator(args.cache, args.model, args.max_songs)

    if args.separate:
        track_id = "test-" + re.sub(r"[^A-Za-z0-9_-]", "", args.separate.stem)[:40]
        sep.dir(track_id).mkdir(parents=True, exist_ok=True)
        shutil.copy(args.separate, sep.dir(track_id) / "source.flac")
        sep.submit(track_id, True)
        while sep.status(track_id)["state"] not in ("done", "error"):
            time.sleep(0.5)
        print(json.dumps(sep.status(track_id)), sep.dir(track_id))
        return

    activity = Activity(args.idle_minutes)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(sep, activity))
    threading.Thread(target=activity.watch, args=(server, sep), daemon=True).start()
    log.info("TIDAL Sing helper %s on http://127.0.0.1:%d (cache: %s)", VERSION, args.port, args.cache)
    # Load the model up front so the first song doesn't pay for it
    threading.Thread(target=sep._load, daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
