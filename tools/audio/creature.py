"""The Tenor's body: weight, stone, bronze, sinew, breath and voice."""
import numpy as np

from dsp import *
from registry import sound


def stone_set(size, rng, count=6, seconds=0.5, brightness=1.0, ring=1.0):
    return [stone_body(size * rng.uniform(0.6, 1.6), rng, seconds, brightness=brightness, ring=ring) for _ in range(count)]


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
    """Grit and stones thrown up by the step, coming down again. Starts late: they have to fall."""
    seconds = 4.2
    peak = rng.uniform(0.5, 0.85)
    fall = lambda t: np.exp(-0.5 * ((t - peak) / 0.3) ** 2) + 0.45 * np.exp(-np.maximum(t - peak, 0) / 0.8) * (t > peak)
    grit = scatter(seconds, lambda t: 420 * fall(t), stone_set(0.35, rng, seconds=0.06), rng, amplitude=0.35, spread=0.8)
    stones = scatter(seconds, lambda t: 46 * fall(t), stone_set(1.8, rng, seconds=0.15), rng, spread=1.0)
    rocks = scatter(seconds, lambda t: 5 * fall(t), stone_set(9, rng, seconds=0.3), rng, amplitude=2.2, spread=0.7)
    dust = shaped_noise(seconds, lambda t, f: (0.02 * fall(t) + 0.012 * np.exp(-t / 0.5)) * bell_curve(f, 2600, 1.3), rng)
    return fade(level(grit + stones + rocks + dust * 5, 0.85), 0.05, 1.0)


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
    """Shin-deep lake struck flat: slap, a wall of spray, sheets falling, a few big bubbles closing."""
    seconds = 4.6
    t = timeline(seconds)
    slap = shaped_noise(seconds, lambda t, f: np.exp(-t / 0.07) * (bell_curve(f, 420, 1.6) + 0.4 * bell_curve(f, 2400, 1.2)), rng, size=512) * 4.5
    def spray(t, f):
        up = (1 - np.exp(-t / 0.05)) * np.exp(-t / 0.45)
        down = np.exp(-0.5 * ((t - 1.15) / 0.42) ** 2) + 0.35 * np.exp(-np.maximum(t - 1.2, 0) / 0.9) * (t > 1.2)
        return 1.1 * up * bell_curve(f, 1300, 1.4) + 0.5 * down * (0.7 * bell_curve(f, 3400, 1.1) + 0.35 * bell_curve(f, 800, 1.0))
    sheet = shaped_noise(seconds, spray, rng, size=1024)
    drops = np.zeros(len(t))
    for _ in range(150):
        at = np.clip(rng.normal(1.35, 0.55), 0.35, seconds - 0.3)
        place(drops, bubble(rng.uniform(500, 2600), rng), at, rng.uniform(0.1, 0.5))
    gulp = np.zeros(len(t))
    for _ in range(16):
        place(gulp, bubble(rng.uniform(70, 260), rng, 1.6), rng.uniform(0.08, 0.9), rng.uniform(0.3, 1.0))
    return fade(level(slap + sheet * 1.4 + drops * 0.4 + gulp * 0.7, 0.9), 0.001, 1.4)


def bubble(frequency, rng, slowness=1.0):
    """Minnaert bubble: a decaying sine that rises in pitch as it closes."""
    decay = min(slowness * 9.0 / frequency * rng.uniform(1.0, 2.0), 0.055)
    t = timeline(decay * 7)
    rise = frequency * (1 + 0.35 * (1 - np.exp(-t / (decay * 2.5))))
    return np.sin(TAU * np.cumsum(rise) / SR) * np.exp(-t / decay) * (1 - np.exp(-t / (decay * 0.12)))


@sound("creature/lift", "creature", variants=4)
def foot_lift(rng, variant):
    """The leg takes its weight back: suction from the ground, sinew tightening, a low stone groan going up."""
    seconds = 3.2
    n = samples(seconds)
    groan = friction(seconds, rng, 24, speed=lambda t: np.interp(t, [0, 0.4, 1.4, 2.6, 3.2], [0, 0.7, 1.0, 0.5, 0]), rate=(16, 27), tone=(66, 96))
    earth = scatter(seconds, lambda t: 120 * np.exp(-((t - 0.35) / 0.3) ** 2), stone_set(1.2, rng, seconds=0.12), rng, amplitude=0.3)
    pull = shaped_noise(seconds, lambda t, f: np.exp(-0.5 * ((t - 0.5) / 0.24) ** 2) * bell_curve(f, 160 + 260 * t, 1.0), rng)
    return fade(level(level(groan) + 0.25 * level(earth) + 0.3 * level(pull), 0.85), 0.08, 0.9)[:n]


