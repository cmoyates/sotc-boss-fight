"""The Ringer: 1.75 m, barefoot-light, wrapped cloth, a bronze hook-key. Small sounds, close and dry."""
import numpy as np

from creature import bubble, level, stone_set
from dsp import *
from registry import sound


def burst(seconds, centre, octaves, attack, decay, rng, size=256):
    return shaped_noise(seconds, lambda t, f: bell_curve(f, centre, octaves), rng, size=size) * \
        (1 - np.exp(-timeline(seconds) / attack)) * np.exp(-timeline(seconds) / decay)


def sole(rng, weight=1.0, softness=1.0):
    """The part common to all footsteps: a wrapped foot, heel then ball."""
    seconds = 0.42
    out = np.zeros(samples(seconds))
    t = timeline(0.2)
    heel = np.sin(TAU * (rng.uniform(74, 92) * t + 1.4 * (1 - np.exp(-t / 0.012)))) * np.exp(-t / 0.013) * (1 - np.exp(-t / (0.0015 * softness)))
    place(out, heel, 0.004, 0.42 * weight)
    place(out, burst(0.2, rng.uniform(210, 300), 1.1, 0.0015 * softness, 0.018, rng), 0.004, 1.0 * weight)
    gap = rng.uniform(0.055, 0.085)
    place(out, heel * 0.2, gap, weight)
    place(out, burst(0.2, rng.uniform(360, 520), 1.1, 0.002 * softness, 0.018, rng), gap, 0.65 * weight)
    return out, gap


def crunch(rng, seconds, rate, size, amplitude, start, length, spread=0.9, brightness=1.0):
    shape = lambda t: np.where(t > start, np.exp(-(t - start) / length), 0)
    return scatter(seconds, lambda t: rate * shape(t), stone_set(size, rng, 6, 0.06, brightness), rng, amplitude=lambda t: amplitude * shape(t) ** 0.5, spread=spread)


@sound("player/step/grass", "player", variants=6)
def step_grass(rng, variant):
    """Dry straw folding: a swish before contact, a crush, a few stalks springing back."""
    seconds = 0.42
    base, gap = sole(rng, 0.45, 3)
    swish = shaped_noise(seconds, lambda t, f: (np.exp(-0.5 * ((t - 0.045) / 0.03) ** 2) + 0.7 * np.exp(-0.5 * ((t - gap - 0.05) / 0.045) ** 2))
                         * (bell_curve(f, 3600, 0.9) + 0.3 * bell_curve(f, 1300, 0.7)), rng, size=256)
    stalks = scatter(seconds, lambda t: 420 * np.exp(-((t - 0.08) / 0.07) ** 2), [burst(0.02, c, 0.4, 0.0003, 0.0022, rng, 128) for c in (2300, 3400, 4600, 6200)], rng, amplitude=0.5)
    return fade(level(base * 0.8 + swish * 0.55 + stalks * 1.0, 0.8), 0.002, 0.1)


@sound("player/step/earth", "player", variants=6)
def step_earth(rng, variant):
    base, gap = sole(rng, 1.0, 2)
    return fade(level(base + crunch(rng, 0.42, 1100, 0.5, 0.34, 0.008, 0.06), 0.8), 0.001, 0.1)


@sound("player/step/sand", "player", variants=6)
def step_sand(rng, variant):
    base, gap = sole(rng, 0.5, 4)
    squeeze = shaped_noise(0.42, lambda t, f: (np.exp(-0.5 * ((t - 0.035) / 0.022) ** 2) + 0.8 * np.exp(-0.5 * ((t - gap - 0.04) / 0.04) ** 2))
                           * (bell_curve(f, 2100, 1.0) + 0.5 * bell_curve(f, 6200, 0.8)), rng, size=256)
    grains = scatter(0.42, lambda t: 5200 * np.exp(-t / 0.1), [burst(0.008, c, 0.4, 0.0002, 0.0008, rng, 64) for c in (4200, 5600, 7400)], rng, amplitude=0.5)
    return fade(level(base * 0.7 + squeeze * 0.6 + grains * 0.35, 0.8), 0.002, 0.12)


