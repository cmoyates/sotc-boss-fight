"""Can it be climbed? Reads the baked collision meshes in the rest pose, finds every spot where a person can stop and rest
(level enough, grippy enough, half a square metre), and measures each intended route from the ground to the crown.

A route is a corridor. Its figure is the longest climb between two rests on the best way up it ("bottleneck"), and the
share of the holds on that corridor that are moss, root or timber. Climbing passes any surface except bronze.

    .venv/bin/python tools/sculpt/creature/routes.py [climb-limit-metres]
"""
import sys
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, minimum_spanning_tree
from scipy.spatial import cKDTree
from fast import F  # noqa: F401  (puts kit and anatomy on the path)
import anatomy, bake

ROUTES = {      # name -> capsules (from, to, radius) in creature space
    "leg, pelvis, back": [((-6.4, 0, -5), (-6.8, 14, -2), 4.5), ((-6.8, 14, -2), (-5.4, 27, -3), 4.5), ((-5.4, 27, -3), (-3, 33, -6), 4), ((-3, 33, -6), (-2.5, 48, -7), 3.6), ((-2.5, 48, -7), (0, 56.5, -6), 4)],
    "hand, forearm, shoulder": [((13.4, 3, 7), (13.5, 16, 4.5), 3.4), ((13.5, 16, 4.5), (15, 31, 1), 4), ((15, 31, 1), (12.5, 46, 1), 4), ((12.5, 46, 1), (8, 49, -1), 4.5), ((8, 49, -1), (2, 50, -4), 4), ((2, 50, -4), (0, 56.5, -5), 4.5)],
    "front leg, ribs, neck": [((6.4, 1, 3), (7, 16, 4.5), 4.5), ((7, 16, 4.5), (6, 29, 2.5), 4.5), ((6, 29, 2.5), (4.6, 33.5, 4), 3.5), ((4.6, 33.5, 4), (5, 46, 5), 4), ((5, 46, 5), (3, 50, 0), 4), ((3, 50, 0), (0, 56.5, -4), 4.5)],
}
def load():
    points, normals, grips, mosses, holds = [], [], [], [], []
    for piece in bake.all_pieces().values():
        if piece.name == "stay" or piece.name.startswith("lid"): continue
        z = np.load(bake.CACHE / "final" / f"{piece.name}#c.npz"); v = z["v"] + np.array(piece.origin); t = z["t"]; a = v[t]; cross = np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0]); area = np.linalg.norm(cross, axis=1) / 2; good = area > 1e-4
        attrs = z["a"][t[good, 0]]; moss, material = attrs[:, 2] / 255, attrs[:, 3]; bare = np.select([material == 8, material == 9, material == 10], [.02, 1, .8], .45)
        points.append(a[good].mean(1)); normals.append(cross[good] / (2 * area[good, None])); grips.append(bare + (1 - bare) * moss); holds.append((moss > .5) | (material == 9) | (material == 10)); mosses.append(area[good])
    return (np.concatenate(x) for x in (points, normals, grips, holds, mosses))
def capsule_mask(p, corridor):
    inside = np.zeros(len(p), bool)
    for a, b, r in corridor: a, b = np.array(a, float), np.array(b, float); ba = b - a; h = np.clip((p - a) @ ba / (ba @ ba), 0, 1); inside |= np.linalg.norm(p - a - h[:, None] * ba, axis=1) < r
    return inside
def main():
    limit = float(sys.argv[1]) if len(sys.argv) > 1 else 6.0; p, n, grip, hold, area = load(); tree = cKDTree(p); level = (n[:, 1] > .72) & (grip > .25)
    # head room: nothing solid within the 1.6 m above
    index = np.flatnonzero(level); above = [any(((p[j] - p[i])[1] > .55) and np.hypot(*(p[j] - p[i])[[0, 2]]) < .22 for j in tree.query_ball_point(p[i] + [0, 1.05, 0], .6)) for i in index[::1]]; index = index[~np.array(above)]
    q = p[index]; pairs = cKDTree(q).query_pairs(.45, output_type="ndarray"); pairs = pairs[np.abs(q[pairs[:, 0], 1] - q[pairs[:, 1], 1]) < .3]; _, label = connected_components(coo_matrix((np.ones(len(pairs)), pairs.T), (len(q), len(q))), directed=False)
    size = np.bincount(label, area[index]); rests = [k for k in range(len(size)) if size[k] > .5]; print(f"{len(rests)} resting places of at least 0.5 m2 on the whole body; {sum(size[k] for k in rests):.0f} m2 in all")
    keep = np.isin(label, rests); q, label = q[keep], np.unique(label[keep], return_inverse=True)[1]; failed = False
    for name, corridor in ROUTES.items():
        mask = capsule_mask(q, corridor); spots, tag = q[mask], label[mask]; names, tag = np.unique(tag, return_inverse=True); start = len(names); goal = np.unique(tag[(spots[:, 1] > 54.5) & (np.abs(spots[:, 0]) < 4)])
        close = cKDTree(spots).query_pairs(limit + 3, output_type="ndarray"); close = close[tag[close[:, 0]] != tag[close[:, 1]]]; length = np.linalg.norm(spots[close[:, 0]] - spots[close[:, 1]], axis=1); a, b = tag[close[:, 0]], tag[close[:, 1]]
        floor = np.full(start, 1e9); np.minimum.at(floor, tag, spots[:, 1]); a, b, length = np.concatenate([a, np.arange(start)]), np.concatenate([b, np.full(start, start)]), np.concatenate([length, np.maximum(floor, .05)]); order = np.argsort(length); a, b, length = a[order], b[order], length[order]
        first = np.unique(np.minimum(a, b) * (start + 1) + np.maximum(a, b), return_index=True)[1]; graph = minimum_spanning_tree(coo_matrix((length[first], (np.minimum(a, b)[first], np.maximum(a, b)[first])), (start + 1, start + 1))); graph = graph + graph.T
        best = {start: 0.0}; came = {}; queue = [start]
        while queue:
            at = queue.pop()
            for k in range(graph.indptr[at], graph.indptr[at + 1]):
                to = graph.indices[k]
                if to not in best: best[to] = max(best[at], graph.data[k]); came[to] = at; queue.append(to)
        reached = [g for g in goal if g in best]; soft = hold[capsule_mask(p, corridor) & (grip > .1)].mean()
        if not reached: print(f"FAIL {name}: crown not reached"); failed = True; continue
        end = min(reached, key=best.get); steps, at = 0, end; worst = (0, 0); gaps = []
        while at != start:
            gap, below = graph[at, came[at]], came[at]; worst = max(worst, (gap, spots[tag == at][:, 1].min())); steps += 1
            if gap > limit - .8:      # say where to build: the nearest pair of points on the two rests
                top = spots[tag == at]
                if below == start: point = top[top[:, 1].argmin()]; gaps.append(f"    {gap:.1f} m from the ground to {point.round(1)}")
                else: low = spots[tag == below]; far, k = cKDTree(low).query(top); i = far.argmin(); gaps.append(f"    {gap:.1f} m from {low[k[i]].round(1)} to {top[i].round(1)}")
            at = below
        failed |= best[end] > limit; print(f"{'ok  ' if best[end] <= limit else 'FAIL'} {name}: {steps} rests, longest climb between two {best[end]:.1f} m (near y = {worst[1]:.0f}), {soft:.0%} moss/root/timber"); print(*reversed(gaps), sep="\n")
    sys.exit(failed)
main()
