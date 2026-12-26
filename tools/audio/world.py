"""The valley. All of its wind is breath, so every bed is slow, uneven and has long quiet troughs."""
import numpy as np

from creature import bubble, level
from dsp import *
from registry import sound

WIND_SECONDS = 24.0


def gusts(rng, rate=0.16, depth=0.45):
    """Slow level curve, periodic over the loop. The runtime adds the breath-linked swell on top."""
    n = samples(WIND_SECONDS)
    return np.clip(1 + depth * slow_random(n, rate, rng, True) + depth * 0.4 * slow_random(n, 0.7, rng, True), 0.12, 2.6)


def gusty_noise(rng, layers, rate=0.16, depth=0.45):
    """layers: (centre Hz, octaves, gain, how much the centre rises with a gust)."""
    gust = gusts(rng, rate, depth)
    at = lambda t: gust[np.minimum((t * SR).astype(int), len(gust) - 1)]
    def shape(t, f):
        g = at(t)
        return sum(gain * g ** (1 + 0.5 * i) * bell_curve(f, centre * g**rise, octaves) for i, (centre, octaves, gain, rise) in enumerate(layers))
    return shaped_noise(WIND_SECONDS, shape, rng, channels=2, loop=True, size=4096), gust


@sound("world/wind/open", "wind", loop=True)
def wind_open(rng, variant):
    """Broad evening air over a meadow: mostly low, no whistle."""
    out, _ = gusty_noise(rng, [(170, 1.3, 1.0, 0.35), (620, 1.1, 0.2, 0.5), (2400, 1.0, 0.03, 0.4)])
    return level(out, 0.85)


@sound("world/wind/grass", "wind", loop=True)
def wind_grass(rng, variant):
    """Waist-high dry grass: a hiss made of countless small contacts, travelling left to right as fronts pass."""
    n = samples(WIND_SECONDS)
    channels = []
    shared = slow_random(n, 0.22, rng, True)
    for side in range(2):
        gust = np.clip(1 + 0.6 * np.roll(shared, side * samples(0.7)) + 0.25 * slow_random(n, 0.9, rng, True), 0.08, 3)
        at = lambda t: gust[np.minimum((t * SR).astype(int), n - 1)]
        hiss = shaped_noise(WIND_SECONDS, lambda t, f: at(t) * (0.8 * bell_curve(f, 3300 * at(t) ** 0.22, 0.85) + 0.35 * bell_curve(f, 1200, 0.7) + 0.3 * bell_curve(f, 6800, 0.6)), rng, loop=True, size=2048)
        blades = [fade(bandpass(rng.standard_normal(samples(0.03)), c * 0.8, c * 1.25) * np.exp(-timeline(0.03) / 0.004), 0.0005, 0.01) for c in (1800, 2600, 3700, 5200)]
        ticks = scatter(WIND_SECONDS, lambda _: 210 * gust**1.6, blades, rng, loop=True, amplitude=lambda _: gust, spread=0.9)
        channels.append(level(hiss, 1) + 0.5 * level(ticks, 1))
    return level(np.stack(channels, 1), 0.85)


@sound("world/wind/high", "wind", loop=True)
def wind_high(rng, variant):
    """Shoulder height and above. Thinner, faster, buffets, with air parting on a stone edge."""
    out, gust = gusty_noise(rng, [(300, 1.2, 0.9, 0.5), (1100, 0.9, 0.35, 0.6), (3600, 0.9, 0.07, 0.4)], rate=0.3, depth=0.55)
    n = len(out)
    buffet = np.clip(1 + 0.5 * slow_random(n, 5, rng, True) * np.minimum(gust, 1.6), 0.15, 2.6)
    thump = shaped_noise(WIND_SECONDS, lambda _, f: bell_curve(f, 62, 0.8), rng, channels=2, loop=True, size=4096) * (np.maximum(buffet - 1, 0) ** 1.4)[:, None]
    return level(level(out * (0.6 + 0.4 * buffet)[:, None], 1) + 0.5 * level(thump, 1), 0.85)