@sound("player/step/rock", "player", variants=6)
def step_rock(rng, variant):
    """Solid limestone, no hollow: a dry pat with a little grit that skitters."""
    base, gap = sole(rng, 0.9, 1)
    out = base
    place(out, stone_body(1.0, rng, 0.2, brightness=1.4), 0.004, 0.75)
    place(out, stone_body(0.7, rng, 0.2, brightness=1.4), gap, 0.5)
    return fade(level(out + crunch(rng, 0.42, 520, 0.3, 0.42, 0.012, 0.055), 0.8), 0.001, 0.1)


@sound("player/step/paving", "player", variants=6)
def step_paving(rng, variant):
    base, gap = sole(rng, 0.9, 0.8)
    out = base
    slab = stone_body(2.6, rng, 0.35, brightness=1.2, ring=1.5)
    place(out, slab, 0.004, 0.8)
    place(out, slab, gap, 0.42)
    return fade(level(out + crunch(rng, 0.42, 200, 0.3, 0.34, 0.012, 0.045), 0.8), 0.001, 0.12)


@sound("player/step/moss", "player", variants=6)
def step_moss(rng, variant):
    base, gap = sole(rng, 0.8, 6)
    damp = shaped_noise(0.42, lambda t, f: (np.exp(-0.5 * ((t - 0.05) / 0.03) ** 2) + 0.6 * np.exp(-0.5 * ((t - gap - 0.06) / 0.04) ** 2)) * bell_curve(f, 820, 0.9), rng, size=256)
    return fade(level(lowpass(base, 700) + damp * 0.4, 0.8), 0.004, 0.12)


@sound("player/step/wood", "player", variants=6)
def step_wood(rng, variant):
    """Root and beam: hollow, a short knock with a pitch."""
    base, gap = sole(rng, 0.7, 1)
    scale = rng.uniform(0.86, 1.16)
    knock = modal(np.array([126, 214, 352, 560, 910, 1480]) * scale, [1, 0.9, 0.6, 0.4, 0.2, 0.1], [0.13, 0.1, 0.075, 0.05, 0.03, 0.02], 0.25, rng, attack=0.0008)
    place(base, knock, 0.004, 0.36)
    place(base, knock, gap, 0.2)
    return fade(level(base, 0.8), 0.001, 0.1)


@sound("player/step/bronze", "player", variants=6)
def step_bronze(rng, variant):
    """Metal thick as a wall: a soft foot barely wakes it, and what wakes is in tune with the bell."""
    base, gap = sole(rng, 0.9, 1)
    out = np.zeros(samples(1.5))
    out[: len(base)] = base
    ratios = np.array([2, 3, 4.02, 5.43, 8.2, 10.1, 15, 21]) * rng.choice([1, 1, 1.2, 1.5])
    plate = modal(PRIME * ratios, np.array([0.5, 0.7, 0.8, 0.7, 0.5, 0.3, 0.2, 0.1]) * rng.uniform(0.5, 1, 8), 1.5 * (2 / ratios) ** 0.7, 1.45, rng, attack=0.001, doublet=1.4)
    place(out, plate, 0.004, 0.2)
    place(out, plate, gap, 0.12)
    return fade(level(out, 0.8), 0.001, 0.5)


@sound("player/step/water", "player", variants=6)
def step_shallows(rng, variant):
    seconds = 0.75
    base, gap = sole(rng, 0.35, 3)
    out = np.zeros(samples(seconds))
    out[: len(base)] = base
    out += shaped_noise(seconds, lambda t, f: np.exp(-t / 0.035) * bell_curve(f, 900, 1.2) + np.exp(-0.5 * ((t - 0.13) / 0.055) ** 2) * bell_curve(f, 2700, 1.0), rng, size=256) * 0.6
    for _ in range(rng.integers(9, 16)):
        place(out, bubble(rng.uniform(480, 2900), rng), rng.uniform(0.03, 0.42), rng.uniform(0.05, 0.22))
    return fade(level(out, 0.8), 0.001, 0.2)


