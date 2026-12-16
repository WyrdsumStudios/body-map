#!/usr/bin/env python3
"""Generate the Body Map figure.

Original medical-atlas style illustration of an adult woman.
About 7.5 heads tall. No third-party anatomy artwork.
Run from the repo root: python3 tools/build_figures.py
"""

from __future__ import annotations

import json
import math
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "js", "figures.js")

CX = 250
VB_W = 500
VB_H = 1040

# Vertical landmarks. Crown to sole is 7.5 head-heights.
Y = {
    "crown": 28,
    "chin": 152,
    "acromion": 204,
    "nipple": 286,
    "fold": 332,
    "waist": 390,
    "navel": 404,
    "iliac": 448,
    "crotch": 524,
    "knee": 704,
    "calf": 792,
    "ankle": 878,
    "sole": 958,
}


def smooth(points, closed=True, tension=0.85):
    pts = [(float(x), float(y)) for x, y in points]
    if len(pts) < 3:
        raise ValueError("need at least 3 points")
    n = len(pts)
    if closed:
        seq = [pts[-1], *pts, pts[0], pts[1]]
        start = 1
        count = n
    else:
        seq = [pts[0], *pts, pts[-1]]
        start = 1
        count = n - 1
    parts = []
    for i in range(count):
        p0, p1, p2, p3 = seq[start + i - 1 : start + i + 3]
        c1 = (
            p1[0] + (p2[0] - p0[0]) * tension / 6,
            p1[1] + (p2[1] - p0[1]) * tension / 6,
        )
        c2 = (
            p2[0] - (p3[0] - p1[0]) * tension / 6,
            p2[1] - (p3[1] - p1[1]) * tension / 6,
        )
        if i == 0:
            parts.append(f"M{p1[0]:.1f},{p1[1]:.1f}")
        parts.append(
            f"C{c1[0]:.1f},{c1[1]:.1f} {c2[0]:.1f},{c2[1]:.1f} {p2[0]:.1f},{p2[1]:.1f}"
        )
    if closed:
        parts.append("Z")
    return " ".join(parts)


def path_from(points, closed=True, tension=0.85):
    return smooth(points, closed=closed, tension=tension)


def open_curve(points, tension=0.7):
    if len(points) < 2:
        raise ValueError("need 2 points")
    if len(points) == 2:
        (x1, y1), (x2, y2) = points
        return f"M{x1:.1f},{y1:.1f} L{x2:.1f},{y2:.1f}"
    return smooth(points, closed=False, tension=tension)


def mirror_pts(points, cx=CX):
    return [(2 * cx - x, y) for x, y in points]


def normals(pts):
    out = []
    n = len(pts)
    for i, (x, y) in enumerate(pts):
        if i == 0:
            dx, dy = pts[1][0] - x, pts[1][1] - y
        elif i == n - 1:
            dx, dy = x - pts[-2][0], y - pts[-2][1]
        else:
            dx = pts[i + 1][0] - pts[i - 1][0]
            dy = pts[i + 1][1] - pts[i - 1][1]
        length = math.hypot(dx, dy) or 1
        out.append((-dy / length, dx / length))
    return out


def ribbon(centerline, width, tension=0.62):
    pts = [(float(x), float(y)) for x, y in centerline]
    widths = [float(width)] * len(pts) if isinstance(width, (int, float)) else [float(w) for w in width]
    left, right = [], []
    for (x, y), (nx, ny), w in zip(pts, normals(pts), widths):
        left.append((x + nx * w / 2, y + ny * w / 2))
        right.append((x - nx * w / 2, y - ny * w / 2))
    return path_from(left + right[::-1], closed=True, tension=tension)


def fusiform(points, end_w, mid_w, tension=0.62):
    n = len(points)
    widths = []
    for i in range(n):
        t = i / (n - 1) if n > 1 else 0
        widths.append(end_w + (mid_w - end_w) * math.sin(t * math.pi))
    return ribbon(points, widths, tension=tension)


def offset_open(points, distance, tension=0.62):
    pts = [(float(x), float(y)) for x, y in points]
    moved = []
    for (x, y), (nx, ny) in zip(pts, normals(pts)):
        moved.append((x + nx * distance, y + ny * distance))
    return open_curve(moved, tension)


def strands(points, spreads, tension=0.62):
    return [offset_open(points, s, tension) for s in spreads]


def fan_fibers(origins, insertion, n=4):
    fibers = []
    last = len(origins) - 1
    for i in range(n):
        t = i / (n - 1) if n > 1 else 0
        idx = t * last
        i0 = int(idx)
        i1 = min(i0 + 1, last)
        frac = idx - i0
        ox = origins[i0][0] * (1 - frac) + origins[i1][0] * frac
        oy = origins[i0][1] * (1 - frac) + origins[i1][1] * frac
        mx = (ox + insertion[0]) / 2
        my = (oy + insertion[1]) / 2
        fibers.append(open_curve([(ox, oy), (mx, my), insertion], 0.9))
    return fibers


def blob(*pts, tension=0.46):
    return path_from(pts, closed=True, tension=tension)


def muscle(key, d, fibers=None):
    return {"key": key, "d": d, "fibers": fibers or []}


