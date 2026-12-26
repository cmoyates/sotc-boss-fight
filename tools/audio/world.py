"""The valley. All of its wind is breath, so every bed is slow, uneven and has long quiet troughs."""
import numpy as np

from creature import droplets, level, rubble, skid
from dsp import *
from registry import sound

WIND_SECONDS = 24.0


@sound("world/debris", "world", variants=9)
def masonry(rng, variant):
    """Three sizes, three takes each. One edge bites, the slab rocks flat, a few chips run on."""
    tier = variant // 3
    size = [7, 23, 65][tier] * rng.uniform(0.85, 1.18)
    seconds = [0.44, 0.72, 1.15][tier]
    out = np.zeros(samples(seconds))
    place(out, rubble(size, rng), 0, 0.85)
    rock = rng.uniform(0.018, 0.055) * (1 + tier)
    place(out, level(stone_body(size, rng, seconds, ring=0.65)), rock, 0.7)
    place(out, skid(seconds * 0.62, size, rng), rock, 0.28)
    for _ in range(4 + tier):
        place(out, rubble(rng.uniform(0.5, 5), rng), rng.uniform(rock, seconds * 0.8), rng.uniform(0.04, 0.18))
    if tier:
        impact = modal([54, 77, 108, 151], [1, 0.8, 0.6, 0.3], [0.6, 0.5, 0.3, 0.22], seconds, rng, attack=0.005)
        place(out, level(impact), rock, 0.4 * tier)
    return fade(out, 0.0004, 0.1)


@sound("world/plunge", "world", variants=3)
def plunge(rng, variant):
    """The slap is short. The hole in the water takes much longer to close."""
    seconds = 2.0
    close = rng.uniform(0.32, 0.64)
    wave = shaped_noise(seconds, lambda t, f: np.exp(-t / 0.07) * bell_curve(f, 210, 1.4)
                        + np.interp(t, [0, 0.09, 0.7], [0, 0.42, 0]) * bell_curve(f, 1350, 1.3)
                        + np.interp(t, [0.16, close, 1.95], [0, 0.7, 0]) * bell_curve(f, 310, 1.2), rng, size=1024)
    bubbles = droplets(seconds, 180, 72, 540, rng, close, 0.18)
    spray = droplets(seconds, 300, 800, 4100, rng, close + 0.22, 0.25)
    return fade(level(wave) + 0.35 * level(bubbles) + 0.12 * level(spray), 0.001, 0.45)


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
    """Waist-high dry grass. Mostly the slow lean and return of whole stalks; the dry hiss rides on top only as a front passes."""
    n = samples(WIND_SECONDS)
    channels = []
    shared = slow_random(n, 0.2, rng, True)
    for side in range(2):
        gust = np.clip(1 + 0.5 * np.roll(shared, side * samples(0.7)) + 0.18 * slow_random(n, 0.7, rng, True), 0.15, 2.4)
        at = lambda t: gust[np.minimum((t * SR).astype(int), n - 1)]
        lean = shaped_noise(WIND_SECONDS, lambda t, f: at(t) * bell_curve(f, 620 * at(t) ** 0.3, 0.95), rng, loop=True, size=4096)
        lean *= np.clip(1 + 0.35 * slow_random(n, 1.9, rng, True), 0.2, 2)
        hiss = shaped_noise(WIND_SECONDS, lambda t, f: at(t) ** 1.7 * (bell_curve(f, 2100 * at(t) ** 0.2, 0.75) + 0.12 * bell_curve(f, 4600, 0.6)), rng, loop=True, size=2048)
        blades = [fade(bandpass(rng.standard_normal(samples(0.06)), c * 0.75, c * 1.3) * np.exp(-timeline(0.06) / 0.011), 0.002, 0.02) for c in (700, 1100, 1700, 2600)]
        contacts = scatter(WIND_SECONDS, lambda _: 60 * gust**1.6, blades, rng, loop=True, amplitude=lambda _: gust, spread=1.0)
        channels.append(level(lean, 1) + 0.42 * level(hiss, 1) + 0.28 * level(contacts, 1))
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
    """Air pouring round something you are pressed against. Close and dark. The large swells are left to the creature's own movement."""
    out, gust = gusty_noise(rng, [(140, 1.0, 1.0, 0.4), (430, 1.0, 0.5, 0.5), (1300, 0.8, 0.10, 0.5)], rate=0.4, depth=0.22)
    pressure = np.stack([1 + 0.32 * np.tanh(slow_random(len(out), 3.2, rng, True)) + 0.12 * np.tanh(slow_random(len(out), 7, rng, True)) for _ in range(2)], 1)
    return level(out * pressure, 0.85)


