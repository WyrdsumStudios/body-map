#!/usr/bin/env python3
"""Generate the Body Map figure module.

Original illustration. No third-party anatomy artwork.
Run from the repo root: python3 tools/build_figures.py
"""

from __future__ import annotations

import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "js", "figures.js")

CX = 250
VB_W = 500
VB_H = 1040


def mix(hex_color: str, other: str, t: float) -> str:
    def rgb(h):
        h = h.lstrip("#")
        return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))

    a, b = rgb(hex_color), rgb(other)
    return "#{:02x}{:02x}{:02x}".format(
        *[max(0, min(255, round(a[i] + (b[i] - a[i]) * t))) for i in range(3)]
    )


def smooth(points, closed=True, tension=0.85):
    pts = [(float(x), float(y)) for x, y in points]
    if len(pts) < 3:
        raise ValueError("need at least 3 points")
    n = len(pts)
    seq = []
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
        p0 = seq[start + i - 1]
        p1 = seq[start + i]
        p2 = seq[start + i + 1]
        p3 = seq[start + i + 2]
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


def mirror_pts(points, cx=CX):
    return [(2 * cx - x, y) for x, y in points]


def ribbon(centerline, width, tension=0.8):
    """Closed ribbon around an open centerline. width may be a number or a list."""
    pts = [(float(x), float(y)) for x, y in centerline]
    if isinstance(width, (int, float)):
        widths = [float(width)] * len(pts)
    else:
        widths = [float(w) for w in width]
        if len(widths) != len(pts):
            raise ValueError("width list must match centerline")
    n = len(pts)

    def normal_at(i):
        if i == 0:
            dx, dy = pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]
        elif i == n - 1:
            dx, dy = pts[-1][0] - pts[-2][0], pts[-1][1] - pts[-2][1]
        else:
            dx = pts[i + 1][0] - pts[i - 1][0]
            dy = pts[i + 1][1] - pts[i - 1][1]
        length = (dx * dx + dy * dy) ** 0.5 or 1
        # left normal
        return -dy / length, dx / length

    left, right = [], []
    for i, (x, y) in enumerate(pts):
        nx, ny = normal_at(i)
        w = widths[i] / 2
        left.append((x + nx * w, y + ny * w))
        right.append((x - nx * w, y - ny * w))
    return path_from(left + right[::-1], closed=True, tension=tension)


def open_curve(points, tension=0.85):
    if len(points) == 2:
        (x1, y1), (x2, y2) = points
        return f"M{x1:.1f},{y1:.1f} L{x2:.1f},{y2:.1f}"
    return smooth(points, closed=False, tension=tension)


# ---------------------------------------------------------------------------
# Front / back shared silhouette. Body's right side is listed (smaller x
# on the front view). The back view uses the same outline.
# Clockwise half from crown, down the outside, under the foot, up the
# inner leg, to the crotch midpoint. The other half is mirrored.
# ---------------------------------------------------------------------------

HALF = [
    # crown to jaw
    (250, 28),
    (226, 32),
    (208, 50),
    (198, 76),
    (196, 104),
    (204, 126),
    (216, 142),
    (228, 152),
    # neck
    (226, 168),
    (218, 186),
    (204, 200),
    # shoulder and outer arm
    (180, 208),
    (158, 214),
    (142, 230),
    (128, 258),
    (118, 300),
    (112, 348),
    (110, 392),
    (114, 428),
    (108, 468),
    (108, 500),
    # hand
    (100, 514),
    (96, 532),
    (108, 530),
    (112, 550),
    (128, 560),
    (144, 548),
    (146, 522),
    (140, 498),
    # inner arm back to axilla
    (138, 470),
    (144, 428),
    (150, 386),
    (156, 340),
    (164, 296),
    (176, 262),
    # chest, waist, hip. Waist is narrower than bust and hips.
    (164, 278),
    (176, 322),
    (174, 362),
    (178, 398),
    (164, 436),
    (148, 468),
    (146, 498),
    # outer leg
    (150, 534),
    (156, 588),
    (164, 648),
    (170, 698),
    (176, 730),
    (172, 766),
    (162, 814),
    (168, 860),
    (176, 898),
    # foot
    (164, 926),
    (154, 952),
    (162, 970),
    (200, 974),
    (212, 964),
    (210, 930),
    (200, 900),
    # inner leg, kept close so the stance is narrow
    (206, 852),
    (210, 800),
    (214, 746),
    (208, 700),
    (216, 640),
    (224, 582),
    (234, 538),
    (242, 516),
    (248, 502),
    (250, 496),
]


