"""Signal kit for TOLL. Everything is synthesised here from noise, sinusoids and models of how things vibrate.

Conventions: 48 kHz, float64 arrays shaped (samples,) or (samples, 2), linear amplitude, times in seconds.
"""
from __future__ import annotations

import numpy as np
from scipy import signal

SR = 48000
TAU = 2 * np.pi

# ---------------------------------------------------------------- tuning: the bell is the tuning system of the game
HUM = 41.2  # E1
PRIME = HUM * 2
#: Partial ratios relative to the prime. The score should use the same just ratios so it never beats against the bell.
PARTIALS = {"hum": 0.5, "prime": 1.0, "tierce": 1.2, "quint": 1.5, "nominal": 2.0}


# ---------------------------------------------------------------- basics
def samples(seconds: float) -> int:
    return int(round(seconds * SR))


def timeline(seconds: float) -> np.ndarray:
    return np.arange(samples(seconds)) / SR


def db(value: float) -> float:
    return 10.0 ** (value / 20.0)


def curve(points, length: int, power: float = 1.0) -> np.ndarray:
    """Piecewise curve through (time, value) points, smoothstepped between them so nothing has a corner."""
    times = np.array([p[0] for p in points], float) * SR
    values = np.array([p[1] for p in points], float)
    n = np.arange(length, dtype=float)
    index = np.clip(np.searchsorted(times, n, side="right") - 1, 0, len(times) - 2)
    span = np.maximum(times[index + 1] - times[index], 1.0)
    u = np.clip((n - times[index]) / span, 0, 1)
    u = u * u * (3 - 2 * u)
    out = values[index] + (values[index + 1] - values[index]) * u
    return out ** power if power != 1.0 else out


def fade(x: np.ndarray, start: float = 0.002, end: float = 0.02) -> np.ndarray:
    x = np.array(x, float)
    a, b = min(samples(start), len(x) // 2), min(samples(end), len(x) // 2)
    shape = (-1,) + (1,) * (x.ndim - 1)
    if a:
        x[:a] *= (0.5 - 0.5 * np.cos(np.pi * np.arange(a) / a)).reshape(shape)
    if b:
        x[-b:] *= (0.5 + 0.5 * np.cos(np.pi * (np.arange(b) + 1) / b)).reshape(shape)
    return x


def slow_random(length: int, rate: float, rng, loop: bool = False) -> np.ndarray:
    """Smooth random curve, unit variance, about `rate` changes per second. Periodic when loop is set."""
    count = max(4, int(round(length / SR * rate)))
    knots = rng.standard_normal(count if loop else count + 4)
    position = np.arange(length) * (count / length)
    i = position.astype(int)
    u = position - i
    if not loop:
        i = i + 1
    size = len(knots)
    p0, p1, p2, p3 = (knots[(i + o) % size] for o in (-1, 0, 1, 2))
    return 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u**2 + (3 * p1 - p0 - 3 * p2 + p3) * u**3)


def place(buffer: np.ndarray, sound: np.ndarray, at: float, gain=1.0, loop: bool = False) -> None:
    """Add `sound` into `buffer` at a time. In loop mode tails wrap to the beginning, which is what makes stems seamless."""
    start, n = samples(at), len(buffer)
    if buffer.ndim == 2 and sound.ndim == 1:
        sound = sound[:, None]
    if loop:
        position = start % n
        offset = 0
        while offset < len(sound):
            count = min(n - position, len(sound) - offset)
            buffer[position:position + count] += sound[offset:offset + count] * gain
            offset += count
            position = 0
        return
    if start < 0:
        sound, start = sound[-start:], 0
    count = min(n - start, len(sound))
    if count > 0:
        buffer[start:start + count] += sound[:count] * gain


def pan(mono: np.ndarray, position: float) -> np.ndarray:
    angle = (np.clip(position, -1, 1) + 1) * np.pi / 4
    return np.stack([mono * np.cos(angle), mono * np.sin(angle)], axis=1)


# ---------------------------------------------------------------- filters
def _sos(x, sos, loop=False):
    if loop:  # run the last seconds first so the filter state at the seam matches
        lead = min(len(x), SR * 2)
        y = signal.sosfilt(sos, np.concatenate([x[-lead:], x]), axis=0)
        return y[lead:]
    return signal.sosfilt(sos, x, axis=0)


def lowpass(x, cutoff, order=2, loop=False):
    return _sos(x, signal.butter(order, min(cutoff, SR * 0.49), "low", fs=SR, output="sos"), loop)