@sound("world/rustle", "world", variants=6)
def grass_rustle(rng, variant):
    """Straw closing again behind a person: a long soft swish, and a few stalks near enough to touch."""
    seconds = 1.3
    middle = rng.uniform(0.35, 0.6)
    width = rng.uniform(0.16, 0.26)
    swish = shaped_noise(seconds, lambda t, f: np.exp(-0.5 * ((t - middle) / width) ** 2) * (bell_curve(f, 950 + 500 * t, 0.9) + 0.22 * bell_curve(f, 2600, 0.7)), rng, size=1024)
    out = level(swish, 1)
    for _ in range(rng.integers(3, 8)):
        c = rng.uniform(900, 2800)
        stalk = fade(bandpass(rng.standard_normal(samples(0.09)), c * 0.8, c * 1.25) * np.exp(-timeline(0.09) / rng.uniform(0.008, 0.022)), 0.002, 0.03)
        place(out, level(stalk, 1), np.clip(rng.normal(middle, width), 0.02, seconds - 0.2), rng.uniform(0.12, 0.6))
    return fade(level(out, 0.8), 0.05, 0.3)


@sound("world/water", "wind", loop=True)
def water_lap(rng, variant):
    """A lake in light wind. Small waves break where they like, near and far; close to shore something wet is touched now and then."""
    seconds = 24.0
    n = samples(seconds)
    out = np.zeros((n, 2))
    at = 0.0
    while at < seconds - 0.4:
        far = rng.uniform(0, 1) ** 0.7  # 0 at your feet, 1 across the bay
        length = rng.uniform(1.4, 2.6) + 1.4 * far
        crest = rng.uniform(0.3, 0.5)
        def shape(t, f):
            u = np.clip(t / length, 0, 1)
            body = np.where(u < crest, (u / crest) ** 2, np.exp(-(u - crest) * 4.2) * (1 - u) ** 0.5)
            return body * (bell_curve(f, (430 + 260 * u) * (1 - 0.35 * far), 1.0) + 0.2 * (1 - far) ** 1.5 * bell_curve(f, 1900, 0.9))
        wave = level(shaped_noise(length, shape, rng, size=1024), 1)
        side = rng.uniform(-0.8, 0.8)
        place(out, pan(wave, side), at, rng.uniform(0.5, 1) * (1 - 0.72 * far), loop=True)
        if far < 0.4:  # the edge of it runs up over pebbles: wet noise, no single drop
            fizz = droplets(length, 220, 900, 3800, rng, centre=length * (crest + 0.16), width=length * 0.12)
            place(out, pan(level(fizz, 1), side), at, 0.10 * (1 - far), loop=True)
        at += rng.exponential(0.75) + 0.2
    for _ in range(9):
        click = burst_of_water(rng)
        place(out, pan(click, rng.uniform(-0.9, 0.9)), rng.uniform(0, seconds), rng.uniform(0.03, 0.09), loop=True)
    bed = shaped_noise(seconds, lambda _, f: bell_curve(f, 330, 1.2), rng, channels=2, loop=True)
    return level(level(out, 1) + 0.10 * level(bed, 1), 0.85)


def burst_of_water(rng):
    """A wet click: too short to have a pitch."""
    seconds = 0.05
    c = rng.uniform(700, 1900)
    return level(fade(bandpass(rng.standard_normal(samples(seconds)), c * 0.6, c * 1.6) * np.exp(-timeline(seconds) / rng.uniform(0.003, 0.007)), 0.001, 0.01), 1)


# ---------------------------------------------------------------- birds
def chirp(rng, points, seconds, harmonics=(1.0, 0.16, 0.05), airy=0.05, attack=0.7):
    """`attack` below 0.7 begins suddenly, above it leans in."""
    n = samples(seconds)
    frequency = curve([(u * seconds, f) for u, f in points], n) * (1 + 0.004 * slow_random(n, 60, rng))
    phase = np.cumsum(frequency) / SR
    envelope = np.sin(np.pi * np.linspace(0, 1, n) ** attack) ** 1.2
    out = sum(a * np.sin(TAU * phase * (k + 1)) for k, a in enumerate(harmonics)) * envelope
    return out + airy * highpass(rng.standard_normal(n), 2500) * envelope


