"""The Ringer: 1.75 m, barefoot-light, wrapped cloth, a bronze hook-key. Small sounds, close and dry."""
import numpy as np

from creature import droplets, friction, level, rubble, rubble_mix, skid, stone_set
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


def soft_sole(rng, dull=700):
    """What grass, sand and moss have in common: weight arriving through something that gives. No edge, no click."""
    seconds = 0.5
    out = np.zeros(samples(seconds))
    t = timeline(0.2)
    pitch = rng.uniform(66, 84)
    plant = np.sin(TAU * pitch * t + 0.5) * np.exp(-t / 0.018) * (1 - np.exp(-t / 0.005))
    gap = rng.uniform(0.05, 0.1)
    place(out, plant, 0.006, 0.3)
    place(out, burst(0.2, rng.uniform(170, 230), 1.0, 0.006, 0.026, rng), 0.006, 1.0)
    place(out, burst(0.2, rng.uniform(260, 380), 1.0, 0.007, 0.024, rng), gap, rng.uniform(0.35, 0.65))
    return level(lowpass(out, dull), 1), gap


def toe_drag(rng, centre, octaves, at, length, seconds=0.5):
    """The toe leaving: its own gesture, sometimes long, sometimes hardly there."""
    top = at + length * rng.uniform(0.35, 0.6)
    drag = shaped_noise(seconds, lambda t, f: swell(t, at, top, at + length * 1.4) * bell_curve(f, centre * (1 + 0.5 * (t - at)), octaves), rng, size=256)
    return level(drag, 1) * np.clip(1 + 0.4 * slow_random(len(drag), 40, rng), 0.1, 2)


@sound("player/step/grass", "player", variants=6)
def step_grass(rng, variant):
    """Weight first, dry straw folding under it, and only then a toe pulling through stalks."""
    base, gap = soft_sole(rng)
    folding = rng.uniform(1100, 1600)
    fold = shaped_noise(0.5, lambda t, f: np.exp(-0.5 * ((t - 0.035) / 0.022) ** 2) * bell_curve(f, folding, 0.9), rng, size=256)
    drag = toe_drag(rng, rng.uniform(1900, 2700), 0.75, gap + rng.uniform(0.02, 0.06), rng.uniform(0.08, 0.2))
    stalks = scatter(0.5, lambda t: 130 * np.exp(-((t - gap - 0.05) / 0.07) ** 2), [burst(0.03, c, 0.5, 0.0006, 0.004, rng, 128) for c in (1300, 1900, 2700, 3900)], rng, amplitude=0.5, spread=1.1)
    return fade(level(base + 0.34 * level(fold, 1) + rng.uniform(0.08, 0.3) * drag + 0.2 * level(stalks, 1), 0.8), 0.002, 0.12)


@sound("player/step/earth", "player", variants=6)
def step_earth(rng, variant):
    base, gap = sole(rng, 1.0, 2)
    return fade(level(base + crunch(rng, 0.42, 1100, 0.5, 0.34, 0.008, 0.06), 0.8), 0.001, 0.1)


