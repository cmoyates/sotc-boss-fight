"""The Tenor's body: weight, stone, bronze, sinew, breath and voice."""
import numpy as np

from dsp import *
from registry import sound


def stone_set(size, rng, count=6, seconds=0.5, brightness=1.0, ring=1.0):
    return [stone_body(size * rng.uniform(0.6, 1.6), rng, seconds, brightness=brightness, ring=ring) for _ in range(count)]


def rubble(size, rng):
    """One dull piece of broken limestone landing. Mostly noise: broken stone lies badly and does not get to ring."""
    seconds = min(0.5, 0.03 + 0.035 * size**0.5)
    t = timeline(seconds)
    centre = 3000 / size**0.55 * rng.uniform(0.7, 1.4)
    contact = shaped_noise(seconds, lambda _, f: bell_curve(f, centre, 1.1) + 0.5 * bell_curve(f, centre * 0.35, 0.8), rng, size=256)
    contact *= np.exp(-t / (0.0028 * size**0.5 * rng.uniform(0.7, 1.5))) * (1 - np.exp(-t / 0.0004))
    thud = np.sin(TAU * centre * 0.09 * t) * np.exp(-t / (0.006 * size**0.45))
    return fade(level(contact, 1) + 0.5 * thud * min(1, size / 8), 0, 0.01)


def rubble_mix(sizes, rng, each=3):
    return [rubble(size * rng.uniform(0.75, 1.35), rng) for size in sizes for _ in range(each)]


def skid(seconds, size, rng):
    """A chunk sliding to a stop: scrape that slows, darkens and catches."""
    n = samples(seconds)
    slow = np.linspace(1, 0, n) ** 1.4
    scrape = shaped_noise(seconds, lambda t, f: bell_curve(f, (400 + 1700 * np.clip(1 - t / seconds, 0, 1)) / size**0.3, 1.1), rng, size=512)
    catches = np.clip(0.55 + 0.7 * slow_random(n, 17, rng), 0.05, 2)
    out = level(scrape * slow * catches, 1)
    place(out, rubble(size, rng), seconds * 0.93, 0.5)
    return fade(out, 0.01, 0.03)


def level(x, peak=0.9):
    return x * (peak / (np.abs(x).max() + 1e-12))


# ---------------------------------------------------------------- footsteps
@sound("creature/step/thump", "creature", variants=4)
def step_thump(rng, variant):
    """Several hundred tonnes arriving. The pitch falls as the ground gives; harmonics keep it audible on small speakers."""
    seconds = 2.6
    t = timeline(seconds)
    drop = rng.uniform(34, 41) + rng.uniform(40, 56) * np.exp(-t / 0.035)
    body = np.sin(TAU * np.cumsum(drop) / SR) * (1 - np.exp(-t / 0.003)) * np.exp(-t / rng.uniform(0.16, 0.21))
    soil = modal(np.array([52, 71, 93, 124, 163, 214, 287]) * rng.uniform(0.93, 1.07, 7), [1, 0.9, 0.9, 0.7, 0.5, 0.4, 0.3], [0.5, 0.45, 0.36, 0.28, 0.2, 0.15, 0.1], seconds, rng, attack=0.003)
    # What travels on is not a note but the ground itself: low noise, uneven, dying over a second or more.
    rumble = shaped_noise(seconds, lambda t, f: np.exp(-t / 0.42) * bell_curve(f, 58, 0.75) + np.exp(-t / 0.16) * bell_curve(f, 170, 0.8), rng, size=4096)
    rumble *= np.clip(1 + 0.45 * slow_random(len(t), 11, rng), 0.1, 2.2) * (1 - np.exp(-t / 0.006))
    slam = lowpass(rng.standard_normal(len(t)), 420, 2) * np.exp(-t / 0.035)
    roll = np.zeros(len(t))  # the heel lands first and the toes roll down after it
    place(roll, soil * 0.35 + rumble * 2.0, rng.uniform(0.19, 0.27), 0.6)
    mix = soft_clip(body * 0.9 + soil * 0.34 + rumble * 4.2 + slam * 2.0 + roll, 1.35)
    return fade(lowpass(mix, 1100), 0.0008, 0.9) * 0.9


@sound("creature/step/crack", "creature", variants=4)
def step_crack(rng, variant):
    """Ground and sole breaking against each other."""
    seconds = 1.7
    small, large = stone_set(5, rng), stone_set(26, rng, seconds=0.7)
    out = scatter(seconds, lambda t: 900 * np.exp(-t / 0.05) + 60 * np.exp(-t / 0.4), small, rng, amplitude=lambda t: np.exp(-t / 0.22), spread=1.1) * 0.5
    out += scatter(seconds, lambda t: 240 * np.exp(-t / 0.045) + 14 * np.exp(-t / 0.35), large, rng, amplitude=lambda t: np.exp(-t / 0.3), spread=0.9) * 1.2
    for grain in large[:3]:
        place(out, grain, rng.uniform(0, 0.03), rng.uniform(2, 4))
    return fade(soft_clip(level(out, 1.6), 1.4), 0.0005, 0.5)


@sound("creature/step/debris", "creature", variants=5)
def step_debris(rng, variant):
    """What the step threw up, coming down again: dust first, then very unequal pieces, one or two of which slide on."""
    seconds = 4.2
    peak = rng.uniform(0.55, 0.95)
    def fall(t):
        return np.exp(-0.5 * ((t - peak) / 0.34) ** 2) + 0.4 * np.exp(-np.maximum(t - peak, 0) / 0.7) * (t > peak)
    grit = scatter(seconds, lambda t: 300 * fall(t), rubble_mix((0.2, 0.5), rng), rng, amplitude=0.16, spread=0.9)
    stones = scatter(seconds, lambda t: 26 * fall(t), rubble_mix((1.5, 4, 9), rng), rng, amplitude=0.55, spread=1.0)
    for _ in range(rng.integers(2, 5)):
        place(stones, rubble(rng.uniform(16, 60), rng), np.clip(rng.normal(peak, 0.3), 0.15, 2.6), rng.uniform(1.0, 2.6))
    for _ in range(rng.integers(1, 4)):
        length = rng.uniform(0.25, 0.8)
        place(stones, skid(length, rng.uniform(3, 14), rng), rng.uniform(peak, peak + 1.1), rng.uniform(0.35, 0.8))
    dust = shaped_noise(seconds, lambda t, f: fall(t - 0.15) * bell_curve(f, 620, 1.3), rng)
    return fade(level(lowpass(grit + stones, 6500, 1) + 0.12 * level(dust, 1), 0.85), 0.12, 1.0)