# ---------------------------------------------------------------- cloth and breath
@sound("player/cloth", "player", variants=8)
def cloth_flap(rng, variant):
    """Heavy linen snapping once or twice in the wind."""
    seconds = 0.6
    out = np.zeros(samples(seconds))
    for flap in range(1 + variant % 3):
        at = 0.05 + flap * rng.uniform(0.09, 0.16)
        snap = shaped_noise(0.3, lambda t, f: np.exp(-0.5 * ((t - 0.04) / 0.018) ** 2) * (bell_curve(f, 480, 1.1) + 0.35 * bell_curve(f, 2100, 0.9)), rng, size=256)
        place(out, snap, at - 0.04, rng.uniform(0.5, 1))
    return fade(level(out, 0.75), 0.005, 0.15)


@sound("player/clothLoop", "player", loop=True)
def cloth_loop(rng, variant):
    """Ribbon-tails streaming: level and rate follow air speed."""
    seconds = 6.0
    n = samples(seconds)
    beat = 0.35 + np.logaddexp(0, 2.2 * slow_random(n, 11, rng, True)) / 2.2
    out = shaped_noise(seconds, lambda _, f: bell_curve(f, 620, 1.1) + 0.3 * bell_curve(f, 2300, 0.9), rng, loop=True, size=1024)
    return level(out * beat, 0.85)


def breath(rng, seconds, inward, effort, voiced=0.0):
    """One human breath. Effort moves the noise up and narrows the throat; `voiced` adds the strain in it."""
    peak = 0.42 if inward else 0.2
    def shape(t, f):
        u = np.clip(t / seconds, 0, 1)
        envelope = np.sin(np.pi * u ** (np.log(0.5) / np.log(peak))) ** 1.3
        if inward:
            tract = 0.8 * bell_curve(f, 1150 + 500 * effort, 0.35) + 0.8 * bell_curve(f, 2500 + 500 * effort, 0.35) + 0.4 * bell_curve(f, 5200, 0.5)
        else:
            tract = 1.0 * bell_curve(f, 620 + 240 * effort, 0.5) + 0.6 * bell_curve(f, 1500 + 260 * effort, 0.35) + 0.25 * bell_curve(f, 3400, 0.6)
        return envelope * tract
    out = level(shaped_noise(seconds, shape, rng, size=512), 1)
    if voiced:
        n = len(out)
        pitch_curve = curve([(0, 205), (seconds * 0.2, 232), (seconds, 168)], n) * (1 + 0.012 * slow_random(n, 14, rng))
        tone = formant_voice(pitch_curve, lambda t, f: bell_curve(f, 560, 0.35) + 0.4 * bell_curve(f, 1350, 0.25) + 0.1 * bell_curve(f, 2700, 0.3), rng, roughness=0.8, max_harmonics=22)
        out = out + voiced * level(tone, 1) * curve([(0, 0), (seconds * 0.16, 1), (seconds * 0.7, 0.2), (seconds, 0)], n)
    # The breath is heard from behind a mask of bone: a small hollow close to the mouth.
    return fade(level(peaking(out, 880, 5, 2.2), 0.8), 0.01, 0.05)


@sound("player/breath/gentle/in", "player", variants=3)
def breath_gentle_in(rng, variant):
    return breath(rng, rng.uniform(1.0, 1.25), True, 0.1)


@sound("player/breath/gentle/out", "player", variants=3)
def breath_gentle_out(rng, variant):
    return breath(rng, rng.uniform(1.2, 1.5), False, 0.0)


@sound("player/breath/effort/in", "player", variants=4)
def breath_effort_in(rng, variant):
    return breath(rng, rng.uniform(0.5, 0.62), True, 0.6)


@sound("player/breath/effort/out", "player", variants=4)
def breath_effort_out(rng, variant):
    return breath(rng, rng.uniform(0.55, 0.72), False, 0.5, 0.06)