def half_outline(points):
    # Drop the duplicated crown when mirroring back, and the crotch point
    # which sits on the centre line.
    right = points[:-1]
    left = mirror_pts(points[1:-1])
    left.reverse()
    return path_from(right + left, closed=True, tension=0.72)


SILHOUETTE = half_outline(HALF)


# Side profile, facing left (anterior is smaller x). Right side of the body.
SIDE = [
    (214, 34),
    (186, 46),
    (168, 68),
    (162, 92),
    (166, 108),
    (150, 118),  # nose
    (162, 128),
    (168, 140),
    (178, 152),  # chin
    (192, 164),
    (200, 186),
    (206, 208),
    (198, 232),
    (180, 258),
    (162, 286),  # modest chest profile
    (176, 322),
    (196, 348),
    (190, 390),
    (182, 432),
    (188, 470),
    (204, 498),
    (196, 528),  # front of thigh
    (184, 590),
    (180, 660),
    (186, 712),
    (194, 742),
    (200, 800),
    (194, 860),
    (186, 900),
    (168, 932),
    (140, 954),
    (128, 966),  # toes
    (168, 976),
    (214, 974),
    (236, 960),  # heel
    (242, 932),
    (226, 892),
    (236, 840),
    (250, 792),  # calf
    (236, 742),
    (228, 700),
    (240, 630),
    (258, 570),
    (276, 548),  # gluteal fold
    (296, 520),
    (304, 488),  # glute
    (286, 450),
    (258, 400),  # lumbar curve in
    (272, 330),
    (278, 270),  # thoracic curve
    (266, 220),
    (246, 188),
    (250, 150),
    (256, 112),
    (246, 72),
    (228, 44),
]

SIDE_SIL = path_from(SIDE, closed=True, tension=0.7)

# Arm held just forward of the trunk so the hip and belly stay visible.
SIDE_ARM = [
    (210, 200),
    (188, 214),
    (164, 248),
    (148, 300),
    (136, 352),
    (126, 404),
    (118, 456),
    (112, 498),
    (108, 524),
    (116, 548),
    (134, 556),
    (146, 534),
    (148, 492),
    (156, 440),
    (166, 388),
    (178, 340),
    (190, 292),
    (204, 252),
    (218, 226),
    (226, 208),
]


def side_arm():
    return path_from(SIDE_ARM, closed=True, tension=0.7)


# ---------------------------------------------------------------------------
# Muscle geometry. Shapes are drawn on the viewer's left half (smaller x).
# Front: that half is the body's right. Back: that half is the body's left.
# The emitter mirrors them onto the other side.
# ---------------------------------------------------------------------------