@sound("creature/step/air", "creature", variants=4)
def step_air(rng, variant):
    """A house-sized sole pushing the air out from under itself: heard as pressure, then as wind through the grass."""
    seconds = 3.0
    hit = 0.62
    def shape(t, f):
        rise = np.exp(-np.maximum(hit - t, 0) / 0.2) * (t < hit) + (t >= hit) * np.exp(-(t - hit) / 0.55)
        centre = 110 + 520 * np.exp(-(((t - hit) / 0.28) ** 2))
        return rise * (bell_curve(f, centre, 0.95) + 0.13 * bell_curve(f, centre * 5.5, 1.0) / (1 + np.exp(-(t - hit) / 0.05)))
    out = shaped_noise(seconds, shape, rng, size=2048)
    return fade(level(out * (1 + 0.2 * slow_random(len(out), 9, rng)), 0.85), 0.05, 0.9)


@sound("creature/step/water", "creature", variants=4)
def step_water(rng, variant):
    """Shin-deep lake struck flat: slap, a slow second wave as the hole closes, and a long low wash going away."""
    seconds = 6.0
    slap = shaped_noise(seconds, lambda t, f: np.exp(-t / 0.075) * (bell_curve(f, 330, 1.5) + 0.35 * bell_curve(f, 1900, 1.2)), rng, size=512)
    second = rng.uniform(0.75, 1.05)
    def waves(t, f):
        thrown = (1 - np.exp(-t / 0.06)) * np.exp(-t / 0.4) * bell_curve(f, 1100, 1.3)
        closing = np.exp(-0.5 * ((t - second) / 0.26) ** 2) * bell_curve(f, 380, 1.2) * 1.5
        rain = 0.3 * np.exp(-0.5 * ((t - 1.35) / 0.4) ** 2) * bell_curve(f, 2300, 1.0)
        wash = 0.55 * (1 - np.exp(-np.maximum(t - 0.8, 0) / 0.6)) * np.exp(-np.maximum(t - 0.8, 0) / 1.6) * bell_curve(f, 430, 1.1)
        return thrown + closing + rain + wash
    body = shaped_noise(seconds, waves, rng, size=1024)
    body *= np.clip(1 + 0.25 * slow_random(len(body), 6, rng), 0.3, 2)
    gulps = np.zeros(len(body))
    for _ in range(14):
        place(gulps, bubble(rng.uniform(55, 170), rng, 1.5), second + rng.normal(0, 0.2), rng.uniform(0.3, 1.0))
    return fade(soft_clip(level(level(slap, 1) + 0.6 * level(body, 1) + 0.16 * level(gulps, 1), 1), 1.2) * 0.85, 0.001, 2.2)


def bubble(frequency, rng, slowness=1.0):
    """Minnaert bubble. Real ones hardly rise in pitch and are over in a few cycles; anything longer is a whistle."""
    decay = min(slowness * rng.uniform(1.6, 3.4) / frequency, 0.03)
    t = timeline(decay * 7)
    rise = frequency * (1 + 0.05 * t / t[-1])
    return np.sin(TAU * np.cumsum(rise) / SR + rng.uniform(0, 1)) * np.exp(-t / decay) * (1 - np.exp(-t / (decay * 0.15)))


def droplets(seconds, count, low, high, rng, centre=None, width=None, loop=False):
    """Many tiny overlapping bubbles: together they are wet noise, singly almost nothing."""
    out = np.zeros(samples(seconds))
    for _ in range(count):
        at = rng.uniform(0, seconds) if centre is None else np.clip(rng.normal(centre, width), 0.01, seconds - 0.06)
        place(out, bubble(np.exp(rng.uniform(np.log(low), np.log(high))), rng), at, np.exp(rng.normal(-1.6, 0.7)), loop=loop)
    return out


@sound("creature/lift", "creature", variants=4)
def foot_lift(rng, variant):
    """The leg takes its weight back: the ground lets go, sinew tightens, stone shifts once and settles higher up."""
    seconds = 3.2
    load = lambda t: np.interp(t, [0, 0.35, 1.2, 2.3, 3.2], [0, 0.8, 1.0, 0.35, 0])
    joint = friction(seconds, rng, 34, load, final_knock=rng.uniform(1.7, 2.3))
    earth = scatter(seconds, lambda t: 90 * np.exp(-((t - 0.4) / 0.3) ** 2), rubble_mix((0.6, 2, 6), rng), rng, amplitude=0.3)
    pull = shaped_noise(seconds, lambda t, f: np.exp(-0.5 * ((t - 0.5) / 0.26) ** 2) * bell_curve(f, 150 + 160 * t, 1.0), rng)
    strands = root_strands(1.8, rng, strands=5, low=0.5)
    out = level(joint, 1) + 0.3 * level(earth, 1) + 0.5 * level(pull, 1)
    place(out, lowpass(strands, 1400), 0.5, 0.28)
    return fade(level(out, 0.85), 0.08, 0.9)