def mirror_path(d, cx=CX):
    def repl(chunk):
        if "," not in chunk:
            return chunk
        x, y = chunk.split(",")
        return f"{2 * cx - float(x):.1f},{y}"

    tokens, buf = [], ""
    for ch in d:
        if ch in "MCLZ":
            if buf:
                tokens.append(buf)
                buf = ""
            tokens.append(ch)
        else:
            buf += ch
    if buf:
        tokens.append(buf)
    rebuilt = []
    for tok in tokens:
        if tok in "MCLZ":
            rebuilt.append(tok)
            continue
        rebuilt.append(" ".join(repl(part) if "," in part else part for part in tok.strip().split()))
    return "".join(rebuilt)


def half_outline(points, tension):
    right = points[:-1]
    left = mirror_pts(points[1:-1])
    left.reverse()
    return path_from(right + left, closed=True, tension=tension)


# Body's right side, viewer's left. Crown and crotch sit on the midline.
# Shoulders are narrower than the pelvis, the waist is pulled in, and the
# chest outline carries a natural breast curve.
HALF = [
    (250, 28),
    (230, 32),
    (212, 46),
    (202, 68),
    (198, 94),
    (202, 118),
    (212, 136),
    (226, 150),
    (232, 162),
    (226, 176),
    (214, 190),
    (196, 198),
    (176, 202),
    (158, 208),
    (146, 226),
    (138, 252),
    (132, 290),
    (128, 334),
    (126, 376),
    (124, 420),
    (122, 466),
    (126, 508),
    (130, 528),
    (116, 544),
    (108, 566),
    (118, 574),
    (128, 556),
    (126, 598),
    (134, 628),
    (152, 632),
    (166, 612),
    (170, 574),
    (166, 536),
    (168, 500),
    (172, 458),
    (178, 416),
    (180, 384),
    (174, 348),
    (170, 312),
    (186, 262),
    (172, 278),
    (162, 300),
    (160, 320),
    (172, 340),
    (188, 358),
    (198, 378),
    (188, 398),
    (176, 422),
    (160, 450),
    (144, 476),
    (138, 504),
    (142, 540),
    (148, 586),
    (158, 640),
    (164, 678),
    (160, 702),
    (166, 724),
    (172, 744),
    (164, 778),
    (156, 816),
    (164, 852),
    (158, 876),
    (162, 892),
    (154, 916),
    (148, 940),
    (160, 954),
    (172, 948),
    (178, 960),
    (192, 952),
    (198, 964),
    (214, 956),
    (222, 940),
    (224, 912),
    (214, 888),
    (210, 858),
    (214, 820),
    (218, 772),
    (210, 734),
    (202, 702),
    (208, 656),
    (216, 600),
    (226, 548),
    (236, 518),
    (246, 502),
    (250, 494),
]

SILHOUETTE = half_outline(HALF, 0.5)

# Right lateral view, facing left. Anterior is the smaller x.
# Thoracic kyphosis, lumbar lordosis, and a posterior glute shelf.
SIDE = [
    (238, 30),
    (208, 44),
    (186, 66),
    (176, 92),
    (180, 110),
    (164, 124),
    (176, 136),
    (186, 150),
    (200, 162),
    (216, 174),
    (224, 196),
    (216, 218),
    (206, 236),
    (190, 252),
    (176, 270),
    (166, 290),
    (164, 308),
    (174, 326),
    (192, 340),
    (208, 356),
    (202, 390),
    (194, 428),
    (200, 468),
    (216, 500),
    (202, 530),
    (190, 582),
    (186, 640),
    (182, 676),
    (188, 706),
    (198, 748),
    (194, 810),
    (186, 862),
    (168, 892),
    (142, 916),
    (128, 934),
    (168, 944),
    (220, 940),
    (252, 924),
    (262, 896),
    (238, 868),
    (250, 820),
    (268, 760),
    (246, 708),
    (234, 666),
    (242, 610),
    (258, 556),
    (276, 534),
    (304, 514),
    (324, 482),
    (308, 444),
    (272, 408),
    (292, 328),
    (282, 262),
    (266, 220),
    (248, 190),
    (262, 154),
    (272, 114),
    (258, 68),
    (246, 40),
]
SIDE_SIL = path_from(SIDE, True, 0.55)

SIDE_ARM = [
    (228, 186),
    (206, 198),
    (192, 228),
    (188, 292),
    (180, 344),
    (174, 396),
    (166, 448),
    (158, 496),
    (150, 534),
    (144, 562),
    (156, 584),
    (174, 576),
    (178, 538),
    (186, 486),
    (194, 430),
    (204, 372),
    (214, 316),
    (226, 264),
    (240, 228),
    (252, 210),
]


def side_arm():
    return path_from(SIDE_ARM, True, 0.55)


