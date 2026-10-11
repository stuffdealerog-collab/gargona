"""Gargona local speech-to-text (faster-whisper). Prints JSON to stdout.

usage: transcribe.py <media path> [--model small] [--language xx] [--device auto|cuda|cpu]
Output: {"language": "en", "duration": 12.3, "device": "cuda", "segments": [{"start":..,"end":..,"text":"..","words":[{"start":..,"end":..,"word":".."}]}]}
"""
import argparse
import io
import json
import os
import sys
import time


# UTF-8 on every console/pipe (Windows defaults to the ANSI code page).
try:
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
except Exception:  # noqa: BLE001
    pass


def log(msg: str) -> None:
    sys.stderr.write(f"[stt] {msg}\n")
    sys.stderr.flush()


def add_nvidia_dlls() -> None:
    """Make pip-installed cuBLAS/cuDNN DLLs visible to CTranslate2 (Windows)."""
    try:
        import nvidia  # type: ignore
    except Exception:  # noqa: BLE001
        return
    for base in list(getattr(nvidia, "__path__", [])):
        for sub in ("cublas", "cudnn", "cuda_nvrtc", "cuda_runtime"):
            d = os.path.join(base, sub, "bin")
            if os.path.isdir(d):
                os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
                if hasattr(os, "add_dll_directory"):
                    try:
                        os.add_dll_directory(d)
                    except OSError:
                        pass


def model_dirs() -> list:
    """Model caches from GARGONA_STT_MODELS: one folder, or several joined with os.pathsep (Gargona's
    components keep the Whisper model and the Uzbek model in their own folders). New downloads go to
    the first one. Empty: Hugging Face's default cache."""
    raw = os.environ.get("GARGONA_STT_MODELS") or ""
    return [d for d in raw.split(os.pathsep) if d.strip()]


def first_model_dir():
    dirs = model_dirs()
    return dirs[0] if dirs else None


def short_path(path: str) -> str:
    """CTranslate2 opens model files through narrow (ANSI) paths on Windows, so a model under a
    non-ASCII user profile (C:\\Users\\Алишер\\...) fails to load. The 8.3 short name of the same folder
    is plain ASCII; use it when the volume has one."""
    if os.name != "nt" or not path or path.isascii() or not os.path.exists(path):
        return path
    try:
        import ctypes

        buf = ctypes.create_unicode_buffer(32768)
        n = ctypes.windll.kernel32.GetShortPathNameW(path, buf, len(buf))  # type: ignore[attr-defined]
        if 0 < n < len(buf) and buf.value.isascii():
            return buf.value
    except Exception:  # noqa: BLE001
        pass
    return path