@sound("player/step/sand", "player", variants=6)
def step_sand(rng, variant):
    """It gives, and goes on giving a moment longer than expected."""
    base, gap = soft_sole(rng, 560)
    give = shaped_noise(0.5, lambda t, f: (1 - np.exp(-t / 0.012)) * np.exp(-t / 0.055) * (bell_curve(f, 1150, 0.9) + 0.22 * bell_curve(f, 3600, 0.8)), rng, size=256)
    drag = toe_drag(rng, rng.uniform(1500, 2100), 0.9, gap + rng.uniform(0.01, 0.05), rng.uniform(0.1, 0.22))
    return fade(level(base * 0.9 + 0.55 * level(give, 1) + rng.uniform(0.1, 0.34) * drag, 0.8), 0.002, 0.14)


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
    """A wet cushion over stone: the stone is still there, underneath."""
    base, gap = soft_sole(rng, 620)
    pressing = rng.uniform(560, 760)
    press = shaped_noise(0.5, lambda t, f: np.exp(-0.5 * ((t - 0.03) / 0.02) ** 2) * bell_curve(f, pressing, 0.8), rng, size=256)
    drag = toe_drag(rng, rng.uniform(900, 1300), 0.7, gap + rng.uniform(0.0, 0.05), rng.uniform(0.06, 0.15))
    out = base + 0.3 * level(press, 1) + rng.uniform(0.05, 0.2) * drag
    place(out, lowpass(stone_body(1.6, rng, 0.2), 900), 0.008, 0.16)
    return fade(level(out, 0.8), 0.002, 0.12)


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
    """A wrapped foot on metal as thick as a wall. Mostly foot. While the weight is on it the metal cannot ring."""
    base, gap = sole(rng, 1.0, 0.9)
    out = np.zeros(samples(1.2))
    out[: len(base)] = base
    place(out, burst(0.2, rng.uniform(600, 950), 0.9, 0.001, 0.009, rng), 0.004, 0.5)
    ratios = rng.choice([2.4, 3, 4.02, 4.8, 5.43, 6.79, 8.2, 10.1, 12.4], 5, replace=False) * rng.uniform(0.98, 1.02, 5)
    loaded = [0.10, 0.28, 0.06, 0.45, 0.16, 0.7][variant]
    plate = modal(PRIME * ratios, rng.uniform(0.2, 1, 5) * (3 / ratios) ** 0.3, loaded * (3 / ratios) ** 0.5, 1.1, rng, attack=0.0015, doublet=2.2)
    place(out, level(plate, 1), 0.004, 0.16)
    place(out, level(plate, 1), gap, 0.05)
    return fade(level(out, 0.8), 0.001, 0.4)


def wash(seconds, shape, rng, centre=1100, loop=False):
    """Water moving over itself. Broad and low; what makes it wet is hundreds of bubbles too small to hear singly."""
    return level(shaped_noise(seconds, lambda t, f: shape(t) * (bell_curve(f, centre, 1.1) + 0.28 * bell_curve(f, centre * 3, 0.8)), rng, size=512, loop=loop), 1)


def water_slap(rng, size=1.0):
    """Water does not compress: struck, it answers like something solid, and low."""
    out = burst(0.3, 190 / size**0.4, 0.9, 0.0015, 0.022 * size**0.5, rng)
    return level(out + 0.55 * burst(0.3, 620 / size**0.3, 1.0, 0.001, 0.012 * size**0.4, rng), 1)


@sound("player/step/water", "player", variants=6)
def step_shallows(rng, variant):
    seconds = 0.85
    out = np.zeros(samples(seconds))
    place(out, soft_sole(rng, 500)[0], 0, 0.45)
    place(out, water_slap(rng, 0.8), 0.003, rng.uniform(0.7, 1.0))
    lift = rng.uniform(0.15, 0.24)
    out += rng.uniform(0.35, 0.5) * wash(seconds, lambda t: np.exp(-t / 0.06) + 0.8 * np.exp(-0.5 * ((t - lift) / 0.07) ** 2), rng, rng.uniform(850, 1250))
    out += 0.26 * level(droplets(seconds, 150, 900, 4200, rng, centre=lift, width=0.09), 1)
    for _ in range(rng.integers(0, 3)):  # a few late ones, falling back
        place(out, droplets(0.12, 5, 1100, 2600, rng), rng.uniform(0.4, 0.65), rng.uniform(0.1, 0.25))
    return fade(level(out, 0.8), 0.001, 0.25)


# ---------------------------------------------------------------- cloth and breath
@sound("player/cloth", "player", variants=8)
def cloth_flap(rng, variant):
    """Heavy linen lifting and falling back. It never cracks and never quite stops: every fold runs into the next."""
    seconds = 1.1
    out = np.zeros(samples(seconds))
    at = 0.1
    for _ in range(1 + variant % 3):
        rise, fall = rng.uniform(0.03, 0.06), rng.uniform(0.09, 0.2)
        centre = rng.uniform(330, 560)
        fold = shaped_noise(0.75, lambda t, f: np.where(t < 0.12, np.exp(-0.5 * ((t - 0.12) / rise) ** 2), np.exp(-(t - 0.12) / fall))
                            * (bell_curve(f, centre, 1.0) + 0.16 * np.exp(-np.maximum(t - 0.12, 0) / 0.05) * bell_curve(f, 1700, 0.9)), rng, size=512)
        place(out, level(fold, 1), at - 0.1, rng.uniform(0.4, 1))
        at += rng.uniform(0.13, 0.3)
    return fade(level(out, 0.75), 0.03, 0.4)


