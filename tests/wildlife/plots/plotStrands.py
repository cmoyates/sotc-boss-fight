"""plotStrands.py strands.json output_directory"""
import json, sys, numpy as np
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
INK, SOFT = '#191919', '#666666'; SERIES = ['#257de0', '#f47230', '#00b894']
plt.rcParams.update({'font.size': 9, 'text.color': INK, 'axes.labelcolor': SOFT, 'xtick.color': SOFT, 'ytick.color': SOFT, 'axes.edgecolor': '#cccccc',
    'axes.spines.top': False, 'axes.spines.right': False, 'axes.grid': True, 'grid.color': '#ececec', 'axes.axisbelow': True})
data = json.load(open(sys.argv[1])); out = sys.argv[2]
frames = np.array(data['frames']).reshape(len(data['frames']), 3, -1, 3)
fig, axes = plt.subplots(3, 4, figsize=(14, 11))
for row, name in enumerate(['ribbon 6 m', 'rope 9 m', 'moss 1.6 m']):
    for column, (start, title) in enumerate([(6, 'windy'), (12, 'body starts, 12 m/s2'), (14, 'body stops'), (37, 'after the silence')]):
        ax = axes[row, column]
        for k in range(12):
            shape = frames[int(start * 20) + k * 2, row]; shape = shape - [shape[0, 0], 40, 0]
            ax.plot(shape[:, 0], shape[:, 1], color=SERIES[0], lw=1.2, alpha=.2 + .8 * k / 11)
        ax.set_aspect('equal'); ax.set_title(f'{name}: {title}', loc='left', fontsize=9)
fig.text(.5, .005, 'horizontal distance from the root (m); 12 shapes over 1.2 s, darker = later', ha='center', color=SOFT)
fig.tight_layout(rect=(0, .02, 1, 1)); fig.savefig(f'{out}/strands_shapes.png', dpi=75); plt.close(fig)
allp = np.array(data['all']).reshape(-1, data['nodes'], 4)
fig, axes = plt.subplots(1, 2, figsize=(13, 10))
for ax, axis, label in zip(axes, (0, 2), ('east x (m)', 'south z (m)')):
    for head, tail, radius in data['bones']:
        ax.plot([head[axis], tail[axis]], [head[1], tail[1]], color='#dddddd', lw=radius * 13.5, solid_capstyle='round', zorder=1)
    for kind, name in enumerate(['ribbon', 'rope', 'moss']):
        for j, s in enumerate(np.nonzero(np.array(data['type']) == kind)[0]):
            ax.plot(allp[s, :, axis], allp[s, :, 1], color=SERIES[kind], lw=1, zorder=2, label=name if j == 0 else None)
    ax.set_aspect('equal'); ax.set_xlabel(label); ax.set_ylabel('height (m)')
axes[0].legend(frameon=False)
fig.tight_layout(); fig.savefig(f'{out}/strands_creature.png', dpi=75)
