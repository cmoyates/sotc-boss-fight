"""
The Ringer's clothes, cut as patterns and draped over a body: tunic, sleeves, trousers, hood. `garment(name)` returns the draped sheet
(columns x rows x 3), cached in .tmp/wardrobe.   .venv/bin/python tools/sculpt/player/wardrobe/garments.py [names…] looks at them.
"""
import pathlib, sys
HERE = pathlib.Path(__file__).resolve(); sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]), str(HERE.parents[2])]
from kit import *
from ringer import J, between, bulge, curve, HEM, WAIST, FORWARD, SHIN_TOP
from drape import Solid, drape, F as D

CACHE = HERE.parents[4] / ".tmp/wardrobe"
SIDES = {"L": 1, "R": -1}

# ---------------------------------------------------------------- the body underneath
LEVELS = [.76, .88, .96, WAIST, 1.13, 1.22, 1.33, 1.41, 1.46, 1.50]
def trunk(p, wide=(.150, .168, .152, .112, .115, .127, .144, .134, .080, .050), deep=(.110, .118, .108, .084, .090, .098, .102, .088, .060, .048)):
    x, y, z = p.T; w, d, c = curve(y, LEVELS, wide), curve(y, LEVELS, deep), curve(y, LEVELS, [-.002, -.004, -.006, -.006, -.004, .0, .002, -.004, -.014, -.018])
    round_ = np.hypot(x / w, (z - c) / d); out = (round_ - 1) * np.minimum(w, d) * .92; s3, neck = J["spine3"], J["neck"]
    out = smin(out, capsule(p, s3 + [.115, .086, -.006], s3 + [-.115, .086, -.006], .046), .05); return smin(smax(smax(out, .865 + .30 * np.abs(x) * -1 + .03 - y, .04), y - 1.5, .02), capsule(p, neck + [0, -.05, 0], neck + [0, .08, .01], .058, .052), .04)
def leg(p, side):
    hip, knee, ankle, s = J["thigh" + side], J["shin" + side], J["foot" + side], SIDES[side]; out = np.array([s, 0, 0], D)
    d = bulge(p, [hip + out * .002 + [0, .0, -.006], between(hip, knee, .35) + FORWARD * .012 + out * .006, between(hip, knee, .75) + FORWARD * .004, knee + [0, 0, .004]], [.080, .073, .057, .050])
    return smin(d, bulge(p, [knee, between(knee, ankle, .3) - FORWARD * .016 + out * .004, between(knee, ankle, .55) - FORWARD * .008, between(knee, ankle, .85)], [.047, .050, .043, .036]), .02)
def arm(p, side):
    shoulder, elbow, wrist = (J[n + side] for n in ("upperArm", "forearm", "hand"))
    return smin(bulge(p, [shoulder, between(shoulder, elbow, .4), between(shoulder, elbow, .85), elbow], [.054, .047, .038, .037]), bulge(p, [elbow, between(elbow, wrist, .25), between(elbow, wrist, .7), wrist], [.037, .041, .030, .0255]), .02)
def person(p): return np.minimum.reduce([trunk(p)] + [f(p, s) for f in (leg, arm) for s in "LR"])

def ring(centre, axis, across, forward, angle, wide, deep):
    """Points round `centre`; angle 0 looks along `forward`."""
    return np.asarray(centre) + np.cos(angle)[..., None] * deep * forward + np.sin(angle)[..., None] * wide * across

# ---------------------------------------------------------------- tunic
TUNIC_TOP, TUNIC_SKIRT = .470, .285; TUNIC_LENGTH = TUNIC_TOP + TUNIC_SKIRT; BELT = TUNIC_TOP / TUNIC_LENGTH
def belt_ring(a, y):
    x = np.sin(a) * .1245; return np.stack([x, y + .012 * x / .13, -.006 + np.cos(a) * .0965], -1)