def blob(*pts, tension=0.78):
    return path_from(pts, closed=True, tension=tension)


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
    """Body's right side, drawn on the viewer's left."""
    return [
        ("deltoid", blob(
            (150, 214), (130, 236), (118, 276), (114, 322), (128, 340),
            (146, 318), (160, 276), (168, 242), (160, 220),
        )),
        ("pectoralis-major", blob(
            (246, 214), (200, 206), (170, 228), (158, 268), (168, 308),
            (200, 326), (236, 318), (248, 300),
        )),
        ("serratus-anterior", blob(
            (162, 286), (186, 294), (174, 316), (190, 328), (176, 348),
            (160, 358), (150, 332), (154, 304),
            tension=0.55,
        )),
        ("external-oblique", blob(
            (156, 340), (186, 324), (204, 358), (196, 420), (176, 468),
            (152, 492), (142, 446), (146, 380),
        )),
        ("rectus-abdominis", blob(
            (246, 322), (214, 330), (206, 382), (202, 440), (206, 486),
            (224, 500), (246, 498),
        )),
        ("upper-trapezius", blob(
            (232, 160), (206, 180), (170, 202), (146, 216), (156, 230),
            (190, 216), (222, 194), (238, 174),
        )),
        ("sternocleidomastoid", ribbon(
            [(224, 150), (216, 176), (228, 198), (242, 214)],
            [15, 17, 15, 13],
        )),
        ("tensor-fasciae-latae", blob(
            (148, 462), (176, 452), (188, 486), (174, 526), (150, 516), (140, 482),
        )),
        ("vastus-lateralis", blob(
            (146, 512), (176, 500), (186, 580), (180, 680), (166, 728),
            (150, 700), (142, 600), (142, 534),
        )),
        ("vastus-medialis", blob(
            (196, 630), (220, 656), (222, 712), (204, 748), (184, 734), (188, 678),
        )),
        ("rectus-femoris", blob(
            (176, 498), (204, 512), (208, 600), (202, 700), (184, 732),
            (170, 698), (174, 590), (170, 524),
        )),
        ("adductor-longus", blob(
            (220, 508), (246, 518), (240, 630), (220, 700), (198, 656), (204, 560),
        )),
        ("gracilis", ribbon(
            [(242, 514), (232, 600), (222, 690), (212, 742)],
            [13, 15, 14, 12],
        )),
        ("iliopsoas", blob(
            (190, 472), (232, 480), (242, 516), (222, 562), (192, 546), (176, 506),
        )),
        ("sartorius", ribbon(
            [(178, 466), (192, 530), (204, 610), (206, 690), (196, 734)],
            [10, 10, 9, 8, 7],
        )),
        ("tibialis-anterior", blob(
            (176, 756), (200, 768), (196, 860), (180, 910), (164, 892), (166, 804),
        )),
        ("fibularis-longus", blob(
            (150, 774), (168, 788), (164, 868), (150, 904), (140, 876), (140, 804),
        )),
        ("biceps-brachii", blob(
            (126, 250), (150, 264), (146, 336), (132, 362), (116, 342), (118, 280),
        )),
        ("brachialis", blob(
            (110, 304), (128, 316), (126, 358), (110, 352),
        )),
        ("brachioradialis", ribbon(
            [(116, 356), (108, 420), (102, 478), (104, 512)],
            [14, 14, 13, 12],
        )),
        ("forearm-flexors", blob(
            (124, 370), (146, 392), (140, 470), (128, 508), (112, 492), (110, 420),
        )),
    ]