# ---------------------------------------------------------------- stone on stone
def stick_slip(seconds, rng, size, speed, rate, tone):
    """Regular stick-slip between two rough faces. It has a countable beat, which reads as an engine: used only for the
    long slide inside the collapse, where the beat slows to nothing."""
    n = samples(seconds)
    t = np.arange(n) / SR
    v = np.maximum(speed(t), 0)
    jitter = 1 + 0.35 * slow_random(n, 5, rng) + 0.25 * slow_random(n, 19, rng)
    cycles = np.cumsum((rate[0] + (rate[1] - rate[0]) * v) * np.clip(jitter, 0.25, 2.2)) / SR
    slip = np.exp(-(cycles % 1.0) * 7.5) * (0.55 + 0.45 * np.sin(cycles.astype(int) * 2.399) ** 2)
    contact = v**0.8 * (0.16 + slip)
    small = scatter(seconds, lambda _: 1900.0, stone_set(size * 0.12, rng, 5, 0.12), rng, False, lambda _: contact**1.5, 1.0)
    large = scatter(seconds, lambda _: 420.0, stone_set(size, rng, 5, 0.5), rng, False, lambda _: contact, 0.9)
    train = np.zeros(n)
    onsets = np.flatnonzero(np.diff(cycles.astype(int)) > 0)
    train[onsets] = v[onsets] * rng.uniform(0.3, 1.0, len(onsets))
    thumps = convolve(train, modal(rng.uniform(38, 130, 7), rng.uniform(0.4, 1, 7), rng.uniform(0.12, 0.3, 7), 0.5, rng, attack=0.002))[:n]
    sung = sum(convolve(train, modal([f, f * 1.5, f * 2.02, f * 3.1], [1, 0.55, 0.5, 0.25], [0.5, 0.4, 0.32, 0.2], 0.8, rng, attack=0.006))[:n] for f in tone)
    grain = peaking(peaking(level(small, 1) * 0.36 + level(large, 1) * 0.8, 620, 6, 0.8), 2100, 5, 0.8)
    return soft_clip(grain * 0.75 + level(thumps, 1) * 0.42 + level(sung, 1) * 0.38, 1.2)


def release_times(seconds, clusters_per_second, rng):
    """When asperities let go: rare clusters, each a handful of unequal releases with nothing regular about them."""
    times, strengths = [], []
    at = rng.exponential(0.5 / clusters_per_second)
    while at < seconds:
        moment, weight = at, np.exp(rng.normal(0, 0.55))
        for _ in range(rng.integers(1, 7)):
            times.append(moment)
            strengths.append(weight * np.exp(rng.normal(0, 0.6)))
            moment += 0.008 + rng.exponential(0.05)
        at = moment + 0.12 + rng.exponential(1 / clusters_per_second)
    keep = np.array(times) < seconds
    return np.array(times)[keep], np.array(strengths)[keep]


def friction(seconds, rng, size, speed, final_knock=None, loop=False, clusters=1.7, grit=1.0):
    """Two great faces of stone turning against each other.

    First a continuous gritty rub, whose loudness follows pressure as well as speed: the load wanders on its own and now
    and then leaves the joint altogether. Over it, sparse clusters of stick and release. At the end one low knock.
    """
    n = samples(seconds)
    t = np.arange(n) / SR
    v = np.maximum(speed(t), 0)
    pressure = np.exp(0.55 * slow_random(n, 1.3, rng, loop) + 0.3 * slow_random(n, 6, rng, loop))
    lifted = 1 / (1 + np.exp(-9 * (slow_random(n, 1.1, rng, loop) + 0.95)))  # the gaps while load is handed over
    contact = v**0.7 * pressure * (0.10 + 0.90 * lifted)
    at = lambda seconds_: np.interp(np.minimum(seconds_, seconds - 1 / SR), t[::256], v[::256])
    dull = 1 / size**0.18
    rub = shaped_noise(seconds, lambda tt, f: bell_curve(f, (230 + 420 * at(tt)) * dull * 1.6, 1.15) + 0.34 * grit * bell_curve(f, (1300 + 1500 * at(tt)) * dull * 1.5, 0.95),
                       rng, loop=loop, size=1024)
    tooth = scatter(seconds, 1500, rubble_mix((0.15, 0.4, 1.0), rng), rng, loop, spread=1.0)
    ground = shaped_noise(seconds, lambda _, f: bell_curve(f, 74, 0.7), rng, loop=loop, size=4096)
    out = (level(rub, 1) + 0.55 * grit * level(tooth, 1) + 0.55 * level(ground, 1)) * contact
    out = level(out, 1)

    times, strengths = release_times(seconds, clusters, rng)
    knocks = np.zeros(n)
    bodies = [0.75 * stone_body(size * rng.uniform(0.35, 1.4), rng, 0.45, ring=0.6) + 0.5 * np.pad(rubble(size * 0.5, rng), (0, samples(0.5)))[: samples(0.45)] for _ in range(7)]
    for moment, strength in zip(times, strengths):
        place(knocks, bodies[rng.integers(0, 7)], moment, strength * v[min(n - 1, samples(moment))] ** 0.6, loop=loop)
    out = out * 0.8 + 0.62 * soft_clip(level(knocks, 1.4), 1.0)
    if final_knock is not None:
        settle = stone_body(size * 1.5, rng, 0.8, ring=1.1) + 1.2 * modal([47, 63, 88, 121], [1, 0.9, 0.6, 0.4], [0.4, 0.34, 0.26, 0.2], 0.8, rng, attack=0.003)
        place(out, level(settle, 1), final_knock, 0.75)
    return out


GRIND_LENGTHS = [1.3, 1.6, 1.9, 2.2, 2.4, 2.8, 1.5, 2.0, 3.2, 2.6, 1.2, 1.8, 3.6, 2.3]


@sound("creature/grind", "creature", variants=14)
def joint_grind(rng, variant):
    """One articulation of a joint. Variants cover hips (big, slow) to knuckles (small, quick)."""
    seconds = GRIND_LENGTHS[variant] + 0.5
    size = [34, 28, 40, 22, 30, 46, 16, 20, 52, 26, 11, 14, 48, 24][variant]
    peak = rng.uniform(0.2, 0.5) * GRIND_LENGTHS[variant]
    width = rng.uniform(0.13, 0.22) * GRIND_LENGTHS[variant]
    def speed(t):
        return np.exp(-0.5 * ((t - peak) / (width * np.where(t > peak, 1.7, 1.0))) ** 2)
    out = friction(seconds, rng, size, speed, final_knock=peak + width * rng.uniform(2.6, 3.6), clusters=rng.uniform(1.5, 3.2), grit=rng.uniform(0.7, 1.3))
    return fade(level(out, 0.88), 0.03, 0.35)


@sound("creature/grindLoop", "creature", variants=3, loop=True)
def grind_loop(rng, variant):
    """Continuous turning, for as long as a joint keeps moving. Level and pitch are driven by angular velocity."""
    size = [46, 26, 13][variant]
    seconds = 12.032
    return level(friction(seconds, rng, size, lambda t: np.full(np.shape(t), 0.8), loop=True, clusters=[0.55, 0.8, 1.1][variant]), 0.85)