# ---------------------------------------------------------------- stone on stone
def friction(seconds, rng, size, speed, rate, tone, brightness=1.0, loop=False, bodies=5):
    """Stick-slip between two rough stone faces.

    The joint loads up, slips, catches. Every slip is a burst of asperities breaking, and those bursts excite the limb
    (dull stone modes) plus a pair of weak sung resonances at `tone`, which is what makes it an animal and not a quarry.
    """
    n = samples(seconds)
    t = np.arange(n) / SR
    v = np.maximum(speed(t), 0)
    jitter = 1 + 0.35 * slow_random(n, 5, rng, loop) + 0.25 * slow_random(n, 19, rng, loop)
    slip_rate = (rate[0] + (rate[1] - rate[0]) * v) * np.clip(jitter, 0.25, 2.2)
    cycles = np.cumsum(slip_rate) / SR
    if loop:
        cycles *= np.round(cycles[-1]) / cycles[-1]
    position = cycles % 1.0
    slip = np.exp(-position * 7.5) * (0.55 + 0.45 * np.sin(cycles.astype(int) * 2.399) ** 2)  # every slip a different size
    contact = v**0.8 * (0.16 + slip)
    small = scatter(seconds, lambda _: 1900.0, stone_set(size * 0.12, rng, bodies, 0.12, brightness), rng, loop, lambda _: contact**1.5, 1.0)
    large = scatter(seconds, lambda _: 420.0, stone_set(size, rng, bodies, 0.5, brightness), rng, loop, lambda _: contact, 0.9)
    onsets = np.flatnonzero(np.diff(cycles.astype(int)) > 0)
    thumps = np.zeros(n)
    train = np.zeros(n)
    train[onsets] = v[onsets] * rng.uniform(0.3, 1.0, len(onsets))
    bodies_low = modal(rng.uniform(38, 130, 7), rng.uniform(0.4, 1, 7), rng.uniform(0.12, 0.3, 7), 0.5, rng, attack=0.002)
    thumps = convolve(train, bodies_low, loop)[:n]
    sung = np.zeros(n)
    for f in tone:
        resonance = modal([f, f * 1.5, f * 2.02, f * 3.1], [1, 0.55, 0.5, 0.25], [0.5, 0.4, 0.32, 0.2], 0.8, rng, attack=0.006)
        sung += convolve(train, resonance, loop)[:n]
    grain = level(small, 1) * 0.36 + level(large, 1) * 0.8
    grain = peaking(peaking(grain, 620, 6, 0.8, loop), 2100, 5, 0.8, loop)  # the ear finds 'stone' here, not in the lows
    return soft_clip(grain * 0.75 + level(thumps, 1) * 0.42 + level(sung, 1) * 0.38, 1.2)


GRIND_LENGTHS = [1.3, 1.6, 1.9, 2.2, 2.4, 2.8, 1.5, 2.0, 3.2, 2.6, 1.2, 1.8, 3.6, 2.3]


@sound("creature/grind", "creature", variants=14)
def joint_grind(rng, variant):
    """One articulation of a joint. Variants cover hips (big, slow) to knuckles (small, quick)."""
    seconds = GRIND_LENGTHS[variant]
    size = [34, 28, 40, 22, 30, 46, 16, 20, 52, 26, 11, 14, 48, 24][variant]
    partial = [82.4, 98.9, 61.8, 123.6, 82.4, 49.4, 164.8, 123.6, 41.2, 98.9, 247.2, 164.8, 61.8, 82.4][variant]
    peak = rng.uniform(0.25, 0.55) * seconds
    second = rng.uniform(0.62, 0.8) * seconds
    twice = rng.random() < 0.5
    def speed(t):
        first = np.exp(-0.5 * ((t - peak) / (0.17 * seconds)) ** 2)
        return first + (0.6 * np.exp(-0.5 * ((t - second) / (0.09 * seconds)) ** 2) if twice else 0)
    low, high = 260 / size, 620 / size
    out = friction(seconds, rng, size, speed, (max(6, low), max(14, high)), (partial, partial * rng.choice([1.2, 1.5])), brightness=1.1)
    out = out * np.minimum(1, speed(timeline(seconds)) * 3)
    return fade(level(out, 0.88), 0.03, 0.25)


