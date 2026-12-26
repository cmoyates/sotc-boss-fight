"""The bell. One instrument, cut into voices so that any stay can take its own partials away.

A toll is played as several clips started on the same sample:
  strike  clapper on the sound bow (always there)
  core    hum, prime and the dull partials between the named ones (always there, until the tongue is taken)
  knee    the quint family       -> gone once the knee stay is drawn
  shoulder the tierce family     -> gone once the shoulder stay is drawn (no minor third left: the lullaby loses its fall)
  crown   the nominal family     -> gone once the crown stay is drawn (no brilliance, no clear strike note)
  wound   rattle of loose bronze -> grows with every stay drawn
"""
import numpy as np

from dsp import *
from registry import sound

TOLL_SECONDS = 30.0

#: (ratio to prime, amplitude, T60 seconds, rise seconds)
CORE = [(0.5, 0.95, 46, 0.22), (1.0, 0.85, 34, 0.06), (2.67, 0.26, 13, 0.012), (3.38, 0.20, 11, 0.01), (6.79, 0.20, 7, 0.004), (9.05, 0.12, 5, 0.003)]
QUINT = [(1.5, 0.52, 26, 0.05), (3.0, 0.58, 18, 0.012), (5.97, 0.32, 9, 0.004), (7.5, 0.20, 7, 0.003), (11.9, 0.10, 4, 0.002)]
TIERCE = [(1.2, 0.80, 30, 0.05), (2.4, 0.50, 20, 0.018), (2.52, 0.16, 14, 0.014), (4.8, 0.40, 11, 0.005), (9.6, 0.15, 5, 0.002), (14.3, 0.07, 3, 0.002)]
NOMINAL = [(2.0, 0.78, 27, 0.02), (4.02, 0.68, 15, 0.006), (5.43, 0.54, 11, 0.004), (8.2, 0.40, 7.5, 0.003),
           (10.1, 0.28, 5.6, 0.002), (12.4, 0.21, 4.4, 0.002), (15.0, 0.15, 3.3, 0.001), (18.1, 0.10, 2.5, 0.001), (21.6, 0.07, 1.9, 0.001)]


def ring(partials, rng, seconds=TOLL_SECONDS, scale=1.0, damping=1.0, detune=0.0):
    out = np.zeros(samples(seconds))
    for ratio, amplitude, t60, rise in partials:
        frequency = PRIME * ratio * scale * (1 + rng.uniform(-detune, detune))
        # A cast bell is never quite round: every partial is a pair a fraction of a hertz apart, so the tail breathes.
        out += modal(frequency, amplitude, t60 * damping, seconds, rng, attack=rise, doublet=0.09 + 0.09 * ratio**0.6)
    return fade(out, 0.0005, 3.0 if seconds > 12 else seconds * 0.3)


def clapper(rng, seconds, weight=1.0):
    """Iron ball on the sound bow: a soft-edged knock, then a crowd of very short high modes."""
    ratios = np.sort(rng.uniform(5, 62, 70))
    clang = modal(PRIME * ratios, rng.uniform(0.2, 1, 70) * (5 / ratios) ** 0.75, 1.5 * (6 / ratios) ** 0.75, seconds, rng, attack=0.0012)
    t = timeline(seconds)
    knock = lowpass(rng.standard_normal(len(t)), 420) * np.exp(-t / 0.035) * 3.2
    thud = np.sin(TAU * (58 * t - 9 * np.exp(-t / 0.03) * 0.03)) * np.exp(-t / 0.11) * (1 - np.exp(-t / 0.003))
    return clang * 0.34 + (knock * 0.5 + thud * 0.55) * weight


@sound("bell/toll/strike", "bell", family="toll")
def toll_strike(rng, variant):
    return fade(clapper(rng, 6.0), 0.001, 1.5) * 0.9


@sound("bell/toll/core", "bell", family="toll")
def toll_core(rng, variant):
    return ring(CORE, rng)


@sound("bell/toll/knee", "bell", family="toll")
def toll_quint(rng, variant):
    return ring(QUINT, rng)


@sound("bell/toll/shoulder", "bell", family="toll")
def toll_tierce(rng, variant):
    return ring(TIERCE, rng)


@sound("bell/toll/crown", "bell", family="toll")
def toll_nominal(rng, variant):
    return ring(NOMINAL, rng, seconds=26)


@sound("bell/toll/wound", "bell", family="toll")
def toll_wound(rng, variant):
    """Loose bronze buzzing against the bell: contact noise gated by the bell's own vibration."""
    seconds = 9.0
    t = timeline(seconds)
    drive = np.sin(TAU * PRIME * t) * np.clip(1 + 0.4 * slow_random(len(t), 3.5, rng), 0.2, 2)
    contact = np.maximum(drive - 0.62 - 0.5 * t / seconds, 0) ** 1.4
    plates = [modal(rng.uniform(380, 3400, 9), rng.uniform(0.3, 1, 9), rng.uniform(0.04, 0.16, 9), 0.3, rng) for _ in range(3)]
    rattle = sum(convolve(contact * rng.standard_normal(len(t)), plate)[: len(t)] for plate in plates)
    sour = ring([(1.07, 0.5, 9, 0.05), (1.78, 0.4, 6, 0.02), (3.71, 0.24, 4, 0.01)], rng, seconds)
    return fade(0.5 * rattle / np.abs(rattle).max() * np.exp(-t / 1.6) + sour * 0.55, 0.004, 3.0)