# ---------------------------------------------------------------- bronze, root, rope
@sound("creature/bronze", "creature", variants=7)
def bronze_moan(rng, variant):
    """Bronze carrying more than it should: slow friction singing on partials of the bell, sliding a little as it bends."""
    seconds = [3.4, 4.2, 5.0, 3.0, 4.6, 5.6, 3.8][variant]
    ratio = [1.5, 1.2, 1.0, 2.0, 1.5, 1.2, 2.4][variant]
    n = samples(seconds)
    t = timeline(seconds)
    bend = curve([(0, -0.035), (seconds * 0.4, 0.02 * rng.uniform(0.4, 1.4)), (seconds, -0.02)], n)
    frequency = PRIME * ratio * (1 + bend + 0.0035 * slow_random(n, 6, rng))
    swell = curve([(0, 0), (seconds * rng.uniform(0.3, 0.5), 1), (seconds * 0.75, 0.55), (seconds, 0)], n)
    grip = np.clip(0.72 + 0.4 * slow_random(n, 11, rng), 0.1, 1.5)
    out = np.zeros(n)
    for mode, gain in ((1, 0.9), (2.01, 0.8), (2.98, 0.55), (4.17, 0.42), (5.43, 0.34), (6.79, 0.2), (8.21, 0.14)):
        flutter = np.clip(1 + 0.6 * slow_random(n, 3 + mode, rng), 0, 2.4)
        out += gain * flutter * np.sin(TAU * np.cumsum(frequency * mode) / SR + rng.uniform(0, TAU)) * swell ** (0.7 + 0.22 * mode)
    out *= grip
    rasp = scatter(seconds, 700, [modal(PRIME * ratio * rng.uniform(3, 20, 6), 1, 0.05, 0.1, rng) for _ in range(4)], rng, amplitude=lambda _: (swell * grip) ** 2)
    rub = np.maximum(np.sin(TAU * np.cumsum(frequency / 4) / SR), 0) ** 6
    return fade(level(level(out, 1) * (0.65 + 0.35 * rub) + 0.14 * level(rasp, 1), 0.85), 0.05, 0.6)


def root_strands(seconds, rng, strands=7, low=1.0):
    """Rope as thick as a tree, and trees as thick as rope. Several strands take load at different moments; in each the
    fibres let go one by one, at intervals nothing could count, and a few thin ones snap after the thick ones have stopped."""
    n = samples(seconds)
    out = np.zeros(n)
    base = np.array([131, 236, 377, 610, 930, 1460, 2250])
    for strand in range(strands):
        scale = low * np.exp(rng.uniform(-0.65, 0.75))
        begin = rng.uniform(0, 0.55) * seconds
        length = rng.uniform(0.18, 0.5) * seconds
        wood = modal(base * scale * rng.uniform(0.88, 1.12, 7), rng.uniform(0.3, 1, 7) * [1, 1, 0.8, 0.6, 0.45, 0.3, 0.2],
                     np.array([0.055, 0.045, 0.034, 0.024, 0.017, 0.012, 0.008]), 0.1, rng)
        crackle = np.pad(rubble(0.4 / scale, rng), (0, samples(0.1)))[: len(wood)]
        fibre = level(wood, 1) + 0.7 * level(crackle, 1)
        moment, gap = begin, rng.uniform(0.02, 0.05)
        while moment < min(begin + length, seconds - 0.15):
            u = (moment - begin) / length
            place(out, fibre, moment, np.exp(rng.normal(-0.7, 0.75)) * np.sin(np.pi * np.clip(0.08 + 0.92 * u, 0, 1)) ** 0.7)
            moment += 0.004 + rng.gamma(0.8, gap * (0.7 + 1.5 * u))
    for _ in range(rng.integers(2, 5)):  # the thin ones, last
        f = rng.uniform(900, 2600)
        snap = modal([f, f * 1.61, f * 2.4], [1, 0.6, 0.3], [0.016, 0.01, 0.006], 0.05, rng) + 0.8 * np.pad(rubble(0.15, rng), (0, samples(0.05)))[: samples(0.05)]
        place(out, snap, seconds * rng.uniform(0.74, 0.9), rng.uniform(0.25, 0.7))
    strain = shaped_noise(seconds, lambda t, f: np.sin(np.pi * np.clip(t / seconds, 0, 1)) ** 1.5 * bell_curve(f, 260 * low, 0.8), rng, size=1024)
    return level(level(out, 1) + 0.16 * level(strain, 1), 1)


@sound("creature/root", "creature", variants=9)
def root_creak(rng, variant):
    seconds = [1.3, 2.4, 1.8, 2.9, 1.1, 2.1, 1.6, 2.6, 2.0][variant]
    out = root_strands(seconds, rng, strands=5 + variant % 4, low=[1.0, 0.7, 1.2, 0.55, 1.4, 0.8, 1.0, 0.65, 0.9][variant])
    return fade(level(np.tanh(out / out.std() / 2.6), 0.85), 0.01, 0.2)  # no single fibre may stand far out of the rope


# ---------------------------------------------------------------- breath and the inside of the body
def breath_shape(inward, f, wobble=0.0):
    """Air through a throat ten metres long: broad, with soft organ-pipe resonances on the bell's partials."""
    base = bell_curve(f, 210 if inward else 145, 1.25) + 0.10 * bell_curve(f, 1500 if inward else 850, 1.1)
    pipes = sum(g * np.exp(-0.5 * ((f - PRIME * r * (1.03 if inward else 1)) / (4.5 + 2.2 * r)) ** 2) for r, g in ((1, 2.4), (1.5, 1.7), (2, 1.9), (3, 1.1), (4, 0.6)))
    return base + 0.8 * pipes


@sound("creature/breath/in", "creature", loop=True)
def breath_in(rng, variant):
    out = shaped_noise(8.0 * 2, lambda t, f: breath_shape(True, f), rng, loop=True, size=4096)
    return level(out * (1 + 0.12 * slow_random(len(out), 2.0, rng, True)), 0.85)


@sound("creature/breath/out", "creature", loop=True)
def breath_out(rng, variant):
    out = shaped_noise(8.0 * 2, lambda t, f: breath_shape(False, f), rng, loop=True, size=4096)
    flutter = 1 + 0.22 * np.sin(TAU * np.round(16 * 6.5) / 16 * timeline(16)) * np.clip(slow_random(len(out), 0.6, rng, True), 0, 1)
    return level(out * flutter, 0.85)


