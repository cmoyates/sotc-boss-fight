"""Jointed beds. Local X is uphill on the dipping slabs."""

import numpy as np
import kit
from kit import smax, smoothstep, Part


def pigment(scale):
    def paint(p, n, ao, cavity):
        q = p / scale
        exposure = n[:, 1] + 0.14 * n[:, 0]
        damp = kit.fbm(q, 0.23, 4, seed=73)
        flecks = kit.noise(q, 0.034, 9)
        turf = smoothstep(0.38, 0.96, exposure + 0.84 * damp - 0.26 * cavity)
        crust = smoothstep(0.26, 0.53, flecks + 0.42 * damp) * smoothstep(-0.3, 0.63, exposure)
        return dict(material=3, moss=np.maximum(0.93 * turf, 0.48 * crust))

    return paint


def jointed(seed, height, depth, dip, stack=False):
    rng = np.random.default_rng(seed)
    planes = []
    for angle in np.arange(8) * np.pi / 4 + rng.uniform(-0.3, 0.3, 8):
        planes.append(
            (np.cos(angle), np.sin(angle) / depth, rng.uniform(0.39, 0.52), rng.uniform(-0.12, 0.22))
        )
    small = 22 <= seed <= 25
    ramp = 19 <= seed <= 21
    azimuth = rng.uniform(-3, 3)
    fracture = rng.uniform(-0.21, 0.24)
    tilt = rng.uniform(-0.21, 0.21)
    slope = [0.44, -0.21, 0.12, -0.32, 0.31][seed % 5]

    def field(p):
        x, y, z = p.T
        fold = np.sin(x * 9 + z * 7 + seed) * 0.008 + np.sin(z * 23 - x * 17 + y * 12) * 0.004
        bed = y - dip * x - fold
        grit = np.sin(35 * x + 12 * z - 22 * y) * np.cos(24 * z + 16 * y) * 0.006
        h = bed / max(0.48, height)
        # Ledges retreat on a spiral of alternating current-resistant beds.
        if stack:
            level = np.clip(h * 8, 0, 7.99)
            floor = np.floor(level)
            t = smoothstep(0.09, 0.28, level - floor)
            shift = floor + t
            u = x + 0.064 * np.sin(shift * 1.74) - 0.014 * shift
            v = z + 0.062 * np.cos(shift * 1.74)
            loss = 0.021 * shift
        else:
            u, v, loss = x, z, 0
        side = -2.0
        for a, b, c, rake in planes:
            face = u * a + v * b - c + rake * h * (0.28 if ramp else 1) + loss
            side = smax(side, face, 0.021)
            if not stack and not (ramp and a > 0.5):
                # A few broad spalls cut back across bedding, leaving fresh faces.
                bevel = 0.48 + 0.26 * np.sin(a * 3 + seed)
                side = smax(side, (face + bevel * (bed - height) + 0.073) * 0.9, 0.016)
        cross = x * np.cos(azimuth) + z * np.sin(azimuth)
        along = z * np.cos(azimuth) - x * np.sin(azimuth)
        layer = bed * (2.1 if stack else 3.5) + 0.19 * np.sin(8 * bed + seed)
        weakness = smoothstep(-0.28, 0.32, along + 0.14 * np.sin(8 * bed + seed))
        seam = np.maximum(0, np.cos(6.283 * layer)) ** 4
        if not small:
            side += (0.42 + 0.58 * weakness) * (0.035 * seam + 0.005 * np.sin(46 * bed + seed))
            side += 0.006 * np.sin(28 * bed + seed + 2 * x)
            # Offset strata along shallow slips. The exposed bed shears at a steep joint.
            slip = bed - height * (0.38 + 0.15 * np.sin(seed)) + 0.026 * along
            offset = smoothstep(-0.021, 0.021, slip)
            side += (0.38 if stack else 1) * offset * (0.039 + 0.039 * cross)
            side += 0.02 * smoothstep(-0.018, 0.018, slip - 0.052)
            side += 0.012 * np.maximum(0, 1 - abs(bed - 0.83 * height) * 43)
        crown = bed - height
        if not (ramp or stack):
            crown = smax(crown, bed - height + 0.53 * (cross - 0.19), 0.032)
            crown = smax(crown, bed - height - 0.36 * (along + 0.17), 0.044)
            side = smax(side, 0.76 * along + 0.65 * cross + 0.23 * y - 0.43, 0.035)
        d = smax(side, np.maximum(crown, -y - 0.16), 0.018)
        # Inclined clefts open only on the exposed face.
        joint = cross + tilt * y + fracture + fold
        if not (small or ramp):
            cleft = 0.019 - abs(joint) - 0.39 * np.maximum(0, 0.11 - along)
            d = smax(d, cleft, 0.026)
            if not stack and not (ramp and a > 0.5):
                # A second split slopes into the first, leaving a wedge of talus at the foot.
                wedge = abs(x - 0.29 * z + slope * y - 0.24 + fold)
                if seed in (14, 15, 17):
                    d = smax(
                        d,
                        0.013
                        - wedge
                        - 0.32 * np.maximum(0, 0.09 - z)
                        - 0.52 * np.maximum(0, 0.19 * height - bed),
                        0.014,
                    )
                shard = smax(abs(x + 0.15 * z + 0.33 * y + 0.24) - 0.124, abs(z - 0.24) - 0.17, 0.023)
                shard = smax(
                    shard, np.maximum(y - height * 0.34 + 0.24 * (x + 0.26) + 0.21 * z, -y - 0.11), 0.016
                )
                shard = smax(shard, 0.8 * z - 0.41 * x + 0.16 * y - 0.4, 0.017)
                if seed in (15, 16):
                    d = kit.smin(d, shard, 0.009)
            sheet = abs(bed - 0.63 * height + 0.043 * along) - 0.013
            d = smax(d, -sheet - 0.48 * np.maximum(0, 0.19 + cross), 0.018)
        d += grit * 0.49 + 0.004 * np.sin(13 * x + seed + 7 * z) * np.sin(15 * y - 9 * z)
        return d

    return field