MUSCLE_FILLS = {
    "upper-trapezius": "#D9C6E6",
    "middle-trapezius": "#E4D0EA",
    "lower-trapezius": "#D4C4E0",
    "sternocleidomastoid": "#E4D2CC",
    "levator-scapulae": "#D2B8DC",
    "suboccipitals": "#CDB6D4",
    "rhomboid-minor": "#E7C9DA",
    "rhomboid-major": "#E3C0D2",
    "deltoid": "#F2CDB6",
    "pectoralis-major": "#F0C4C2",
    "serratus-anterior": "#F6D5C2",
    "rectus-abdominis": "#F7D9CB",
    "external-oblique": "#EAD3C4",
    "iliopsoas": "#F0B5A2",
    "tensor-fasciae-latae": "#C9D6C0",
    "sartorius": "#E0CCE4",
    "rectus-femoris": "#F3C9A8",
    "vastus-lateralis": "#EBD0BC",
    "vastus-medialis": "#F3D6C6",
    "adductor-longus": "#E6B9C6",
    "gracilis": "#EDD0D8",
    "tibialis-anterior": "#C9D8C8",
    "fibularis-longus": "#D9D4C4",
    "biceps-brachii": "#F1C6B4",
    "brachialis": "#E8CDC2",
    "triceps-brachii": "#EBC6CA",
    "brachioradialis": "#E8CAD6",
    "forearm-flexors": "#F2D2C6",
    "forearm-extensors": "#E0CCC6",
    "infraspinatus": "#EBCBC6",
    "teres-major": "#E4BEC4",
    "latissimus-dorsi": "#E8CBBE",
    "erector-spinae": "#D6C8DA",
    "quadratus-lumborum": "#C6D4C6",
    "gluteus-medius": "#D9C6E0",
    "gluteus-maximus": "#EBC4D0",
    "biceps-femoris": "#EABAAA",
    "semitendinosus": "#E8C6BA",
    "semimembranosus": "#DCB6B2",
    "gastrocnemius": "#EAD3C4",
    "soleus": "#D8D4C8",
}


def front_shapes():
    """Body's right, drawn on the viewer's left. Later shapes sit on top."""
    pec_origin = [(248, 210), (214, 202), (184, 208), (166, 226)]
    return [
        muscle(
            "pectoralis-major",
            blob(
                (248, 208), (220, 200), (190, 206), (168, 224), (156, 256),
                (164, 292), (190, 316), (224, 322), (248, 304),
                tension=0.42,
            ),
            fan_fibers(pec_origin, (162, 274), 4),
        ),
        muscle(
            "serratus-anterior",
            blob(
                (168, 278), (198, 286), (188, 308), (204, 322), (186, 342),
                (166, 350), (154, 322), (158, 292),
                tension=0.45,
            ),
            strands([(172, 292), (186, 322), (174, 346)], (-4, 4), 0.5),
        ),
        muscle(
            "external-oblique",
            blob(
                (166, 336), (198, 322), (214, 352), (208, 404), (194, 456),
                (168, 492), (146, 468), (148, 400), (154, 352),
                tension=0.42,
            ),
            strands([(158, 348), (176, 410), (188, 470)], (-8, 0, 8)),
        ),
        muscle(
            "rectus-abdominis",
            blob(
                (246, 324), (224, 330), (214, 372), (208, 424), (206, 476),
                (214, 512), (232, 518), (246, 512),
                tension=0.4,
            ),
            strands([(236, 336), (230, 420), (226, 500)], (-6, 0, 6)),
        ),
        muscle(
            "vastus-lateralis",
            blob(
                (144, 500), (176, 492), (190, 560), (186, 650), (168, 712),
                (150, 694), (140, 610), (138, 530),
                tension=0.42,
            ),
            strands([(156, 520), (168, 610), (162, 700)], (-7, 0, 7)),
        ),
        muscle(
            "adductor-longus",
            blob(
                (226, 506), (248, 516), (240, 600), (224, 688), (202, 652), (206, 560),
                tension=0.42,
            ),
            strands([(236, 520), (228, 600), (214, 670)], (-5, 0, 5)),
        ),
        muscle(
            "gracilis",
            fusiform([(244, 512), (236, 590), (226, 670), (214, 736)], 6, 12),
            strands([(242, 530), (230, 640), (216, 730)], (-3, 3)),
        ),
        muscle(
            "iliopsoas",
            blob(
                (184, 466), (222, 472), (240, 502), (226, 552), (196, 546), (176, 506),
                tension=0.45,
            ),
            strands([(196, 480), (210, 520), (214, 548)], (-4, 0, 4)),
        ),
        muscle(
            "rectus-femoris",
            fusiform([(184, 486), (196, 560), (198, 650), (186, 718)], 8, 26),
            strands([(190, 510), (196, 610), (190, 700)], (-5, 0, 5)),
        ),
        muscle(
            "vastus-medialis",
            blob(
                (200, 636), (226, 654), (232, 704), (214, 746), (186, 734), (190, 680),
                tension=0.4,
            ),
            strands([(208, 660), (220, 700), (204, 734)], (-4, 4)),
        ),
        muscle(
            "tensor-fasciae-latae",
            blob(
                (148, 456), (176, 448), (188, 486), (170, 522), (146, 510), (140, 478),
                tension=0.42,
            ),
            fan_fibers([(150, 460), (174, 454)], (164, 514), 3),
        ),
        muscle(
            "tibialis-anterior",
            fusiform([(170, 748), (190, 790), (196, 860), (206, 910)], 8, 20),
            strands([(178, 770), (192, 850), (202, 900)], (-3, 3)),
        ),
        muscle(
            "fibularis-longus",
            fusiform([(150, 768), (160, 820), (156, 880), (148, 916)], 6, 14),
            strands([(154, 790), (158, 870), (150, 910)], (-3, 3)),
        ),
        muscle(
            "deltoid",
            blob(
                (158, 208), (138, 224), (126, 268), (128, 322), (146, 314),
                (162, 270), (168, 232), (164, 212),
                tension=0.42,
            ),
            fan_fibers([(156, 214), (140, 230), (132, 260)], (140, 312), 3),
        ),
        muscle(
            "biceps-brachii",
            fusiform([(140, 246), (152, 300), (148, 350), (136, 372)], 8, 22),
            strands([(146, 270), (150, 330), (140, 366)], (-4, 4)),
        ),
        muscle(
            "brachialis",
            blob((116, 300), (134, 312), (132, 358), (116, 352), tension=0.4),
            strands([(122, 314), (126, 348)], (0,)),
        ),
        muscle(
            "brachioradialis",
            fusiform([(124, 360), (116, 430), (112, 490), (118, 530)], 6, 14),
            strands([(120, 390), (114, 470), (116, 524)], (-3, 3)),
        ),
        muscle(
            "forearm-flexors",
            fusiform([(138, 372), (150, 430), (146, 490), (134, 528)], 8, 22),
            strands([(144, 400), (148, 470), (138, 522)], (-4, 4)),
        ),
        muscle(
            "sartorius",
            fusiform([(174, 458), (190, 530), (204, 620), (208, 700), (196, 734)], 5, 10),
            strands([(184, 510), (202, 630), (200, 724)], (0,)),
        ),
        muscle(
            "upper-trapezius",
            blob(
                (232, 156), (206, 176), (176, 196), (156, 212), (164, 226),
                (196, 214), (224, 192), (238, 172),
                tension=0.42,
            ),
            strands([(220, 166), (190, 196), (164, 216)], (-4, 4)),
        ),
        muscle(
            "sternocleidomastoid",
            fusiform([(224, 150), (214, 176), (226, 200), (242, 216)], 6, 14),
            strands([(220, 164), (222, 196), (236, 212)], (-3, 3)),
        ),
    ]


