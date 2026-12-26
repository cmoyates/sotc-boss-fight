from stone import *

cameras = {
    "dead_hand": ([13, 14, -22], [0, 3, 2]),
    "dead_ribs": ([47, 27, 43], [2, 16, 0]),
    "dead_face": ([5, 11, 11], [0, 0, 0]),
    "dead_kneeling": ([37, 21, 64], [0, 19, 0]),
    "kneeler_a": ([1.54, 1.26, 2.53], [0, 0.56, 0]),
    "fallen_bell_small": ([1, 1.6, 1.92], [0, 0.5, 0]),
    "tower": ([40, 32, 85], [0, 25, 0]),
    "print": ([20, 45, 1], [5, 43, 0]),
    "tower_top": ([22, 56, 11], [0, 44, 0]),
    "tower_base": ([9, 7, 18], [0, 4, 4]),
    "wall_straight": ([5, 4, 14], [0, 3, 0]),
    "arcade": ([11, 6, 24], [0, 3, 0]),
    "arch_giant": ([17, 6, 42], [0, 12, 0]),
    "pillar_a": ([12, 20, 44], [0, 13, 0]),
    "capital": ([5, 27, 9], [0, 25.6, 0]),
    "pylon_left": ([33, 19, 110], [0, 34, 0]),
    "gate_detail": ([11, 39, 25], [0, 46, 2]),
    "giant_step": ([10, 7, 16], [2, 0, 0]),
    "paving_a": ([4, 9, 6], [0, 0, 0]),
    "lintel_a": ([7, 6, 19], [0, 1.5, 0]),
    "amphitheatre_terrace": ([7, 12, -22], [0, 2, 0]),
}


def render(name, suffix="study", size="320"):
    parts = {p.name: p for group in groups.values() for p in group}
    part = parts[
        dict(capital="pillar_a", gate_detail="pylon_left", tower="tower_base", print="tower_top").get(
            name, name
        )
    ]
    field = part.field
    if name == "tower":
        field = lambda p: union(*(t.field(p) for t in groups["campanile"][:3]))
    eye, target = cameras[name]
    width = int(size)
    ratio = 0.75 if name in ("tower", "pylon_left", "pillar_a") else 1.38
    preview(
        field,
        f"progress/ruins-{name}-{suffix}.png",
        eye,
        target,
        (width, int(width / ratio)),
        paint=part.paint,
        relax=0.66,
    )
