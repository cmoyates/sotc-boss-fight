"""Diagnostic plots of recorded bird flights: plotBirds.py birds.json output_directory (needs matplotlib)."""
import json, sys, numpy as np
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
INK, SOFT, GRID = '#191919', '#666666', '#ececec'
SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac']
plt.rcParams.update({'font.size': 9, 'text.color': INK, 'axes.labelcolor': SOFT, 'xtick.color': SOFT, 'ytick.color': SOFT,
    'axes.edgecolor': '#cccccc', 'axes.spines.top': False, 'axes.spines.right': False, 'axes.grid': True, 'grid.color': GRID, 'axes.axisbelow': True})
data = json.load(open(sys.argv[1])); out = sys.argv[2]
track = np.array(data['tracks']); creature = np.array(data['creature']); step = data['step']
at = lambda seconds: int(round(seconds / step))

windows = [(data['toll'], data['toll'] + 6, 'Scatter'), (data['toll'] + 12, data['toll'] + 22, 'Flocks'), (75, 90, 'Coming home')]
fig, axes = plt.subplots(2, 3, figsize=(15, 9.5))
for column, (start, end, title) in enumerate(windows):
    part = track[at(start):at(end)]; body = creature[at(end)]
    for row, vertical in enumerate((2, 1)):
        ax = axes[row, column]
        for i in range(track.shape[1]):
            flying = part[:, i, 3] > 0
            line = np.where(flying[:, None], part[:, i, :3], np.nan)
            colour = SERIES[int(part[-1, i, 8])] if column == 1 else SERIES[0]
            ax.plot(line[:, 0], line[:, vertical], color=colour, lw=.7, alpha=.65)
            if flying[-1]: ax.plot(line[-1, 0], line[-1, vertical], 'o', ms=3, color=colour)
        ax.plot(body[0], body[vertical], 'o', ms=9, color=INK); ax.annotate('chest', (body[0], body[vertical]), xytext=(7, 7), textcoords='offset points')
        ax.set_aspect('equal'); ax.set_xlabel('east x (m)'); ax.set_ylabel(('south z (m)', 'height y (m)')[row])
        if row == 0: ax.invert_yaxis(); ax.set_title(f'{title}, {start}-{end} s' + (' (colour = flock)' if column == 1 else ''), loc='left')
fig.tight_layout(); fig.savefig(f'{out}/birds_tracks.png', dpi=80); plt.close(fig)

fig, axes = plt.subplots(1, 2, figsize=(13, 4.2))
wave = np.array([w[2:4] for w in data['wave']])
axes[0].plot(wave[:, 0], wave[:, 1], 'o', ms=5, color=SERIES[0], mec='white')
axes[0].set(xlabel='distance from the toll (m)', ylabel='take-off after the toll (s)', ylim=(0, None)); axes[0].set_title('Scatter wave', loc='left')
time = np.arange(len(track)) * step
axes[1].plot(time, ((track[:, :, 3] > 0) & (track[:, :, 3] < 9)).sum(1), color=SERIES[0], lw=2)
axes[1].axvline(data['toll'], color=SOFT, lw=1); axes[1].axvline(data['silence'], color=SOFT, lw=1)
axes[1].text(data['toll'] + 2, 4, 'toll'); axes[1].text(data['silence'] + 2, 4, 'silence')
axes[1].set(xlabel='time (s)', ylabel='birds in the air', ylim=(0, None)); axes[1].set_title('How many are flying', loc='left')
fig.tight_layout(); fig.savefig(f'{out}/birds_wave.png', dpi=80); plt.close(fig)

i = data['followed']
start, end = at(data['toll'] - 2), at(data['silence'] - 10)
fig, axes = plt.subplots(5, 1, figsize=(14, 10), sharex=True)
for ax, (values, name) in zip(axes, [(track[start:end, i, 1], 'height (m)'), (np.degrees(track[start:end, i, 4]), 'bank (deg)'), (track[start:end, i, 6], 'ground speed (m/s)'),
        (track[start:end, i, 5], 'flap amount'), (track[start:end, i, 7], 'wing spread')]):
    ax.plot(time[start:end], values, color=SERIES[0], lw=1.6); ax.set_title(name, loc='left', fontsize=9)
axes[-1].set_xlabel(f'time (s), bird {i}'); fig.tight_layout(); fig.savefig(f'{out}/birds_one.png', dpi=75); plt.close(fig)

fig, axes = plt.subplots(1, 2, figsize=(14, 5))
part = track[at(data['silence']):]
for k in range(0, track.shape[1], 5):
    line = np.where((part[:, k, 3] > 0)[:, None], part[:, k, :3], np.nan)
    axes[0].plot(line[:, 0], line[:, 2], color=SERIES[0], lw=.7, alpha=.7); axes[1].plot(line[:, 2], line[:, 1], color=SERIES[0], lw=.7, alpha=.7)
axes[0].set(xlabel='east x (m)', ylabel='south z (m)'); axes[0].invert_yaxis(); axes[0].set_aspect('equal'); axes[0].set_title('Farewell from above (every 5th bird)', loc='left')
axes[1].set(xlabel='south z (m)', ylabel='height (m)'); axes[1].set_title('Farewell from the side', loc='left')
fig.tight_layout(); fig.savefig(f'{out}/birds_farewell.png', dpi=80)