@sound("player/clothLoop", "player", loop=True)
def cloth_loop(rng, variant):
    """Ribbon-tails streaming: level and rate follow air speed. Several tails at unrelated paces, none of them fast."""
    seconds = 8.0
    n = samples(seconds)
    out = 0.35 * level(shaped_noise(seconds, lambda _, f: bell_curve(f, 420, 1.2), rng, loop=True, size=1024), 1)
    for centre, pace in ((300, 2.2), (460, 3.4), (700, 5.0), (980, 6.5)):
        tail = level(shaped_noise(seconds, lambda _, f: bell_curve(f, centre, 0.8), rng, loop=True, size=1024), 1)
        out += (420 / centre) ** 0.5 * 0.6 * tail * np.clip(0.75 + 0.4 * slow_random(n, pace, rng, True), 0.12, 2)
    return level(out, 0.85)


def winded(rng, seconds, effort, voiced):
    """Air knocked out of the chest by a heavy landing."""
    def shape(t, f):
        u = np.clip(t / seconds, 0, 1)
        envelope = np.sin(np.pi * u ** (np.log(0.5) / np.log(0.2))) ** 1.3
        return envelope * (1.0 * bell_curve(f, 620 + 240 * effort, 0.5) + 0.6 * bell_curve(f, 1500 + 260 * effort, 0.35) + 0.25 * bell_curve(f, 3400, 0.6))
    out = level(shaped_noise(seconds, shape, rng, size=512), 1)
    n = len(out)
    pitch_curve = curve([(0, 205), (seconds * 0.2, 232), (seconds, 168)], n) * (1 + 0.012 * slow_random(n, 14, rng))
    tone = formant_voice(pitch_curve, lambda t, f: bell_curve(f, 560, 0.35) + 0.4 * bell_curve(f, 1350, 0.25) + 0.1 * bell_curve(f, 2700, 0.3), rng, roughness=0.8, max_harmonics=22)
    out = out + voiced * level(tone, 1) * curve([(0, 0), (seconds * 0.16, 1), (seconds * 0.7, 0.2), (seconds, 0)], n)
    return fade(level(peaking(out, 880, 5, 2.2), 0.8), 0.01, 0.05)


def swell(t, start, peak, end, power=1.4):
    """Rounded rise and rounded fall, zero outside."""
    u = np.where(t < peak, (t - start) / max(peak - start, 1e-3), 1 - (t - peak) / max(end - peak, 1e-3))
    u = np.clip(u, 0, 1)
    return (u * u * (3 - 2 * u)) ** power