@sound("world/wind/ruins", "wind", loop=True)
def wind_ruins(rng, variant):
    """Doorways and broken arches whistling. The openings are, of course, tuned."""
    out, gust = gusty_noise(rng, [(260, 1.2, 0.5, 0.4)], rate=0.2, depth=0.6)
    n = len(out)
    whistles = np.zeros((n, 2))
    for ratio, gain in ((3, 0.8), (4, 1.0), (4.8, 0.7), (6, 0.5), (8, 0.25)):
        level_curve = np.clip(slow_random(n, 0.24, rng, True) + 0.1, 0, 2.5) * gust
        wander = 1 + 0.018 * slow_random(n, 0.8, rng, True)
        carrier_phase = np.cumsum(PRIME * ratio * wander) / SR
        carrier_phase *= np.round(carrier_phase[-1]) / carrier_phase[-1]
        # A narrow noise band around the note: the breathy, unstable pitch of an edge tone.
        real, imaginary = (lowpass(rng.standard_normal(n), 14, 2, loop=True) for _ in range(2))
        tone = real * np.cos(TAU * carrier_phase) - imaginary * np.sin(TAU * carrier_phase)
        whistles += pan(level(tone, 1) * level_curve * gain, rng.uniform(-0.8, 0.8))
    return level(level(out, 1) * 0.6 + level(whistles, 1) * 0.6, 0.85)


@sound("world/wind/body", "wind", loop=True)
def wind_body(rng, variant):
    """Air past the ears while clinging to something that moves. Close, buffeting, almost no space in it."""
    out, gust = gusty_noise(rng, [(130, 1.0, 1.0, 0.6), (480, 1.0, 0.45, 0.7), (1700, 0.8, 0.10, 0.6)], rate=0.5, depth=0.35)
    flutter = np.stack([np.clip(1 + 0.55 * slow_random(len(out), 9, rng, True), 0.1, 2.5) for _ in range(2)], 1)
    return level(out * flutter, 0.85)


@sound("world/rustle", "world", variants=6)
def grass_rustle(rng, variant):
    """A person wading through straw."""
    seconds = 0.9
    middle = rng.uniform(0.25, 0.4)
    hiss = shaped_noise(seconds, lambda t, f: np.exp(-0.5 * ((t - middle) / 0.14) ** 2) * (bell_curve(f, 3000 + 1400 * t, 0.9) + 0.4 * bell_curve(f, 1100, 0.6)), rng, size=512)
    blades = [bandpass(rng.standard_normal(samples(0.02)), c * 0.8, c * 1.2) * np.exp(-timeline(0.02) / 0.003) for c in (2100, 3100, 4400)]
    ticks = scatter(seconds, lambda t: 300 * np.exp(-((t - middle) / 0.17) ** 2), blades, rng, spread=1)
    return fade(level(level(hiss, 1) + 0.6 * level(ticks, 1), 0.8), 0.03, 0.2)


@sound("world/water", "wind", loop=True)
def water_lap(rng, variant):
    """A shallow lake edge: small waves folding over sand, not a sea."""
    seconds = 24.0
    n = samples(seconds)
    out = np.zeros((n, 2))
    at = 0.0
    while at < seconds - 0.6:
        length = rng.uniform(1.2, 2.4)
        wave = shaped_noise(length, lambda t, f: np.sin(np.pi * np.clip(t / length, 0, 1) ** 0.6) ** 2 * (0.7 * bell_curve(f, 640 + 300 * np.sin(np.pi * t / length), 0.9) + 0.25 * bell_curve(f, 2900, 0.9)), rng, size=1024)
        place(out, pan(wave, rng.uniform(-0.8, 0.8)), at, rng.uniform(0.25, 0.8), loop=True)
        for _ in range(rng.integers(3, 11)):
            place(out, pan(bubble(rng.uniform(320, 1500), rng, 1.3), rng.uniform(-0.8, 0.8)), at + rng.uniform(0.1, length), rng.uniform(0.05, 0.3), loop=True)
        at += rng.uniform(0.5, 1.7)
    bed = shaped_noise(seconds, lambda _, f: bell_curve(f, 420, 1.2) + 0.2 * bell_curve(f, 2600, 0.9), rng, channels=2, loop=True)
    return level(level(out, 1) + 0.10 * level(bed, 1), 0.85)


# ---------------------------------------------------------------- birds
def chirp(rng, points, seconds, harmonics=(1.0, 0.16, 0.05), airy=0.05):
    n = samples(seconds)
    frequency = curve([(u * seconds, f) for u, f in points], n) * (1 + 0.004 * slow_random(n, 60, rng))
    phase = np.cumsum(frequency) / SR
    envelope = np.sin(np.pi * np.linspace(0, 1, n) ** 0.7) ** 1.2
    out = sum(a * np.sin(TAU * phase * (k + 1)) for k, a in enumerate(harmonics)) * envelope
    return out + airy * highpass(rng.standard_normal(n), 2500) * envelope