def scree(p):
    rng = np.random.default_rng(94)
    d = np.full(len(p), 5.0, np.float32)
    for i in range(86):
        x, z = rng.uniform(-1.9, 1.9, 2)
        r = 0.075 + 0.27 * (1 - i / 86) ** 3
        dist = np.maximum(abs(p[:, 0] - x), abs(p[:, 2] - z)) - 1.4 * r
        near = dist < 0.08
        local = (p[near] - [x, 0, z]) @ kit.euler(
            rng.uniform(-0.5, 0.5), rng.uniform(-3, 3), rng.uniform(-0.4, 0.4)
        )
        a, b, c = local.T / r
        pebble = smax(np.maximum(abs(a), abs(c) * rng.uniform(1.14, 1.96)) - 0.86, abs(b) - 0.39, 0.19)
        pebble = smax(pebble, abs(0.68 * a + 0.83 * c + 0.38 * b) - 0.78, 0.12)
        pebble = smax(pebble, 0.75 * a - 0.39 * c + 0.58 * b - 0.58, 0.12)
        dist[near] = pebble * r
        d = np.minimum(d, dist)
    return d


def parts():
    for i, (width, height, depth, dip) in enumerate(
        [
            (1.85, 0.48, 0.81, 0.15),
            (2.8, 0.81, 0.72, -0.18),
            (3.6, 0.35, 0.84, 0.08),
            (4.5, 0.64, 0.63, 0.24),
            (5.3, 0.52, 0.94, -0.11),
            (4.8, 0.17, 0.67, 0.43),
            (6.25, 0.18, 0.51, 0.49),
            (8.4, 0.13, 0.55, 0.35),
            (0.26, 0.32, 0.68, 0.14),
            (0.38, 0.52, 0.78, -0.1),
            (0.56, 0.26, 0.69, 0.08),
            (0.72, 0.47, 0.9, 0.18),
            (5.6, 11.9 / 5.6, 0.91, 0.035),
        ]
    ):
        name = (
            "boulder_" + chr(97 + i)
            if i < 5
            else "slab_" + chr(92 + i)
            if i < 8
            else "rock_small_" + chr(89 + i)
            if i < 12
            else "outcrop_a"
        )
        f = jointed(14 + i, height, depth, dip, i == 12)
        voxel = width / (48 if i == 12 else 19 if i >= 8 else 78 if i >= 5 else 70)
        yield Part(
            name,
            lambda p, f=f, w=width: w * f(p / w),
            np.array([-0.91, -0.32, -0.9]) * width,
            np.array([0.91, height + 0.47, 0.9]) * width,
            voxel,
            voxel * 3,
            width * 0.36,
            pigment(width),
        )
    yield Part(
        "scree_patch", scree, [-2.5, -0.55, -2.5], [2.5, 0.5, 2.5], 0.032, 0.086, 0.22, pigment(0.55)
    )


if __name__ == "__main__":
    import gzip, json, struct
    from mesh import asset

    path = asset("rocks.tmsh.gz")
    kit.bake(path, list(parts()))
    # Surface nets can pinch a few faces to zero area in the quantised file.
    # Keep offsets stable and shorten only the affected index views.
    raw = bytearray(gzip.decompress(path.read_bytes()))
    base = 8 + struct.unpack_from("<I", raw, 4)[0]
    header = json.loads(raw[8:base])
    for part in header["parts"]:
        p = np.frombuffer(raw, "<u2", part["vertices"] * 4, base + part["position"]).reshape(-1, 4)
        tri = np.frombuffer(raw, "<u4", part["indices"], base + part["index"]).reshape(-1, 3)
        a, b, c = p[tri, :3].astype(np.int64).transpose(1, 0, 2)
        keep = tri[np.any(np.cross(b - a, c - a), axis=1)]
        tri[: len(keep)] = keep
        part["indices"] = keep.size
    raw[8:base] = json.dumps(header).encode().ljust(base - 8)
    path.write_bytes(gzip.compress(raw, 6))