def neck_ring(a): return np.stack([np.sin(a) * .078, 1.478 + .006 * np.cos(a) * -1, -.018 + np.cos(a) * .070], -1)
def tunic():
    solid = Solid(lambda p: np.minimum(trunk(p), np.minimum(leg(p, "L"), leg(p, "R")) - .016 - .008 * smoothstep(.86, .92, p[:, 1]) * smoothstep(1.02, .99, p[:, 1])), [-.34, .68, -.32], [.34, 1.56, .32])
    across = lambda v: np.interp(v * TUNIC_LENGTH, [0, .05, .10, .20, TUNIC_TOP, TUNIC_TOP + .08, TUNIC_LENGTH], [.47, .72, .90, .98, .93, 1.05, 1.24])
    columns, rows = 72, 46; a = np.arange(columns) / columns * 2 * np.pi; v = np.linspace(0, 1, rows); metres = v * TUNIC_LENGTH; y = np.interp(metres, [0, .05, .10, TUNIC_TOP, TUNIC_LENGTH], [1.478, 1.462, 1.425, WAIST, HEM])
    wide = curve(y, LEVELS, [.215, .194, .172, .125, .135, .147, .162, .152, .098, .075]); deep = curve(y, LEVELS, [.170, .148, .128, .097, .108, .116, .118, .104, .078, .070])
    start = np.stack([np.sin(a)[:, None] * wide, np.broadcast_to(y, (columns, rows)), np.cos(a)[:, None] * deep - .006], -1)
    def pins(u, v, p):
        a = u * 2 * np.pi; metres = v * TUNIC_LENGTH; level = metres - TUNIC_TOP; mask = np.zeros(p.shape[:2], bool); held = p.copy(); mask[:, 0] = True; held[:, 0] = neck_ring(a)
        for r in np.flatnonzero(np.abs(level) < .017): mask[:, r] = True; held[:, r] = belt_ring(a + .05 * np.sin(a * 5 + 1) + .03 * np.sin(a * 11), WAIST - level[r])
        return mask, held
    # A hem is never level: longer behind.
    down = lambda u, v: TUNIC_LENGTH * (1 + .05 * smoothstep(BELT, 1, v) * (-np.cos(u * 2 * np.pi)))
    return drape(start, True, across, down, pins, solid, levels=(600, 240, 120), worn=.04, seed=4, noise=.006)

def sleeve(side):
    s = SIDES[side]; shoulder, elbow = J["upperArm" + side].astype(D), J["forearm" + side].astype(D); axis = (elbow - shoulder) / np.linalg.norm(elbow - shoulder); outward = np.cross(axis, FORWARD) * 1.; outward /= np.linalg.norm(outward)
    length = .365; solid = Solid(lambda p: arm(p, side), np.minimum(shoulder, elbow) - .16, np.maximum(shoulder, elbow) + .16)
    columns, rows = 40, 34; a = np.arange(columns) / columns * 2 * np.pi; v = np.linspace(0, 1, rows); start_at, end_at = -.045, .272
    def tube(a, t, wide, deep):
        tilt = smoothstep(.10, -.03, t); direction = axis * (1 - tilt) + np.array([s * .9, -.25, 0]) * tilt; direction /= np.linalg.norm(direction); out = np.cross(direction, FORWARD); out /= np.linalg.norm(out); return ring(shoulder + axis * t + np.array([-s * .004, -.006, 0]) * tilt, direction, out, FORWARD.astype(D), a, wide, deep)
    start = np.stack([tube(a, start_at + (end_at - start_at) * k, .046 + .026 * min(1, k * 6) - .012 * k, .056 + .018 * min(1, k * 6) - .014 * k) for k in v], 1)
    def pins(u, v, p):
        mask = np.zeros(p.shape[:2], bool); held = p.copy(); mask[:, 0] = mask[:, -1] = True; held[:, 0] = tube(u * 2 * np.pi, start_at, .046, .056); held[:, -1] = tube(u * 2 * np.pi, end_at, .0475, .0475); return mask, held
    return drape(start, True, lambda v: np.interp(v, [0, .12, .3, 1], [.33, .42, .43, .37]), lambda u, v: length, pins, solid, levels=(600, 240, 120), gravity=(0, -1.2, 0), worn=.05, seed=16 + s, noise=.006)

def trousers(side):
    s = SIDES[side]; hip, knee, ankle = J["thigh" + side].astype(D), J["shin" + side].astype(D), J["foot" + side].astype(D); length = .725
    solid = Solid(lambda p: np.minimum(leg(p, side), smax(trunk(p) + .004, .93 - p[:, 1], .03)), [min(0, s * .30) - .02, .34, -.2], [max(0, s * .30) + .02, 1.08, .2])
    columns, rows = 56, 70; a = np.arange(columns) / columns * 2 * np.pi; v = np.linspace(0, 1, rows); top, bottom = .985, SHIN_TOP - .006
    def tube(a, y, wide, deep, thigh=1.):
        t = np.clip((hip[1] - y) / (hip[1] - ankle[1]), -.1, 1); centre = hip + (ankle - hip) * t; centre = np.array([centre[0] + s * .006 * (y > .6), y, -.004 - .010 * smoothstep(.62, .42, y)]); return ring(centre, None, np.array([1., 0, 0]), np.array([0, 0, 1.]), a, wide, deep)
    heights = np.interp(v, [0, .12, 1], [top, .91, bottom]); start = np.stack([tube(a, y, *(np.interp(y, [.40, .5, .7, .92, .985], [.056, .066, .080, .092, .084]) * k for k in (1, 1.05))) for y in heights], 1); start[..., 0] = np.where(start[..., 0] * s < .004, .004 * s, start[..., 0])
    def pins(u, v, p):
        mask = np.zeros(p.shape[:2], bool); held = p.copy(); mask[:, 0] = True; held[:, 0] = tube(u * 2 * np.pi, top, .083, .096); held[:, 0, 0] = np.where(held[:, 0, 0] * s < .004, .004 * s, held[:, 0, 0]); mask[:, -1] = True; held[:, -1] = tube(u * 2 * np.pi, bottom, .0535, .0545); return mask, held
    return drape(start, True, lambda v: np.interp(v, [0, .15, .6, .85, 1], [.58, .62, .53, .50, .40]), lambda u, v: length, pins, solid, levels=(700, 260, 130), wall=s, gravity=(0, -.35, 0), worn=.075, seed=21 + s, noise=.006)