def back_shapes():
    """Drawn on the viewer's left. On the back view that is the body's left.

    Later shapes sit on top, so the muscles she needs to tap (rhomboids,
    quadratus lumborum, levator, suboccipitals) are drawn after trapezius.
    """
    return [
        ("soleus", blob(
            (136, 804), (158, 788), (174, 836), (166, 908), (196, 934),
            (210, 896), (200, 830), (214, 798), (196, 772), (164, 778), (144, 794),
        )),
        ("gastrocnemius", blob(
            (146, 752), (168, 734), (184, 764), (202, 742), (214, 772),
            (196, 844), (162, 858), (140, 812),
            tension=0.62,
        )),
        ("biceps-femoris", blob(
            (144, 548), (180, 534), (186, 650), (172, 728), (150, 714), (140, 620),
        )),
        ("semimembranosus", blob(
            (178, 562), (216, 574), (210, 696), (190, 728), (168, 684), (172, 604),
        )),
        ("semitendinosus", ribbon(
            [(198, 546), (204, 630), (206, 710), (198, 744)],
            [15, 15, 14, 12],
        )),
        ("gluteus-medius", blob(
            (146, 456), (190, 442), (220, 478), (198, 534), (154, 522), (138, 484),
        )),
        ("gluteus-maximus", blob(
            (186, 498), (246, 508), (242, 570), (200, 608), (150, 576), (144, 526), (164, 498),
        )),
        ("latissimus-dorsi", blob(
            (148, 300), (190, 286), (224, 332), (214, 430), (176, 492),
            (146, 468), (136, 370),
        )),
        ("erector-spinae", blob(
            (246, 210), (224, 232), (216, 340), (206, 440), (200, 520),
            (222, 540), (246, 524),
        )),
        ("lower-trapezius", blob(
            (246, 270), (224, 292), (206, 360), (218, 418), (246, 396),
        )),
        ("infraspinatus", blob(
            (154, 268), (200, 256), (208, 318), (190, 368), (156, 354), (146, 314),
        )),
        ("teres-major", blob(
            (158, 348), (196, 358), (186, 400), (152, 396), (146, 366),
        )),
        ("middle-trapezius", blob(
            (246, 226), (206, 238), (168, 260), (178, 282), (216, 272), (246, 254),
        )),
        ("upper-trapezius", blob(
            (234, 148), (248, 140), (236, 178), (190, 206), (150, 222),
            (140, 238), (170, 228), (210, 206), (234, 178),
        )),
        ("deltoid", blob(
            (148, 214), (128, 236), (116, 290), (126, 332), (148, 318), (162, 264), (160, 226),
        )),
        ("triceps-brachii", blob(
            (122, 264), (148, 282), (142, 356), (124, 372), (110, 340), (112, 292),
        )),
        ("forearm-extensors", blob(
            (108, 368), (134, 386), (128, 472), (114, 512), (100, 492), (100, 420),
        )),
        ("brachioradialis", ribbon(
            [(108, 362), (100, 424), (96, 484), (102, 516)],
            [13, 13, 12, 11],
        )),
        # Priority regions drawn last so they stay tappable.
        ("quadratus-lumborum", blob(
            (158, 396), (206, 388), (212, 456), (184, 498), (152, 476), (146, 428),
        )),
        ("rhomboid-major", blob(
            (246, 278), (204, 290), (180, 346), (194, 372), (246, 354),
        )),
        ("rhomboid-minor", blob(
            (246, 240), (208, 250), (198, 276), (246, 270),
        )),
        ("levator-scapulae", ribbon(
            [(226, 158), (210, 196), (196, 236), (188, 264)],
            [15, 17, 17, 15],
        )),
        ("suboccipitals", blob(
            (220, 138), (248, 132), (246, 166), (216, 164),
        )),
    ]