@sound("world/bird", "world", variants=7)
def bird_call(rng, variant):
    """White cliff birds and one small meadow bird. Invented species: high, sparse, slightly lonely."""
    seconds = 2.6
    out = np.zeros(samples(seconds))
    if variant < 3:  # cliff bird: falling mew, tierce apart
        top = [1480, 1320, 1580][variant]
        for i in range(1 + variant):
            place(out, chirp(rng, [(0, top * 0.86), (0.15, top * 1.05), (0.5, top), (1, top / 1.2)], rng.uniform(0.38, 0.55), (1, 0.42, 0.24, 0.1), 0.02), 0.05 + i * rng.uniform(0.55, 0.7), 0.9 - 0.2 * i)
    elif variant < 6:  # meadow bird: a short phrase of quick notes
        base = PRIME * 2 ** rng.choice([5, 5]) * [1, 1.2, 1.5][variant - 3]
        at = 0.05
        for _ in range(rng.integers(4, 9)):
            f = base * rng.choice([1, 1.125, 1.2, 1.333, 1.5])
            length = rng.uniform(0.05, 0.13)
            place(out, chirp(rng, [(0, f * rng.uniform(0.85, 1.25)), (0.4, f), (1, f * rng.uniform(0.85, 1.2))], length), at, rng.uniform(0.4, 1))
            at += length + rng.uniform(0.03, 0.14)
    else:  # one long thin whistle
        place(out, chirp(rng, [(0, 2600), (0.3, 2636), (0.8, 2636), (1, 2350)], 1.1, (1, 0.05), 0.02), 0.05, 0.8)
    return fade(level(out, 0.8), 0.002, 0.3)


@sound("world/wings", "world", variants=3)
def wing_scatter(rng, variant):
    """Dozens of birds leaving at once."""
    seconds = 4.5
    out = np.zeros((samples(seconds), 2))
    for _ in range(15):
        start = abs(rng.normal(0, 0.4)) + 0.02
        rate, side = rng.uniform(8.5, 13), rng.uniform(-1, 1)
        beats = int(rng.uniform(7, 22))
        near = rng.uniform(0.25, 1) ** 2
        for beat in range(beats):
            at = start + beat / rate * (1 + 0.012 * beat)
            if at > seconds - 0.3:
                break
            flap = shaped_noise(0.09, lambda t, f: np.exp(-0.5 * ((t - 0.028) / 0.012) ** 2) * (bell_curve(f, 820, 1.0) + 0.35 * bell_curve(f, 3000, 0.8)), rng, size=256)
            place(out, pan(flap, np.clip(side + beat * 0.03, -1, 1)), at, near * np.exp(-beat / 9))
    for _ in range(5):
        f = rng.uniform(1300, 1900)
        place(out, pan(chirp(rng, [(0, f * 0.9), (0.2, f), (1, f * 0.8)], rng.uniform(0.16, 0.3), (1, 0.5, 0.3), 0.03), rng.uniform(-1, 1)), rng.uniform(0.1, 2.2), rng.uniform(0.15, 0.4))
    return fade(level(out.mean(axis=1), 0.85), 0.005, 1.2)


@sound("world/unease", "wind", loop=True)
def sky_unease(rng, variant):
    """Under everything, from the north, barely there: two very high thin tones that never settle and one far below.

    Not the score's sky tone. This is the eyelid.
    """
    seconds = 24.0
    n = samples(seconds)
    t = timeline(seconds)
    out = np.zeros((n, 2))
    for f, gain, side in ((PRIME * 16 * 1.06, 0.3, -0.5), (PRIME * 16 * 1.0667 * 1.004, 0.3, 0.5), (PRIME * 11.3, 0.2, 0.0), (HUM * 0.94 * 2, 0.8, 0)):
        f = np.round(f * seconds) / seconds
        swell = np.clip(0.4 + 0.5 * slow_random(n, 0.17, rng, True), 0, 2)
        out += pan(np.sin(TAU * f * t + 1.2 * slow_random(n, 0.4, rng, True)) * swell * gain, side)
    air = shaped_noise(seconds, lambda _, f: bell_curve(f, 5200, 0.25), rng, channels=2, loop=True, size=4096)
    return level(level(out, 1) + 0.12 * level(air, 1), 0.85)


# ---------------------------------------------------------------- spaces (played through convolvers, not directly)
@sound("space/valley", "space", impulse=True)
def space_valley(rng, variant):
    return valley_ir(rng)


@sound("space/ribcage", "space", impulse=True)
def space_ribcage(rng, variant):
    return ribcage_ir(rng)