def breath(rng, seconds, inward, effort, hush=1.0, voiced=0.0, reach=1.0):
    """One breath of someone behind a mask of bone, in heavy cloth.

    Three things that do not start together: air at the nose, the wide dark cavity of the throat, linen moving over ribs.
    `voiced` is how hard the voice is held against it, `reach` how far the voice gets before it gives out.
    """
    total = seconds + 0.22
    late = rng.uniform(0.02, 0.09) * (1.3 - 0.5 * effort)
    throat_hz = (460 + 120 * effort if inward else 340 + 100 * effort) * rng.uniform(0.9, 1.08)
    nose_peak, throat_peak = (0.35, 0.6) if inward else (0.18, 0.32)
    nose = shaped_noise(total, lambda t, f: swell(t, 0, nose_peak * seconds, seconds * 0.85) * (bell_curve(f, 900, 0.7) + 0.10 * bell_curve(f, 2300, 0.7)), rng, size=512)
    # An aspirated vowel through a changing mouth opening. Wide, stationary noise reads as wind.
    def airway(t, f):
        opened = np.sin(np.pi * np.clip((t - late) / seconds, 0, 1))
        first = bell_curve(f, throat_hz * (1 + 0.24 * opened), 0.46)
        second = bell_curve(f, (1650 if inward else 1350) - 180 * opened, 0.32)
        edge = bell_curve(f, 2850 - 400 * opened, 0.24)
        return swell(t, late, late + throat_peak * seconds, late + seconds, 1.05) * (first + 0.45 * second + 0.16 * edge)
    throat = shaped_noise(total, airway, rng, size=1024)
    cloth_at = rng.uniform(0.05, 0.3) * seconds
    cloth = shaped_noise(total, lambda t, f: swell(t, cloth_at, cloth_at + 0.3 * seconds, cloth_at + 0.75 * seconds, 2) * bell_curve(f, 480, 1.0), rng, size=512)
    cloth *= np.clip(0.7 + 0.5 * slow_random(len(cloth), 16, rng), 0.05, 2)
    unsteady = np.clip(1 + (0.10 + 0.22 * effort) * slow_random(len(nose), 7 + 5 * effort, rng), 0.2, 2)
    out = (nose / nose.std() * (0.4 - 0.22 * effort) + throat / throat.std() * (0.5 + 0.5 * effort)) * unsteady + cloth / cloth.std() * 0.13
    if effort > 0:
        # Lips part just ahead of the air. At high load the throat catches on the way in.
        place(out, level(burst(0.12, 1850, 0.8, 0.002, 0.013, rng), 1), late * 0.65, effort * 1.4)
        if inward and effort > 0.7:
            out *= 1 - 0.74 * np.exp(-((timeline(total) - rng.uniform(0.13, 0.23)) / 0.026) ** 2)
    if voiced:
        n = len(out)
        end = seconds * (0.25 + 0.65 * reach)
        base = rng.uniform(142, 174)
        pitch = curve([(0, base * 0.94), (end * 0.5, base * 1.1), (end, base * (0.86 if reach > 0.6 else 1.16)), (total, base * 0.8)], n)
        pitch *= 1 + 0.012 * slow_random(n, 12, rng) + 0.008 * slow_random(n, 37, rng)
        tone = formant_voice(pitch, lambda t, f: (bell_curve(f, 390, 0.6) + 0.35 * bell_curve(f, 1050, 0.4) + 0.05 * bell_curve(f, 2500, 0.4)) / (1 + (f / 1500) ** 2), rng, roughness=0.9, max_harmonics=24)
        catch = np.clip(1 - 0.75 * np.abs(slow_random(n, 28, rng)), 0.08, 1)  # held against a closed throat: it creaks before it sounds
        out = out + 1.15 * voiced * tone / tone.std() * catch * curve([(0, 0), (end * 0.3, 0.55), (end * 0.75, 1), (end, 0.0 if reach < 0.6 else 0.3), (end * 1.2, 0), (total + 1, 0)], n)
    return fade(highpass(lowpass(out, 5200, 1), 80) * hush, 0.02, 0.1)


@sound("player/breath/gentle/in", "player", variants=4, uneven=True)
def breath_gentle_in(rng, variant):
    return breath(rng, rng.uniform(1.0, 1.3), True, 0.0, hush=[1.0, 0.3, 0.65, 0.12][variant])


@sound("player/breath/gentle/out", "player", variants=4, uneven=True)
def breath_gentle_out(rng, variant):
    return breath(rng, rng.uniform(1.2, 1.6), False, 0.0, hush=[0.8, 1.0, 0.5, 0.7][variant])


@sound("player/breath/effort/in", "player", variants=5, uneven=True)
def breath_effort_in(rng, variant):
    return breath(rng, rng.uniform(0.5, 0.66), True, 0.45, hush=[1.0, 0.4, 0.8, 0.18, 0.65][variant])


@sound("player/breath/effort/out", "player", variants=5, uneven=True)
def breath_effort_out(rng, variant):
    return breath(rng, rng.uniform(0.6, 0.8), False, 0.45, hush=[1.0, 0.7, 0.9, 0.6, 1.0][variant], voiced=[0, 0.1, 0, 0, 0.18][variant], reach=0.4)