def side_shapes():
    """Right side only. Anterior is smaller x. Shapes are ordered back to front."""
    return [
        ("soleus", blob(
            (198, 800), (220, 792), (242, 840), (230, 910), (200, 922), (186, 870), (190, 820),
        )),
        ("gastrocnemius", blob(
            (214, 746), (240, 764), (248, 830), (226, 878), (206, 848), (202, 786),
        )),
        ("tibialis-anterior", blob(
            (184, 756), (206, 748), (200, 868), (184, 908), (174, 876), (176, 800),
        )),
        ("biceps-femoris", blob(
            (216, 564), (256, 552), (250, 670), (226, 730), (204, 696), (204, 610),
        )),
        ("vastus-lateralis", blob(
            (198, 536), (236, 548), (228, 670), (208, 724), (190, 650), (192, 570),
        )),
        ("rectus-femoris", blob(
            (178, 524), (208, 516), (204, 650), (194, 728), (178, 690), (172, 580),
        )),
        ("gluteus-maximus", blob(
            (228, 500), (292, 488), (304, 534), (274, 578), (230, 560), (216, 528),
        )),
        ("gluteus-medius", blob(
            (220, 452), (272, 456), (288, 502), (256, 528), (220, 506), (212, 474),
        )),
        ("latissimus-dorsi", blob(
            (228, 300), (274, 312), (270, 400), (236, 452), (220, 380), (222, 330),
        )),
        ("erector-spinae", blob(
            (246, 246), (274, 276), (268, 380), (248, 450), (234, 400), (236, 300),
        )),
        ("external-oblique", blob(
            (186, 348), (232, 362), (236, 436), (196, 478), (172, 430), (176, 372),
        )),
        ("rectus-abdominis", blob(
            (170, 338), (200, 348), (194, 440), (178, 482), (164, 446), (166, 368),
        )),
        ("serratus-anterior", blob(
            (196, 292), (232, 308), (224, 352), (196, 362), (186, 328),
            tension=0.55,
        )),
        ("pectoralis-major", blob(
            (168, 246), (210, 238), (214, 304), (180, 326), (158, 292), (160, 258),
        )),
        ("upper-trapezius", blob(
            (224, 162), (258, 186), (248, 220), (210, 210), (204, 184), (214, 164),
        )),
        ("deltoid", blob(
            (196, 208), (172, 224), (158, 276), (170, 318), (194, 304), (212, 256), (218, 218),
        )),
        ("triceps-brachii", blob(
            (176, 250), (200, 266), (192, 346), (170, 356), (162, 300),
        )),
        ("biceps-brachii", blob(
            (156, 252), (180, 264), (172, 336), (152, 346), (146, 292),
        )),
        ("forearm-flexors", blob(
            (150, 352), (172, 370), (160, 456), (140, 504), (124, 472), (134, 392),
        )),
        ("brachioradialis", ribbon(
            [(146, 344), (134, 410), (124, 470), (118, 510)],
            [13, 13, 12, 11],
        )),
        # Priority hip, waist, and neck regions on top.
        ("tensor-fasciae-latae", blob(
            (176, 468), (210, 460), (216, 504), (194, 530), (172, 508),
        )),
        ("iliopsoas", blob(
            (170, 448), (206, 434), (220, 478), (202, 530), (172, 518), (160, 478),
        )),
        ("quadratus-lumborum", blob(
            (226, 386), (264, 398), (258, 462), (226, 470), (216, 424),
        )),
        ("levator-scapulae", ribbon(
            [(238, 158), (228, 194), (220, 228)],
            [13, 14, 13],
        )),
        ("sternocleidomastoid", ribbon(
            [(192, 158), (184, 188), (196, 216)],
            [13, 14, 12],
        )),
        ("suboccipitals", blob(
            (232, 142), (256, 150), (246, 172), (224, 164),
        )),
    ]


# Landmark lines (not tappable).
def front_landmarks():
    return [
        open_curve([(246, 212), (200, 204), (156, 216)], 0.8),
        open_curve([(254, 212), (300, 204), (344, 216)], 0.8),
        open_curve([(240, 404), (250, 408), (260, 404)], 0.6),
        open_curve([(200, 486), (228, 498), (250, 500)], 0.7),
        open_curve([(300, 486), (272, 498), (250, 500)], 0.7),
        ellipse(184, 738, 14, 16),
        ellipse(316, 738, 14, 16),
    ]


def front_guides():
    """Lines that belong on the muscle plate only."""
    lines = [open_curve([(250, 328), (250, 496)], 0.3)]
    for y in (368, 418, 466):
        lines.append(open_curve([(210, y), (246, y + 1)], 0.4))
        lines.append(open_curve([(290, y), (254, y + 1)], 0.4))
    return lines