def back_shapes():
    """Viewer's left is the body's left. Priority muscles are drawn last."""
    return [
        muscle(
            "soleus",
            blob(
                (136, 800), (158, 786), (176, 820), (168, 900), (198, 934),
                (214, 900), (204, 830), (220, 798), (196, 772), (160, 778),
                tension=0.4,
            ),
            strands([(160, 820), (180, 880), (186, 920)], (-6, 6)),
        ),
        muscle(
            "gastrocnemius",
            blob(
                (146, 748), (168, 730), (184, 762), (204, 734), (220, 768),
                (204, 840), (176, 868), (150, 820),
                tension=0.32,
            ),
            strands([(160, 760), (176, 820), (180, 856)], (-6, 0, 6)),
        ),
        muscle(
            "biceps-femoris",
            fusiform([(150, 548), (168, 620), (176, 690), (162, 734)], 10, 28),
            strands([(158, 580), (170, 660), (166, 724)], (-5, 5)),
        ),
        muscle(
            "semimembranosus",
            blob(
                (176, 560), (214, 572), (210, 690), (190, 732), (168, 690), (172, 610),
                tension=0.42,
            ),
            strands([(186, 590), (198, 660), (188, 720)], (-5, 5)),
        ),
        muscle(
            "semitendinosus",
            fusiform([(202, 548), (208, 630), (210, 710), (200, 746)], 6, 14),
            strands([(204, 590), (208, 680), (202, 738)], (-3, 3)),
        ),
        muscle(
            "gluteus-medius",
            blob(
                (146, 452), (190, 438), (220, 470), (200, 530), (156, 522), (138, 484),
                tension=0.42,
            ),
            fan_fibers([(150, 456), (190, 444), (214, 468)], (172, 518), 4),
        ),
        muscle(
            "gluteus-maximus",
            blob(
                (188, 496), (246, 508), (242, 572), (200, 612), (150, 578), (144, 528), (164, 498),
                tension=0.4,
            ),
            fan_fibers([(210, 510), (246, 530)], (168, 568), 4),
        ),
        muscle(
            "latissimus-dorsi",
            blob(
                (150, 300), (196, 286), (228, 330), (220, 420), (186, 492),
                (146, 468), (136, 370),
                tension=0.4,
            ),
            fan_fibers([(220, 340), (214, 430), (190, 480)], (148, 340), 4),
        ),
        muscle(
            "erector-spinae",
            blob(
                (246, 206), (226, 228), (218, 320), (208, 420), (200, 510),
                (220, 540), (246, 524),
                tension=0.4,
            ),
            strands([(236, 240), (220, 380), (216, 500)], (-6, 0, 6)),
        ),
        muscle(
            "lower-trapezius",
            blob((246, 268), (224, 292), (206, 360), (218, 420), (246, 396), tension=0.4),
            fan_fibers([(246, 280), (236, 330)], (214, 400), 3),
        ),
        muscle(
            "infraspinatus",
            blob(
                (154, 268), (206, 256), (214, 318), (192, 370), (156, 354), (146, 312),
                tension=0.4,
            ),
            fan_fibers([(200, 268), (206, 310)], (160, 330), 3),
        ),
        muscle(
            "teres-major",
            blob((160, 348), (198, 358), (188, 400), (154, 396), (148, 366), tension=0.4),
            strands([(176, 360), (176, 392)], (-4, 4)),
        ),
        muscle(
            "middle-trapezius",
            blob(
                (246, 226), (206, 238), (168, 260), (178, 284), (216, 272), (246, 254),
                tension=0.4,
            ),
            strands([(230, 240), (190, 262)], (0, 8)),
        ),
        muscle(
            "upper-trapezius",
            blob(
                (234, 146), (248, 138), (236, 176), (190, 206), (152, 222),
                (142, 240), (172, 228), (210, 206), (234, 176),
                tension=0.4,
            ),
            strands([(230, 160), (190, 200), (156, 226)], (-5, 5)),
        ),
        muscle(
            "deltoid",
            blob(
                (150, 214), (130, 236), (120, 290), (130, 332), (152, 318), (164, 264), (162, 226),
                tension=0.42,
            ),
            fan_fibers([(148, 220), (132, 250)], (138, 320), 3),
        ),
        muscle(
            "triceps-brachii",
            fusiform([(128, 262), (146, 310), (142, 360), (126, 378)], 10, 26),
            strands([(136, 290), (140, 350), (132, 372)], (-5, 5)),
        ),
        muscle(
            "forearm-extensors",
            fusiform([(116, 372), (132, 430), (126, 490), (114, 530)], 8, 20),
            strands([(124, 400), (128, 470), (118, 522)], (-4, 4)),
        ),
        muscle(
            "brachioradialis",
            fusiform([(112, 364), (104, 430), (100, 490), (108, 528)], 5, 12),
            strands([(108, 400), (102, 470), (106, 522)], (-2, 2)),
        ),
        muscle(
            "quadratus-lumborum",
            blob(
                (158, 400), (210, 392), (216, 456), (186, 500), (152, 478), (146, 430),
                tension=0.4,
            ),
            strands([(176, 414), (190, 460), (176, 488)], (-6, 6)),
        ),
        muscle(
            "rhomboid-major",
            blob((246, 278), (206, 292), (182, 348), (196, 378), (246, 356), tension=0.38),
            fan_fibers([(246, 290), (246, 340)], (190, 340), 3),
        ),
        muscle(
            "rhomboid-minor",
            blob((246, 242), (210, 252), (200, 278), (246, 272), tension=0.4),
            strands([(236, 252), (214, 268)], (0, 6)),
        ),
        muscle(
            "levator-scapulae",
            fusiform([(228, 156), (212, 198), (198, 236), (188, 266)], 7, 16),
            strands([(220, 176), (200, 230), (192, 260)], (-3, 3)),
        ),
        muscle(
            "suboccipitals",
            blob((220, 140), (248, 132), (246, 168), (216, 166), tension=0.4),
            fan_fibers([(236, 142), (246, 150)], (226, 164), 3),
        ),
    ]