@sound("creature/grindLoop", "creature", variants=3, loop=True)
def grind_loop(rng, variant):
    """Continuous turning, for as long as a joint keeps moving. Level and pitch are driven by angular velocity."""
    size = [44, 26, 14][variant]
    return level(friction(8.0, rng, size, lambda t: 0.75 + 0.2 * np.sin(TAU * t / 8.0 * 3), (300 / size, 520 / size),
                          ([61.8, 82.4, 123.6][variant],), loop=True), 0.85)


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


@sound("creature/root", "creature", variants=9)
def root_creak(rng, variant):
    """Rope as thick as a tree, and trees as thick as rope: dry fibres letting go one after another, ever faster or slower."""
    seconds = rng.uniform(0.9, 2.4)
    n = samples(seconds)
    t = timeline(seconds)
    rising = variant % 3 != 0
    low, high = rng.uniform(13, 24), rng.uniform(42, 95)
    ticks = np.interp(t, [0, seconds], [low, high] if rising else [high, low]) * (1 + 0.16 * slow_random(n, 7, rng))
    cycles = np.cumsum(ticks) / SR
    onsets = np.flatnonzero(np.diff(cycles.astype(int)) > 0)
    train = np.zeros(n)
    train[onsets] = rng.uniform(0.35, 1, len(onsets)) * np.interp(onsets / SR, [0, seconds * 0.3, seconds * 0.8, seconds], [0.25, 1, 0.8, 0])
    scale = rng.uniform(0.7, 1.35)
    wood = modal(np.array([148, 262, 410, 655, 980, 1530, 2300, 3500]) * scale * rng.uniform(0.94, 1.06, 8), [0.8, 1, 0.8, 0.8, 0.5, 0.4, 0.24, 0.14],
                 [0.06, 0.05, 0.04, 0.03, 0.022, 0.016, 0.01, 0.007], 0.12, rng)
    fibres = shaped_noise(seconds, lambda t, f: np.interp(t, [0, seconds * 0.5, seconds], [0.1, 1, 0]) * bell_curve(f, 1900 * scale, 1.0), rng, size=512)
    return fade(level(level(convolve(train, wood)[:n], 1) + 0.07 * level(fibres, 1), 0.85), 0.01, 0.15)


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
            place(out, lowpass(stone_body(20, rng, 0.4), 420) * 0.5, at + 1.5 + tooth * 0.23 + rng.uniform(-0.02, 0.02), rng.uniform(0.35, 0.7), loop=True)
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
def tenor_voice(seconds, pitch_points, level_points, open_points, rng, rough=0.35, breath=0.05, sub=0.0, tremble=0.0):
    """A throat lined with bronze.

    Source: a gliding harmonic tone. Filter: two layers. A broad slow 'mouth' (opened by open_points), and narrow fixed
    resonances on the bell's partials, so whatever pitch it slides through, the bell inside it answers in tune.
    """
    n = samples(seconds)
    frequency = curve(pitch_points, n) * (1 + 0.006 * slow_random(n, 2.2, rng) + 0.0025 * slow_random(n, 9, rng))
    if tremble:
        frequency = frequency * (1 + tremble * np.sin(TAU * np.cumsum(4.6 + 0.8 * slow_random(n, 1, rng)) / SR))
    opening = lambda t: np.interp(t, [p[0] for p in open_points], [p[1] for p in open_points])
    partial_ratios = np.array([1, 1.2, 1.5, 2, 2.4, 3, 4, 5.43, 6.8])
    def formants(t, f):
        o = opening(t)
        o = o if f.ndim == t.ndim else o[:, None]
        mouth = bell_curve(f, 150 + 210 * o, 0.75) + (0.15 + 0.55 * o) * bell_curve(f, 430 + 520 * o, 0.5) + 0.16 * o * bell_curve(f, 1500 + 700 * o, 0.5)
        metal = sum(np.exp(-0.5 * ((f - PRIME * r) / (2.2 + 2.4 * r)) ** 2) / r**0.35 for r in partial_ratios)
        return mouth * (0.42 + 1.5 * metal) / (1 + (f / 2600) ** 3)
    out = formant_voice(frequency, formants, rng, roughness=rough, breath=breath)
    if sub:  # period doubling, the way big animals strain
        out += sub * formant_voice(frequency * 0.5, formants, rng, roughness=rough) * np.clip(slow_random(n, 2.5, rng), 0, 1.5)
    out = level(out, 1) * curve(level_points, n)
    # The struck-bell halo: what the voice leaves ringing in the metal.
    halo = convolve(out, modal(PRIME * partial_ratios[:7], [1, 0.9, 0.7, 0.8, 0.4, 0.5, 0.3], [3, 2.6, 2.2, 2.2, 1.6, 1.4, 1.0], 2.6, rng, attack=0.08))[:n]
    room = convolve(out, ribcage_ir(rng))[:n].mean(axis=1)
    return fade(level(out + 0.42 * level(halo, 1) + 0.35 * level(room, 1), 0.88), 0.03, 0.8)