def back_landmarks():
    return [
        # spine furrow
        open_curve([(250, 168), (248, 280), (252, 420), (250, 520)], 0.5),
        # scapular spines
        open_curve([(176, 268), (210, 258), (230, 262)], 0.7),
        open_curve([(324, 268), (290, 258), (270, 262)], 0.7),
        # medial scapula hint
        open_curve([(206, 250), (196, 320), (188, 360)], 0.7),
        open_curve([(294, 250), (304, 320), (312, 360)], 0.7),
        # gluteal cleft and folds
        open_curve([(250, 512), (248, 545), (250, 578)], 0.4),
        open_curve([(188, 586), (220, 598), (246, 590)], 0.7),
        open_curve([(312, 586), (280, 598), (254, 590)], 0.7),
        # popliteal creases
        open_curve([(160, 734), (186, 742), (210, 734)], 0.6),
        open_curve([(340, 734), (314, 742), (290, 734)], 0.6),
    ]


def side_landmarks():
    return [
        open_curve([(214, 156), (206, 170), (214, 186)], 0.6),  # ear hint if not in outline
        open_curve([(236, 548), (268, 558), (286, 548)], 0.7),  # gluteal fold
        open_curve([(186, 730), (206, 738), (224, 730)], 0.6),
        open_curve([(196, 448), (214, 470), (206, 496)], 0.6),  # hip crease
    ]


def hair_front():
    return path_from([
        (250, 30),
        (218, 38),
        (202, 60),
        (198, 88),
        (218, 80),
        (250, 88),
        (282, 80),
        (302, 88),
        (298, 60),
        (282, 38),
    ], True, 0.8)


def hair_back():
    # Skull cap, with a small twist sitting high enough to leave the nape clear.
    cap = path_from([
        (250, 30), (216, 44), (204, 74), (214, 104), (250, 116),
        (286, 104), (296, 74), (284, 44),
    ], True, 0.7)
    bun = path_from([
        (236, 96), (228, 108), (236, 124), (250, 128), (264, 124), (272, 108), (264, 96),
    ], True, 0.65)
    return cap, bun


def hair_side():
    return path_from([
        (214, 38), (180, 52), (166, 80), (174, 108), (196, 100),
        (210, 118), (236, 108), (252, 78), (240, 48),
    ], True, 0.7)


def face_front():
    """Decorative, not tappable. Calm and unspecific."""
    parts = []
    parts.append(("brow", open_curve([(216, 96), (228, 92), (240, 96)], 0.7)))
    parts.append(("brow", open_curve([(260, 96), (272, 92), (284, 96)], 0.7)))
    parts.append(("lid", open_curve([(216, 108), (228, 104), (240, 108)], 0.7)))
    parts.append(("lid", open_curve([(260, 108), (272, 104), (284, 108)], 0.7)))
    parts.append(("iris", ellipse(228, 109, 2.6, 2.8)))
    parts.append(("iris", ellipse(272, 109, 2.6, 2.8)))
    parts.append(("feature", open_curve([(250, 116), (249, 128), (256, 132)], 0.45)))
    parts.append(("lip", open_curve([(238, 142), (250, 146), (262, 142)], 0.6)))
    return parts


def ellipse(cx, cy, rx, ry):
    return (
        f"M{cx - rx:.1f},{cy:.1f} "
        f"A{rx:.1f},{ry:.1f} 0 1 0 {cx + rx:.1f},{cy:.1f} "
        f"A{rx:.1f},{ry:.1f} 0 1 0 {cx - rx:.1f},{cy:.1f} Z"
    )


def face_side():
    parts = []
    parts.append(("brow", open_curve([(168, 92), (184, 88), (198, 94)], 0.7)))
    parts.append(("lid", open_curve([(174, 104), (188, 100), (200, 106)], 0.7)))
    parts.append(("iris", ellipse(188, 105, 2.4, 2.6)))
    parts.append(("lip", open_curve([(154, 136), (166, 140), (176, 136)], 0.6)))
    parts.append(("ear", path_from([
        (214, 96), (230, 92), (238, 112), (228, 136), (212, 128), (214, 110),
    ], True, 0.7)))
    return parts