def side_shapes():
    """Right profile. Anterior is smaller x."""
    return [
        muscle(
            "soleus",
            blob((198, 800), (224, 792), (246, 840), (232, 910), (200, 924), (186, 870), (190, 824), tension=0.4),
            strands([(210, 830), (220, 890)], (-4, 4)),
        ),
        muscle(
            "gastrocnemius",
            blob((214, 742), (244, 760), (256, 830), (232, 888), (206, 856), (202, 790), tension=0.4),
            strands([(220, 770), (236, 840), (220, 876)], (-5, 5)),
        ),
        muscle(
            "tibialis-anterior",
            fusiform([(184, 752), (196, 820), (190, 890), (176, 918)], 6, 14),
            strands([(190, 790), (188, 880)], (-3, 3)),
        ),
        muscle(
            "biceps-femoris",
            fusiform([(220, 560), (248, 620), (242, 690), (224, 732)], 10, 26),
            strands([(232, 600), (242, 680)], (-5, 5)),
        ),
        muscle(
            "vastus-lateralis",
            blob((198, 534), (236, 548), (230, 660), (208, 724), (188, 650), (190, 570), tension=0.42),
            strands([(210, 570), (220, 660), (206, 712)], (-5, 5)),
        ),
        muscle(
            "rectus-femoris",
            fusiform([(178, 524), (196, 600), (192, 680), (180, 724)], 8, 20),
            strands([(186, 560), (192, 660), (184, 714)], (-4, 4)),
        ),
        muscle(
            "gluteus-maximus",
            blob((236, 490), (300, 468), (326, 508), (300, 556), (248, 548), (222, 516), tension=0.48),
            strands([(270, 490), (300, 530), (270, 548)], (-6, 6)),
        ),
        muscle(
            "gluteus-medius",
            blob((220, 448), (276, 452), (296, 500), (260, 532), (220, 508), (210, 472), tension=0.42),
            fan_fibers([(230, 456), (280, 468)], (236, 516), 3),
        ),
        muscle(
            "latissimus-dorsi",
            blob((232, 300), (280, 312), (276, 400), (240, 456), (220, 380), (224, 330), tension=0.4),
            strands([(250, 330), (258, 400)], (-6, 6)),
        ),
        muscle(
            "erector-spinae",
            blob((256, 250), (286, 300), (278, 370), (260, 430), (246, 390), (248, 310), tension=0.48),
            strands([(266, 280), (276, 360), (262, 420)], (-4, 4)),
        ),
        muscle(
            "external-oblique",
            blob((186, 348), (232, 362), (236, 430), (200, 478), (172, 430), (176, 372), tension=0.42),
            strands([(196, 370), (214, 430)], (-6, 6)),
        ),
        muscle(
            "rectus-abdominis",
            blob((168, 340), (202, 350), (196, 430), (180, 484), (162, 448), (164, 370), tension=0.4),
            strands([(180, 370), (186, 440)], (-4, 4)),
        ),
        muscle(
            "serratus-anterior",
            blob((196, 292), (230, 306), (224, 340), (200, 356), (186, 332), (190, 308), tension=0.32),
            strands([(206, 308), (214, 340)], (-4, 4)),
        ),
        muscle(
            "pectoralis-major",
            blob((166, 246), (208, 238), (214, 300), (184, 326), (156, 294), (158, 258), tension=0.42),
            fan_fibers([(176, 250), (206, 246)], (176, 308), 3),
        ),
        muscle(
            "upper-trapezius",
            blob((226, 162), (262, 186), (254, 222), (214, 210), (206, 184), (214, 164), tension=0.42),
            strands([(236, 176), (246, 206)], (-4, 4)),
        ),
        muscle(
            "deltoid",
            blob((210, 204), (186, 220), (174, 276), (186, 318), (208, 304), (222, 252), (228, 214), tension=0.42),
            fan_fibers([(204, 214), (184, 236)], (196, 306), 3),
        ),
        muscle(
            "triceps-brachii",
            fusiform([(196, 248), (214, 310), (206, 370), (188, 390)], 8, 20),
            strands([(204, 280), (208, 350)], (-4, 4)),
        ),
        muscle(
            "biceps-brachii",
            fusiform([(170, 252), (188, 310), (180, 360), (164, 376)], 7, 16),
            strands([(178, 280), (180, 350)], (-3, 3)),
        ),
        muscle(
            "forearm-flexors",
            fusiform([(168, 360), (176, 430), (166, 490), (152, 540)], 7, 16),
            strands([(172, 400), (164, 490)], (-3, 3)),
        ),
        muscle(
            "brachioradialis",
            fusiform([(158, 356), (148, 430), (140, 500), (136, 546)], 5, 11),
            strands([(152, 410), (140, 510)], (-2, 2)),
        ),
        muscle(
            "tensor-fasciae-latae",
            blob((176, 466), (210, 458), (216, 502), (194, 528), (172, 506), tension=0.42),
            strands([(190, 474), (200, 514)], (-3, 3)),
        ),
        muscle(
            "iliopsoas",
            blob((168, 446), (206, 434), (222, 478), (204, 532), (172, 522), (158, 478), tension=0.42),
            strands([(180, 460), (200, 500), (190, 524)], (-4, 4)),
        ),
        muscle(
            "quadratus-lumborum",
            blob((232, 378), (274, 396), (266, 452), (230, 468), (214, 424), tension=0.48),
            strands([(244, 400), (256, 448)], (-4, 4)),
        ),
        muscle(
            "levator-scapulae",
            fusiform([(240, 158), (230, 196), (222, 230)], 6, 13),
            strands([(236, 176), (226, 220)], (-2, 2)),
        ),
        muscle(
            "sternocleidomastoid",
            fusiform([(196, 158), (186, 190), (198, 220)], 6, 12),
            strands([(192, 174), (194, 210)], (-2, 2)),
        ),
        muscle(
            "suboccipitals",
            blob((232, 142), (258, 150), (248, 174), (224, 166), tension=0.4),
            strands([(240, 152), (246, 168)], (0,)),
        ),
    ]