def highpass(x, cutoff, order=2, loop=False):
    return _sos(x, signal.butter(order, cutoff, "high", fs=SR, output="sos"), loop)


def bandpass(x, low, high, order=2, loop=False):
    return _sos(x, signal.butter(order, [low, min(high, SR * 0.49)], "band", fs=SR, output="sos"), loop)


def peaking(x, frequency, gain_db, q=1.0, loop=False):
    a = 10 ** (gain_db / 40)
    w = TAU * frequency / SR
    alpha = np.sin(w) / (2 * q)
    b = np.array([1 + alpha * a, -2 * np.cos(w), 1 - alpha * a])
    d = np.array([1 + alpha / a, -2 * np.cos(w), 1 - alpha / a])
    return _sos(x, np.concatenate([b / d[0], d / d[0]])[None, :], loop)


def bell_curve(f, centre, octaves):
    return np.exp(-0.5 * (np.log2(np.maximum(f, 1e-3) / centre) / octaves) ** 2)


def soft_clip(x, drive=1.0):
    return np.tanh(x * drive) / np.tanh(drive)


# ---------------------------------------------------------------- generators
def shaped_noise(seconds, shape, rng, channels=1, loop=False, size=2048):
    """Noise whose spectrum changes in time: shape(t, f) -> linear magnitude, t is (frames, 1) and f is (1, bins).

    Overlap-add with hop size/4. With loop=True framing is circular, so the texture has no seam at all.
    """
    hop = size // 4
    n = samples(seconds)
    total = int(np.ceil(n / hop)) * hop if not loop else n
    if loop and n % hop:
        raise ValueError(f"loop length {n} is not a multiple of {hop}")
    padded = total if loop else total + 2 * size
    frames = padded // hop
    window = np.hanning(size + 1)[:size]
    starts = np.arange(frames) * hop
    index = (starts[:, None] + np.arange(size)[None, :]) % padded
    centres = (starts + size / 2 - (0 if loop else size)) / SR
    if loop:
        centres = centres % seconds
    gains = shape(np.maximum(centres, 0)[:, None], np.fft.rfftfreq(size, 1 / SR)[None, :])
    outputs = []
    for _ in range(channels):
        white = rng.standard_normal(padded)
        blocks = np.fft.irfft(np.fft.rfft(white[index] * window, axis=1) * gains, size, axis=1) * window
        out = np.bincount(index.ravel(), weights=blocks.ravel(), minlength=padded)
        out /= 1.5  # sum of hann^2 at 75% overlap
        outputs.append(out if loop else out[size:size + n])
    return outputs[0] if channels == 1 else np.stack(outputs, axis=1)


def modal(frequencies, amplitudes, decay_times, seconds, rng=None, attack=0.0, doublet=0.0):
    """Sum of decaying modes. decay_times are T60. `doublet` splits each mode by that many Hz, giving slow beating."""
    t = timeline(seconds)
    out = np.zeros(len(t))
    frequencies = np.atleast_1d(frequencies)
    amplitudes = np.broadcast_to(amplitudes, frequencies.shape)
    decay_times = np.broadcast_to(decay_times, frequencies.shape)
    attack = np.broadcast_to(attack, frequencies.shape)
    for f, a, t60, rise in zip(frequencies, amplitudes, decay_times, attack):
        if f >= SR * 0.46 or a == 0:
            continue
        count = min(len(t), samples(t60 * 1.35) + 1)
        tt = t[:count]
        phase = 0.0 if rng is None else rng.uniform(0, TAU)
        if doublet:
            split = doublet * (1 if rng is None else rng.uniform(0.3, 1.7)) / 2
            weight = 0.75 if rng is None else rng.uniform(0.68, 0.86)  # uneven pair: the tail breathes, it never goes out
            wave = weight * np.sin(TAU * (f - split) * tt + phase) + (1 - weight) * np.sin(TAU * (f + split) * tt + phase)
        else:
            wave = np.sin(TAU * f * tt + phase)
        envelope = np.exp(-6.9078 * tt / t60)
        if rise > 0:
            envelope = envelope * (1 - np.exp(-tt / rise))
        out[:count] += a * envelope * wave
    return out