@sound("player/breath/exhausted/in", "player", variants=5, uneven=True)
def breath_exhausted_in(rng, variant):
    return breath(rng, rng.uniform(0.38, 0.5), True, 0.85, hush=[1.0, 0.6, 0.85, 0.35, 0.75][variant])


@sound("player/breath/exhausted/out", "player", variants=5, uneven=True)
def breath_exhausted_out(rng, variant):
    return breath(rng, rng.uniform(0.48, 0.64), False, 0.9, hush=[1.0, 0.85, 0.7, 1.0, 0.8][variant], voiced=[0.3, 0, 0.45, 0.2, 0][variant], reach=[0.5, 1, 0.3, 0.8, 1][variant])


@sound("player/effort", "player", variants=6, uneven=True)
def effort_grunt(rng, variant):
    """Something heavy, done with the mouth shut. Sometimes the voice makes it to the end, sometimes only the air does."""
    return breath(rng, rng.uniform(0.38, 0.6), False, 0.7, hush=[1, 0.8, 0.9, 0.7, 1, 0.75][variant], voiced=[1.1, 0.5, 0.8, 0.25, 1.3, 0.7][variant], reach=[0.9, 0.3, 0.55, 0.2, 0.75, 0.4][variant])


# ---------------------------------------------------------------- hands, landings, slides
def palm(rng, seconds=0.5):
    """The same hand every time: flat of the palm, then the fingers closing as one movement. No separate taps."""
    out = np.zeros(samples(seconds))
    place(out, burst(0.2, 330, 0.9, 0.0016, 0.020, rng), 0.0, 1.0)
    place(out, burst(0.2, 780, 0.9, 0.0012, 0.010, rng), 0.0, 0.6)
    place(out, burst(0.2, rng.uniform(560, 800), 0.9, 0.006, 0.018, rng), rng.uniform(0.018, 0.035), 0.4)
    return level(out, 1)


@sound("player/grab/stone", "player", variants=5)
def grab_stone(rng, variant):
    out = palm(rng) + 0.3 * level(crunch(rng, 0.5, 700, 0.3, 0.2, 0.01, 0.07), 1)
    return fade(level(out, 0.8), 0.0005, 0.12)


@sound("player/grab/soft", "player", variants=5)
def grab_soft(rng, variant):
    """Moss and root: the palm sinks in, then a fistful of wet fibre is drawn tight."""
    out = lowpass(palm(rng), 1300)
    squeeze = shaped_noise(0.5, lambda t, f: swell(t, 0.02, 0.09 + 0.02 * variant, 0.3) * bell_curve(f, 620 + 1300 * t, 0.8), rng, size=512)
    return fade(level(level(out, 1) + 0.34 * level(squeeze, 1), 0.8), 0.001, 0.12)


@sound("player/grab/bronze", "player", variants=4)
def grab_bronze(rng, variant):
    """The metal has just begun to speak when the fingers close on it."""
    out = np.zeros(samples(0.9))
    place(out, palm(rng), 0, 1)
    ratios = rng.choice([3, 4.02, 4.8, 5.43, 6.79, 8.2, 10.1, 12.4], 5, replace=False)
    ring = modal(PRIME * ratios, rng.uniform(0.3, 1, 5), 0.8 * (3 / ratios) ** 0.5, 0.8, rng, attack=0.001, doublet=1.8)
    closing = rng.uniform(0.03, 0.06)
    ring *= np.exp(-np.maximum(timeline(0.8) - closing, 0) / 0.045)
    place(out, level(ring, 1), 0.001, 0.26)
    return fade(level(out, 0.8), 0.0005, 0.3)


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
        place(out, winded(rng, 0.34, 0.9, 0.5), 0.06, 0.3)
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