@sound("creature/inside/heart", "creature", loop=True)
def inside_heart(rng, variant):
    """Not a heart. Somewhere deep a counterweight falls, is caught, and is drawn up again: 14 slow beats a minute, like
    a sleeping whale. Felt through stone, so nothing above a few hundred hertz survives."""
    seconds = 17.6  # deliberately unrelated to the score's bar, so the two drift and only meet now and then
    out = np.zeros(samples(seconds))
    for beat in range(4):
        at = beat * seconds / 4 + rng.uniform(-0.05, 0.05) + 0.4
        weight = rng.uniform(0.85, 1.0)
        fall = modal([HUM, HUM * 1.5, PRIME, PRIME * 1.2, PRIME * 1.5, PRIME * 2], [1, 0.5, 0.7, 0.24, 0.26, 0.16], [2.6, 1.8, 2.2, 1.4, 1.2, 0.8], 3.6, rng, attack=0.018)
        place(out, fade(fall, 0.004, 0.8), at, weight, loop=True)
        place(out, fade(fall, 0.004, 0.8) * 0.5, at + 0.52, weight, loop=True)
        for tooth in range(7):  # the ratchet that lifts it again
            place(out, lowpass(stone_body(20, rng, 0.4), 950) * 0.8, at + 1.5 + tooth * 0.23 + rng.uniform(-0.02, 0.02), rng.uniform(0.35, 0.7), loop=True)
    return level(out, 0.88)


@sound("creature/inside/resonance", "creature", loop=True)
def inside_resonance(rng, variant):
    """What you hear with your ear against the limb: the bell's memory, blood-slow, and stone settling."""
    seconds = 16.0
    n = samples(seconds)
    t = timeline(seconds)
    out = np.zeros(n)
    for ratio, gain in ((0.5, 0.9), (1, 1), (1.2, 0.4), (1.5, 0.55), (2, 0.4), (3, 0.16)):
        f = np.round(PRIME * ratio * seconds) / seconds
        out += gain * np.sin(TAU * f * t + rng.uniform(0, TAU)) * np.clip(0.6 + 0.4 * slow_random(n, 0.35, rng, True), 0, 2)
    rumble = shaped_noise(seconds, lambda _, f: bell_curve(f, 75, 0.8) + 0.05 * bell_curve(f, 420, 0.8), rng, loop=True, size=8192)
    settle = scatter(seconds, 2.6, [lowpass(s, 700) for s in stone_set(18, rng, 5, 0.4)], rng, loop=True, spread=1.1)
    return level(level(out, 1) * 0.6 + level(rumble, 1) * 0.42 + level(settle, 1) * 0.35, 0.85)


@sound("creature/inside/tension", "creature", loop=True)
def inside_tension(rng, variant):
    """Sinew under load, from within. Brought up by strain and distress."""
    seconds = 12.0
    out = np.zeros(samples(seconds))
    for _ in range(15):
        creak = root_creak(rng, int(rng.integers(0, 9)))
        place(out, lowpass(creak, 520), rng.uniform(0, seconds), rng.uniform(0.3, 1), loop=True)
    for _ in range(2):
        place(out, lowpass(bronze_moan(rng, int(rng.integers(0, 7))), 500), rng.uniform(0, seconds), 0.55, loop=True)
    return level(out, 0.85)


# ---------------------------------------------------------------- voice
def tenor_voice(seconds, pitch_points, level_points, open_points, rng, rough=0.35, breath=0.05):
    """A throat lined with bronze.

    Source: a gliding harmonic tone. Filter: a broad slow 'mouth' (opened by open_points), and narrow fixed resonances on
    the bell's partials, so whatever pitch it slides through, the bell inside it answers in tune.
    """
    n = samples(seconds)
    frequency = curve(pitch_points, n) * (1 + 0.006 * slow_random(n, 2.2, rng) + 0.0025 * slow_random(n, 9, rng))
    opening = lambda t: np.interp(t, [p[0] for p in open_points], [p[1] for p in open_points])
    def formants(t, f):
        o = opening(t)
        o = o if f.ndim == t.ndim else o[:, None]
        mouth = bell_curve(f, 150 + 210 * o, 0.75) + (0.15 + 0.55 * o) * bell_curve(f, 430 + 520 * o, 0.5) + 0.16 * o * bell_curve(f, 1500 + 700 * o, 0.5)
        return mouth * (0.42 + 1.5 * bronze_throat(f)) / (1 + (f / 2600) ** 3)
    out = formant_voice(frequency, formants, rng, roughness=rough, breath=breath)
    out = level(out, 1) * curve(level_points, n)
    return resound(out, rng)


THROAT_PARTIALS = np.array([1, 1.2, 1.5, 2, 2.4, 3, 4, 5.43, 6.8])


def bronze_throat(f):
    return sum(np.exp(-0.5 * ((f - PRIME * r) / (2.2 + 2.4 * r)) ** 2) / r**0.35 for r in THROAT_PARTIALS)


def resound(out, rng):
    """What the voice leaves ringing in the metal, and the chest it comes out of."""
    n = len(out)
    halo = convolve(out, modal(PRIME * THROAT_PARTIALS[:7], [1, 0.9, 0.7, 0.8, 0.4, 0.5, 0.3], [3, 2.6, 2.2, 2.2, 1.6, 1.4, 1.0], 2.6, rng, attack=0.08))[:n]
    room = convolve(out, ribcage_ir(rng))[:n].mean(axis=1)
    return fade(level(out + 0.42 * level(halo, 1) + 0.35 * level(room, 1), 0.88), 0.03, 0.8)


