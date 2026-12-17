#!/usr/bin/env python3
"""Cut the side plates into a walk puppet.

The side drawing is the right profile. Near limbs are cut from that drawing.
Far limbs are the same pieces, slightly darkened, and the app draws them
behind the torso a half-stride out of phase.

Each joint is shared: a disk of the original pixels sits on both bones so a
turn does not open a gap. Run from the repo root:

    python3 tools/cut_plates.py
"""

import json
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
PLATES = ROOT / "assets" / "plates"
OUT = ROOT / "assets" / "puppet"
W, H = 864, 1152

# Joint centres on the standing plate, in plate pixels.
PIVOTS = {
    "shoulder": (452, 250),
    "elbow": (458, 438),
    "hip": (456, 604),
    "knee": (450, 784),
    "ankle": (462, 1012),
}

# How much of the original drawing each bone keeps around its joint.
DISK = {"shoulder": 50, "elbow": 36, "hip": 62, "knee": 42, "ankle": 32}
# Round patches of the original plate, drawn over the bend so the notch closes.
CAP = {"shoulder": 58, "elbow": 64, "hip": 96, "knee": 66}

# The hanging arm, shoulder through fingertips. Front of the body is smaller x.
# The arm only. The breast, the serratus and the belly stay on the trunk.
# The front edge follows the biceps and the forearm tendons; the hand
# reaches forward over the thigh.
ARM = np.array([
    [432, 218], [462, 210], [490, 246], [484, 292],
    [472, 340], [464, 400], [456, 444],
    [470, 490], [472, 545],
    [460, 590], [452, 642], [422, 664],
    [366, 654], [358, 608], [370, 568],
    [430, 540], [446, 490], [452, 448],
    [456, 400], [460, 340], [456, 280],
], np.int32)

# Thigh, shank and foot. The buttock above the fold stays on the trunk.
LEG = np.array([
    [418, 612], [448, 578], [492, 586], [516, 628],
    [510, 700], [500, 760], [488, 800],
    [508, 860], [514, 920], [500, 990], [492, 1030],
    [502, 1068], [478, 1100], [348, 1096], [356, 1052], [408, 1032],
    [432, 1008], [426, 930], [418, 860], [408, 800],
    [398, 740], [390, 680], [404, 630],
], np.int32)


def disk(mask, centre, radius):
    cv2.circle(mask, centre, radius, 255, -1)


def paint(shape):
    mask = np.zeros((H, W), np.uint8)
    cv2.fillPoly(mask, [shape], 255)
    return mask


def body_of(alpha):
    return np.where(alpha > 12, 255, 0).astype(np.uint8)


def clip(mask, body):
    return cv2.bitwise_and(mask, body)


def grow(mask, body, pixels):
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (pixels * 2 + 1, pixels * 2 + 1))
    return clip(cv2.dilate(mask, kernel), body)


def absorb_orphans(masks, body):
    """Give leftover body pixels to the nearest bone.

    The toe tips and the back of the knee sit just outside the limb polygons.
    Left on the trunk, they stay behind when the leg swings.
    """
    covered = np.zeros_like(body)
    for mask in masks.values():
        covered = cv2.bitwise_or(covered, mask)
    orphan = (body > 0) & (covered == 0)
    if int(orphan.sum()) < 5:
        return masks
    best = np.full(body.shape, 1e9, np.float32)
    owner = np.zeros(body.shape, np.uint8)
    names = list(masks)
    for index, name in enumerate(names, start=1):
        inv = np.where(masks[name] > 0, np.uint8(0), np.uint8(1))
        dist = cv2.distanceTransform(inv, cv2.DIST_L2, 3)
        closer = orphan & (dist < best)
        best[closer] = dist[closer]
        owner[closer] = index
    for index, name in enumerate(names, start=1):
        take = (owner == index) & (best <= 28)
        masks[name][take] = 255
    return masks


def rehome_specks(masks):
    """Move small trunk islands onto the nearest limb.

    A strip behind the knee or a toe tip that the polygon missed would
    otherwise stay glued to the torso while the leg walks away.
    """
    trunk = masks["trunk"]
    count, labels, stats, _ = cv2.connectedComponentsWithStats((trunk > 0).astype(np.uint8), 8)
    speck = np.zeros_like(trunk)
    for index in range(1, count):
        if stats[index, cv2.CC_STAT_AREA] < 2500:
            speck[labels == index] = 255
    if int(speck.sum()) < 5:
        return masks
    trunk[speck > 0] = 0
    best = np.full(trunk.shape, 1e9, np.float32)
    owner = np.zeros(trunk.shape, np.uint8)
    names = [name for name in masks if name != "trunk"]
    for index, name in enumerate(names, start=1):
        inv = np.where(masks[name] > 0, np.uint8(0), np.uint8(1))
        dist = cv2.distanceTransform(inv, cv2.DIST_L2, 3)
        take = (speck > 0) & (dist < best)
        best[take] = dist[take]
        owner[take] = index
    for index, name in enumerate(names, start=1):
        masks[name][owner == index] = 255
    masks["trunk"] = trunk
    return masks