def slide_texture(rng, centre, octaves, sizes, rate, grit, low=0.5, seconds=8.0):
    """A body going down a slope: broad rubbing first, and stones of every size only where contact is hard enough."""
    n = samples(seconds)
    contact = 1 + 0.55 * np.tanh(0.6 * slow_random(n, 1.6, rng, True) + 0.45 * slow_random(n, 5.5, rng, True))
    at = lambda t: contact[np.minimum((t * SR).astype(int), n - 1)]
    rub = shaped_noise(seconds, lambda t, f: bell_curve(f, centre * at(t) ** 0.25, octaves), rng, loop=True, size=1024)
    weight = shaped_noise(seconds, lambda _, f: bell_curve(f, 150, 0.9), rng, loop=True, size=2048)
    out = (level(rub, 1) + low * level(weight, 1)) * contact
    if grit:
        stones = scatter(seconds, lambda t: rate * contact**2.2, rubble_mix(sizes, rng), rng, loop=True, amplitude=lambda t: contact, spread=1.25)
        out = level(out, 1) + grit * level(stones, 1)
    return level(out, 0.85)


@sound("player/slide/stone", "player", loop=True)
def slide_stone(rng, variant):
    return slide_texture(rng, 760, 1.3, (0.08, 0.2, 0.6, 1.6), 190, 0.5)


@sound("player/slide/grass", "player", loop=True)
def slide_grass(rng, variant):
    return slide_texture(rng, 1500, 1.2, (0.05, 0.1), 40, 0.12, low=0.4)


@sound("player/slide/soft", "player", loop=True)
def slide_soft(rng, variant):
    return slide_texture(rng, 480, 1.2, (0.1, 0.5, 1.2), 60, 0.22, low=0.7)


@sound("player/slide/water", "player", loop=True)
def slide_water(rng, variant):
    """Nearly all wash: a sheet of water being pushed aside, heavier now and then."""
    seconds = 8.0
    n = samples(seconds)
    surge = 1 + 0.5 * np.tanh(0.6 * slow_random(n, 1.4, rng, True) + 0.4 * slow_random(n, 4.5, rng, True))
    at = lambda t: surge[np.minimum((t * SR).astype(int), n - 1)]
    out = wash(seconds, at, rng, 900, loop=True) + 0.4 * level(shaped_noise(seconds, lambda t, f: at(t) * bell_curve(f, 260, 0.9), rng, loop=True, size=1024), 1)
    return level(level(out, 1) + 0.13 * level(droplets(seconds, 2600, 800, 4500, rng, loop=True), 1), 0.85)


@sound("player/splash", "player", variants=3)
def splash(rng, variant):
    """A body into a lake: the hit, the hole closing over it, and water coming back down."""
    seconds = 2.0
    out = np.zeros(samples(seconds))
    place(out, water_slap(rng, 5), 0.0, 1.0)
    close = rng.uniform(0.2, 0.3)
    place(out, burst(0.6, 150, 0.8, 0.03, 0.09, rng), close, 0.5)
    out += 0.5 * wash(seconds, lambda t: np.exp(-t / 0.09) + 0.75 * (1 - np.exp(-t / close)) * np.exp(-np.maximum(t - close, 0) / 0.32), rng, 780)
    out += 0.2 * level(droplets(seconds, 900, 700, 4200, rng, centre=0.5, width=0.27), 1)
    for _ in range(5):
        place(out, droplets(0.1, 6, 900, 2400, rng), rng.uniform(0.9, 1.6), rng.uniform(0.04, 0.12))
    return fade(level(soft_clip(out, 1.1), 0.85), 0.0008, 0.5)


# ---------------------------------------------------------------- drawing a stay
#: One heave takes 1.15 s (drawPulse in the player's parameters) and the spike moves between these times.
HEAVE_GIVES, HEAVE_STOPS = 0.28, 0.74


def groan_of_bronze(seconds, ratios, shape, rng, bend=0.0, damping=0.22):
    """Metal forced through a tight place: noise pressing on a few low modes. Pitched, but with no beat to count."""
    n = samples(seconds)
    ratios = np.asarray(ratios)
    press = lowpass(rng.standard_normal(n), 900) * shape * np.clip(1 + 0.6 * slow_random(n, 23, rng), 0.05, 3)
    out = convolve(press, modal(PRIME * ratios, 1 / ratios**0.6, damping / ratios**0.35, 0.5, rng, attack=0.004))[:n]
    if bend:
        t = np.arange(n) / SR
        out = np.interp(t + bend * (t / seconds) ** 2 * seconds * 0.5, t, out)
    return level(out, 1)