@sound("player/breath/exhausted/in", "player", variants=4)
def breath_exhausted_in(rng, variant):
    return breath(rng, rng.uniform(0.36, 0.46), True, 1.0, 0.05)


@sound("player/breath/exhausted/out", "player", variants=4)
def breath_exhausted_out(rng, variant):
    return breath(rng, rng.uniform(0.42, 0.56), False, 1.0, 0.28)


@sound("player/effort", "player", variants=5)
def effort_grunt(rng, variant):
    return breath(rng, rng.uniform(0.28, 0.45), False, 0.9, 0.75)


# ---------------------------------------------------------------- hands, landings, slides
def slap(rng, seconds=0.5):
    out = np.zeros(samples(seconds))
    place(out, burst(0.2, 520, 1.0, 0.0012, 0.014, rng), 0.0, 0.9)
    place(out, burst(0.2, 1700, 0.9, 0.0008, 0.006, rng), 0.0, 0.4)
    for finger in range(4):
        place(out, burst(0.1, rng.uniform(900, 1600), 0.6, 0.0008, 0.006, rng), rng.uniform(0.004, 0.035), 0.25)
    return out


@sound("player/grab/stone", "player", variants=5)
def grab_stone(rng, variant):
    out = slap(rng) + crunch(rng, 0.5, 700, 0.3, 0.2, 0.01, 0.07)
    return fade(level(out, 0.8), 0.0005, 0.12)


@sound("player/grab/soft", "player", variants=5)
def grab_soft(rng, variant):
    """Moss and root: fistful of fibres tightening."""
    out = lowpass(slap(rng), 1500)
    out += shaped_noise(0.5, lambda t, f: np.exp(-0.5 * ((t - 0.07) / 0.05) ** 2) * bell_curve(f, 1400, 0.9), rng, size=256) * 0.4
    ticks = scatter(0.5, lambda t: 260 * np.exp(-((t - 0.09) / 0.06) ** 2), [modal([420, 980, 1900], [1, 0.6, 0.3], 0.02, 0.05, rng)], rng, amplitude=0.25)
    return fade(level(out + ticks, 0.8), 0.001, 0.12)


@sound("player/grab/bronze", "player", variants=4)
def grab_bronze(rng, variant):
    out = np.zeros(samples(1.3))
    place(out, slap(rng), 0, 1)
    ratios = np.array([3, 4.02, 5.43, 8.2, 12.4, 17])
    place(out, modal(PRIME * ratios, rng.uniform(0.3, 1, 6), 1.1 * (3 / ratios) ** 0.7, 1.3, rng, attack=0.001, doublet=1.8), 0.001, 0.13)
    return fade(level(out, 0.8), 0.0005, 0.4)


@sound("player/slip", "player", variants=3)
def grip_lost(rng, variant):
    """Fingers dragging off, grit going with them."""
    seconds = 0.8
    drag = shaped_noise(seconds, lambda t, f: np.exp(-0.5 * ((t - 0.2) / 0.13) ** 2) * bell_curve(f, 1100 + 1600 * t, 0.7), rng, size=256)
    grit = crunch(rng, seconds, 1100, 0.3, 0.3, 0.12, 0.2)
    return fade(level(drag * 0.6 + grit, 0.8), 0.01, 0.2)


def landing(rng, heavy):
    seconds = 1.1 if heavy else 0.6
    out = np.zeros(samples(seconds))
    t = timeline(0.4)
    body = np.sin(TAU * (54 * t + (2.0 if heavy else 1.2) * (1 - np.exp(-t / 0.02)))) * np.exp(-t / (0.05 if heavy else 0.022)) * (1 - np.exp(-t / 0.002))
    place(out, fade(body, 0, 0.1), 0.002, 0.5 if heavy else 0.36)
    place(out, burst(0.3, 260, 1.5, 0.0012, 0.05 if heavy else 0.025, rng), 0.002, 3.0 if heavy else 1.3)
    place(out, sole(rng, 0.8)[0], rng.uniform(0.02, 0.04), 0.8)
    cloth = shaped_noise(0.5, lambda t, f: np.exp(-0.5 * ((t - 0.1) / 0.05) ** 2) * bell_curve(f, 700, 1.1), rng, size=256)
    place(out, cloth, 0.02, 0.45)
    if heavy:
        place(out, burst(0.3, 520, 1.1, 0.002, 0.03, rng), 0.09, 1.5)  # hands down too
        place(out, breath(rng, 0.34, False, 0.9, 0.5), 0.06, 0.3)
    return out