@sound("creature/voice/groan", "creature", variants=4)
def voice_groan(rng, variant):
    base = [58, 66, 52, 74][variant]
    seconds = [3.8, 3.2, 4.4, 2.8][variant]
    s = seconds
    return tenor_voice(s, [(0, base * 0.94), (s * 0.35, base * 1.14), (s, base * 0.82)], [(0, 0), (s * 0.25, 1), (s * 0.6, 0.6), (s, 0)],
                       [(0, 0.1), (s * 0.35, 0.4), (s, 0.05)], rng, rough=0.6, breath=0.16, sub=0.5)


@sound("creature/voice/curious", "creature", variants=3)
def voice_curious(rng, variant):
    """Goes up at the end, like a question. A tierce, then a quint: it asks in its own tuning."""
    a, b = [(98.9, 123.6), (82.4, 123.6), (98.9, 164.8)][variant]
    s = [3.6, 4.2, 4.6][variant]
    return tenor_voice(s, [(0, a * 0.93), (s * 0.18, a), (s * 0.45, a * 0.98), (s * 0.68, b), (s, b * 1.03)],
                       [(0, 0), (s * 0.16, 0.7), (s * 0.44, 0.42), (s * 0.66, 1), (s * 0.82, 0.7), (s, 0)],
                       [(0, 0.05), (s * 0.4, 0.2), (s * 0.7, 0.55), (s, 0.2)], rng, rough=0.4, breath=0.12)


@sound("creature/voice/alarm", "creature", variants=3)
def voice_alarm(rng, variant):
    """Frightened, not fierce: too high, cracking, it does not hold."""
    top = [220, 247, 198][variant]
    s = [3.4, 3.0, 3.8][variant]
    return tenor_voice(s, [(0, top * 0.5), (s * 0.12, top * 0.96), (s * 0.32, top), (s * 0.5, top * 0.84), (s * 0.62, top * 0.92), (s, top * 0.5)],
                       [(0, 0), (s * 0.09, 1), (s * 0.45, 0.85), (s * 0.7, 0.5), (s, 0)], [(0, 0.3), (s * 0.2, 1), (s * 0.6, 0.75), (s, 0.2)],
                       rng, rough=0.8, breath=0.2, sub=0.35, tremble=0.02)


@sound("creature/voice/pain", "creature", variants=4)
def voice_pain(rng, variant):
    top = [185, 165, 206, 148][variant]
    s = [5.0, 5.6, 4.6, 6.2][variant]
    return tenor_voice(s, [(0, top * 0.72), (s * 0.08, top * 1.06), (s * 0.3, top * 0.98), (s * 0.65, top * 0.6), (s, top * 0.42)],
                       [(0, 0), (s * 0.05, 1), (s * 0.34, 0.82), (s * 0.66, 0.42), (s, 0)], [(0, 0.5), (s * 0.12, 1), (s * 0.5, 0.6), (s, 0.05)],
                       rng, rough=0.9, breath=0.25, sub=0.7, tremble=0.012)