def living_voice(seconds, pitch, tone, air, mouth, nose, rng, throat=0.35, sub=0.0, shake=0.012):
    """The same throat used by something alive: air and tone come and go separately, and the tone is never clean.

    All arguments are (time, value) curves. pitch: Hz. tone, air: levels. mouth: Hz of the broad cavity. nose: Hz of a
    second, narrower resonance that moves by itself, which is what keeps it from being a brass instrument.
    """
    n = samples(seconds)
    wander = shake * slow_random(n, 2.6, rng) + 0.5 * shake * slow_random(n, 11, rng) + 0.35 * shake * slow_random(n, 31, rng)
    frequency = curve(pitch, n) * (1 + wander)
    along = lambda points: (lambda t: np.interp(t, [p[0] for p in points], [p[1] for p in points]))
    mouth_at, nose_at = along(mouth), along(nose)
    def cavities(t, f, metal=1.2):
        m, k = mouth_at(t), nose_at(t)
        if f.ndim != t.ndim:
            m, k = m[:, None], k[:, None]
        return (bell_curve(f, m, 0.8) + 0.6 * bell_curve(f, k, 0.24) + 0.12 * bell_curve(f, 1700, 0.6)) * (0.5 + metal * bronze_throat(f)) / (1 + (f / 2300) ** 3)
    voiced = formant_voice(frequency, cavities, rng, roughness=0.9)
    if sub:  # the cords of a very large animal fall into beating at half their rate when pushed
        voiced = voiced + sub * formant_voice(frequency * 0.5, cavities, rng, roughness=1.0) * np.clip(0.3 + slow_random(n, 3.5, rng), 0, 1.6)
    # Cords do not close evenly: the level flickers fast and irregularly, more where the throat is tight.
    voiced = voiced / voiced.std() * np.clip(1 - throat * np.abs(slow_random(n, 34, rng)) * np.clip(0.7 + 0.5 * slow_random(n, 3, rng), 0, 1.5), 0.1, 1)
    flow = shaped_noise(seconds, lambda t, f: cavities(t, np.broadcast_to(f, (len(t), f.shape[1])), 0.25), rng, size=2048)[:n]
    scrape = flow * np.maximum(slow_random(n, 45, rng), 0) ** 2
    tone_level, air_level = curve(tone, n), curve(air, n)
    out = voiced * tone_level + flow / flow.std() * air_level * 0.62 + scrape / scrape.std() * throat * tone_level * 0.3
    return resound(out, rng)


@sound("creature/voice/groan", "creature", variants=4)
def voice_groan(rng, variant):
    """Effort, not speech. The slide catches once and air comes out where the note was."""
    base = [58, 66, 52, 74][variant]
    s = [3.8, 3.2, 4.4, 2.8][variant]
    cut = [0.52, 0.44, 0.6, 0.5][variant] * s
    return living_voice(s, [(0, base * 0.92), (s * 0.3, base * 1.14), (cut, base * 1.02), (cut + 0.25, base * 0.93), (s, base * 0.78)],
                        [(0, 0), (s * 0.24, 1), (cut - 0.08, 0.75), (cut, 0.06), (cut + 0.16, 0.05), (cut + 0.34, 0.6), (s * 0.86, 0.2), (s, 0)],
                        [(0, 0), (s * 0.1, 0.4), (s * 0.3, 0.16), (cut + 0.06, 0.6), (cut + 0.36, 0.2), (s * 0.8, 0.3), (s, 0)],
                        [(0, 150), (s * 0.35, 260), (s, 170)], [(0, 520), (cut, 390), (cut + 0.3, 610), (s, 430)], rng, throat=0.5, sub=0.6)


@sound("creature/voice/curious", "creature", variants=3)
def voice_curious(rng, variant):
    """Goes up at the end, like a question, in its own tuning. It breathes in the middle of asking."""
    a, b = [(98.9, 123.6), (82.4, 123.6), (98.9, 164.8)][variant]
    s = [3.6, 4.2, 4.6][variant]
    gap = [0.5, 0.42, 0.54][variant] * s
    return living_voice(s, [(0, a * 0.9), (s * 0.18, a), (gap, a * 0.96), (gap + 0.3, a * 1.05), (s * 0.78, b), (s, b * 1.04)],
                        [(0, 0), (s * 0.05, 0), (s * 0.2, 0.7), (gap - 0.1, 0.4), (gap, 0.02), (gap + 0.18, 0.04), (s * 0.74, 1), (s * 0.86, 0.6), (s, 0)],
                        [(0, 0), (s * 0.06, 0.45), (s * 0.2, 0.12), (gap + 0.06, 0.4), (gap + 0.35, 0.12), (s * 0.85, 0.2), (s, 0)],
                        [(0, 170), (s * 0.4, 210), (s * 0.8, 380), (s, 300)], [(0, 640), (gap, 480), (s * 0.7, 760), (s, 900)], rng, throat=0.25)


@sound("creature/voice/alarm", "creature", variants=3)
def voice_alarm(rng, variant):
    """Fright. One cry that is cut off by its own intake of breath, and then the held air."""
    top = [178, 158, 194][variant]
    s = 3.4
    choke = [0.98, 1.22, 0.8][variant]
    return living_voice(s, [(0, top * 0.62), (0.16, top * 0.98), (choke * 0.7, top), (choke, top * 1.13), (s, top * 1.13)],
                        [(0, 0), (0.05, 0.25), (0.17, 1), (choke - 0.12, 0.9), (choke, 0.95), (choke + 0.035, 0), (s, 0)],
                        [(0, 0.35), (0.12, 0.6), (0.3, 0.3), (choke, 0.25), (choke + 0.1, 0.08), (choke + 0.42, 0.85), (choke + 0.78, 0.5), (choke + 0.86, 0.02), (s, 0)],
                        [(0, 260), (0.2, 430), (choke, 470), (choke + 0.1, 300), (choke + 0.8, 640), (s, 600)],
                        [(0, 700), (choke, 860), (choke + 0.15, 620), (choke + 0.8, 1350), (s, 1300)], rng, throat=0.6, sub=0.35, shake=0.02)


@sound("creature/voice/pain", "creature", variants=4)
def voice_pain(rng, variant):
    """The first cry buckles under itself, falls to something low and broken, and what is left leaks out as breath."""
    top = [165, 148, 176, 139][variant]
    s = [6.2, 6.8, 5.8, 7.4][variant]
    buckle = [0.72, 0.95, 0.6, 1.1][variant]
    low = top * [0.44, 0.47, 0.42, 0.5][variant]
    return living_voice(s, [(0, top * 0.78), (0.1, top * 1.05), (buckle, top * 0.96), (buckle + 0.22, low * 1.08), (buckle + 1.4, low), (s, low * 0.84)],
                        [(0, 0), (0.07, 1), (buckle, 0.9), (buckle + 0.14, 0.35), (buckle + 0.4, 0.8), (buckle + 1.1, 0.5), (buckle + 1.5, 0.16), (buckle + 1.8, 0.24), (buckle + 2.5, 0), (s, 0)],
                        [(0, 0.3), (0.1, 0.2), (buckle, 0.2), (buckle + 0.2, 0.5), (buckle + 0.9, 0.3), (buckle + 1.7, 0.62), (s * 0.66, 0.34), (s, 0)],
                        [(0, 420), (buckle, 460), (buckle + 0.35, 210), (s, 180)], [(0, 900), (buckle, 760), (buckle + 0.5, 430), (s * 0.7, 560), (s, 390)],
                        rng, throat=0.7, sub=0.8, shake=0.018)