def ensure_model(name: str, size_hint: str = "") -> str:
    """Resolve a Hugging Face repo id to a local snapshot, downloading it once with visible progress.

    faster-whisper downloads silently; a 2.9 GB model would look like a hang. Local folders are passed
    through; size names ("small") are looked up in every model cache and otherwise left to faster-whisper.
    """
    if os.path.isdir(name):
        return name
    dirs = model_dirs()
    if "/" not in name:
        try:
            from faster_whisper.utils import download_model

            for d in dirs or [None]:
                try:
                    return download_model(name, local_files_only=True, cache_dir=d)
                except Exception:  # noqa: BLE001 - not in this cache
                    pass
        except Exception:  # noqa: BLE001
            pass
        return name
    # Classic HTTP downloads grow a *.incomplete blob we can measure (xet assembles files at the end),
    # and Hugging Face's own tqdm bars would garble the status line the editor shows.
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
    from huggingface_hub import snapshot_download

    for d in dirs or [None]:
        try:
            return snapshot_download(repo_id=name, cache_dir=d, local_files_only=True)
        except Exception:  # noqa: BLE001 - not cached here yet
            pass
    kw = {"repo_id": name, "cache_dir": first_model_dir()}
    log(f"downloading model {name}{f' ({size_hint})' if size_hint else ''}, first use only…")
    import threading

    # Progress = bytes that reached the cache (blobs, including *.incomplete) / repository size.
    # Hugging Face's own per-file progress bars cannot be hooked reliably, and this model is mostly
    # one 2.9 GB file, so counting bytes on disk is the only honest percentage.
    total = 0
    try:
        from huggingface_hub import HfApi

        info = HfApi().model_info(name, files_metadata=True)
        total = sum((f.size or 0) for f in (info.siblings or []))
    except Exception:  # noqa: BLE001 - offline / no metadata: no percentage
        pass
    from huggingface_hub.constants import HF_HUB_CACHE

    blobs = os.path.join(kw["cache_dir"] or HF_HUB_CACHE, "models--" + name.replace("/", "--"), "blobs")
    stop = threading.Event()

    def watch() -> None:
        last = -1
        while not stop.wait(2.0):
            try:
                done = sum(os.path.getsize(os.path.join(blobs, f)) for f in os.listdir(blobs))
            except OSError:
                continue
            if total:
                pct = min(99, int(100 * done / total))
                if pct > last:
                    last = pct
                    log(f"downloading model {name}: {pct}% ({done / 1e9:.2f} of {total / 1e9:.2f} GB)")
            else:
                log(f"downloading model {name}: {done / 1e9:.2f} GB")

    th = threading.Thread(target=watch, daemon=True)
    th.start()
    t0 = time.time()
    try:
        path = snapshot_download(**kw)
    finally:
        stop.set()
    log(f"downloading model {name}: 100%")
    log(f"model downloaded in {time.time() - t0:.0f}s")
    return path


def load_model(size: str, device: str, compute: str = "", label: str = ""):
    add_nvidia_dlls()
    from faster_whisper import WhisperModel

    attempts = []
    if device in ("auto", "cuda"):
        attempts.append(("cuda", compute or "float16"))
    attempts.append(("cpu", "int8" if not compute or "float16" in compute else compute))
    last = None
    where = short_path(size)
    files = None
    if os.name == "nt" and os.path.isdir(where) and not where.isascii():
        # No 8.3 short name on this volume (Dev Drive, some corporate images, non-system disks): CTranslate2
        # cannot open the Unicode path, so the model is handed over from memory instead (needs RAM ≈ its size).
        log("model folder has no ASCII path; loading it from memory")
        files = {}
        for n in os.listdir(where):
            p = os.path.join(where, n)
            if os.path.isfile(p):
                with open(p, "rb") as fh:
                    files[n] = fh.read()
    for dev, ctype in attempts:
        try:
            t0 = time.time()
            if files is not None:
                m = WhisperModel(os.path.basename(where) or "model", device=dev, compute_type=ctype, files=files)
            else:
                m = WhisperModel(where, device=dev, compute_type=ctype, download_root=first_model_dir())
            log(f"model {label or size} loaded on {dev}/{ctype} in {time.time() - t0:.1f}s")
            return m, dev
        except Exception as e:  # noqa: BLE001 - fall back to the next device
            last = e
            log(f"{dev} unavailable: {(str(e).splitlines() or [repr(e)])[0][:200]}")
    raise RuntimeError(f"could not load model: {last}")


