"""plotCritters.py critters.json output_directory"""
import json, sys, numpy as np
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
INK, SOFT = '#191919', '#666666'; SERIES = ['#257de0', '#f47230', '#00b894']
plt.rcParams.update({'font.size': 9, 'text.color': INK, 'axes.labelcolor': SOFT, 'xtick.color': SOFT, 'ytick.color': SOFT, 'axes.edgecolor': '#cccccc',
    'axes.spines.top': False, 'axes.spines.right': False, 'axes.grid': True, 'grid.color': '#ececec', 'axes.axisbelow': True})
d = json.load(open(sys.argv[1])); out = sys.argv[2]
fig, axes = plt.subplots(2, 3, figsize=(16, 9.5))
ax = axes[0, 0]; h = np.array(d['hares']); w = np.array(d['walker'])
ax.plot(w[:, 0], w[:, 1], color=SOFT, lw=1.5, label='player, chasing'); ax.plot(h[:, 0], h[:, 2], color=SERIES[0], lw=1.5, label='hare 1'); ax.plot(h[:, 3], h[:, 5], color=SERIES[1], lw=1.5, label='hare 2')
ax.invert_yaxis(); ax.set_aspect('equal'); ax.legend(frameon=False); ax.set(xlabel='east x (m)', ylabel='south z (m)'); ax.set_title('Hares, 30 s chase', loc='left')
p = np.array(d['pose']); t = np.arange(len(p)) / 120
ax = axes[0, 1]
for c, (k, n) in zip(SERIES, [(4, 'fore leg (rad)'), (5, 'hind leg (rad)'), (1, 'spine flex')]): ax.plot(t, p[:, k], color=c, lw=1.8, label=n)
ax.legend(frameon=False, loc='upper right'); ax.set_xlabel('time (s)'); ax.set_ylim(-1.2, 1.9); ax.set_title('Gait above 11 m/s', loc='left')
ax = axes[0, 2]; L = .3
for n, k in enumerate(range(0, 40, 4)):  # stick hare, one shape every 1/30 s
    q = p[k]; x0 = n * .75; y = .3 + q[2]; half = .2 + .07 * q[1]; c, s = np.cos(q[3]), np.sin(q[3])
    hip, sh = (x0 - half * c, y - half * s), (x0 + half * c, y + half * s); mid = (x0, y + .05 - .07 * q[1])
    ax.plot([hip[0], mid[0], sh[0]], [hip[1], mid[1], sh[1]], color=INK, lw=3, solid_capstyle='round')
    for joint, a, on, col in ((hip, q[5], q[7], SERIES[1]), (sh, q[4], q[6], SERIES[0])):
        reach = L / np.cos(a) if on else L * .85
        ax.plot([joint[0], joint[0] + reach * np.sin(a)], [joint[1], joint[1] - reach * np.cos(a)], color=col, lw=2)
ax.axhline(0, color=SOFT, lw=1); ax.set_aspect('equal'); ax.set_title('One bound, every 1/30 s (orange hind, blue fore)', loc='left'); ax.set_xticks([])
ax = axes[1, 0]
for key, line in d['insects'].items():
    line = np.array(line); r = np.hypot(line[:, 0] - line[0, 0], line[:, 2] - line[0, 2]); kind = int(key.split('-')[2])
    ax.plot(r, line[:, 1], color=SERIES[kind], lw=1)
for k, n in enumerate(['grasshopper', 'moth']): ax.plot([], [], color=SERIES[k], label=n)
ax.legend(frameon=False); ax.set(xlabel='distance from the start (m)', ylabel='height above ground (m)'); ax.set_title('Insects', loc='left')
ax = axes[1, 1]; f = np.array(d['fish']).reshape(len(d['fish']), -1, 3); near = np.hypot(f[0, :, 0] - f[0, 0, 0], f[0, :, 2] - f[0, 0, 2]) < 9
for i in np.nonzero(near)[0]: ax.plot(f[:, i, 0], f[:, i, 2], color=SERIES[0], lw=1.2); ax.plot(f[0, i, 0], f[0, i, 2], 'o', ms=5, color=SERIES[0], mec='white')
k = int(.5 * 30); ax.plot(f[k, 0, 0] + 1, f[k, 0, 2], 'x', color=INK, ms=9); ax.annotate('ripple', (f[k, 0, 0] + 1, f[k, 0, 2]), xytext=(6, 6), textcoords='offset points')
ax.set_aspect('equal'); ax.set(xlabel='east x (m)', ylabel='south z (m)'); ax.set_title('Shoal and a splash, 3.5 s', loc='left')
ax = axes[1, 2]; g = np.array(d['dragonflies']); ax.plot(g[:, 0], g[:, 2], '.', ms=3, color=SERIES[0]); ax.set_aspect('equal')
ax.set(xlabel='east x (m)', ylabel='south z (m)'); ax.set_title('One dragonfly, 15 s, dot every 25 ms', loc='left')
fig.tight_layout(); fig.savefig(f'{out}/critters.png', dpi=72)