@sound("player/land/light", "player", variants=5)
def land_light(rng, variant):
    return fade(level(landing(rng, False), 0.85), 0.0005, 0.15)


@sound("player/land/heavy", "player", variants=4)
def land_heavy(rng, variant):
    return fade(level(soft_clip(landing(rng, True), 1.3), 0.88), 0.0005, 0.3)


@sound("player/roll", "player", variants=4)
def roll(rng, variant):
    seconds = 0.85
    out = np.zeros(samples(seconds))
    for at, gain, centre in ((0.03, 0.8, 300), (0.16, 1.0, 240), (0.31, 0.7, 330), (0.46, 0.75, 420)):  # shoulder, back, hip, feet
        place(out, burst(0.2, centre * rng.uniform(0.85, 1.15), 1.0, 0.004, 0.03, rng), at + rng.uniform(-0.01, 0.01), gain)
    out += shaped_noise(seconds, lambda t, f: np.sin(np.pi * np.clip(t / 0.65, 0, 1)) * bell_curve(f, 950, 1.1), rng, size=512) * 0.22
    return fade(level(out + crunch(rng, seconds, 260, 0.35, 0.2, 0.05, 0.25), 0.85), 0.005, 0.2)


@sound("player/jump", "player", variants=5)
def jump(rng, variant):
    out = shaped_noise(0.45, lambda t, f: np.exp(-0.5 * ((t - 0.07) / 0.035) ** 2) * bell_curve(f, 540 + 1600 * t, 1.0), rng, size=256) * 0.5
    push = sole(rng, 0.7, 1.5)[0]
    out[: len(push)] += push * 0.6
    return fade(level(out, 0.8), 0.001, 0.12)


def slide_texture(rng, centre, octaves, grit_size, grit_rate, grit_gain, seconds=4.0):
    n = samples(seconds)
    rub = shaped_noise(seconds, lambda _, f: bell_curve(f, centre, octaves), rng, loop=True, size=1024)
    rub *= np.clip(1 + 0.3 * slow_random(n, 12, rng, True), 0.2, 2)
    grit = scatter(seconds, grit_rate, stone_set(grit_size, rng, 6, 0.06), rng, loop=True, amplitude=lambda t: 1, spread=1.0)
    return level(level(rub, 1) + grit_gain * level(grit, 1), 0.85)


@sound("player/slide/stone", "player", loop=True)
def slide_stone(rng, variant):
    return slide_texture(rng, 900, 1.0, 0.5, 900, 0.8)


@sound("player/slide/grass", "player", loop=True)
def slide_grass(rng, variant):
    return slide_texture(rng, 3200, 1.1, 0.2, 260, 0.25)


@sound("player/slide/soft", "player", loop=True)
def slide_soft(rng, variant):
    return slide_texture(rng, 620, 1.1, 0.4, 420, 0.3)


@sound("player/slide/water", "player", loop=True)
def slide_water(rng, variant):
    out = slide_texture(rng, 1500, 1.4, 0.2, 5, 0.0)
    for _ in range(140):
        place(out, bubble(rng.uniform(380, 2400), rng), rng.uniform(0, 4), rng.uniform(0.05, 0.25), loop=True)
    return level(out, 0.85)