@sound("creature/voice/sigh", "creature", variants=3)
def voice_sigh(rng, variant):
    s = [5.2, 4.4, 6.0][variant]
    base = [82.4, 98.9, 74.2][variant]
    return tenor_voice(s, [(0, base * 1.12), (s * 0.3, base), (s, base * 0.72)], [(0, 0), (s * 0.18, 1), (s * 0.5, 0.45), (s, 0)],
                       [(0, 0.3), (s * 0.2, 0.45), (s, 0.0)], rng, rough=0.4, breath=0.9)


@sound("creature/voice/lament", "creature", variants=3)
def voice_lament(rng, variant):
    """It sings the beginning of the lullaby. It has only ever known one song, and does not have the air to finish it."""
    g, e, b, a = PRIME * 2.4, PRIME * 2, PRIME * 3, PRIME * 8 / 3
    phrase = [[g, e, g, e], [b, a, g, g * 0.985], [g, e, e * 0.75, e * 0.74]][variant]
    s = 9.5
    marks = [0.0, 0.25, 0.47, 0.68]
    pitch_points = [(0, phrase[0] * 0.9)]
    for mark, p, end in zip(marks, phrase, marks[1:] + [1.0]):
        pitch_points += [((mark + 0.05) * s, p), ((end - 0.045) * s, p * 0.995)]
    pitch_points[-1] = (s, phrase[-1] * 0.8)
    return living_voice(s, pitch_points,
                        [(0, 0), (0.02 * s, 0), (0.1 * s, 0.75), (0.23 * s, 0.55), (0.31 * s, 0.95), (0.45 * s, 0.55), (0.54 * s, 0.9), (0.66 * s, 0.35), (0.72 * s, 0.3), (0.84 * s, 0.04), (s, 0)],
                        [(0, 0), (0.04 * s, 0.4), (0.12 * s, 0.14), (0.24 * s, 0.26), (0.32 * s, 0.12), (0.46 * s, 0.3), (0.55 * s, 0.16), (0.7 * s, 0.4), (0.8 * s, 0.5), (s, 0)],
                        [(0, 220), (s * 0.35, 360), (s * 0.6, 420), (s, 190)], [(0, 600), (s * 0.3, 820), (s * 0.55, 700), (s, 460)], rng, throat=0.22, shake=0.009)


# ---------------------------------------------------------------- breaking and falling
def plate_crack(rng):
    """The first fracture: a wall of carved limestone shears off, with bronze pins snapping."""
    seconds = 4.4
    out = np.zeros(samples(seconds))
    big, middle, small = stone_set(44, rng, 5, 0.8), stone_set(12, rng, 6, 0.5), stone_set(1.6, rng, 6, 0.12)
    place(out, big[0], 0.0, 6)
    place(out, big[1], 0.045, 4)
    out += scatter(seconds, lambda t: 700 * np.exp(-t / 0.09) + 90 * np.exp(-((t - 0.9) / 0.5) ** 2) + 20 * np.exp(-t / 1.4), middle, rng, amplitude=lambda t: 0.9 * np.exp(-t / 1.3), spread=1.0)
    out += scatter(seconds, lambda t: 1500 * np.exp(-t / 0.13) + 330 * np.exp(-((t - 1.2) / 0.6) ** 2), small, rng, amplitude=0.45, spread=1.0)
    for _ in range(3):
        ratios = np.array([2, 3, 4.17, 5.43, 8.2, 11]) * rng.uniform(0.97, 1.6)
        place(out, modal(PRIME * ratios, [1, 0.9, 0.7, 0.6, 0.4, 0.3], 1.1 / (ratios / 2) ** 0.6, 1.8, rng), rng.uniform(0, 0.18), rng.uniform(0.3, 0.8))
    t = timeline(seconds)
    out += lowpass(rng.standard_normal(len(t)), 120, 3) * np.exp(-t / 0.3) * 9
    return fade(soft_clip(level(out, 1.5), 1.5), 0.0005, 1.2)


def pebble_rain(rng):
    """Small bright stones settling. Fine at a distance under the collapse, too much like beads on its own."""
    seconds = 4.2
    peak = rng.uniform(0.5, 0.85)
    fall = lambda t: np.exp(-0.5 * ((t - peak) / 0.3) ** 2) + 0.45 * np.exp(-np.maximum(t - peak, 0) / 0.8) * (t > peak)
    grit = scatter(seconds, lambda t: 420 * fall(t), stone_set(0.35, rng, seconds=0.06), rng, amplitude=0.35, spread=0.8)
    stones = scatter(seconds, lambda t: 46 * fall(t), stone_set(1.8, rng, seconds=0.15), rng, spread=1.0)
    rocks = scatter(seconds, lambda t: 5 * fall(t), stone_set(9, rng, seconds=0.3), rng, amplitude=2.2, spread=0.7)
    dust = shaped_noise(seconds, lambda t, f: (0.02 * fall(t) + 0.012 * np.exp(-t / 0.5)) * bell_curve(f, 2600, 1.3), rng)
    return fade(level(grit + stones + rocks + dust * 5, 0.85), 0.05, 1.0)


