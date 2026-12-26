"""Render recipes, pack them into banks, encode, and write the manifest the game reads.

  .venv/bin/python tools/audio/build.py                 render what changed, pack every bank
  .venv/bin/python tools/audio/build.py --only bell/*   render matching groups only
  .venv/bin/python tools/audio/build.py --force         ignore the cache

Why banks: 170-odd clips would be 170-odd requests. Why the click at the head of each bank: MP3 decoders disagree about
how much encoder delay to trim, so the runtime finds the click and knows exactly where every clip starts.
Why loops carry a wrapped margin on both sides: the seam then lies inside continuous audio, whatever the decoder does.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import subprocess
import time
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

import bell, creature, player, world  # noqa: E401,F401  (importing registers the recipes)
from dsp import SR, momentary
from registry import RECIPES, generator_for

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".tmp" / "audio" / "clips"
OUTPUT = ROOT / "public" / "assets" / "audio"

#: sample rate, channels, kbit/s. Low rates where there is nothing up there: it saves download and decoded memory.
BANKS = {
    "bell": (24000, 1, 80),
    "creature": (32000, 1, 72),
    "player": (44100, 1, 104),
    "world": (44100, 1, 96),
    "wind": (32000, 2, 112),
    "space": (48000, 2, 160),
}
MARKER_TIME = 0.1
FIRST_CLIP = 0.3
GAP = 0.08
LOOP_MARGIN = 0.12
PEAK = 0.85
KIT_VERSION = zlib.crc32((Path(__file__).parent / "dsp.py").read_bytes())


def cache_path(clip: str) -> Path:
    return CACHE / (clip.replace("/", "__") + ".npy")


def render(job) -> str:
    group, variant, stamp = job
    clip = f"{group}/{variant}"
    started = time.time()
    data = np.asarray(RECIPES[group].render(generator_for(clip), variant), np.float64)
    if not np.isfinite(data).all():
        raise ValueError(f"{clip}: not finite")
    data = data - (0 if RECIPES[group].loop is False else data.mean(axis=0))
    path = cache_path(clip)
    np.save(path, data.astype(np.float32))
    path.with_suffix(".stamp").write_text(stamp)
    return f"{clip:34s} {len(data) / SR:6.2f} s   rendered in {time.time() - started:5.1f} s"


def render_all(pattern: str, force: bool, workers: int) -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    jobs = []
    for recipe in RECIPES.values():
        if not fnmatch.fnmatch(recipe.group, pattern):
            continue
        stamp = f"{recipe.fingerprint()}-{KIT_VERSION}"
        for variant in range(recipe.variants):
            mark = cache_path(f"{recipe.group}/{variant}").with_suffix(".stamp")
            if force or not mark.exists() or mark.read_text() != stamp:
                jobs.append((recipe.group, variant, stamp))
    with ProcessPoolExecutor(workers) as pool:
        for line in pool.map(render, jobs):
            print(line, flush=True)


def load(clip: str) -> np.ndarray:
    return np.load(cache_path(clip)).astype(np.float64)


def loudest(x: np.ndarray) -> float:
    return float(momentary(x).max())


def without_silence(data: np.ndarray) -> np.ndarray:
    """Drop the end of a one-shot once it has fallen 66 dB below its peak for good."""
    size = np.abs(data) if data.ndim == 1 else np.abs(data).max(axis=1)
    audible = np.flatnonzero(size > size.max() * 10 ** (-66 / 20))
    end = min(len(data), audible[-1] + 1 + int(SR * 0.03))
    out = data[:end].copy()
    ramp = np.linspace(1, 0, int(SR * 0.03))
    out[-len(ramp):] *= ramp if out.ndim == 1 else ramp[:, None]
    return out


def pack() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    manifest = {"marker": MARKER_TIME, "banks": {}, "groups": {}}
    families: dict[str, tuple[float, float]] = {}
    for family in {r.family for r in RECIPES.values() if r.family}:
        members = [load(c) for r in RECIPES.values() if r.family == family for c in r.clip_names()]
        whole = np.zeros(max(map(len, members)))
        for member in members:
            whole[: len(member)] += member
        scale = PEAK / max(np.abs(m).max() for m in members)
        families[family] = (scale, loudest(whole * scale))

    for bank, (rate, channels, bitrate) in BANKS.items():
        pieces = [np.zeros((int(SR * FIRST_CLIP), channels))]
        click = np.hanning(int(SR * 0.0012) + 2)
        centre = int(SR * MARKER_TIME)
        pieces[0][centre - len(click) // 2: centre - len(click) // 2 + len(click)] = click[:, None] * 0.9
        cursor = len(pieces[0])
        for recipe in (r for r in RECIPES.values() if r.bank == bank):
            clips = []
            shared = None
            if recipe.tags.get("uneven"):  # some takes are meant to be quieter than others
                takes = [load(c) for c in recipe.clip_names()]
                scale = PEAK / max(np.abs(take).max() for take in takes)
                shared = (scale, max(loudest(take * scale) for take in takes))
            for clip in recipe.clip_names():
                data = load(clip)
                scale, loudness = families.get(recipe.family, shared or (PEAK / np.abs(data).max(), None))
                data = data * scale
                if not recipe.loop and recipe.bank != "space":
                    data = without_silence(data)
                if data.ndim == 1:
                    data = data[:, None].repeat(channels, 1) / (np.sqrt(channels) if channels == 2 else 1)
                elif channels == 1:
                    data = data.mean(axis=1, keepdims=True)
                margin = int(SR * LOOP_MARGIN) if recipe.loop else 0
                padded = np.concatenate([data[-margin:], data, data[:margin]]) if margin else data
                clips.append({
                    "start": round((cursor + margin) / SR, 6), "duration": round(len(data) / SR, 6),
                    "lufs": round(loudness if loudness is not None else loudest(data), 1), "peak": round(float(np.abs(data).max()), 3),
                })
                padded = np.concatenate([padded, np.zeros((int(SR * GAP), channels))])
                pieces.append(padded)
                cursor += len(padded)
            entry = {"bank": bank, "clips": clips}
            if recipe.loop:
                entry["loop"] = True
            manifest["groups"][recipe.group] = entry
        audio = np.concatenate(pieces).astype("<f4")
        path = OUTPUT / f"{bank}.mp3"
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-f", "f32le", "-ar", str(SR), "-ac", str(channels), "-i", "-",
             "-ar", str(rate), "-c:a", "libmp3lame", "-b:a", f"{bitrate}k", "-compression_level", "0", "-map_metadata", "-1", str(path)],
            input=audio.tobytes(), check=True)
        size = path.stat().st_size
        manifest["banks"][bank] = {"file": path.name, "rate": rate, "channels": channels, "seconds": round(len(audio) / SR, 3), "bytes": size}
        print(f"{bank:10s} {len(audio) / SR:7.1f} s  {size / 1e6:5.2f} MB")
    (OUTPUT / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")).replace('},"', '},\n"') + "\n")
    print(f"total {sum(b['bytes'] for b in manifest['banks'].values()) / 1e6:.2f} MB, {len(manifest['groups'])} groups, "
          f"{sum(len(g['clips']) for g in manifest['groups'].values())} clips")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", default="*")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--no-pack", action="store_true")
    options = parser.parse_args()
    render_all(options.only, options.force, options.workers)
    if not options.no_pack:
        pack()