@sound("creature/voice/sigh", "creature", variants=3)
def voice_sigh(rng, variant):
    s = [5.2, 4.4, 6.0][variant]
    base = [82.4, 98.9, 74.2][variant]
    return tenor_voice(s, [(0, base * 1.12), (s * 0.3, base), (s, base * 0.72)], [(0, 0), (s * 0.18, 1), (s * 0.5, 0.45), (s, 0)],
                       [(0, 0.3), (s * 0.2, 0.45), (s, 0.0)], rng, rough=0.4, breath=0.9)


@sound("creature/voice/lament", "creature", variants=3)
def voice_lament(rng, variant):
    """It sings the beginning of the lullaby. It has only ever known one song."""
    g, e, b, a = PRIME * 2.4, PRIME * 2, PRIME * 3, PRIME * 8 / 3
    phrase = [[g, e, g, e], [b, a, g, g * 0.985], [g, e, e * 0.75, e * 0.74]][variant]
    s = 9.5
    marks = [0.0, 0.26, 0.5, 0.74]
    pitch_points = [(0, phrase[0] * 0.9)]
    for mark, p, end in zip(marks, phrase, marks[1:] + [1.0]):
        pitch_points += [((mark + 0.055) * s, p), ((end - 0.045) * s, p * 0.995)]
    pitch_points.append((s, phrase[-1] * 0.93))
    levels = [(0, 0), (0.1 * s, 0.75), (0.24 * s, 0.6), (0.33 * s, 0.95), (0.48 * s, 0.6), (0.57 * s, 1), (0.72 * s, 0.6), (0.8 * s, 0.7), (s, 0)]
    return tenor_voice(s, pitch_points, levels, [(0, 0.15), (s * 0.35, 0.6), (s * 0.6, 0.8), (s, 0.1)], rng, rough=0.4, breath=0.12, tremble=0.007)


# ---------------------------------------------------------------- breaking and falling
@sound("creature/plate", "creature", variants=3)
def plate_break(rng, variant):
    """A wall of carved limestone shears off, with bronze pins snapping."""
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


@sound("creature/collapse", "creature")
def collapse(rng, variant):
    """It goes down on its knees and then all the way: two arrivals, a long slide, and dust settling for a long time."""
    seconds = 13.0
    out = np.zeros(samples(seconds))
    for at, gain, v in ((0.0, 0.8, 0), (1.35, 1.0, 1), (1.62, 0.7, 2), (3.1, 0.75, 3)):
        place(out, step_thump(rng, v), at, gain * 1.1)
        place(out, step_crack(rng, v), at + 0.01, gain * 0.7)
        place(out, step_debris(rng, v), at + 0.25, gain * 0.5)
    slide = friction(5.0, rng, 60, lambda t: np.interp(t, [0, 0.7, 2.6, 5], [0, 1, 0.5, 0]), (5, 11), (41.2, 61.8))
    place(out, fade(slide, 0.2, 1), 1.5, 0.55)
    for at in (0.15, 1.5, 3.2):
        place(out, plate_break(rng, 0), at, 0.4)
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
    """Old masonry giving up: a crack, a hesitation, then all of it."""
    seconds = 7.5
    out = np.zeros(samples(seconds))
    place(out, stone_body(30, rng, 0.8), 0, 5)
    place(out, step_crack(rng, 0), 0.02, 1.0)
    fall = lambda t: np.exp(-0.5 * ((t - 1.9) / 0.55) ** 2) + 0.4 * np.exp(-np.maximum(t - 2, 0) / 1.3) * (t > 2)
    out += 0.7 * scatter(seconds, lambda t: 60 * fall(t), stone_set(34, rng, 6, 0.8), rng, amplitude=1.4, spread=0.9)
    out += 0.5 * scatter(seconds, lambda t: 260 * fall(t), stone_set(7, rng, 6, 0.3), rng, spread=1.0)
    out += 0.3 * scatter(seconds, lambda t: 800 * fall(t - 0.2), stone_set(1, rng, 6, 0.1), rng, spread=1.0)
    place(out, step_thump(rng, 1), 1.75, 2.2)
    out += shaped_noise(seconds, lambda t, f: fall(t) * bell_curve(f, 260, 1.6), rng) * 0.7
    return fade(soft_clip(level(out, 1.5), 1.4), 0.0005, 2.0)