@sound("bell/distant", "bell")
def distant_toll(rng, variant):
    """The first thing heard in the game: the same bell across half a kilometre of evening air."""
    seconds = 17.0
    whole = sum(ring(p, rng, seconds) for p in (CORE, QUINT, TIERCE, NOMINAL)) + fade(clapper(rng, seconds), 0.001, 2)
    whole = lowpass(whole, 850, 1)
    wet = convolve(whole, valley_ir(rng))[: len(whole)].mean(axis=1)
    wet *= np.abs(whole).max() / np.abs(wet).max()
    # Air between here and there is not still: the level wanders.
    wander = 1 + 0.13 * slow_random(len(whole), 0.8, rng)
    return fade((whole * 0.35 + wet * 0.9) * wander, 0.05, 5.0)


@sound("bell/clink", "bell", variants=6)
def soft_clink(rng, variant):
    """Tongue brushing the lip as the body sways. The bell answers from very far down."""
    seconds = 4.5
    strength = [0.4, 0.55, 0.7, 0.5, 0.9, 0.35][variant]
    pairs = [(1, 0.35, 6, 0.09), (1.2, 0.3, 5, 0.08), (1.5, 0.22, 4.5, 0.06), (2, 0.5, 4.5, 0.03), (3, 0.34, 3.2, 0.012),
             (4.02, 0.34 * strength, 2.6, 0.008), (5.43, 0.22 * strength, 1.8, 0.006)]
    body = ring([(r, a * rng.uniform(0.5, 1.2), d, rise) for r, a, d, rise in pairs], rng, seconds)
    touch = fade(clapper(rng, seconds, 0.35), 0.002, 1.0) * strength * 0.5
    out = body + touch
    if variant in (2, 4):  # sometimes it bounces
        place(out, (body * 0.45 + touch * 0.3)[: len(out)], rng.uniform(0.17, 0.33))
    return fade(out, 0.001, 1.6)


@sound("bell/broken", "bell")
def broken_strike(rng, variant):
    """The bell drops into the chest cradle and speaks for the last time: cracked, choked, tuned to nothing."""
    seconds = 15.0
    t = timeline(seconds)
    sour = [(0.5, 0.9, 15, 0.12), (0.93, 0.7, 9, 0.05), (1.13, 0.6, 7, 0.04), (1.41, 0.5, 6, 0.03), (1.87, 0.5, 5, 0.02),
            (2.71, 0.36, 3.4, 0.01), (3.56, 0.28, 2.4, 0.007), (5.1, 0.2, 1.7, 0.004), (7.3, 0.14, 1.1, 0.003)]
    body = ring(sour, rng, seconds, detune=0.01)
    # The crack shuts and opens twice a cycle while the metal still moves enough.
    gate = np.maximum(np.sin(TAU * PRIME * 0.93 * t) - 0.25 - t * 0.13, 0)
    plate = modal(rng.uniform(260, 4200, 24), rng.uniform(0.2, 1, 24), rng.uniform(0.03, 0.2, 24), 0.4, rng)
    crack = convolve(gate * rng.standard_normal(len(t)), plate)[: len(t)]
    crack *= 0.75 / np.abs(crack).max() * np.exp(-t / 0.9)
    out = body * 0.55 + clapper(rng, seconds, 1.5) * 1.1 + crack
    for at, gain in ((0.42, 0.5), (0.74, 0.3), (0.96, 0.17), (1.13, 0.09)):  # bounces, quickening
        place(out, (body[: samples(6)] * 0.3 + clapper(rng, 6.0, 1.2)) * np.linspace(1, 0, samples(6)), at, gain)
    return fade(soft_clip(out * 0.7, 1.3), 0.001, 5.0)


@sound("bell/human", "bell", variants=2)
def human_strike(rng, variant):
    """A person with a hook-key against eight metres of bronze lying on its side. Small, close, honest.

    The hum hardly wakes. The tierce, which the wounds had taken, comes back late and very quietly.
    """
    seconds = 16.0
    partials = [(1.0, 0.16, 15, 0.35), (1.2, 0.26, 15, 1.1), (1.5, 0.2, 12, 0.3), (2.0, 0.5, 12, 0.05), (2.4, 0.3, 10, 0.6),
                (3.0, 0.46, 9, 0.02), (4.02, 0.5, 7.5, 0.008), (5.43, 0.36, 5.5, 0.005), (8.2, 0.24, 3.4, 0.003), (10.1, 0.14, 2.4, 0.002)]
    out = ring(partials, rng, seconds)
    t = timeline(seconds)
    ratios = rng.uniform(12, 90, 40)
    tick = modal(PRIME * ratios, rng.uniform(0.2, 1, 40) * (12 / ratios) ** 0.5, 0.35 * (12 / ratios) ** 0.6, seconds, rng)
    wood = bandpass(rng.standard_normal(len(t)), 300, 2200) * np.exp(-t / 0.008)
    return fade(out + tick * 0.05 + wood * 0.7 * (1 + 0.3 * variant), 0.0005, 6.0)