@sound("player/heave", "player", variants=9)
def heave(rng, variant):
    """One pull. Takes 0-2 are the first ones, when hardly anything moves; 6-8 the last, when a great deal does.

    Brace. The metal takes the load and complains, locked. Something lets go, once, low. It slides in uneven lengths and
    seats again with a knock felt in the arms. Then the air that was held all that time.
    """
    looseness = variant // 3 / 2
    seconds = 1.9
    n = samples(seconds)
    t = np.arange(n) / SR
    out = np.zeros(n)

    strain = groan_of_bronze(seconds, [4.8, 6.79, 9.05, 11.9], np.interp(t, [0, 0.05, HEAVE_GIVES, HEAVE_GIVES + 0.05, seconds], [0, 0.15, 1, 0, 0]), rng, bend=-0.08, damping=0.12)
    out += (0.20 - 0.08 * looseness) * strain
    for _ in range(rng.integers(3, 6)):  # stone creeping before it goes
        place(out, rubble(rng.uniform(0.2, 1.2), rng), rng.uniform(0.06, HEAVE_GIVES), rng.uniform(0.05, 0.16))

    # It breaks loose: the largest single moment.
    slip = level(stone_body(26, rng, 0.45, ring=0.8) + 0.7 * np.pad(rubble(12, rng), (0, samples(0.5)))[: samples(0.45)], 1)
    punch_time = timeline(0.4)
    punch = np.sin(TAU * (47 * punch_time + 0.9 * (1 - np.exp(-punch_time / 0.018)))) * np.exp(-punch_time / 0.075) * (1 - np.exp(-punch_time / 0.003))
    place(out, slip, HEAVE_GIVES, rng.uniform(0.22, 0.48))
    place(out, punch, HEAVE_GIVES, 0.42 + 0.25 * looseness)

    # Unequal lengths of travel with the load catching between them.
    moving = np.zeros(n)
    edges = np.sort(rng.uniform(HEAVE_GIVES + 0.06, HEAVE_STOPS - 0.06, 3 - int(looseness)))
    bounds = [HEAVE_GIVES, *edges, HEAVE_STOPS]
    for begin, end in zip(bounds, bounds[1:]):
        moving = np.maximum(moving, swell(t, begin - 0.01, begin + 0.25 * (end - begin), end + 0.03, 0.8) * rng.uniform(0.55, 1))
        if begin != HEAVE_GIVES:
            place(out, rubble(rng.uniform(3, 9), rng), begin, rng.uniform(0.04, 0.18))
    low = [[1.5, 2.4, 3.0, 4.02], [1.5, 2.0, 3.0, 4.8], [1.2, 2.0, 2.4, 4.02]][variant % 3]
    out += (0.42 + 0.22 * looseness) * groan_of_bronze(seconds, low, moving, rng, bend=0.10)
    rub = shaped_noise(seconds, lambda at, f: np.interp(at, t[::64], moving[::64]) * (bell_curve(f, 420, 1.0) + 0.35 * bell_curve(f, 1700, 0.9)), rng, size=512)
    out += (0.42 + 0.12 * looseness) * level(rub, 1)

    seat = level(stone_body(16, rng, 0.4, ring=0.7) + 0.3 * modal(PRIME * np.sort(rng.choice([1.2, 1.5, 1.78, 2, 2.4, 3, 4.02], 4, replace=False)), [1, 0.8, 0.5, 0.3], [0.2, 0.16, 0.12, 0.08], 0.4, rng, attack=0.002), 1)
    place(out, seat, HEAVE_STOPS, rng.uniform(0.18, 0.4))
    dust = scatter(seconds, lambda at: (40 + 260 * looseness) * np.where(at > HEAVE_GIVES, np.exp(-(at - HEAVE_GIVES) / 0.35), 0), rubble_mix((0.1, 0.3, 0.8), rng), rng, amplitude=0.4, spread=1.1)
    out += (0.10 + 0.10 * looseness) * level(dust, 1)

    # The voice is kept shut in until the metal goes, and gets less far every time.
    held = breath(rng, 0.5, False, 0.6, voiced=1.2, reach=[0.9, 0.5, 0.75][variant % 3] - 0.3 * looseness)
    place(out, level(held, 1), 0.11, 0.46)
    # Some pulls end with air still held. Avoid a second, identical grunt between every pair.
    release = breath(rng, rng.uniform(0.33, 0.55), False, 0.6)
    place(out, level(release, 1), HEAVE_STOPS + rng.uniform(-0.05, 0.08), [0.06, 0.16, 0.025][variant % 3])
    return fade(level(soft_clip(out, 1.15), 0.88), 0.004, 0.5)