def form(d, css, when, slot, mirror=False):
    return {"d": d, "class": css, "when": when, "slot": slot, "mirror": mirror}


def front_forms():
    fold = open_curve([(168, 334), (196, 348), (228, 336)], 0.55)
    return [
        form(fold, "breast-fold", "base", "over", True),
        form(oval(198, 308, 6, 4.6), "areola", "base", "over"),
        form(oval(302, 308, 6, 4.6), "areola", "base", "over"),
        form(oval(198, 308, 1.8, 1.8), "nipple", "base", "over"),
        form(oval(302, 308, 1.8, 1.8), "nipple", "base", "over"),
        form(
            fusiform([(178, 728), (184, 748), (190, 766)], 3.5, 5.5),
            "tendon",
            "muscles",
            "over",
            True,
        ),
    ]


def side_forms():
    return [
        form(open_curve([(168, 312), (188, 332), (206, 326)], 0.5), "breast-fold", "both", "over"),
        form(oval(164, 296, 3.6, 3.2), "areola", "base", "over"),
        form(oval(164, 296, 1.5, 1.5), "nipple", "base", "over"),
        form(fusiform([(214, 860), (230, 900), (246, 924)], 7, 12), "tendon", "muscles", "over"),
    ]


def back_forms():
    tendon = fusiform([(176, 860), (184, 910), (190, 948)], 8, 14)
    return [form(tendon, "tendon", "muscles", "over", True)]