def stone_body(size, rng, seconds=0.5, count=26, brightness=1.0, ring=1.0):
    """Impulse response of a lump of limestone. size 1 = a fist, 10 = a boulder, 60 = a limb. Dull, dense, quickly damped."""
    low = 900.0 / size**0.72
    high = min(9500.0, low * 40)
    f = np.sort(low * (high / low) ** (rng.random(count) ** 0.85))
    t60 = ring * np.clip(0.11 * size**0.42 * (low / f) ** 0.55, 0.008, seconds) * rng.uniform(0.6, 1.4, count)
    a = (low / f) ** (0.62 / brightness) * rng.uniform(0.3, 1.0, count)
    out = modal(f, a, t60, seconds, rng)
    t = timeline(seconds)
    burst = highpass(rng.standard_normal(len(t)), min(low * 2, 4000)) * np.exp(-t / (0.0016 * size**0.35))
    return fade(out / np.sqrt(np.sum(out**2) + 1e-12) + 0.3 * brightness * burst / np.sqrt(np.sum(burst**2) + 1e-12), 0.0, 0.02)


def scatter(seconds, density, grains, rng, loop=False, amplitude=1.0, spread=1.0):
    """Granular texture: random micro-impacts. density(t) is impacts per second, `amplitude(t)` their strength.

    Strengths are log-normal with `spread`: many small, a few large, as in anything that crumbles.
    """
    n = samples(seconds)
    t = np.arange(n) / SR
    rate = np.broadcast_to(density(t) if callable(density) else density, (n,))
    strength = np.broadcast_to(amplitude(t) if callable(amplitude) else amplitude, (n,))
    hits = np.flatnonzero(rng.random(n) < rate / SR)
    size = np.exp(np.minimum(rng.standard_normal(len(hits)), 2.1) * spread - spread**2 / 2)  # capped: no lone gunshots
    values = size * strength[hits] * rng.choice([-1, 1], len(hits))
    which = rng.integers(0, len(grains), len(hits))
    out = np.zeros(n)
    for g, grain in enumerate(grains):
        train = np.zeros(n)
        np.add.at(train, hits[which == g], values[which == g])
        out += convolve(train, grain, loop)[:n]
    return out


def convolve(x, impulse, loop=False):
    if loop:
        n = len(x)
        folded = np.zeros((n,) + impulse.shape[1:])
        for start in range(0, len(impulse), n):
            part = impulse[start:start + n]
            folded[:len(part)] += part
        a, b = np.fft.rfft(x, axis=0), np.fft.rfft(folded, axis=0)
        if x.ndim == 1 and folded.ndim == 2:
            a = a[:, None]
        if x.ndim == 2 and folded.ndim == 1:
            b = b[:, None]
        return np.fft.irfft(a * b, n, axis=0)
    if x.ndim == 1 and impulse.ndim == 2:
        x = x[:, None]
    if x.ndim == 2 and impulse.ndim == 1:
        impulse = impulse[:, None]
    return signal.oaconvolve(x, impulse, axes=0)


def formant_voice(frequency, formant_gain, rng, roughness=0.0, breath=0.0, max_harmonics=60, block=256):
    """Harmonic source seen through a moving resonance curve: formant_gain(t, f) -> linear gain, vectorised.

    `breath` is the level of the noise relative to the tone. Amplitudes are evaluated every `block` samples and interpolated, so filters may be arbitrarily sharp and still glide.
    """
    n = len(frequency)
    phase = np.cumsum(frequency) / SR
    knots = np.arange(0, n + block, block)
    knot_frequency = np.interp(knots, np.arange(n), frequency)
    knot_times = knots / SR
    out = np.zeros(n)
    grid = np.arange(n)
    for k in range(1, max_harmonics + 1):
        f = knot_frequency * k
        if f.min() > SR * 0.42:
            break
        gain = formant_gain(knot_times, f) * (f < SR * 0.42)
        if gain.max() < 1e-5:
            continue
        gain = gain * (1 + roughness * 0.5 * slow_random(len(knots), 7.0 * block, rng))
        out += np.interp(grid, knots, gain) * np.sin(TAU * (phase * k) + rng.uniform(0, TAU))
    if breath:
        seconds = n / SR
        def curve_fn(t, f):
            return formant_gain(t, np.broadcast_to(f, (len(t), f.shape[1])))
        air = shaped_noise(seconds, curve_fn, rng, size=4096)[:n]
        out += breath * air * np.sqrt(np.mean(out**2) / (np.mean(air**2) + 1e-12))
    return out