# ---------------------------------------------------------------- hood
def skull(p):
    c = J["head"] + np.array([0, .1, 0]); d = smin(ellipsoid(p, c + [0, .012, -.016], [.084, .108, .104]), capsule(p, J["neck"] + [0, -.06, 0], c + [0, -.06, -.01], .060, .056), .03)
    return smin(d, ellipsoid(p, c + [0, -.012, .030], [.076, .108, .074]), .02)
HOOD_FRONT, HOOD_DEPTH = .80, .315
def hood_edge(k):
    """The front opening, k = -1 (left of the neck) .. 1 (right), over the brow."""
    c = J["head"] + np.array([0, .1, 0]); t = k * np.pi * .80; narrow = 1 - .16 * smoothstep(.55, 1, np.abs(k)); return np.stack([-np.sin(t) * .098 * narrow, c[1] - .006 + np.cos(t) * .138 - .012 * smoothstep(.75, 1, np.abs(k)), c[2] + .098 + .020 * np.cos(t) - .030 * smoothstep(.55, 1, np.abs(k))], -1)
def hood():
    """One piece of cloth over the head, sewn to itself at the back; columns run from the left of the neck over the crown to the right."""
    c = (J["head"] + np.array([0, .1, 0])).astype(D); s3 = J["spine3"]
    solid = Solid(lambda p: np.minimum(skull(p) - .006, capsule(p, s3 + [.13, .080, -.012], s3 + [-.13, .080, -.012], .075)), [-.24, 1.28, -.32], [.24, 1.92, .26])
    columns, rows = 73, 30; k = np.linspace(-1, 1, columns); v = np.linspace(0, 1, rows); edge = hood_edge(k)
    # Behind, both halves meet in a seam that runs from the peak down the nape.
    seam = np.stack([np.zeros(columns), c[1] + .105 - .36 * np.abs(k), c[2] - .118 - .012 * np.sin(np.abs(k) * np.pi) - .012 * np.abs(k)], -1); round_ = np.stack([-np.sign(k) * .085 * np.minimum(1, np.abs(k) * 3) , np.zeros(columns), np.zeros(columns)], -1)
    start = np.stack([edge * (1 - t) + seam * t + round_ * np.sin(np.pi * t) * .9 + np.array([0, .02, 0]) * np.sin(np.pi * t) for t in v], 1)
    def pins(u, v, p):
        k = u * 2 - 1; mask = np.zeros(p.shape[:2], bool); held = p.copy(); mask[:, 0] = True; held[:, 0] = hood_edge(k); mask[:, -1] = True; seam = p[:, -1].copy(); mirrored = (seam + seam[::-1] * [-1, 1, 1]) / 2; seam = mirrored; seam[:, 0] = 0; held[:, -1] = seam
        for e in (0, -1): mask[e] = True; held[e] = p[e]
        return mask, held
    # The corner behind the crown is cut round. Left square, it is pressed into a pucker on the back of the head.
    across = lambda v: HOOD_FRONT * (1 + .10 * np.sin(np.pi * v) - .10 * smoothstep(.45, 1, v)); return drape(start, False, across, lambda u, v: HOOD_DEPTH * (1 - .22 * np.abs(2 * u - 1) ** 2 - .36 * np.exp(-((2 * u - 1) / .38) ** 2)), pins, solid, levels=(600, 240, 120), worn=.03, seed=31, noise=.004)

GARMENTS = {"tunic": tunic, "sleeveL": lambda: sleeve("L"), "sleeveR": lambda: sleeve("R"), "trousersL": lambda: trousers("L"), "trousersR": lambda: trousers("R"), "hood": hood}
def garment(name, fresh=False):
    path = CACHE / f"{name}.npy"
    if fresh or not path.exists(): CACHE.mkdir(parents=True, exist_ok=True); np.save(path, GARMENTS[name]())
    return np.load(path)

if __name__ == "__main__":
    import time
    from look import look, sheet_triangles
    names = sys.argv[1:] or list(GARMENTS)
    for name in names: t = time.time(); garment(name, True); print(name, garment(name).shape, f"{time.time() - t:.1f} s", flush=True)