def expand(view, shapes):
    """Mirror a half-body muscle list into left and right ids.

    Front: smaller x is the body's right.
    Back: smaller x is the body's left.
    Side: right side only, no mirror.
    """
    out = []
    if view == "side":
        for key, d in shapes:
            out.append({"id": f"r-{key}", "key": key, "d": d, "fill": MUSCLE_FILLS[key]})
        return out
    small_side = "r" if view == "front" else "l"
    big_side = "l" if small_side == "r" else "r"
    for key, d in shapes:
        out.append({"id": f"{small_side}-{key}", "key": key, "d": d, "fill": MUSCLE_FILLS[key]})
        # Mirror by rewriting the path numbers would be fragile. Store a flag
        # and let the client mirror via SVG transform per muscle instead?
        # A transformed muscle is hard to hit-test individually if grouped.
        # Emit the mirrored path by transforming coordinates inside the path
        # string. Our paths only contain M/C/Z and commas, so this is safe.
        out.append({
            "id": f"{big_side}-{key}",
            "key": key,
            "d": mirror_path(d),
            "fill": MUSCLE_FILLS[key],
        })
    return out


def mirror_path(d, cx=CX):
    def repl_num_pair(chunk):
        # chunk like "12.0,34.0" or command-prefixed handled outside
        if "," not in chunk:
            return chunk
        x, y = chunk.split(",")
        mx = 2 * cx - float(x)
        return f"{mx:.1f},{y}"

    tokens = []
    buf = ""
    i = 0
    while i < len(d):
        ch = d[i]
        if ch in "MCZ":
            if buf:
                tokens.append(buf)
                buf = ""
            tokens.append(ch)
        else:
            buf += ch
        i += 1
    if buf:
        tokens.append(buf)
    rebuilt = []
    for tok in tokens:
        if tok in "MCZ":
            rebuilt.append(tok)
            continue
        parts = tok.strip().split()
        rebuilt.append(" ".join(repl_num_pair(p) if "," in p else p for p in parts))
    return "".join(rebuilt)


def build():
    front_muscles = expand("front", front_shapes())
    back_muscles = expand("back", back_shapes())
    side_muscles = expand("side", side_shapes())

    data = {
        "viewBox": f"0 0 {VB_W} {VB_H}",
        "silhouette": SILHOUETTE,
        "views": {
            "front": {
                "body": SILHOUETTE,
                "muscles": front_muscles,
                "landmarks": front_landmarks(),
                "guides": front_guides(),
                "hair": [hair_front()],
                "face": [{"kind": k, "d": d} for k, d in face_front()],
                "labels": [{"text": "R", "x": 168, "y": 1012}, {"text": "L", "x": 332, "y": 1012}],
            },
            "back": {
                "body": SILHOUETTE,
                "muscles": back_muscles,
                "landmarks": back_landmarks(),
                "hair": list(hair_back()),
                "face": [],
                "labels": [{"text": "L", "x": 168, "y": 1012}, {"text": "R", "x": 332, "y": 1012}],
            },
            "side": {
                "body": SIDE_SIL,
                "muscles": side_muscles,
                "landmarks": side_landmarks(),
                "hair": [hair_side()],
                "face": [{"kind": k, "d": d} for k, d in face_side()],
                "arm": side_arm(),
                "labels": [],
            },
        },
    }

    js = (
        "/* Generated by tools/build_figures.py. Original illustration. */\n"
        "export const VIEWBOX = "
        + json.dumps(data["viewBox"])
        + ";\n"
        "export const SILHOUETTE = "
        + json.dumps(data["silhouette"])
        + ";\n"
        "export const VIEWS = "
        + json.dumps(data["views"], indent=2)
        + ";\n"
    )
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(js)
    print(f"wrote {OUT} ({len(js)} bytes)")
    for name, muscles in (
        ("front", front_muscles),
        ("back", back_muscles),
        ("side", side_muscles),
    ):
        ids = [m["id"] for m in muscles]
        print(f"  {name}: {len(ids)} regions")


if __name__ == "__main__":
    build()