# ---------------------------------------------------------------- spaces
def impulse_response(seconds, t60, rng, predelay=0.0, density_rise=0.03, reflections=(), brightness=lambda f: 1.0, channels=2):
    """Synthetic room. t60(f) seconds; reflections = [(time, gain, lowpass Hz, diffusion seconds)]."""
    def decay(t, f):
        return np.exp(-6.9078 * t / t60(f)) * (1 - np.exp(-t / density_rise)) * brightness(f)
    tail = shaped_noise(seconds, decay, rng, channels, size=1024)
    out = np.zeros((samples(seconds + predelay), channels))
    out[samples(predelay):] = tail[: len(out) - samples(predelay)].reshape(-1, channels)
    for time, gain, cutoff, diffusion in reflections:
        for c in range(channels):
            length = max(diffusion, 0.0008)
            burst = rng.standard_normal(samples(length * 5)) * np.exp(-timeline(length * 5) / length)
            burst = lowpass(burst, cutoff)
            burst /= np.sqrt(np.sum(burst**2)) + 1e-12
            place(out[:, c], burst, max(0.0, time * (1 + rng.uniform(-0.012, 0.012))), gain)
    out = fade(out, 0.0, seconds * 0.12)
    return out / np.sqrt(np.sum(out**2) / channels)


def valley_ir(rng):
    """Outdoors: no close walls, a cliff 170 m west, pillars, then far ridges answering late and dull."""
    return impulse_response(
        5.6, lambda f: np.clip(5.4 * (300 / np.maximum(f, 60)) ** 0.42, 0.5, 6.0), rng, 0.02, 0.35,
        [(0.31, 0.16, 3800, 0.012), (0.52, 0.12, 3000, 0.02), (0.98, 0.42, 2200, 0.05), (1.32, 0.22, 1700, 0.09),
         (2.15, 0.26, 1100, 0.16), (3.3, 0.16, 700, 0.3)],
        lambda f: 1 / (1 + (f / 1500) ** 1.3))


def ribcage_ir(rng):
    """Inside the chest: stone vaults 8-12 m apart and one great bronze bell humming along."""
    room = impulse_response(
        3.0, lambda f: np.clip(2.6 * (250 / np.maximum(f, 80)) ** 0.33, 0.35, 3.0), rng, 0.004, 0.012,
        [(0.021, 0.5, 5200, 0.0012), (0.029, 0.42, 4600, 0.0015), (0.037, 0.36, 4200, 0.002), (0.052, 0.3, 3600, 0.003),
         (0.071, 0.22, 3000, 0.005)],
        lambda f: 1 / (1 + (f / 2600) ** 1.1))
    ratios = np.array([1, 1.2, 1.5, 2, 3, 4.1])
    for c in range(2):
        hum = modal(PRIME * ratios * rng.uniform(0.999, 1.001, 6), [0.7, 0.6, 0.6, 0.8, 0.4, 0.3], 2.6, len(room) / SR, rng, attack=0.05)
        room[:, c] += hum * 0.011
    return fade(room, 0, 0.3) / np.sqrt(np.sum(room**2) / 2)


# ---------------------------------------------------------------- measuring
def _k_weight(x):
    # ITU-R BS.1770 coefficients at 48 kHz
    shelf = np.array([[1.53512485958697, -2.69169618940638, 1.19839281085285, 1, -1.69065929318241, 0.73248077421585]])
    high = np.array([[1.0, -2.0, 1.0, 1, -1.99004745483398, 0.99007225036621]])
    return signal.sosfilt(np.vstack([shelf, high]), x, axis=0)


def momentary(x, window=0.4, hop=0.1):
    """Momentary loudness (LUFS) curve. Short sounds are padded so a click is judged over the same 400 ms as the ear."""
    x = x if x.ndim == 2 else x[:, None]
    x = np.concatenate([x, np.zeros((samples(window), x.shape[1]))])
    energy = np.cumsum(np.vstack([np.zeros((1, x.shape[1])), _k_weight(x) ** 2]), axis=0)
    w, h = samples(window), samples(hop)
    starts = np.arange(0, len(x) - w + 1, h)
    power = ((energy[starts + w] - energy[starts]) / w).sum(axis=1)
    return -0.691 + 10 * np.log10(power + 1e-12)


def integrated(x):
    curve_ = momentary(x)
    kept = curve_[curve_ > -70]
    if not len(kept):
        return -120.0
    gate = 10 * np.log10(np.mean(10 ** (kept / 10))) - 10
    kept = kept[kept > gate]
    return float(10 * np.log10(np.mean(10 ** (kept / 10))))


def crest(x):
    return float(20 * np.log10(np.abs(x).max() / (np.sqrt(np.mean(x**2)) + 1e-12) + 1e-12))