def cut(image, mask):
    """Keep original pixels, including their anti-aliased edge, inside the mask."""
    out = image.copy()
    keep = mask > 0
    out[:, :, 3] = np.where(keep, image[:, :, 3], 0)
    return out


def feather_joints(image, mask):
    """Soften the alpha around each joint so a straight cut does not show."""
    hard = (mask > 0).astype(np.float32)
    blurred = cv2.GaussianBlur(hard, (0, 0), 14)
    zone = np.zeros((H, W), np.float32)
    for name in ("shoulder", "elbow", "hip", "knee", "ankle"):
        cv2.circle(zone, PIVOTS[name], 58, 1.0, -1)
    zone = cv2.GaussianBlur(zone, (0, 0), 8)
    mixed = hard * (1 - zone) + np.minimum(hard, blurred) * zone
    plate = image[:, :, 3].astype(np.float32) / 255
    out = image.copy()
    out[:, :, 3] = np.clip(mixed * plate * 255, 0, 255).astype(np.uint8)
    return out


def darken(image):
    """Same pastel, about 12% deeper, so the far side is the body and not a shadow."""
    out = image.copy()
    rgb = out[:, :, :3].astype(np.float32)
    gray = rgb.mean(axis=2, keepdims=True)
    rgb = rgb * 0.90 + gray * 0.05
    rgb *= 0.94
    out[:, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    return out


def bbox(mask, pad=2):
    ys, xs = np.where(mask > 0)
    if len(xs) == 0:
        return 0, 0, 1, 1
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(W, int(xs.max()) + 1 + pad)
    y1 = min(H, int(ys.max()) + 1 + pad)
    return x0, y0, x1 - x0, y1 - y0


def save_piece(image, mask, path):
    piece = cut(image, mask)
    x, y, w, h = bbox(mask)
    crop = piece[y:y + h, x:x + w]
    cv2.imwrite(str(path), crop)
    return {"x": x, "y": y, "w": w, "h": h, "file": path.name}


def core_masks(body):
    """One bone per pixel, before the joint overlap is added."""
    arm = clip(paint(ARM), body)
    leg = clip(paint(LEG), body)
    leg = cv2.bitwise_and(leg, cv2.bitwise_not(arm))
    elbow, knee, ankle = PIVOTS["elbow"], PIVOTS["knee"], PIVOTS["ankle"]
    above_elbow = np.zeros((H, W), np.uint8)
    above_elbow[:elbow[1], :] = 255
    below_knee = np.zeros((H, W), np.uint8)
    below_knee[knee[1]:, :] = 255
    below_ankle = np.zeros((H, W), np.uint8)
    below_ankle[ankle[1]:, :] = 255
    return {
        "upper-arm": clip(cv2.bitwise_and(arm, above_elbow), body),
        "forearm": clip(cv2.bitwise_and(arm, cv2.bitwise_not(above_elbow)), body),
        "foot": clip(cv2.bitwise_and(leg, below_ankle), body),
        "shank": clip(cv2.bitwise_and(leg, cv2.bitwise_and(below_knee, cv2.bitwise_not(below_ankle))), body),
        "thigh": clip(cv2.bitwise_and(leg, cv2.bitwise_not(below_knee)), body),
        "trunk": clip(cv2.bitwise_not(cv2.bitwise_or(arm, leg)), body),
    }


def segments_for(body):
    cores = core_masks(body)
    arm = clip(paint(ARM), body)
    leg = clip(paint(LEG), body)
    leg = cv2.bitwise_and(leg, cv2.bitwise_not(arm))
    shoulder, elbow = PIVOTS["shoulder"], PIVOTS["elbow"]
    hip, knee, ankle = PIVOTS["hip"], PIVOTS["knee"], PIVOTS["ankle"]
    upper = cores["upper-arm"]
    forearm = cores["forearm"]
    foot = cores["foot"]
    shank = cores["shank"]
    thigh = cores["thigh"]
    trunk = cores["trunk"]

    def share(mask, centre, name):
        shared = np.zeros((H, W), np.uint8)
        disk(shared, centre, DISK[name])
        return cv2.bitwise_or(mask, clip(shared, body))

    def across(mask, source, y0, y1):
        """Share a band of `source` so the joint still overlaps after it bends."""
        slab = np.zeros((H, W), np.uint8)
        slab[max(0, y0):min(H, y1), :] = 255
        return cv2.bitwise_or(mask, cv2.bitwise_and(source, slab))

    upper = share(share(upper, shoulder, "shoulder"), elbow, "elbow")
    forearm = share(forearm, elbow, "elbow")
    thigh = share(share(thigh, hip, "hip"), knee, "knee")
    shank = share(share(shank, knee, "knee"), ankle, "ankle")
    foot = share(foot, ankle, "ankle")
    trunk = share(share(trunk, shoulder, "shoulder"), hip, "hip")

    # Each bone keeps a long piece of its neighbour. A short disk opens a
    # hole once the limb swings; the shared stretch stays covered.
    # A short shared band, plus the round caps drawn on top in the app.
    # A long band swings a chunk of the neighbour off the joint.
    upper = across(upper, arm, elbow[1] - 10, elbow[1] + 42)
    forearm = across(forearm, arm, elbow[1] - 42, elbow[1] + 10)
    thigh = across(thigh, leg, hip[1] - 18, knee[1] + 70)
    shank = across(shank, leg, knee[1] - 70, ankle[1] + 28)
    foot = across(foot, leg, ankle[1] - 48, ankle[1] + 8)
    # The trunk keeps the top of the thigh. It does not keep the arm:
    # a copy of the arm on the torso hides the far upper arm and leaves
    # the far hand looking detached at the hip.
    trunk = across(trunk, leg, hip[1] - 12, hip[1] + 78)

    # A few pixels of overlap along the cut, still inside the body.
    upper = grow(upper, body, 4)
    forearm = grow(forearm, body, 4)
    thigh = grow(thigh, body, 4)
    shank = grow(shank, body, 4)
    foot = grow(foot, body, 4)
    trunk = grow(trunk, body, 3)

    masks = rehome_specks(absorb_orphans({
        "trunk": trunk,
        "upper-arm": upper,
        "forearm": forearm,
        "thigh": thigh,
        "shank": shank,
        "foot": foot,
    }, body))
    return masks


def composite(image, masks):
    """Stack segments. Later pieces sit on top. Identical overlap stays invisible."""
    order = ["trunk", "thigh", "shank", "foot", "upper-arm", "forearm"]
    canvas = np.zeros_like(image)
    for name in order:
        piece = cut(image, masks[name])
        alpha = piece[:, :, 3:4].astype(np.float32) / 255
        canvas[:, :, :3] = (piece[:, :, :3] * alpha + canvas[:, :, :3] * (1 - alpha)).astype(np.uint8)
        canvas[:, :, 3] = np.maximum(canvas[:, :, 3], piece[:, :, 3])
    return canvas


def rotate(image, centre, degrees):
    matrix = cv2.getRotationMatrix2D(centre, degrees, 1.0)
    return cv2.warpAffine(
        image, matrix, (W, H),
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(0, 0, 0, 0),
    )


def paste(canvas, piece):
    alpha = piece[:, :, 3:4].astype(np.float32) / 255
    canvas[:, :, :3] = (piece[:, :, :3] * alpha + canvas[:, :, :3] * (1 - alpha)).astype(np.uint8)
    canvas[:, :, 3] = np.maximum(canvas[:, :, 3], piece[:, :, 3])
    return canvas


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = {"viewBox": [W, H], "pivots": PIVOTS, "layers": {}}
    proof_dir = Path("/tmp/puppet")
    proof_dir.mkdir(exist_ok=True)

    for layer, filename in (("base", "side-base.png"), ("muscles", "side-muscles.png")):
        image = cv2.imread(str(PLATES / filename), cv2.IMREAD_UNCHANGED)
        if image is None or image.shape[2] != 4:
            raise SystemExit(f"{filename} needs an alpha channel")
        body = body_of(image[:, :, 3])
        masks = segments_for(body)
        pieces = {name: (cut(image, mask), mask) for name, mask in masks.items()}
        layer_info = {}
        for name, (piece, mask) in pieces.items():
            if name != "trunk":
                piece = feather_joints(piece, mask)
            x, y, w, h = bbox(mask)
            crop = piece[y:y + h, x:x + w]
            cv2.imwrite(str(OUT / f"side-{layer}-{name}.png"), crop)
            far_crop = darken(crop)
            cv2.imwrite(str(OUT / f"side-{layer}-{name}-far.png"), far_crop)
            box = {"x": x, "y": y, "w": w, "h": h, "file": f"side-{layer}-{name}.png"}
            far_box = {**box, "file": f"side-{layer}-{name}-far.png"}
            layer_info[name] = {"near": box, "far": far_box}
            print(f"{layer:8} {name:12} {int((mask > 0).sum()):6} px  {w}x{h}")
        caps = {}
        for joint, radius in CAP.items():
            cap_mask = np.zeros((H, W), np.uint8)
            disk(cap_mask, PIVOTS[joint], radius)
            cap_mask = cv2.bitwise_and(cap_mask, body)
            cap_image = cut(image, cap_mask)
            x, y, w, h = bbox(cap_mask)
            crop = cap_image[y:y + h, x:x + w]
            cv2.imwrite(str(OUT / f"side-{layer}-cap-{joint}.png"), crop)
            cv2.imwrite(str(OUT / f"side-{layer}-cap-{joint}-far.png"), darken(crop))
            box = {"x": x, "y": y, "w": w, "h": h, "file": f"side-{layer}-cap-{joint}.png"}
            caps[joint] = {"near": box, "far": {**box, "file": f"side-{layer}-cap-{joint}-far.png"}}
        layer_info["caps"] = caps
        manifest["layers"][layer] = layer_info
        if layer == "muscles":
            # Hit targets follow the bone itself, not the joint overlap.
            codes = {"trunk": 1, "upper-arm": 2, "forearm": 3, "thigh": 4, "shank": 5, "foot": 6}
            cores = rehome_specks(absorb_orphans(core_masks(body), body))
            occupancy = np.zeros((H, W), np.uint8)
            for name, mask in cores.items():
                occupancy[mask > 0] = codes[name]
            cv2.imwrite(str(OUT / "occupancy.png"), occupancy)

        rest = np.zeros_like(image)
        for name in ("trunk", "thigh", "shank", "foot", "upper-arm", "forearm"):
            paste(rest, pieces[name][0])
        missing = int(((image[:, :, 3] > 20) & (rest[:, :, 3] < 12)).sum())
        print(f"{layer} pixels missing from the rest pose: {missing}")
        cv2.imwrite(str(proof_dir / f"{layer}-rest.png"), rest)

        # A mid-stride pose: near thigh forward, knee soft, far thigh back.
        posed = np.zeros_like(image)
        parts = {name: piece for name, (piece, _mask) in pieces.items()}
        far_parts = {name: darken(parts[name]) for name in ("upper-arm", "forearm", "thigh", "shank", "foot")}
        hip, knee, ankle = PIVOTS["hip"], PIVOTS["knee"], PIVOTS["ankle"]
        shoulder, elbow = PIVOTS["shoulder"], PIVOTS["elbow"]

        def limb(parts_dict, hip_deg, knee_deg, shoulder_deg, elbow_deg):
            thigh = rotate(parts_dict["thigh"], hip, hip_deg)
            shank = rotate(rotate(parts_dict["shank"], knee, knee_deg), hip, hip_deg)
            foot = rotate(rotate(rotate(parts_dict["foot"], ankle, -6), knee, knee_deg), hip, hip_deg)
            upper = rotate(parts_dict["upper-arm"], shoulder, shoulder_deg)
            forearm = rotate(rotate(parts_dict["forearm"], elbow, elbow_deg), shoulder, shoulder_deg)
            return [thigh, shank, foot, upper, forearm]

        # Far leg is back (positive rotation swings the foot posterior on this facing).
        for piece in limb(far_parts, 16, 40, -18, 20):
            paste(posed, piece)
        paste(posed, parts["trunk"])
        for piece in limb(parts, -22, 12, 16, 18):
            paste(posed, piece)
        cv2.imwrite(str(proof_dir / f"{layer}-posed.png"), posed)

        gentle = np.zeros_like(image)
        # A real stride: near hip flexed 25°, far hip extended 16°, arms opposite.
        for piece in limb(far_parts, 16, 48, -20, 24):
            paste(gentle, piece)
        paste(gentle, parts["trunk"])
        for piece in limb(parts, -25, 10, 13, 22):
            paste(gentle, piece)
        cv2.imwrite(str(proof_dir / f"{layer}-gentle.png"), gentle)

        tint = image.copy()
        colors = {
            "trunk": (180, 170, 140),
            "upper-arm": (80, 120, 200),
            "forearm": (60, 170, 170),
            "thigh": (80, 80, 200),
            "shank": (160, 90, 180),
            "foot": (70, 150, 90),
        }
        for name, color in colors.items():
            overlay = tint.copy()
            overlay[masks[name] > 0, :3] = color
            tint = cv2.addWeighted(overlay, 0.45, tint, 0.55, 0)
        for name, (x, y) in PIVOTS.items():
            cv2.circle(tint, (x, y), 5, (20, 20, 180), -1)
            cv2.putText(tint, name, (x + 8, y), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (20, 20, 20), 1)
        cv2.imwrite(str(proof_dir / f"{layer}-mask.png"), tint)

    (OUT / "puppet.json").write_text(json.dumps(manifest, indent=2))
    print("wrote", OUT / "puppet.json")


if __name__ == "__main__":
    main()