@sound("creature/plate", "creature", variants=3)
def plate_break(rng, variant):
    """The fracture, then a slab sliding down the leg, and one much heavier landing well after you thought it was over."""
    seconds = 5.6
    out = np.zeros(samples(seconds))
    crack = plate_crack(rng)
    place(out, crack * curve([(0, 1), (0.7, 0.8), (1.5, 0.0), (4.4, 0.0)], len(crack)), 0)
    landing = [2.1, 2.7, 2.35][variant]
    place(out, skid(landing - 0.55, 30, rng), 0.55, 0.42)
    slide = friction(landing - 0.3, rng, 40, lambda t: np.interp(t, [0, 0.6, landing - 0.3], [0, 0.8, 1]), clusters=3)
    place(out, fade(slide, 0.3, 0.05), 0.4, 0.34)
    slab = stone_body(80, rng, 1.0) * 4 + 3 * modal([39, 54, 77, 102, 146], [1, 1, 0.8, 0.6, 0.4], [0.5, 0.45, 0.35, 0.28, 0.2], 1.0, rng, attack=0.003)
    place(out, level(slab, 1), landing, 0.85)
    for size in (30, 22, 12):
        place(out, rubble(size, rng), landing + rng.uniform(0.0, 0.12), rng.uniform(0.3, 0.7))
    for _ in range(9):
        place(out, lowpass(rubble(rng.uniform(2, 14), rng), 2200), landing + 0.15 + rng.exponential(0.5), rng.uniform(0.05, 0.3))
    dust = shaped_noise(seconds, lambda t, f: np.exp(-0.5 * ((t - landing - 0.5) / 0.6) ** 2) * bell_curve(f, 420, 1.3), rng)
    return fade(soft_clip(out + 0.10 * level(dust, 1), 1.2) * 0.85, 0.0005, 1.4)


@sound("creature/collapse", "creature")
def collapse(rng, variant):
    """It goes down on its knees and then all the way: two arrivals, a long slide, and dust settling for a long time."""
    seconds = 13.0
    out = np.zeros(samples(seconds))
    for at, gain, v in ((0.0, 0.8, 0), (1.35, 1.0, 1), (1.62, 0.7, 2), (3.1, 0.75, 3)):
        place(out, step_thump(rng, v), at, gain * 1.1)
        place(out, step_crack(rng, v), at + 0.01, gain * 0.7)
        place(out, pebble_rain(rng), at + 0.25, gain * 0.5)
    slide = stick_slip(5.0, rng, 60, lambda t: np.interp(t, [0, 0.7, 2.6, 5], [0, 1, 0.5, 0]), (5, 11), (41.2, 61.8))
    place(out, fade(slide, 0.2, 1), 1.5, 0.55)
    for at in (0.15, 1.5, 3.2):
        place(out, plate_crack(rng), at, 0.4)
    place(out, bronze_moan(rng, 2), 2.0, 0.4)
    trickle = scatter(seconds, lambda t: 55 * np.exp(-np.maximum(t - 3.5, 0) / 2.4) * (t > 3), stone_set(0.8, rng, 6, 0.08), rng, amplitude=0.2, spread=1.1)
    dust = shaped_noise(seconds, lambda t, f: np.interp(t, [0, 1.8, 4, 13], [0, 1, 0.5, 0]) * bell_curve(f, 480, 1.4), rng)
    return fade(soft_clip(out + trickle + dust * 0.05, 1.3), 0.001, 3.5)


@sound("creature/sweep", "creature", variants=4)
def hand_sweep(rng, variant):
    """A hand the size of a cottage passing: the pitch of the wind around the fingers rises and falls with its speed."""
    seconds = [2.2, 2.8, 1.9, 2.5][variant]
    middle = seconds * rng.uniform(0.42, 0.55)
    def shape(t, f):
        v = np.exp(-0.5 * ((t - middle) / (seconds * 0.16)) ** 2)
        fingers = sum(np.exp(-0.5 * (np.log2(np.maximum(f, 1) / (c * (0.35 + v))) / 0.13) ** 2) for c in (290, 372, 455))
        return v**1.5 * (bell_curve(f, 90 + 330 * v, 1.0) + 0.5 * fingers + 0.10 * bell_curve(f, 2300 * (0.4 + v), 1.0))
    out = shaped_noise(seconds, shape, rng)
    return fade(level(out, 0.88), 0.05, 0.3)


@sound("creature/hand", "creature", variants=3)
def hand_impact(rng, variant):
    """Palm on stone or ground: flatter and quicker than a foot, knuckles after."""
    seconds = 2.4
    t = timeline(seconds)
    out = lowpass(step_thump(rng, variant)[: len(t)], 500) * 0.8
    out = out + lowpass(rng.standard_normal(len(t)), 700) * np.exp(-t / 0.05) * 0.8
    for finger in range(5):
        place(out, stone_body(22, rng, 0.6), 0.02 + finger * rng.uniform(0.014, 0.04), rng.uniform(0.5, 1.2))
    place(out, step_crack(rng, variant), 0, 0.4)
    return fade(soft_clip(out, 1.4), 0.0005, 0.7) * 0.85


@sound("world/structure", "creature", variants=2)
def structure_break(rng, variant):
    """Old masonry giving up: a crack, a hesitation, then all of it, and a long dark settling."""
    seconds = 8.0
    out = np.zeros(samples(seconds))
    place(out, stone_body(30, rng, 0.8), 0, 5)
    place(out, step_crack(rng, 0), 0.02, 1.0)
    fall = lambda t: np.exp(-0.5 * ((t - 1.9) / 0.55) ** 2) + 0.3 * np.exp(-np.maximum(t - 2, 0) / 0.7) * (t > 2)
    out += 0.7 * scatter(seconds, lambda t: 60 * fall(t), stone_set(34, rng, 6, 0.8), rng, amplitude=1.4, spread=0.9)
    out += 0.6 * scatter(seconds, lambda t: 240 * fall(t), rubble_mix((3, 8, 18), rng), rng, amplitude=0.5, spread=1.1)
    out += 0.3 * scatter(seconds, lambda t: 600 * fall(t - 0.2), rubble_mix((0.3, 1), rng), rng, amplitude=0.4, spread=1.0)
    place(out, step_thump(rng, 1), 1.75, 2.2)
    for _ in range(12):
        size = rng.uniform(5, 45)
        place(out, lowpass(rubble(size, rng), 1500), 2.7 + rng.exponential(1.1), rng.uniform(0.15, 0.8))
    for at in (3.1 + 0.5 * variant, 4.6):
        place(out, lowpass(skid(rng.uniform(0.6, 1.2), 24, rng), 1400), at, 0.35)
    out += shaped_noise(seconds, lambda t, f: fall(t) * bell_curve(f, 260, 1.6), rng) * 0.7
    return fade(soft_clip(level(out, 1.5), 1.4), 0.0005, 2.2)