def decode_audio(path: str):
    """Decode with the ffmpeg CLI (avoids PyAV version drift): 16 kHz mono float32."""
    import subprocess

    import numpy as np

    ffmpeg = os.environ.get("GARGONA_FFMPEG", "ffmpeg")
    r = subprocess.run([ffmpeg, "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], capture_output=True, check=False)
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg decode failed: {r.stderr.decode('utf8', 'ignore')[-300:]}")
    return np.frombuffer(r.stdout, dtype=np.float32)


DECODE_OPTIONS: dict = {}

APOSTROPHES = "'’ʻʼ‘`"


def merge_apostrophe_words(words: list) -> list:
    """Uzbek o' g' and the tutuq belgisi are letters, but Whisper's word grouping starts a new word at
    a standalone apostrophe token ("zo" + "'r", "sun" + "'iy"). Glue such pieces back together."""
    out: list = []
    for w in words:
        t = w["word"]
        if out:
            prev = out[-1]["word"]
            joins = (t[:1] in APOSTROPHES and prev[-1:].isalpha()) or (prev[-1:] in APOSTROPHES and t[:1].isalpha() and len(prev) > 1)
            if joins:
                p = out[-1]
                p["word"] = prev + t
                p["end"] = w["end"]
                p["p"] = min(p.get("p", 1.0), w.get("p", 1.0))
                continue
        out.append(dict(w))
    return out


def run_transcription(model, audio, language):
    """Transcribe and materialize all segments (faster-whisper encodes lazily inside the generator)."""
    opts = {"word_timestamps": True, "vad_filter": True, "beam_size": 5, **DECODE_OPTIONS}
    segments, info = model.transcribe(audio, language=language, **opts)
    out = []
    for s in segments:
        words = [{"start": round(w.start, 3), "end": round(w.end, 3), "word": w.word.strip(), "p": round(w.probability, 2)} for w in (s.words or [])]
        if (language or getattr(info, "language", "")) == "uz":
            words = merge_apostrophe_words(words)
        out.append({"start": round(s.start, 3), "end": round(s.end, 3), "text": s.text.strip(), "words": words})
    return out, info


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("path")
    ap.add_argument("--model", default="small")
    ap.add_argument("--language", default=None)
    ap.add_argument("--device", default="auto")
    ap.add_argument("--compute-type", default=os.environ.get("GARGONA_STT_COMPUTE", ""), help="CTranslate2 compute type, e.g. float16, int8_float16 (default: float16 on GPU, int8 on CPU)")
    ap.add_argument("--model-size", default="", help="human size of the model, shown while downloading")
    ap.add_argument("--decode", default=os.environ.get("GARGONA_STT_DECODE", ""), help='extra faster-whisper transcribe() options as JSON, e.g. {"condition_on_previous_text": false}')
    a = ap.parse_args()
    if a.decode:
        DECODE_OPTIONS.update(json.loads(a.decode))
    # Fine-tuned Uzbek models detect the language unreliably: their model cards ask for language="uz".
    if "uzbek" in a.model.lower():
        if not a.language:
            a.language = "uz"
        # This fine-tune sometimes loops on numbers ("yuz ellik ming ga yuz ellik ming ga…"); a stricter
        # compression-ratio check re-decodes such windows. On 8 voice-over files: WER 12.3 % -> 9.3 %,
        # speed 8x -> 4x real time (RTX 5080).
        DECODE_OPTIONS.setdefault("compression_ratio_threshold", 1.8)
    if not os.path.exists(a.path):
        log(f"error: file not found: {a.path}")
        print(json.dumps({"error": f"file not found: {a.path}"}))
        return 1
    try:
        audio = decode_audio(a.path)
    except Exception as e:  # noqa: BLE001
        log(f"error: {e}")
        print(json.dumps({"error": str(e)}))
        return 1
    log(f"decoded {len(audio) / 16000:.1f}s of audio")
    try:
        model_path = ensure_model(a.model, a.model_size)
    except Exception as e:  # noqa: BLE001
        msg = f"could not download model {a.model}: {(str(e).splitlines() or [repr(e)])[0][:300]}"
        log(f"error: {msg}")
        print(json.dumps({"error": msg}))
        return 1
    model, dev = load_model(model_path, a.device, a.compute_type, a.model)
    t0 = time.time()
    try:
        out, info = run_transcription(model, audio, a.language)
    except Exception as e:  # noqa: BLE001 - CUDA libraries are loaded lazily; retry on the CPU
        if dev != "cuda":
            raise
        log(f"cuda failed during transcription ({(str(e).splitlines() or [repr(e)])[0][:160]}); retrying on cpu")
        model, dev = load_model(model_path, "cpu", a.compute_type, a.model)
        t0 = time.time()
        out, info = run_transcription(model, audio, a.language)
    log(f"transcribed {len(out)} segments in {time.time() - t0:.1f}s on {dev}")
    sys.stdout.write(json.dumps({"language": info.language, "language_probability": round(info.language_probability, 3), "duration": round(info.duration, 3), "device": dev, "model": a.model, "segments": out}, ensure_ascii=False))
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
