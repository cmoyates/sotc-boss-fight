import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt, gaussian_filter1d
from mesh import asset, unit
from kit import parallel


def bleed(image):
    pixels = np.array(image)
    y, x = distance_transform_edt(pixels[:, :, 3] < 40, return_distances=False, return_indices=True)
    transparent = pixels[:, :, 3] < 40
    pixels[transparent, :3] = pixels[y[transparent], x[transparent], :3]
    return Image.fromarray(pixels)


def card(kind):
    rng = np.random.default_rng(527 + kind)
    rand = rng.uniform
    img = Image.new("RGBA", (1536, 1536))
    pen = ImageDraw.Draw(img)

    def color(c, light=1):
        return tuple(np.clip(np.array(c) * light, 0, 255).astype(int))

    def line(a, b, c, w):
        pen.line([tuple(a * 3), tuple(b * 3)], color(c), max(1, round(w * 3)))

    def blade(p, q, w, c, vein=False):
        d = q - p
        normal = unit(np.array([-d[1], d[0]]))
        t = np.linspace(0, 1, 17)[:, None]
        curve = p + d * t + normal * w * rand(-1, 1) * np.sin(t * np.pi)
        edge = w * normal * np.sin(np.pi * t) ** 0.88 * (1.2 - 0.4 * t)
        for sign in [-1, 1]:
            outline = np.vstack([curve, (curve + sign * edge)[::-1]])
            pen.polygon([tuple(k * 3) for k in outline], color(c, 1 + sign * 0.075))
        if vein:
            for j in range(2, 13, 2):
                for s in [-1, 1]:
                    line(curve[j], curve[j + 3] + s * 0.9 * edge[j + 3], color(c, 1.19), 0.56)
            pen.line([tuple(k * 3) for k in curve[:-2]], color(c, 1.27), 3)

    straw = (175, 148, 86)
    if kind < 4:
        olive = [(122, 128, 73), (148, 145, 75), (111, 122, 79), (178, 157, 89)][kind]
        wood = (107, 83, 53)
        root = np.array([207.0, 470.0])
        tip = np.array([rand(242, 323), 111])
        mid = (tip + root) / 2 + [rand(-62, 20), 0]
        path = np.array(
            [(1 - t) ** 2 * root + 2 * t * (1 - t) * mid + t * t * tip for t in np.linspace(0, 1, 21)]
        )
        for j in range(20):
            line(path[j], path[j + 1], wood, 7 - 0.24 * j)
        for j in range(8):
            start = path[2 + 2 * j]
            side = (-1) ** (j + kind)
            stop = np.array([rand(106, 165) if side < 0 else rand(344, 410), start[1] - rand(63, 109)])
            if j == 7:
                start, stop = path[15], tip
            line(start, stop, wood, 2.8)
            for k in range(6):
                base = start + (stop - start) * (0.25 + 0.15 * k)
                angle = side * 0.55 + (-1) ** k * rand(0.69, 1.33)
                ray = np.array([np.sin(angle), -np.cos(angle)])
                leaf = base + ray * rand(56, 92)
                line(base, base + ray * 14, wood, 1.5)
                blade(base + ray * 10, leaf, rand(9, 21), color(olive, rand(0.72, 1.29)), True)
    else:
        root = np.array([248.0, 492.0])
        top = np.array([rand(196, 306), [232, 205, 167, 139][kind - 4]])
        for j in range(4):
            start = root + (top - root) * j * 0.24
            line(start, start + (top - root) * 0.28, straw, 5.5 - j * 0.7)
            tip = start + [(-1) ** j * rand(45, 138), -rand(68, 153)]
            blade(start, tip, rand(4, 9), color(straw, 0.81))
            if kind >= 6:
                for f in np.arange(0.14, 0.92, 0.075):
                    p = start + f * (tip - start)
                    for sign in (-1, 1):
                        end = (
                            p
                            + (tip - start) * 0.145
                            + sign * unit((tip - start)[::-1] * [-1, 1]) * (1 - f) * rand(18, 42)
                        )
                        blade(p, end, 1.8 if kind == 6 else 6, color(straw, rand(0.66, 0.98)))
        if kind == 5:
            # Compact, bearded ear. Alternate spikelets overlap the rachis.
            for j in range(34):
                p = top - np.array([0.044 * j * j, 4.3 * j])
                line(p, p - [3, 5], straw, 2.4)
                tip = p + [(-1) ** j * rand(12, 25) - 8, -rand(21, 33)]
                blade(p, tip, rand(4, 8), color((209, 177, 107), rand(0.71, 1.23)), True)
                line(tip, tip + [(-1) ** j * 24 - 13, -rand(34, 59)], straw, 1.04)
        elif kind == 4:
            for j in range(24):
                start = top - np.array([j, j * 5.0])
                line(start, start - [1, 5], straw, 2.6)
                length = (1 - j / 26) ** 0.6
                end = start + [(-1) ** j * rand(31, 117) * length, -rand(36, 89) * length]
                line(start, end, straw, 1.3)
                for t in [0.48, 0.81, 1]:
                    p = start + (end - start) * t
                    tip = p + [(-1) ** j * rand(6, 23), -rand(12, 26)]
                    blade(p, tip, rand(2, 5), color((214, 183, 118), rand(0.8, 1.25)))
                    line(tip, tip + 0.86 * (tip - p), straw, 0.74)
        elif kind == 6:
            for j in range(19):
                dx = rand(-156, 156)
                head = top + [dx, -92 + 0.002 * dx**2 + rand(-11, 21)]
                line(top, head, straw, 2)
                for k in range(16):
                    center = head + rng.normal(size=2) * [14, 7]
                    line(head + [0, 9], center, straw, 1)
                    for a in np.arange(5) * 1.257:
                        blade(
                            center,
                            center + np.array([np.cos(a), np.sin(a)]) * 5,
                            2.3,
                            color((232, 224, 188), rand(0.83, 1.16)),
                        )
        else:
            for j in range(103):
                p = top + rng.normal(size=2) * [17, 11]
                blade(p, p + [rand(-54, 54), -rand(37, 86)], 2, color((218, 190, 151), rand(0.7, 1.17)))
            for row in range(6):
                for k in range(-7, 8):
                    p = top + [k * (6 - row * 0.42), row * 6]
                    blade(
                        p, p + [k * rand(2, 6), -rand(13, 43)], 5, color((145, 110, 70), rand(0.66, 1.35))
                    )
    box = img.getbbox()
    cropped = img.crop(box)
    cropped.thumbnail((468, 468), Image.Resampling.LANCZOS)
    dst = Image.new("RGBA", (512, 512))
    dst.paste(cropped, ((512 - cropped.width) // 2, 490 - cropped.height))
    return bleed(dst)


def ribbon():
    rng = np.random.default_rng(413)
    y, x = np.indices((128, 512))
    yarn = rng.normal(size=(128, 512))
    noise = gaussian_filter1d(gaussian_filter1d(yarn, 6, axis=0), 11, axis=1) * 25
    edge = abs(y - 64) + noise * 1.6 + yarn * 1.4
    end = 490 - 35 * np.exp(-(((y - 55) / 15) ** 2)) + rng.normal(size=(128, 1)) * 9
    coverage = np.minimum(53 - edge, end - x)
    alpha = np.clip(coverage + 0.5, 0, 1)
    alpha = np.maximum(alpha, ((edge < 57) & (x < end + 14) & (y % 3 == 0)) * 0.68)
    cloth = np.full((128, 512, 3), [174.0, 53.0, 32.0]) + noise[:, :, None] * [10, 9, 8]
    u = abs(x % 68 - 34)
    v = abs(y - 64)
    stitch = (abs(v - 41) < 1.4) | (abs(u + v - 25) < 1.7) | (abs(np.hypot(u, v) - 9) < 1.4)
    cloth += stitch[:, :, None] * np.clip(0.56 + noise + yarn * 0.13, 0, 0.81)[:, :, None] * [65, 142, 99]
    cloth *= (
        1
        + (0.064 * np.cos(np.pi * x) * np.sin(y * 1.52) + 0.034 * yarn + 0.03 * np.cos(np.pi * y))[
            :, :, None
        ]
    )
    bleed(Image.fromarray(np.dstack([cloth, alpha * 255]).clip(0, 255).astype("u1"))).save(
        asset("ribbon.png")
    )


if __name__ == "__main__":
    cards = parallel(card, range(8))
    for i, name in enumerate(["leafcluster", "seedheads"]):
        sheet = Image.new("RGBA", (1024, 1024))
        for j in range(4):
            sheet.paste(cards[4 * i + j], (512 * (j % 2), 512 * (j // 2)))
        sheet.save(asset(name + ".png"))
    ribbon()