@sound("player/splash", "player", variants=3)
def splash(rng, variant):
    seconds = 1.6
    out = shaped_noise(seconds, lambda t, f: np.exp(-t / 0.05) * bell_curve(f, 500, 1.4) * 1.5 + (1 - np.exp(-t / 0.04)) * np.exp(-t / 0.28) * bell_curve(f, 2300, 1.2), rng, size=256)
    for _ in range(60):
        place(out, bubble(rng.uniform(300, 2600), rng), rng.uniform(0.05, 1.1), rng.uniform(0.05, 0.4))
    return fade(level(out, 0.85), 0.001, 0.4)


# ---------------------------------------------------------------- drawing a stay
@sound("player/heave", "player", variants=5)
def heave(rng, variant):
    """One pull. Body effort outside, and through the hook the whole spike grumbles a little further out of its socket."""
    seconds = 1.7
    out = np.zeros(samples(seconds))
    place(out, breath(rng, 0.6, False, 1.0, 0.8), 0.02, 0.5)
    cycles = np.cumsum(np.interp(timeline(seconds), [0, 0.2, 0.7, 1.7], [0, 34, 20, 0]) * (1 + 0.2 * slow_random(len(out), 9, rng))) / SR
    train = np.zeros(len(out))
    onsets = np.flatnonzero(np.diff(cycles.astype(int)) > 0)
    train[onsets] = rng.uniform(0.4, 1, len(onsets))
    ratios = np.array([1, 1.5, 2, 3, 4.02, 5.43, 8.2])
    metal = convolve(train, modal(PRIME * ratios * (1 + variant * 0.012), [0.7, 0.7, 1, 0.8, 0.6, 0.4, 0.25], 0.5 / ratios**0.4, 0.6, rng, attack=0.002))[: len(out)]
    stone = convolve(train * rng.uniform(0.5, 1, len(train)), stone_body(9, rng, 0.3))[: len(out)]
    return fade(level(out * 0.7 + level(metal, 1) * 0.6 + level(stone, 1) * 0.55, 0.85), 0.005, 0.4)


@sound("player/spike/slide", "player", loop=True)
def spike_slide(rng, variant):
    """Bronze through stone, continuously, while the spike is moving."""
    from creature import friction
    seconds = 4.0
    stone = friction(seconds, rng, 8, lambda t: 0.8 + 0.15 * np.sin(TAU * t / seconds * 2), (22, 34), (PRIME * 2,), loop=True)
    n = samples(seconds)
    t = timeline(seconds)
    ring = sum(g * np.sin(TAU * np.round(PRIME * r * seconds) / seconds * t + rng.uniform(0, 6)) * np.clip(0.5 + 0.6 * slow_random(n, 7, rng, True), 0, 2) for r, g in ((2, 1), (3, 0.8), (4.02, 0.6), (5.43, 0.4)))
    return level(level(stone, 1) + 0.35 * level(ring, 1), 0.85)


@sound("player/spike/free", "player", variants=3)
def spike_free(rng, variant):
    """It lets go: a held breath of nothing, the pop of the socket, five metres of bronze ringing, falling, landing."""
    seconds = 6.0
    out = np.zeros(samples(seconds))
    place(out, stone_body(14, rng, 0.5), 0.02, 2.2)
    place(out, burst(0.4, 170, 1.0, 0.002, 0.06, rng), 0.02, 2.2)
    ratios = np.array([1.5, 2.0, 3.0, 4.02, 5.43, 6.8, 8.2, 11.6, 16.3]) * [1.0, 1.2, 1.0][variant]
    ring = modal(PRIME * ratios, [0.4, 0.9, 1, 0.8, 0.7, 0.4, 0.4, 0.25, 0.15], 5.0 * (1.5 / ratios) ** 0.75, seconds, rng, attack=0.002, doublet=1.1)
    place(out, ring, 0.03, 0.3)
    scrape = shaped_noise(0.5, lambda t, f: np.exp(-0.5 * ((t - 0.12) / 0.07) ** 2) * bell_curve(f, 1500 + 3000 * t, 0.7), rng, size=256)
    place(out, scrape, 0.0, 0.5)
    return fade(level(soft_clip(out, 1.1), 0.88), 0.0005, 2.0)
