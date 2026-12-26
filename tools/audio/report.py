"""Look at sounds, since nobody here can hear them.

  .venv/bin/python tools/audio/report.py 'bell/*' out.png        one row per clip: envelope and log spectrogram
  .venv/bin/python tools/audio/report.py --wav mix.wav out.png   the same for a rendered mix, with a loudness curve
"""
import fnmatch
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from scipy import signal
from scipy.io import wavfile

from dsp import SR, crest, integrated, momentary


def spectrogram(axis, mono, rate, low=25, high=16000):
    size = 4096 if len(mono) > rate * 1.5 else 1024
    f, t, power = signal.spectrogram(mono, rate, "hann", size, size - max(size // 8, len(mono) // 900), size * 2, mode="magnitude")
    rows = np.geomspace(low, min(high, rate / 2 * 0.98), 220)
    image = np.stack([np.interp(rows, f, column) for column in power.T], 1)
    image = 20 * np.log10(image / image.max() + 1e-6)
    axis.imshow(image, origin="lower", aspect="auto", cmap="magma", vmin=-75, vmax=0, extent=(0, len(mono) / rate, 0, len(rows)))
    marks = [41, 82, 165, 330, 660, 1320, 2640, 5280, 10560]
    marks = [m for m in marks if rows[0] <= m <= rows[-1]]
    axis.set_yticks([np.interp(m, rows, np.arange(len(rows))) for m in marks], marks, fontsize=6)
    axis.tick_params(labelsize=6)


def rows_of(entries, path):
    figure, axes = plt.subplots(len(entries), 2, figsize=(15, 1.5 * len(entries) + 0.4), squeeze=False, gridspec_kw={"width_ratios": [1, 2.6]})
    for (name, data, rate), (left, right) in zip(entries, axes):
        mono = data.mean(axis=1) if data.ndim == 2 else data
        step = max(1, len(mono) // 1500)
        usable = len(mono) // step * step
        blocks = mono[:usable].reshape(-1, step)
        x = np.arange(len(blocks)) * step / rate
        left.fill_between(x, blocks.min(1), blocks.max(1), lw=0.4, color="#446")
        left.set_xlim(0, len(mono) / rate)
        left.tick_params(labelsize=6)
        left.set_title(f"{name}  peak {np.abs(mono).max():.2f}  max M {momentary(data).max():.1f}  crest {crest(mono):.1f} dB", fontsize=7, loc="left", pad=2)
        spectrogram(right, mono, rate)
    figure.tight_layout(pad=0.4)
    figure.savefig(path, dpi=80)


def mix_report(wav, path):
    rate, data = wavfile.read(wav)
    data = data.astype(np.float64) / (1 if data.dtype.kind == "f" else np.iinfo(data.dtype).max)
    figure, (top, middle, bottom) = plt.subplots(3, 1, figsize=(16, 9), gridspec_kw={"height_ratios": [1, 1, 2.6]})
    mono = data.mean(axis=1)
    step = max(1, len(mono) // 3000)
    blocks = mono[: len(mono) // step * step].reshape(-1, step)
    top.fill_between(np.arange(len(blocks)) * step / rate, blocks.min(1), blocks.max(1), lw=0.3)
    top.set_ylim(-1, 1)
    loudness = momentary(data)
    middle.plot(np.arange(len(loudness)) * 0.1, loudness, lw=0.8)
    middle.set_ylim(-70, -5)
    middle.grid(alpha=0.3)
    for axis in (top, middle):
        axis.set_xlim(0, len(mono) / rate)
    top.set_title(f"integrated {integrated(data):.1f} LUFS   true-ish peak {np.abs(data).max():.3f}   crest {crest(mono):.1f} dB", fontsize=9, loc="left")
    spectrogram(bottom, mono, rate)
    figure.tight_layout(pad=0.5)
    figure.savefig(path, dpi=80)
    print(f"integrated {integrated(data):.1f} LUFS, peak {np.abs(data).max():.3f}")


if __name__ == "__main__":
    if sys.argv[1] == "--wav":
        mix_report(sys.argv[2], sys.argv[3])
    else:
        from build import RECIPES, load
        names = [c for r in RECIPES.values() for c in r.clip_names() if any(fnmatch.fnmatch(c, p) for p in sys.argv[1:-1])]
        rows_of([(n, load(n), SR) for n in names], sys.argv[-1])