def oval(cx, cy, rx, ry, n=14):
    pts = []
    for i in range(n):
        a = 2 * math.pi * i / n
        pts.append((cx + rx * math.cos(a), cy + ry * math.sin(a)))
    return path_from(pts, True, 0.9)


def expand_forms(forms):
    out = []
    for item in forms:
        out.append({k: v for k, v in item.items() if k != "mirror"})
        if item.get("mirror"):
            copy = {k: v for k, v in item.items() if k != "mirror"}
            copy["d"] = mirror_path(item["d"])
            out.append(copy)
    return out


def front_landmarks():
    return [
        open_curve([(246, 212), (200, 202), (164, 214)], 0.7),
        open_curve([(254, 212), (300, 202), (336, 214)], 0.7),
        open_curve([(242, 404), (250, 408), (258, 404)], 0.5),
        open_curve([(176, 470), (214, 498), (250, 508)], 0.6),
        open_curve([(324, 470), (286, 498), (250, 508)], 0.6),
        open_curve([(168, 748), (184, 760), (206, 748)], 0.5),
        open_curve([(332, 748), (316, 760), (294, 748)], 0.5),
        open_curve([(132, 590), (136, 624)], 0.4),
        open_curve([(146, 592), (150, 628)], 0.4),
        open_curve([(158, 586), (160, 616)], 0.4),
        open_curve([(368, 590), (364, 624)], 0.4),
        open_curve([(354, 592), (350, 628)], 0.4),
        open_curve([(342, 586), (340, 616)], 0.4),
    ]


def front_guides():
    lines = [open_curve([(250, 328), (250, 510)], 0.3)]
    for y in (372, 424, 474):
        lines.append(open_curve([(214, y), (246, y + 1)], 0.4))
        lines.append(open_curve([(286, y), (254, y + 1)], 0.4))
    return lines


def back_landmarks():
    return [
        open_curve([(250, 170), (248, 300), (252, 430), (250, 530)], 0.45),
        open_curve([(176, 268), (210, 256), (230, 262)], 0.6),
        open_curve([(324, 268), (290, 256), (270, 262)], 0.6),
        open_curve([(206, 250), (196, 320), (188, 364)], 0.6),
        open_curve([(294, 250), (304, 320), (312, 364)], 0.6),
        open_curve([(250, 520), (248, 560), (250, 590)], 0.4),
        open_curve([(176, 590), (214, 604), (246, 594)], 0.6),
        open_curve([(324, 590), (286, 604), (254, 594)], 0.6),
    ]


def side_landmarks():
    return [
        open_curve([(236, 548), (276, 562), (304, 540)], 0.6),
        open_curve([(176, 700), (198, 710), (220, 698)], 0.5),
        open_curve([(196, 458), (210, 486), (202, 512)], 0.55),
    ]


def hair_front():
    return path_from([
        (250, 30), (214, 40), (198, 64), (196, 92), (214, 84),
        (250, 92), (286, 84), (304, 92), (302, 64), (286, 40),
    ], True, 0.55)


def hair_back():
    cap = path_from([
        (250, 30), (214, 46), (202, 76), (214, 108), (250, 120),
        (286, 108), (298, 76), (286, 46),
    ], True, 0.55)
    bun = path_from([
        (232, 96), (222, 112), (232, 128), (250, 132), (268, 128), (278, 112), (268, 96),
    ], True, 0.55)
    return cap, bun


def hair_side():
    return path_from([
        (236, 34), (200, 48), (178, 74), (184, 104), (210, 96),
        (228, 114), (256, 100), (268, 70), (252, 42),
    ], True, 0.55)


def face_front():
    parts = [
        ("brow", open_curve([(214, 92), (226, 86), (240, 92)], 0.6)),
        ("brow", open_curve([(260, 92), (274, 86), (286, 92)], 0.6)),
        ("lid", open_curve([(214, 106), (228, 100), (242, 106)], 0.6)),
        ("lid", open_curve([(258, 106), (272, 100), (286, 106)], 0.6)),
        ("iris", oval(228, 106, 2.4, 2.6)),
        ("iris", oval(272, 106, 2.4, 2.6)),
        ("feature", open_curve([(250, 112), (248, 128), (256, 134)], 0.45)),
        ("lip", open_curve([(236, 142), (250, 146), (264, 142)], 0.5)),
        ("ear", path_from([
            (204, 102), (196, 110), (196, 126), (206, 136), (212, 124), (210, 108),
        ], True, 0.6)),
        ("ear", path_from([
            (296, 102), (304, 110), (304, 126), (294, 136), (288, 124), (290, 108),
        ], True, 0.6)),
    ]
    return parts