@sound("player/spike/slide", "player", loop=True)
def spike_slide(rng, variant):
    """Bronze through stone, continuously, while the spike is moving."""
    seconds = 8.0
    n = samples(seconds)
    stone = friction(seconds, rng, 7, lambda t: 0.75 + 0.1 * np.sin(TAU * t / seconds * 2), loop=True, clusters=1.2, grit=0.7)
    press = np.clip(0.55 + 0.6 * slow_random(n, 3.1, rng, True), 0.02, 2)
    ratios = (1.5, 2.0, 3.0, 4.02, 4.8)
    ring = shaped_noise(seconds, lambda _, f: sum(np.exp(-0.5 * ((f - PRIME * r) / (3 + 1.8 * r)) ** 2) / r**0.7 for r in ratios), rng, loop=True, size=4096)
    out = level(stone, 1) + 0.5 * level(ring * press, 1)
    return level(np.tanh(out / out.std() / 2.2), 0.85)  # it plays for less than a second at a time: keep every second usable


@sound("player/spike/free", "player", variants=3)
def spike_free(rng, variant):
    """Knee, shoulder, crown. A pin shears; for an instant there is nothing at all; then the weight is in your hands.

    What rings afterwards is dark and different for each: the knee's is long and lowest, the shoulder's is choked by the
    roots it came out of, the crown's is thin, high up, and open to the air.
    """
    seconds = 6.5
    out = np.zeros(samples(seconds))
    shear = 0.02
    t = timeline(0.08)
    snap = highpass(rng.standard_normal(len(t)), 900) * np.exp(-t / 0.0035)
    place(out, level(snap, 1), shear, 0.55)
    place(out, stone_body(5, rng, 0.25, brightness=1.4, ring=0.5), shear, 1.1)
    loose = shear + [0.13, 0.17, 0.10][variant]  # nothing, for about as long as it takes to understand
    place(out, level(stone_body(30, rng, 0.6), 1), loose, 0.8)
    place(out, burst(0.5, 105, 0.8, 0.003, 0.09, rng), loose, 1.3)
    ratios, decay, dark = [
        ([1.0, 1.5, 2.0, 3.0, 4.02], 5.5, 700),
        ([0.75, 1.2, 1.78, 2.4, 3.6], 1.7, 520),
        ([1.2, 2.0, 2.4, 4.8, 6.0], 4.2, 1300),
    ][variant]
    ratios = np.array(ratios)
    tail = modal(PRIME * ratios, np.array([1, 0.85, 0.75, 0.45, 0.25]), decay * (ratios[0] / ratios) ** 0.8, seconds - loose, rng, attack=0.012, doublet=0.5)
    place(out, level(lowpass(tail, dark), 1), loose + 0.004, 0.5)
    place(out, level(skid(0.7, 6, rng), 1), loose + 0.03, 0.16)
    for _ in range(14):  # what was packed around it for centuries
        place(out, lowpass(rubble(np.exp(rng.uniform(-1, 1.6)), rng), 2600), loose + 0.1 + rng.exponential(0.5), rng.uniform(0.03, 0.16))
    return fade(level(soft_clip(out, 1.1), 0.88), 0.0005, 2.2)