@sound("world/bird", "world", variants=7)
def bird_call(rng, variant):
    """White cliff birds and one small meadow bird. Invented species: high, sparse, slightly lonely."""
    seconds = 2.6
    out = np.zeros(samples(seconds))
    if variant < 3:  # cliff bird: a falling mew. Each has its own way in: a cough of air, a catch, a slow lean.
        top = [1480, 1260, 1640][variant]
        for i in range(1 + variant):
            length = rng.uniform(0.34, 0.62)
            note = [
                [(0, top * 0.70), (0.08, top * 1.02), (0.4, top), (1, top / 1.25)],
                [(0, top * 1.12), (0.1, top * 0.94), (0.22, top * 1.04), (1, top / 1.33)],
                [(0, top * 0.93), (0.5, top * 1.03), (1, top / 1.15)],
            ][(variant + i) % 3]
            at = 0.05 + i * rng.uniform(0.5, 0.78)
            call = chirp(rng, note, length, (1, 0.42, 0.24, 0.1), rng.uniform(0.03, 0.09), attack=[0.42, 0.6, 1.1][(variant + i) % 3])
            call *= np.clip(1 - 0.5 * np.abs(slow_random(len(call), 38, rng)), 0.2, 1)  # a throat, not a flute
            place(out, lowpass(call, [5200, 3400, 4300][variant]), at, 0.9 - 0.22 * i)
    elif variant < 6:  # meadow bird: a short phrase of quick notes
        base = PRIME * 2 ** rng.choice([5, 5]) * [1, 1.2, 1.5][variant - 3]
        at = 0.05
        for _ in range(rng.integers(4, 9)):
            f = base * rng.choice([1, 1.125, 1.2, 1.333, 1.5])
            length = rng.uniform(0.05, 0.13)
            place(out, chirp(rng, [(0, f * rng.uniform(0.85, 1.25)), (0.4, f), (1, f * rng.uniform(0.85, 1.2))], length), at, rng.uniform(0.4, 1))
            at += length + rng.uniform(0.03, 0.14)
    else:  # a thin call from far off, in three breaths of different length, each lower than the last
        at = 0.05
        for i, length in enumerate((0.34, 0.16, 0.52)):
            f = 2280 * [1, 0.94, 0.84][i]
            call = chirp(rng, [(0, f * 0.95), (0.25, f), (0.7, f * 0.985), (1, f * 0.9)], length, (1, 0.05), 0.05, attack=[0.8, 0.5, 1.0][i])
            place(out, lowpass(call, 3000), at, [0.7, 0.4, 0.55][i])
            at += length + [0.13, 0.27, 0][i]
    return fade(level(out, 0.8), 0.002, 0.3)


@sound("world/wings", "world", variants=3)
def wing_scatter(rng, variant):
    """Dozens of birds leaving, not all of them convinced at once. Two or three say something about it."""
    seconds = 5.5
    out = np.zeros((samples(seconds), 2))
    for _ in range(22):
        start = 0.02 + rng.gamma(1.6, 0.34)
        rate, side, drift = rng.uniform(6.5, 11.5), rng.uniform(-1, 1), rng.uniform(-0.05, 0.05)
        near = rng.uniform(0.2, 1) ** 1.8
        moment = start
        for beat in range(int(rng.uniform(6, 20))):
            if moment > seconds - 0.4:
                break
            soft = 0.016 + 0.004 * beat  # further away every beat: rounder and duller
            centre = rng.uniform(430, 760) * np.exp(-beat / 26)
            flap = shaped_noise(0.2, lambda t, f: np.where(t < 0.06, np.exp(-0.5 * ((t - 0.06) / min(soft, 0.03)) ** 2), np.exp(-(t - 0.06) / (0.018 + soft * 0.6)))
                                * (bell_curve(f, centre, 1.0) + 0.2 * np.exp(-beat / 5) * bell_curve(f, 2200, 0.8)), rng, size=512)
            place(out, pan(flap, np.clip(side + beat * drift, -1, 1)), moment, near * np.exp(-beat / 8) * rng.uniform(0.6, 1))
            moment += rng.normal(1, 0.09) / rate
    flock = level(out, 1)
    for caller in range(2 + variant % 2):
        f, side = rng.uniform(1150, 1800), rng.uniform(-0.8, 0.8)
        moment = rng.uniform(0.2, 1.3)
        for _ in range(rng.integers(1, 4)):  # the same bird, moving off
            length = rng.uniform(0.13, 0.28)
            call = chirp(rng, [(0, f * 0.85), (0.15, f), (1, f * rng.uniform(0.72, 0.88))], length, (1, 0.5, 0.3), 0.06, attack=rng.uniform(0.4, 0.9))
            place(flock, pan(lowpass(call, 3600), side), moment, rng.uniform(0.10, 0.22))
            moment += length + rng.uniform(0.15, 0.7)
    return fade(level(flock.mean(axis=1), 0.85), 0.01, 1.4)


@sound("world/unease", "world", variants=3)
def sky_unease(rng, variant):
    """From the north, very far up, less than a breath of it, and then not again for a long time.

    High partials of the bell heard through so much air that they are more air than tone. Not the score's sky tone.
    This is the eyelid.
    """
    seconds = 5.0
    ratios = [(10.1, 12.4, 15.0), (9.05, 11.9, 14.3), (8.2, 12.4, 13.4)][variant]
    peak = rng.uniform(1.3, 1.9)
    def shape(t, f):
        rise = np.where(t < peak, np.exp(-0.5 * ((t - peak) / 0.55) ** 2), np.exp(-(t - peak) / 0.8))
        return rise * (sum(np.exp(-0.5 * ((f - PRIME * r * (1 - 0.006 * t)) / 9) ** 2) for r in ratios) + 0.05 * bell_curve(f, 1000, 0.6))
    return fade(level(shaped_noise(seconds, shape, rng, size=4096), 0.8), 0.2, 1.5)


# ---------------------------------------------------------------- spaces (played through convolvers, not directly)
@sound("space/valley", "space", impulse=True)
def space_valley(rng, variant):
    return valley_ir(rng)


@sound("space/ribcage", "space", impulse=True)
def space_ribcage(rng, variant):
    return ribcage_ir(rng)