def face_side():
    return [
        ("brow", open_curve([(176, 90), (192, 84), (206, 94)], 0.6)),
        ("lid", open_curve([(184, 104), (196, 98), (208, 106)], 0.6)),
        ("iris", oval(196, 104, 2.2, 2.4)),
        ("lip", open_curve([(166, 138), (176, 144), (186, 138)], 0.5)),
        ("ear", path_from([
            (214, 96), (232, 90), (242, 112), (230, 140), (212, 128), (214, 108),
        ], True, 0.55)),
    ]


def expand(view, items):
    out = []

    def pack(side, item, d, fibers):
        return {
            "id": f"{side}-{item['key']}",
            "key": item["key"],
            "d": d,
            "fill": MUSCLE_FILLS[item["key"]],
            "fibers": fibers,
        }

    if view == "side":
        for item in items:
            out.append(pack("r", item, item["d"], item["fibers"]))
        return out
    small = "r" if view == "front" else "l"
    big = "l" if small == "r" else "r"
    for item in items:
        out.append(pack(small, item, item["d"], item["fibers"]))
        out.append(pack(
            big,
            item,
            mirror_path(item["d"]),
            [mirror_path(fiber) for fiber in item["fibers"]],
        ))
    return out


EXPECTED = {
    "front": {
        "adductor-longus", "biceps-brachii", "brachialis", "brachioradialis", "deltoid",
        "external-oblique", "fibularis-longus", "forearm-flexors", "gracilis", "iliopsoas",
        "pectoralis-major", "rectus-abdominis", "rectus-femoris", "sartorius", "serratus-anterior",
        "sternocleidomastoid", "tensor-fasciae-latae", "tibialis-anterior", "upper-trapezius",
        "vastus-lateralis", "vastus-medialis",
    },
    "back": {
        "biceps-femoris", "brachioradialis", "deltoid", "erector-spinae", "forearm-extensors",
        "gastrocnemius", "gluteus-maximus", "gluteus-medius", "infraspinatus", "latissimus-dorsi",
        "levator-scapulae", "lower-trapezius", "middle-trapezius", "quadratus-lumborum",
        "rhomboid-major", "rhomboid-minor", "semimembranosus", "semitendinosus", "soleus",
        "suboccipitals", "teres-major", "triceps-brachii", "upper-trapezius",
    },
    "side": {
        "biceps-brachii", "biceps-femoris", "brachioradialis", "deltoid", "erector-spinae",
        "external-oblique", "forearm-flexors", "gastrocnemius", "gluteus-maximus", "gluteus-medius",
        "iliopsoas", "latissimus-dorsi", "levator-scapulae", "pectoralis-major", "quadratus-lumborum",
        "rectus-abdominis", "rectus-femoris", "serratus-anterior", "soleus", "sternocleidomastoid",
        "suboccipitals", "tensor-fasciae-latae", "tibialis-anterior", "triceps-brachii",
        "upper-trapezius", "vastus-lateralis",
    },
}


def build():
    front_muscles = expand("front", front_shapes())
    back_muscles = expand("back", back_shapes())
    side_muscles = expand("side", side_shapes())
    for name, muscles in ("front", front_muscles), ("back", back_muscles), ("side", side_muscles):
        got = {m["key"] for m in muscles}
        missing = EXPECTED[name] - got
        extra = got - EXPECTED[name]
        if missing or extra:
            raise SystemExit(f"{name} mismatch missing={sorted(missing)} extra={sorted(extra)}")

    views = {
        "front": {
            "body": SILHOUETTE,
            "muscles": front_muscles,
            "landmarks": front_landmarks(),
            "guides": front_guides(),
            "forms": expand_forms(front_forms()),
            "hair": [hair_front()],
            "face": [{"kind": k, "d": d} for k, d in face_front()],
            "labels": [{"text": "R", "x": 176, "y": 1004}, {"text": "L", "x": 324, "y": 1004}],
        },
        "back": {
            "body": SILHOUETTE,
            "muscles": back_muscles,
            "landmarks": back_landmarks(),
            "forms": expand_forms(back_forms()),
            "hair": list(hair_back()),
            "face": [],
            "labels": [{"text": "L", "x": 176, "y": 1004}, {"text": "R", "x": 324, "y": 1004}],
        },
        "side": {
            "body": SIDE_SIL,
            "muscles": side_muscles,
            "landmarks": side_landmarks(),
            "forms": side_forms(),
            "hair": [hair_side()],
            "face": [{"kind": k, "d": d} for k, d in face_side()],
            "arm": side_arm(),
            "labels": [],
        },
    }
    js = (
        "/* Generated by tools/build_figures.py. Original illustration. */\n"
        "export const VIEWBOX = "
        + json.dumps(f"0 0 {VB_W} {VB_H}")
        + ";\nexport const SILHOUETTE = "
        + json.dumps(SILHOUETTE)
        + ";\nexport const VIEWS = "
        + json.dumps(views, indent=2)
        + ";\n"
    )
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as handle:
        handle.write(js)
    print(f"wrote {OUT} ({len(js)} bytes)")
    for name, muscles in ("front", front_muscles), ("back", back_muscles), ("side", side_muscles):
        print(f"  {name}: {len(muscles)} regions")


if __name__ == "__main__":
    build()
