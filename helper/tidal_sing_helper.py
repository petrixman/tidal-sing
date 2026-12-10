"""
TIDAL Sing helper: AI vocal separation for the TIDAL Sing plugin.

Runs a small HTTP server on 127.0.0.1 that splits songs into vocals and instrumental with AI
models (via the audio-separator package) and caches the results per TIDAL track id. Two quality
levels: "fast" (MDX-Net) and "best" (BS-Roformer, slower but much cleaner).

    POST /separate {"trackId", "quality", "priority"}      queue a track; the plugin has saved
                                                           its audio to <cache>/<id>/source.flac.
                                                           Lower priority numbers run first.
    GET  /status/<id>?quality=best                         {"state", "progress", "eta", "error"}
    GET  /stems/<id>/<vocals|instrumental>?quality=best    the separated audio (FLAC)
    GET  /health                                           device, qualities, cache folder

Uses an NVIDIA GPU through CUDA when PyTorch has it, and AMD/Intel GPUs through DirectML for the
MDX-Net model when onnxruntime-directml is installed (install.ps1 picks the right packages).

Only listens on localhost and only answers TIDAL's page origins.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import platform
import re
import shutil
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

VERSION = "1.1.0"
DEFAULT_PORT = 47823
QUALITIES = {
    # MDX-Net, ONNX: quick on CPU, GPU-accelerated through CUDA or DirectML. On real songs HQ 5
    # leaves fewer vocals than HQ 3 and runs ~12% faster
    "fast": "UVR-MDX-NET-Inst_HQ_5.onnx",
    # BS-Roformer (viperx 1297): the cleanest instrumental of the public models, PyTorch
    "best": "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
}
# Starting guesses for seconds of processing per second of audio, refined after every job
# (measured on a Ryzen 7 7700: fast 0.35x, best ~5x real time)
SPEED_GUESS = {"cpu": {"fast": 0.35, "best": 5.5}, "directml": {"fast": 0.4, "best": 5.5}, "cuda": {"fast": 0.05, "best": 0.2}}
ALLOWED_ORIGINS = {"https://desktop.tidal.com", "https://listen.tidal.com"}
STEMS = ("vocals", "instrumental")
TRACK_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

log = logging.getLogger("tidal-sing")


def default_cache_dir() -> Path:
    base = os.environ.get("LOCALAPPDATA") or os.path.join(Path.home(), ".cache")
    return Path(base) / "tidal-sing" / "stems"


def detect_device(prefer: str) -> tuple[str, str]:
    """Pick the processing device: ("cuda" | "directml" | "cpu", human-readable name)."""
    if prefer == "cpu":
        # Keep audio-separator from picking up CUDA on its own
        os.environ["CUDA_VISIBLE_DEVICES"] = ""
    import onnxruntime as ort
    import torch

    if prefer in ("auto", "cuda") and torch.cuda.is_available():
        return "cuda", torch.cuda.get_device_name(0)
    if prefer in ("auto", "directml") and "DmlExecutionProvider" in ort.get_available_providers():
        return "directml", gpu_names() or "DirectML GPU"
    return "cpu", f"{platform.processor() or 'CPU'} ({os.cpu_count()} threads)"


def lower_priority():
    """Run below normal priority so separating never makes playback or the UI stutter."""
    try:
        if os.name == "nt":
            import ctypes

            ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)  # BELOW_NORMAL
        else:
            os.nice(5)
    except (OSError, AttributeError):
        pass


def gpu_names() -> str:
    if os.name != "nt":
        return ""
    import subprocess

    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-Command", "(Get-CimInstance Win32_VideoController).Name"],
            capture_output=True, text=True, timeout=10, creationflags=0x08000000,
        ).stdout
        return ", ".join(n.strip() for n in out.splitlines() if n.strip())
    except (OSError, subprocess.SubprocessError):
        return ""


class Separator:
    """Owns the models and a single worker thread. Jobs run one at a time, lowest priority number first."""

    def __init__(self, cache: Path, max_songs: int, device: str, models: dict[str, str], calibrate: bool = False):
        self.cache = cache
        self.max_songs = max_songs
        self.device = device
        # Integrated GPUs can be slower than the CPU: time both once, keep the faster
        self.calibrate = calibrate
        self.models = models
        self.lock = threading.Condition()
        # (priority, sequence, track id, quality)
        self.queue: list[tuple[int, int, str, str]] = []
        self.seq = 0
        self.jobs: dict[tuple[str, str], dict] = {}
        self.speed = dict(SPEED_GUESS.get(device, SPEED_GUESS["cpu"]))
        self._separators: dict[str, object] = {}
        self._load_lock = threading.Lock()
        # audio-separator fixes its output folder when a model loads, so results land here first
        self.work = cache.parent / "work"
        threading.Thread(target=self._worker, daemon=True).start()

    def dir(self, track_id: str) -> Path:
        return self.cache / track_id

    def stem_path(self, track_id: str, quality: str, stem: str) -> Path:
        return self.dir(track_id) / quality / f"{stem}.flac"

    def is_done(self, track_id: str, quality: str) -> bool:
        return all(self.stem_path(track_id, quality, s).exists() for s in STEMS)

    def status(self, track_id: str, quality: str) -> dict:
        if self.is_done(track_id, quality):
            return {"state": "done", "progress": 1}
        with self.lock:
            job = self.jobs.get((track_id, quality))
            if not job:
                return {"state": "missing", "progress": 0}
            out = {k: v for k, v in job.items() if k in ("state", "error")}
            speed = self.speed[quality]
            if job["state"] == "running":
                expected = max(1.0, job.get("duration", 180) * speed)
                out["progress"] = min(0.97, (time.time() - job["started"]) / expected)
                out["eta"] = max(0, round(expected - (time.time() - job["started"])))
            else:
                out["progress"] = 0
                # Rough wait: the running job, everything ahead in the queue, then this one
                keys = [(t, q) for _, _, t, q in sorted(self.queue)]
                ahead = keys[: keys.index((track_id, quality))] if (track_id, quality) in keys else keys
                wait = sum(200 * self.speed[q] for _, q in ahead)
                wait += sum(self._remaining(k, j) for k, j in self.jobs.items() if j["state"] == "running")
                out["eta"] = round(wait + 200 * speed)
            return out

    def _remaining(self, key: tuple[str, str], job: dict) -> float:
        expected = job.get("duration", 200) * self.speed[key[1]]
        return max(0.0, expected - (time.time() - job.get("started", time.time())))

    def submit(self, track_id: str, quality: str, priority: int) -> dict:
        if self.is_done(track_id, quality):
            return self.status(track_id, quality)
        if not (self.dir(track_id) / "source.flac").exists():
            return {"state": "error", "error": "source.flac not found", "progress": 0}
        key = (track_id, quality)
        with self.lock:
            job = self.jobs.get(key)
            if job and job["state"] == "queued":
                # Re-requests can only make a job more urgent
                for i, (p, s, t, q) in enumerate(self.queue):
                    if (t, q) == key and priority < p:
                        self.queue[i] = (priority, s, t, q)
            elif not job or job["state"] not in ("queued", "running"):
                self.jobs[key] = {"state": "queued"}
                self.seq += 1
                self.queue.append((priority, self.seq, track_id, quality))
            self.lock.notify()
        return self.status(track_id, quality)

    def _make(self, quality: str, provider: str | None):
        from audio_separator.separator import Separator as AS

        self.work.mkdir(parents=True, exist_ok=True)
        sep = AS(
            output_format="FLAC",
            output_dir=str(self.work),
            model_file_dir=str(self.cache.parent / "models"),
            log_level=logging.WARNING,
            # Lower overlap is ~10% faster on CPU with no audible difference
            mdx_params={"hop_length": 1024, "segment_size": 256, "overlap": 0.15, "batch_size": 1, "enable_denoise": False},
            # Roformer: half the model's default overlap without CUDA (2x faster, barely audible)
            mdxc_params={"segment_size": 256, "override_model_segment_size": False, "batch_size": 1, "overlap": None if self.device == "cuda" else 2, "pitch_shift": 0},
        )
        if provider == "directml":
            # audio-separator only does DirectML through torch-directml (which pins an old
            # PyTorch); the ONNX models run fine on onnxruntime-directml by themselves
            sep.onnx_execution_provider = ["DmlExecutionProvider", "CPUExecutionProvider"]
        sep.load_model(model_filename=self.models[quality])
        return sep

    def _calibrate(self):
        """Pick DirectML or CPU for the ONNX model by timing both on a short clip (once per GPU)."""
        self.calibrate = False
        choice_file = self.cache.parent / "device.json"
        try:
            saved = json.loads(choice_file.read_text())
        except (OSError, ValueError):
            saved = {}
        if DEVICE_NAME in saved:
            self.device = saved[DEVICE_NAME]
            log.info("Using %s (measured earlier)", self.device)
            return
        import numpy as np
        import soundfile as sf

        clip = self.work / "calibrate.flac"
        self.work.mkdir(parents=True, exist_ok=True)
        sf.write(str(clip), (np.random.default_rng(0).standard_normal((44100 * 12, 2)) * 0.1).astype("float32"), 44100)
        times = {}
        try:
            for provider in ("directml", "cpu"):
                try:
                    sep = self._make("fast", provider)
                    started = time.time()
                    for out in sep.separate(str(clip)):
                        (Path(out) if os.path.isabs(out) else self.work / out).unlink(missing_ok=True)
                    times[provider] = time.time() - started
                except Exception:  # noqa: BLE001 - a broken GPU driver must not take the helper down
                    log.exception("Calibration on %s failed", provider)
                    times[provider] = float("inf")
        finally:
            clip.unlink(missing_ok=True)
        # On a tie (both failed) the CPU is the safer bet
        self.device = "directml" if times["directml"] < times["cpu"] else "cpu"
        log.info("DirectML %.1fs vs CPU %.1fs: using %s", times["directml"], times["cpu"], self.device)
        saved[DEVICE_NAME] = self.device
        choice_file.write_text(json.dumps(saved))

    def _load(self, quality: str):
        with self._load_lock:
            if self.calibrate:
                self._calibrate()
            sep = self._separators.get(quality)
            if sep is None:
                log.info("Loading %s model %s on %s", quality, self.models[quality], self.device)
                sep = self._separators[quality] = self._make(quality, self.device)
            return sep

    def _worker(self):
        while True:
            with self.lock:
                while not self.queue:
                    self.lock.wait()
                self.queue.sort()
                _, _, track_id, quality = self.queue.pop(0)
                job = self.jobs[(track_id, quality)]
                job.update(state="running", started=time.time())
            try:
                self._separate(track_id, quality, job)
                with self.lock:
                    job["state"] = "done"
                self._prune()
            except Exception as e:  # noqa: BLE001 - report any failure to the plugin
                log.exception("Separation failed for %s (%s)", track_id, quality)
                with self.lock:
                    job.update(state="error", error=str(e))
            finally:
                self._drop_source(track_id)

    def _drop_source(self, track_id: str):
        """Delete the source once no quality is waiting for it."""
        with self.lock:
            pending = any(t == track_id and j["state"] in ("queued", "running") for (t, _), j in self.jobs.items())
        if not pending:
            (self.dir(track_id) / "source.flac").unlink(missing_ok=True)

    def _separate(self, track_id: str, quality: str, job: dict):
        import soundfile as sf

        source = self.dir(track_id) / "source.flac"
        info = sf.info(str(source))
        job["duration"] = info.duration
        sep = self._load(quality)
        started = time.time()
        name = f"{track_id}-{quality}"
        outputs = sep.separate(str(source), {"Vocals": f"{name}-vocals", "Instrumental": f"{name}-instrumental"})
        self.stem_path(track_id, quality, "vocals").parent.mkdir(parents=True, exist_ok=True)
        for out in outputs:
            path = Path(out) if os.path.isabs(out) else self.work / out
            stem = "vocals" if path.name.lower().endswith("-vocals.flac") else "instrumental"
            os.replace(path, self.stem_path(track_id, quality, stem))
        took = time.time() - started
        if info.duration > 0:
            self.speed[quality] = 0.5 * self.speed[quality] + 0.5 * (took / info.duration)
        log.info("Separated %s with %s (%.0fs audio) in %.1fs", track_id, quality, info.duration, took)

    def _prune(self):
        """Keep the most recently used songs, drop the rest."""
        with self.lock:
            pending = {t for (t, _), j in self.jobs.items() if j["state"] in ("queued", "running")}
        dirs = [d for d in self.cache.iterdir() if d.is_dir() and d.name not in pending]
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
            url = urlsplit(self.path)
            parts = [p for p in url.path.split("/") if p]
            quality = parse_qs(url.query).get("quality", ["fast"])[0]
            if parts == ["health"]:
                return self._json(200, health(sep))
            if quality not in QUALITIES:
                return self._json(400, {"error": "bad quality"})
            if len(parts) == 2 and parts[0] == "status" and TRACK_ID.match(parts[1]):
                return self._json(200, sep.status(parts[1], quality))
            if len(parts) == 3 and parts[0] == "stems" and TRACK_ID.match(parts[1]) and parts[2] in STEMS:
                path = sep.stem_path(parts[1], quality, parts[2])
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
                quality = str(body.get("quality", "fast"))
                priority = int(body.get("priority", 5))
            except (ValueError, TypeError, json.JSONDecodeError):
                return self._json(400, {"error": "bad request"})
            if not TRACK_ID.match(track_id):
                return self._json(400, {"error": "bad trackId"})
            if quality not in QUALITIES:
                return self._json(400, {"error": "bad quality"})
            sep.dir(track_id).mkdir(parents=True, exist_ok=True)
            return self._json(200, sep.submit(track_id, quality, priority))

    return Handler


def health(sep: Separator) -> dict:
    return {
        "ok": True,
        "version": VERSION,
        "device": sep.device,
        "deviceName": DEVICE_NAME,
        "qualities": {q: {"model": m, "speed": round(sep.speed[q], 3)} for q, m in sep.models.items()},
        "cacheDir": str(sep.cache),
    }


DEVICE_NAME = ""


def main():
    global DEVICE_NAME
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--device", choices=("auto", "cuda", "directml", "cpu"), default="auto")
    ap.add_argument("--fast-model", default=QUALITIES["fast"], help="audio-separator model for the fast quality")
    ap.add_argument("--best-model", default=QUALITIES["best"], help="audio-separator model for the best quality")
    ap.add_argument("--quality", choices=tuple(QUALITIES), default="fast", help="quality for --separate")
    ap.add_argument("--cache", type=Path, default=default_cache_dir())
    ap.add_argument("--max-songs", type=int, default=150, help="separated songs to keep on disk")
    ap.add_argument("--idle-minutes", type=float, default=10, help="exit after this long without requests")
    ap.add_argument("--separate", type=Path, help="separate one file and exit (for testing)")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(asctime)s %(message)s")

    args.cache.mkdir(parents=True, exist_ok=True)
    lower_priority()
    device, DEVICE_NAME = detect_device(args.device)
    log.info("Device: %s (%s)", device, DEVICE_NAME)
    models = {"fast": args.fast_model, "best": args.best_model}
    sep = Separator(args.cache, args.max_songs, device, models, calibrate=args.device == "auto" and device == "directml")

    if args.separate:
        track_id = "test-" + re.sub(r"[^A-Za-z0-9_-]", "", args.separate.stem)[:40]
        sep.dir(track_id).mkdir(parents=True, exist_ok=True)
        shutil.copy(args.separate, sep.dir(track_id) / "source.flac")
        started = time.time()
        sep.submit(track_id, args.quality, 0)
        while sep.status(track_id, args.quality)["state"] not in ("done", "error"):
            time.sleep(0.5)
        print(json.dumps(sep.status(track_id, args.quality)), f"{time.time() - started:.1f}s", sep.dir(track_id))
        return

    activity = Activity(args.idle_minutes)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(sep, activity))
    threading.Thread(target=activity.watch, args=(server, sep), daemon=True).start()
    log.info("TIDAL Sing helper %s on http://127.0.0.1:%d (cache: %s)", VERSION, args.port, args.cache)
    # Load the fast model up front so the first song doesn't pay for it
    threading.Thread(target=sep._load, args=("fast",), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
