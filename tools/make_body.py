#!/usr/bin/env python3
"""Build the Body Map mannequin from the MakeHuman CC0 basemesh.

The young-adult female shape is an equal blend of the three CC0
macrodetail targets (Caucasian, Asian, African). Helper geometry is
dropped, including the genital helper. Nipple bumps are flattened and
the crotch is relaxed to a smooth surface. The result is skinned to the
same bone names the solver already uses.

    python3 tools/make_body.py
"""

from __future__ import annotations

import base64
import json
import math
import struct
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "assets" / "body" / "source"
OUT_GLB = ROOT / "assets" / "body" / "female-mannequin.glb"
OUT_GLTF = ROOT / "assets" / "body" / "female-mannequin.gltf"
OUT_JS = ROOT / "js" / "rig-generated.js"
TARGETS = (
    "caucasian-female-young.target",
    "asian-female-young.target",
    "african-female-young.target",
)


def vsub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def vadd(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def vdot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def vcross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def vlen(a):
    return math.sqrt(max(0.0, vdot(a, a)))


def vnorm(a):
    length = vlen(a) or 1
    return (a[0] / length, a[1] / length, a[2] / length)


def frame_axes(head, tail, secondary):
    y = vnorm(vsub(tail, head))
    s = vsub(secondary, tuple(y[i] * vdot(secondary, y) for i in range(3)))
    if vlen(s) < 1e-5:
        alt = (1.0, 0.0, 0.0)
        s = vsub(alt, tuple(y[i] * vdot(alt, y) for i in range(3)))
    z = vnorm(s)
    x = vnorm(vcross(y, z))
    z = vnorm(vcross(x, y))
    return x, y, z


def mat_to_quat(x, y, z):
    m = np.array([x, y, z], dtype=float).T
    t = m[0, 0] + m[1, 1] + m[2, 2]
    if t > 0:
        s = math.sqrt(t + 1.0) * 2
        w = 0.25 * s
        qx = (m[2, 1] - m[1, 2]) / s
        qy = (m[0, 2] - m[2, 0]) / s
        qz = (m[1, 0] - m[0, 1]) / s
    elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
        s = math.sqrt(1.0 + m[0, 0] - m[1, 1] - m[2, 2]) * 2
        w = (m[2, 1] - m[1, 2]) / s
        qx = 0.25 * s
        qy = (m[0, 1] + m[1, 0]) / s
        qz = (m[0, 2] + m[2, 0]) / s
    elif m[1, 1] > m[2, 2]:
        s = math.sqrt(1.0 + m[1, 1] - m[0, 0] - m[2, 2]) * 2
        w = (m[0, 2] - m[2, 0]) / s
        qx = (m[0, 1] + m[1, 0]) / s
        qy = 0.25 * s
        qz = (m[1, 2] + m[2, 1]) / s
    else:
        s = math.sqrt(1.0 + m[2, 2] - m[0, 0] - m[1, 1]) * 2
        w = (m[1, 0] - m[0, 1]) / s
        qx = (m[0, 2] + m[2, 0]) / s
        qy = (m[1, 2] + m[2, 1]) / s
        qz = 0.25 * s
    n = math.sqrt(qx * qx + qy * qy + qz * qz + w * w) or 1
    return (qx / n, qy / n, qz / n, w / n)


def quat_mul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    )


def quat_inv(q):
    return (-q[0], -q[1], -q[2], q[3])


def quat_rot(q, v):
    x, y, z, w = q
    c = vcross((x, y, z), v)
    c2 = vcross((x, y, z), c)
    return tuple(v[i] + 2 * w * c[i] + 2 * c2[i] for i in range(3))


def load_obj(path):
    verts = []
    groups = []
    name = None
    faces = []
    for line in Path(path).open():
        if line.startswith("v "):
            verts.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("g "):
            if name is not None:
                groups.append((name, faces))
            name = line.split(maxsplit=1)[1].strip()
            faces = []
        elif line.startswith("f "):
            faces.append([int(tok.split("/")[0]) - 1 for tok in line.split()[1:]])
    if name is not None:
        groups.append((name, faces))
    return np.asarray(verts, np.float64), groups


def load_target(path):
    deltas = {}
    for line in Path(path).open():
        if not line or line[0] in "#\n":
            continue
        parts = line.split()
        if len(parts) < 4:
            continue
        deltas[int(parts[0])] = np.array([float(parts[1]), float(parts[2]), float(parts[3])])
    return deltas


def shape_female(verts):
    """Equal blend of the three CC0 young-adult female targets."""
    acc = np.zeros_like(verts)
    for name in TARGETS:
        for index, delta in load_target(SRC / name).items():
            if index < len(verts):
                acc[index] += delta
    return verts + acc / len(TARGETS)


def group_centroid(verts, faces):
    ids = sorted({i for face in faces for i in face})
    return verts[ids].mean(axis=0)


def neighbors_from_faces(count, faces):
    bags = [set() for _ in range(count)]
    for face in faces:
        for a, b in zip(face, face[1:] + face[:1]):
            bags[a].add(b)
            bags[b].add(a)
    return [np.fromiter(bag, dtype=np.int32) if bag else np.zeros(0, np.int32) for bag in bags]


def relax(verts, nbrs, mask, iterations, blend):
    mask = np.asarray(mask)
    for _ in range(iterations):
        updated = verts.copy()
        for index in np.flatnonzero(mask):
            ring = nbrs[index]
            if len(ring) == 0:
                continue
            updated[index] = (1 - blend) * verts[index] + blend * verts[ring].mean(axis=0)
        verts = updated
    return verts


def modest_surface(verts, faces, joints):
    """Flatten nipple bumps and relax the crotch. The breast volume stays."""
    nbrs = neighbors_from_faces(len(verts), faces)
    pelvis = joints["pelvis"]
    # MakeHuman spine-1 is the top of the chest and spine-4 is the low back.
    # spine-1 is the top of the chest. spine-4 is the low back.
    chest_y = joints["spine-1"][1]
    nipple = np.zeros(len(verts), dtype=bool)
    for sign in (1.0, -1.0):
        window = (
            (np.sign(verts[:, 0]) == sign)
            & (np.abs(verts[:, 0]) > 0.45)
            & (np.abs(verts[:, 0]) < 1.45)
            & (verts[:, 1] > chest_y - 0.85)
            & (verts[:, 1] < chest_y + 0.55)
            & (verts[:, 2] > pelvis[2] + 0.35)
        )
        if not np.any(window):
            continue
        ids = np.flatnonzero(window)
        apex = ids[np.argmax(verts[ids, 2])]
        dist = np.linalg.norm(verts - verts[apex], axis=1)
        # Dissolve the nipple completely into a smooth, modest mannequin contour.
        cap = dist < 0.65
        nipple |= cap
    print(f"nipple cap vertices {int(nipple.sum())}")
    # Smooth the entire front chest into a clean, modest, shareable mannequin contour
    # (no nipple protrusion or harsh under-breast shadow crease).
    chest_modest = (
        (np.abs(verts[:, 0]) > 0.015)
        & (np.abs(verts[:, 0]) < 1.95)
        & (verts[:, 1] > chest_y - 1.25)
        & (verts[:, 1] < chest_y + 0.65)
        & (verts[:, 2] > pelvis[2] + 0.15)
    )
    print(f"modest chest vertices {int(chest_modest.sum())}")
    # Dissolve the nipple spiral into the surrounding breast, then relax the
    # whole anterior mound so no bump, dimple, or shading spot remains.
    verts = relax(verts, nbrs, nipple, 28, 0.82)
    verts = relax(verts, nbrs, chest_modest, 90, 0.7)

    hip_y = joints["l-upper-leg"][1]
    crotch = (
        (np.abs(verts[:, 0]) < 0.32)
        & (verts[:, 1] < hip_y + 0.25)
        & (verts[:, 1] > hip_y - 0.55)
        & (verts[:, 2] > pelvis[2] - 0.15)
    )
    grown = crotch.copy()
    for index in np.flatnonzero(crotch):
        for other in nbrs[index]:
            if abs(verts[other, 0]) < 0.38:
                grown[other] = True
    print(f"crotch vertices {int(grown.sum())}")
    verts = relax(verts, nbrs, grown, 20, 0.62)
    verts = faceless_head(verts, nbrs, joints)
    return verts


def faceless_head(verts, nbrs, joints):
    """Close the face as one smooth convex dome. No eyes, nose, or mouth."""
    neck_y = float(joints["neck"][1])
    above = verts[:, 1] > neck_y + 0.2
    sample = verts[above]
    if len(sample) < 30:
        return verts
    center = np.array([
        float(np.median(sample[:, 0])),
        float(np.median(sample[:, 1])),
        float(np.percentile(sample[:, 2], 42)),
    ])
    rx = max(0.6, float(np.percentile(np.abs(sample[:, 0] - center[0]), 88)))
    # Smooth the features away. Projecting onto a dome folded the surface
    # into a cavity, so this only averages the existing closed face.
    face = above & (verts[:, 2] > center[2] + 0.05) & (np.abs(verts[:, 0] - center[0]) < rx * 0.78)
    print(f"face smoothed {int(face.sum())}")
    return relax(verts, nbrs, face, 36, 0.72)


def pull_spikes(verts, tris):
    """Collapse long thin triangles on the chest. Those are the shards."""
    verts = np.array(verts, np.float64, copy=True)
    tris = np.asarray(tris)
    total = 0
    for _ in range(6):
        a = verts[tris[:, 0]]
        b = verts[tris[:, 1]]
        c = verts[tris[:, 2]]
        ab = np.linalg.norm(b - a, axis=1)
        bc = np.linalg.norm(c - b, axis=1)
        ca = np.linalg.norm(a - c, axis=1)
        longest = np.maximum(np.maximum(ab, bc), ca)
        area = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)
        cent = (a + b + c) / 3
        sliver = (
            (area < longest * longest * 0.02)
            & (longest > 0.025)
            & (np.abs(cent[:, 0]) > 0.03)
            & (np.abs(cent[:, 0]) < 0.2)
            & (cent[:, 1] > 1.05)
            & (cent[:, 1] < 1.42)
        )
        if not np.any(sliver):
            break
        # The vertex opposite the longest edge is the tip of the shard.
        for tri, lab, lbc, lca in zip(tris[sliver], ab[sliver], bc[sliver], ca[sliver]):
            if lab >= lbc and lab >= lca:
                tip, p0, p1 = int(tri[2]), verts[tri[0]], verts[tri[1]]
            elif lbc >= lca:
                tip, p0, p1 = int(tri[0]), verts[tri[1]], verts[tri[2]]
            else:
                tip, p0, p1 = int(tri[1]), verts[tri[2]], verts[tri[0]]
            verts[tip] = (p0 + p1) * 0.5
        total += int(sliver.sum())
    # Seat whatever still sticks out onto the calm breast around it.
    nbrs = neighbors_from_faces(len(verts), [list(tri) for tri in tris])
    chest = np.flatnonzero(
        (np.abs(verts[:, 0]) > 0.03)
        & (np.abs(verts[:, 0]) < 0.2)
        & (verts[:, 1] > 1.05)
        & (verts[:, 1] < 1.42)
    )
    deviation = np.zeros(len(verts))
    for index in chest:
        ring = nbrs[index]
        if len(ring) < 3:
            continue
        deviation[index] = np.linalg.norm(verts[index] - verts[ring].mean(axis=0))
    spikes = chest[deviation[chest] > 0.018]
    seated = 0
    for index in spikes:
        v = verts[index]
        near = chest[np.linalg.norm(verts[chest] - v, axis=1) < 0.03]
        calm = near[deviation[near] < 0.012]
        if len(calm) < 4:
            continue
        verts[index] = np.median(verts[calm], axis=0)
        seated += 1
    print(f"chest slivers collapsed {total}, shards seated {seated}")
    return verts


def seat_breast_tips(verts):
    """Pull breast vertices that stick well forward of the local surface."""
    verts = np.array(verts, np.float64, copy=True)
    chest = np.flatnonzero(
        (np.abs(verts[:, 0]) > 0.045)
        & (np.abs(verts[:, 0]) < 0.16)
        & (verts[:, 1] > 1.12)
        & (verts[:, 1] < 1.34)
        & (verts[:, 2] > 0.06)
    )
    seated = 0
    if len(chest) > 8:
        for index in chest:
            v = verts[index]
            near = chest[(np.abs(verts[chest, 0] - v[0]) < 0.025) & (np.abs(verts[chest, 1] - v[1]) < 0.02)]
            if len(near) < 8:
                continue
            med = float(np.median(verts[near, 2]))
            if v[2] > med + 0.022:
                verts[index, 2] = med + 0.008
                seated += 1
    print(f"breast tips seated {seated}")
    return verts


def melt_breast(verts):
    """Round the steep side of each breast so a thin fin does not read as a shard."""
    verts = np.array(verts, np.float64, copy=True)
    mask = (
        (np.abs(verts[:, 0]) > 0.05)
        & (np.abs(verts[:, 0]) < 0.18)
        & (verts[:, 1] > 1.06)
        & (verts[:, 1] < 1.38)
        & (verts[:, 2] > 0.0)
    )
    idx = np.flatnonzero(mask)
    if len(idx) == 0:
        return verts
    for _ in range(6):
        pts = verts[idx]
        updated = pts.copy()
        for n in range(len(idx)):
            v = pts[n]
            near = (np.abs(pts[:, 0] - v[0]) < 0.02) & (np.abs(pts[:, 1] - v[1]) < 0.022)
            if int(near.sum()) < 6:
                continue
            updated[n] = v * 0.4 + np.median(pts[near], axis=0) * 0.6
        verts[idx] = updated
    print(f"breast melted {len(idx)}")
    return verts


def rodrigues(axis, angle):
    x, y, z = axis
    skew = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]], dtype=np.float64)
    return np.eye(3) + math.sin(angle) * skew + (1 - math.cos(angle)) * (skew @ skew)


def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)



def smooth_mannequin_chest(verts, faces):
    """Broad Laplacian polish of the anterior breast so nipple spots disappear."""
    verts = np.array(verts, np.float64, copy=True)
    nbrs = neighbors_from_faces(len(verts), faces)
    chest = (
        (np.abs(verts[:, 0]) > 0.012)
        & (np.abs(verts[:, 0]) < 0.145)
        & (verts[:, 1] > 1.08)
        & (verts[:, 1] < 1.30)
        & (verts[:, 2] > 0.045)
    )
    # Include a slightly wider halo so the smoothed patch blends into the chest.
    halo = chest.copy()
    for index in np.flatnonzero(chest):
        for other in nbrs[index]:
            if verts[other, 2] > 0.02 and abs(verts[other, 0]) < 0.16 and 1.06 < verts[other, 1] < 1.32:
                halo[other] = True
    print(f"mannequin chest polished {int(halo.sum())}")
    verts = relax(verts, nbrs, halo, 36, 0.62)
    # Remove any remaining local bump relative to a wider neighborhood.
    for _ in range(8):
        updated = verts.copy()
        for index in np.flatnonzero(chest):
            ring = nbrs[index]
            if len(ring) < 3:
                continue
            avg = verts[ring].mean(axis=0)
            # Only pull forward spikes back; keep the breast volume.
            if verts[index, 2] > avg[2] + 0.0012:
                updated[index] = verts[index] * 0.25 + avg * 0.75
            else:
                updated[index] = verts[index] * 0.55 + avg * 0.45
        verts = updated
    return verts


def fill_armpit(verts, faces, joints):
    """Drop the armpit roof so the dark opening between arm and ribs closes."""
    verts = np.array(verts, np.float64, copy=True)
    nbrs = neighbors_from_faces(len(verts), faces)
    for side in ("r", "l"):
        shoulder = np.array(joints[f"{side}-shoulder"], np.float64)
        outward = -1.0 if side == "r" else 1.0
        lat = (verts[:, 0] - shoulder[0]) * outward
        pocket = (
            (verts[:, 1] < shoulder[1] - 0.01)
            & (verts[:, 1] > shoulder[1] - 0.13)
            & (lat > -0.045)
            & (lat < 0.055)
            & (np.abs(verts[:, 2] - shoulder[2]) < 0.07)
        )
        print(f"armpit fill {side} {int(pocket.sum())} shoulder y {shoulder[1]:.3f}")
        for index in np.flatnonzero(pocket):
            mid = 1.0 - min(1.0, abs(lat[index] - 0.005) / 0.055)
            verts[index, 1] -= 0.055 * max(0.25, mid)
            verts[index, 0] -= outward * 0.012 * max(0.0, mid)
        verts = relax(verts, nbrs, pocket, 8, 0.4)
    return verts


def repose_arms(verts, faces, joints, bones, weight_index, weight_value):
    """Hang each arm naturally at the sides using smooth angle-weighted rotation.

    Uses continuous Rodrigues rotation weighted per vertex (preventing hard
    cutoffs, shoulder horns, and volume collapse), then gently relaxes the
    MakeHuman 39-deg A-pose elbow bend down to a natural ~12-deg resting hang.
    """
    verts = np.array(verts, np.float64, copy=True)
    joints = {key: np.array(value, np.float64) for key, value in joints.items()}
    names = [bone["name"] for bone in bones]
    nbrs = neighbors_from_faces(len(verts), faces)

    for side in ("r", "l"):
        shoulder = joints[f"{side}-shoulder"]
        elbow = joints[f"{side}-elbow"]
        hand = joints[f"{side}-hand"]
        outward = -1.0 if side == "r" else 1.0

        # Step 1: Rotate whole arm smoothly down from A-pose to relaxed hang
        current = elbow - shoulder
        # A little closer to the ribs than the old 9 deg hang, so the armpit
        # gap narrows gently. Below about 6 deg the elbow relax step leaves
        # medial hand vertices behind and the hand tears forward, so stay at 8.
        desired = np.array([
            outward * math.sin(math.radians(8.0)),
            -math.cos(math.radians(8.0)),
            -0.015,
        ])
        desired = desired / np.linalg.norm(desired)
        start = current / (np.linalg.norm(current) or 1.0)
        cross = np.cross(start, desired)
        angle = math.acos(float(np.clip(np.dot(start, desired), -1.0, 1.0)))
        if angle > 1e-3 and np.linalg.norm(cross) > 1e-6:
            axis = cross / np.linalg.norm(cross)
            arm_bones = [names.index(name) for name in (f"humerus_{side}", f"forearm_{side}", f"hand_{side}")]
            influence = np.zeros(len(verts), dtype=np.float64)
            for slot in range(4):
                hit = np.isin(weight_index[:, slot], arm_bones)
                influence += np.where(hit, weight_value[:, slot], 0.0)

            # Smooth lateral ramp from medial shoulder margin outward (no hard step)
            lat_dist = (verts[:, 0] - shoulder[0]) * outward
            lat_ramp = smoothstep(-0.025, 0.065, lat_dist)
            # Keep chest/breast front completely calm
            front_chest = (
                (verts[:, 2] > shoulder[2] + 0.045)
                & (lat_dist < 0.03)
                & (verts[:, 1] < shoulder[1] + 0.02)
            )
            w = smoothstep(0.08, 0.92, influence) * lat_ramp
            w = np.where(front_chest, 0.0, w)

            # Angle-weighted Rodrigues rotation preserves deltoid volume cleanly
            active = np.flatnonzero(w > 1e-4)
            for idx in active:
                r = rodrigues(axis, float(w[idx]) * angle)
                verts[idx] = shoulder + r @ (verts[idx] - shoulder)

            rot_full = rodrigues(axis, angle)
            for key in (f"{side}-elbow", f"{side}-hand", f"{side}-hand-3"):
                if key in joints:
                    joints[key] = shoulder + rot_full @ (joints[key] - shoulder)

            # Smooth the shoulder/deltoid transition AND gently relax the underarm/axilla fold
            # so the armpit never caves inward or casts a harsh dark pinch.
            seam = (w > 0.02) & (w < 0.98)
            axilla = (
                (verts[:, 1] > shoulder[1] - 0.16)
                & (verts[:, 1] < shoulder[1] - 0.005)
                & (lat_dist > -0.07)
                & (lat_dist < 0.06)
            )
            verts = relax(verts, nbrs, seam | axilla, 14, 0.48)
            print(f"arm {side} shoulder reposed {math.degrees(angle):.1f} deg, {len(active)} verts, seam+axilla {int((seam | axilla).sum())}")

        # Step 2: Gently unbend the ~39-deg MakeHuman elbow down to a relaxed ~12-deg hang
        shoulder = joints[f"{side}-shoulder"]
        elbow = joints[f"{side}-elbow"]
        hand = joints[f"{side}-hand"]
        upper_dir = (elbow - shoulder)
        upper_dir = upper_dir / (np.linalg.norm(upper_dir) or 1.0)
        fore_dir = (hand - elbow)
        fore_dir = fore_dir / (np.linalg.norm(fore_dir) or 1.0)
        elbow_bend = math.acos(float(np.clip(np.dot(upper_dir, fore_dir), -1.0, 1.0)))
        target_bend = math.radians(11.0)
        unbend = elbow_bend - target_bend
        if unbend > math.radians(2.0):
            # Rotate forearm+hand back toward upper_dir around elbow hinge axis
            e_cross = np.cross(fore_dir, upper_dir)
            if np.linalg.norm(e_cross) > 1e-6:
                e_axis = e_cross / np.linalg.norm(e_cross)
                fore_bones = [names.index(name) for name in (f"forearm_{side}", f"hand_{side}")]
                f_inf = np.zeros(len(verts), dtype=np.float64)
                for slot in range(4):
                    hit = np.isin(weight_index[:, slot], fore_bones)
                    f_inf += np.where(hit, weight_value[:, slot], 0.0)
                # Only vertices on this arm's side and near/below elbow
                lat_ok = (verts[:, 0] - shoulder[0]) * outward > -0.02
                fw = smoothstep(0.10, 0.90, f_inf) * lat_ok.astype(np.float64)
                f_active = np.flatnonzero(fw > 1e-4)
                for idx in f_active:
                    r = rodrigues(e_axis, float(fw[idx]) * unbend)
                    verts[idx] = elbow + r @ (verts[idx] - elbow)
                r_full = rodrigues(e_axis, unbend)
                for key in (f"{side}-hand", f"{side}-hand-3"):
                    if key in joints:
                        joints[key] = elbow + r_full @ (joints[key] - elbow)
                e_seam = (fw > 0.05) & (fw < 0.95)
                verts = relax(verts, nbrs, e_seam, 4, 0.32)
                print(f"arm {side} elbow relaxed {math.degrees(unbend):.1f} deg -> {math.degrees(target_bend):.1f} deg")

    return verts, joints


def ease_upper_arm_in(verts, joints, bones, weight_index, weight_value):
    """Bring only the upper arm a few millimetres toward the ribs.

    Pass 3 slid the whole arm, hand included, 1.6 cm inward, which laid the
    hands over the front of the thighs. Here the shift is full on the humerus
    and fades out along the forearm, so the wrist and hand stay where the
    relaxed hang put them, cleanly outside the hips. The shift moves the whole
    upper-arm cross-section together, so the arm keeps its volume.
    """
    verts = np.array(verts, np.float64, copy=True)
    joints = {key: np.array(value, np.float64) for key, value in joints.items()}
    names = [bone["name"] for bone in bones]
    shift = 0.005
    for side in ("r", "l"):
        outward = -1.0 if side == "r" else 1.0

        def infl(parts):
            ids = [names.index(f"{part}_{side}") for part in parts]
            total = np.zeros(len(verts), dtype=np.float64)
            for slot in range(4):
                hit = np.isin(weight_index[:, slot], ids)
                total += np.where(hit, weight_value[:, slot], 0.0)
            return total

        upper = infl(["humerus"])
        fore = infl(["forearm", "hand"])
        arm = upper + fore
        # 1 on the upper arm, fading to 0 toward the wrist.
        share = np.where(arm > 1e-6, upper / np.maximum(arm, 1e-6), 0.0)
        w = smoothstep(0.18, 0.72, arm) * smoothstep(0.15, 0.85, share)
        verts[:, 0] -= outward * shift * w
        elbow_key = f"{side}-elbow"
        if elbow_key in joints:
            joints[elbow_key] = np.array(joints[elbow_key], np.float64)
            joints[elbow_key][0] -= outward * shift * 0.5
        print(f"arm {side} upper arm eased inward {shift:.3f} m, {int((w > 0.2).sum())} verts")
    return verts, joints


def to_metres(verts, joints):
    """Feet on the floor, height 1.68 m, facing +Z, anatomical right at -X."""
    body_min = verts.min(axis=0)
    body_max = verts.max(axis=0)
    height = float(body_max[1] - body_min[1])
    scale = 1.68 / height
    origin = np.array([0.0, body_min[1], 0.0])

    def place(point):
        return (np.asarray(point, np.float64) - origin) * scale

    placed = place(verts)
    placed_joints = {name: place(point) for name, point in joints.items()}
    # MakeHuman's right side is already negative X, matching this app.
    return placed, placed_joints


def triangulate(faces):
    tris = []
    for face in faces:
        if len(face) == 3:
            tris.append(face)
        elif len(face) == 4:
            tris.append([face[0], face[1], face[2]])
            tris.append([face[0], face[2], face[3]])
    return np.asarray(tris, np.int32)


def smooth_chest_normals(verts, normals, tris):
    """The nipple is a dense spiral. Flattening it leaves degenerate triangles
    whose face normals point sideways, which shades as two dark spots.
    Rebuild chest normals from the surrounding breast and smooth that field.
    """
    normals = np.array(normals, np.float64, copy=True)
    nbrs = neighbors_from_faces(len(verts), [list(tri) for tri in tris])
    chest = (
        (np.abs(verts[:, 0]) > 0.02)
        & (np.abs(verts[:, 0]) < 0.13)
        & (verts[:, 1] > 1.12)
        & (verts[:, 1] < 1.28)
        & (verts[:, 2] > 0.07)
    )
    sideways = chest & (normals[:, 2] < 0.72)
    print(f"chest sideways normals replaced {int(sideways.sum())}")
    for index in np.flatnonzero(sideways):
        ring = [other for other in nbrs[index] if normals[other, 2] >= 0.72]
        if ring:
            normals[index] = normals[ring].mean(axis=0)
        else:
            normals[index] = (0.0, 0.0, 1.0)
    for _ in range(18):
        updated = normals.copy()
        for index in np.flatnonzero(chest):
            ring = nbrs[index]
            if len(ring) == 0:
                continue
            updated[index] = normals[index] * 0.25 + normals[ring].mean(axis=0) * 0.75
        normals = updated
    lengths = np.linalg.norm(normals, axis=1, keepdims=True)
    lengths[lengths < 1e-8] = 1
    return (normals / lengths).astype(np.float32)


def vertex_normals(verts, tris):
    normals = np.zeros_like(verts)
    for tri in tris:
        a, b, c = verts[tri[0]], verts[tri[1]], verts[tri[2]]
        n = np.cross(b - a, c - a)
        normals[tri] += n
    lengths = np.linalg.norm(normals, axis=1, keepdims=True)
    lengths[lengths < 1e-8] = 1
    return (normals / lengths).astype(np.float32)


def compact_body(verts, body_faces):
    used = sorted({i for face in body_faces for i in face})
    remap = {old: new for new, old in enumerate(used)}
    compact = verts[used]
    faces = [[remap[i] for i in face] for face in body_faces]
    return compact, faces


def build_joints(groups, verts):
    centroids = {}
    for name, faces in groups:
        if name.startswith("joint-") and faces:
            centroids[name[6:]] = group_centroid(verts, faces)
    need = [
        "pelvis", "spine-1", "spine-2", "spine-3", "spine-4", "neck", "head",
        "l-upper-leg", "r-upper-leg", "l-knee", "r-knee", "l-ankle", "r-ankle",
        "l-foot-1", "r-foot-1", "l-foot-2", "r-foot-2",
        "l-clavicle", "r-clavicle", "l-shoulder", "r-shoulder",
        "l-elbow", "r-elbow", "l-hand", "r-hand", "l-hand-3", "r-hand-3",
    ]
    missing = [name for name in need if name not in centroids]
    if missing:
        raise SystemExit(f"missing joints: {missing}")
    return centroids


def fingertip(joints, side, verts):
    """The end of the fingers, past the wrist, whichever way the arm is hanging."""
    wrist = np.asarray(joints[f"{side}-hand"], np.float64)
    elbow = np.asarray(joints[f"{side}-elbow"], np.float64)
    direction = wrist - elbow
    direction = direction / (np.linalg.norm(direction) or 1)
    rel = verts - wrist
    along = rel @ direction
    off = np.linalg.norm(rel - along[:, None] * direction, axis=1)
    near = (along > 0.015) & (along < 0.22) & (off < 0.055)
    if not np.any(near):
        return joints.get(f"{side}-hand-3", wrist)
    chosen = np.flatnonzero(near)
    return verts[chosen[int(np.argmax(along[chosen]))]]


def crown(verts):
    top = verts[np.argmax(verts[:, 1])]
    return top + np.array([0.0, 0.01, 0.0])


def make_bones(joints, verts):
    """Same hierarchy the solver expects, parked on the MakeHuman joints."""
    j = joints

    def P(point):
        return tuple(float(v) for v in point)

    spec = [
        ("pelvis", None, P(j["pelvis"]), P(j["spine-4"]), (0, 0, 1)),
        ("lumbar", "pelvis", P(j["spine-4"]), P(j["spine-2"]), (0, 0, 1)),
        ("thoracic", "lumbar", P(j["spine-2"]), P(j["neck"]), (0, 0, 1)),
        ("cervical", "thoracic", P(j["neck"]), P(j["head"]), (0, 0, 1)),
        ("skull", "cervical", P(j["head"]), P(crown(verts)), (0, 0, 1)),
    ]
    for side, tag in (("l", "l"), ("r", "r")):
        spec.extend([
            (f"clavicle_{tag}", "thoracic", P(j[f"{side}-clavicle"]), P(j[f"{side}-shoulder"]), (0, 0, 1)),
            (f"humerus_{tag}", f"clavicle_{tag}", P(j[f"{side}-shoulder"]), P(j[f"{side}-elbow"]), (0, 0, 1)),
            (f"forearm_{tag}", f"humerus_{tag}", P(j[f"{side}-elbow"]), P(j[f"{side}-hand"]), (0, 0, 1)),
            (f"hand_{tag}", f"forearm_{tag}", P(j[f"{side}-hand"]), P(fingertip(j, side, verts)), (0, 1, 0)),
            (f"femur_{tag}", "pelvis", P(j[f"{side}-upper-leg"]), P(j[f"{side}-knee"]), (0, 0, 1)),
            (f"tibia_{tag}", f"femur_{tag}", P(j[f"{side}-knee"]), P(j[f"{side}-ankle"]), (0, 0, 1)),
            (f"foot_{tag}", f"tibia_{tag}", P(j[f"{side}-ankle"]), P(j[f"{side}-foot-1"]), (0, 1, 0)),
            (f"toes_{tag}", f"foot_{tag}", P(j[f"{side}-foot-1"]), P(j[f"{side}-foot-2"]), (0, 1, 0)),
        ])
    by_name = {}
    ordered = []
    for name, parent, head, tail, secondary in spec:
        x, y, z = frame_axes(head, tail, secondary)
        bone = {
            "name": name,
            "parent": parent,
            "head": head,
            "tail": tail,
            "length": vlen(vsub(tail, head)),
            "axes": (x, y, z),
            "worldQuat": mat_to_quat(x, y, z),
        }
        by_name[name] = bone
        ordered.append(bone)
    for bone in ordered:
        parent = by_name.get(bone["parent"]) if bone["parent"] else None
        if parent is None:
            bone["translation"] = bone["head"]
            bone["restQuat"] = bone["worldQuat"]
        else:
            inv = quat_inv(parent["worldQuat"])
            bone["translation"] = quat_rot(inv, vsub(bone["head"], parent["head"]))
            bone["restQuat"] = quat_mul(inv, bone["worldQuat"])
    return ordered


BONE_RADIUS = {
    "pelvis": 0.12,
    "lumbar": 0.09,
    "thoracic": 0.11,
    "cervical": 0.045,
    "skull": 0.09,
    "clavicle": 0.035,
    "humerus": 0.04,
    "forearm": 0.032,
        "hand": 0.055,
    "femur": 0.07,
    "tibia": 0.045,
    "foot": 0.035,
    "toes": 0.02,
}


def bone_radius(name):
    base = name[:-2] if name.endswith("_r") or name.endswith("_l") else name
    return BONE_RADIUS[base]


def skin_weights(vertices, bones):
    heads = np.array([bone["head"] for bone in bones], np.float32)
    tails = np.array([bone["tail"] for bone in bones], np.float32)
    radii = np.array([bone_radius(bone["name"]) for bone in bones], np.float32)
    count = len(vertices)
    best_i = np.zeros((count, 4), np.uint16)
    best_w = np.zeros((count, 4), np.float32)
    for start in range(0, count, 2500):
        pts = vertices[start:start + 2500].astype(np.float32)
        ba = tails - heads
        denom = np.einsum("ij,ij->i", ba, ba)
        denom[denom < 1e-8] = 1
        pa = pts[:, None, :] - heads[None, :, :]
        h = np.clip(np.einsum("vij,ij->vi", pa, ba) / denom, 0, 1)
        closest = heads[None, :, :] + ba[None, :, :] * h[:, :, None]
        dist = np.linalg.norm(pts[:, None, :] - closest, axis=2)
        # Prevent cross-part bleed in BOTH dist and weights (so fallback never reassigns to wrong part).
        bnames = [b["name"] for b in bones]
        for side, sign in (("r", -1.0), ("l", 1.0)):
            sh_idx = bnames.index(f"humerus_{side}")
            cl_idx = bnames.index(f"clavicle_{side}")
            sh_x = heads[sh_idx, 0]
            sh_y = heads[sh_idx, 1]
            arm_cols = [bnames.index(f"{p}_{side}") for p in ("humerus", "forearm", "hand")]
            # Strictly medial to shoulder joint so upper arm deltoid is never clipped
            medial = (pts[:, 0] * sign) < (sh_x * sign - 0.022)
            low_torso = (pts[:, 1] < sh_y - 0.09) & ((pts[:, 0] * sign) < (sh_x * sign - 0.005))
            front_breast = (pts[:, 2] > 0.055) & (pts[:, 1] < sh_y - 0.015) & ((pts[:, 0] * sign) < (sh_x * sign - 0.005))
            for col in arm_cols:
                dist[medial | low_torso | front_breast, col] = 10.0
            dist[front_breast, cl_idx] = 10.0
        sigma = np.maximum(radii * 0.55, 0.018)
        weights = np.exp(-((dist / sigma) ** 2)).astype(np.float32)
        index = np.argpartition(-weights, 4, axis=1)[:, :4]
        picked = np.take_along_axis(weights, index, axis=1)
        order = np.argsort(-picked, axis=1)
        index = np.take_along_axis(index, order, axis=1)
        picked = np.take_along_axis(picked, order, axis=1)
        total = picked.sum(axis=1, keepdims=True)
        # A finger or ear past every bone segment underflows the gaussian.
        # Pin it to the nearest bone instead of leaving it with no weight.
        weak = (total[:, 0] < 1e-4)
        if np.any(weak):
            nearest = np.argmin(dist, axis=1)
            picked[weak] = 0
            picked[weak, 0] = 1
            index[weak, 0] = nearest[weak]
            total[weak, 0] = 1
        best_i[start:start + len(pts)] = index.astype(np.uint16)
        best_w[start:start + len(pts)] = picked / total
    return best_i, best_w


def pad(data, n=4):
    return data + b"\x00" * ((n - len(data) % n) % n)


def glb_bytes(vertices, normals, tris, bones, joints, weights):
    indices = tris.astype(np.uint32).reshape(-1)
    if len(vertices) > 65535:
        index_type = np.uint32
        index_component = 5125
    else:
        index_type = np.uint16
        index_component = 5123
        indices = indices.astype(np.uint16)
    ibms = []
    for bone in bones:
        rot = np.array(bone["axes"], dtype=np.float64).T
        world = np.eye(4)
        world[:3, :3] = rot
        world[:3, 3] = bone["head"]
        ibms.append(np.linalg.inv(world).astype(np.float32).T.reshape(-1))
    ibm = np.concatenate(ibms).astype(np.float32)
    blobs = [
        np.ascontiguousarray(indices).tobytes(),
        np.ascontiguousarray(vertices.astype(np.float32)).tobytes(),
        np.ascontiguousarray(normals.astype(np.float32)).tobytes(),
        np.ascontiguousarray(joints.astype(np.uint16)).tobytes(),
        np.ascontiguousarray(weights.astype(np.float32)).tobytes(),
        ibm.tobytes(),
    ]
    views = []
    offset = 0
    chunks = []
    for blob in blobs:
        offset += (4 - offset % 4) % 4
        views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(blob)})
        chunks.append(b"\x00" * ((4 - offset % 4) % 4) + blob)
        offset += len(blob)
    bin_blob = b"".join(chunks)

    def accessor(view, count, ctype, atype, mins=None, maxs=None):
        acc = {"bufferView": view, "componentType": ctype, "count": count, "type": atype}
        if mins is not None:
            acc["min"] = mins
            acc["max"] = maxs
        return acc

    vmin = vertices.min(axis=0).tolist()
    vmax = vertices.max(axis=0).tolist()
    accessors = [
        accessor(0, len(indices), index_component, "SCALAR"),
        accessor(1, len(vertices), 5126, "VEC3", vmin, vmax),
        accessor(2, len(vertices), 5126, "VEC3"),
        accessor(3, len(vertices), 5123, "VEC4"),
        accessor(4, len(vertices), 5126, "VEC4"),
        accessor(5, len(bones), 5126, "MAT4"),
    ]
    nodes = []
    name_to_node = {bone["name"]: index for index, bone in enumerate(bones)}
    children = {bone["name"]: [] for bone in bones}
    for bone in bones:
        if bone["parent"]:
            children[bone["parent"]].append(name_to_node[bone["name"]])
    for bone in bones:
        node = {
            "name": bone["name"],
            "translation": [round(float(v), 6) for v in bone["translation"]],
            "rotation": [round(float(v), 6) for v in bone["restQuat"]],
        }
        kids = children[bone["name"]]
        if kids:
            node["children"] = kids
        nodes.append(node)
    nodes.append({"name": "Body", "mesh": 0, "skin": 0})
    gltf = {
        "asset": {
            "version": "2.0",
            "generator": "Body Map make_body.py",
            "copyright": "CC0 MakeHuman hm08 basemesh and young-female targets, shaped for Body Map.",
        },
        "scene": 0,
        "scenes": [{"nodes": [name_to_node["pelvis"], len(nodes) - 1]}],
        "nodes": nodes,
        "skins": [{
            "name": "Body",
            "joints": [name_to_node[bone["name"]] for bone in bones],
            "inverseBindMatrices": 5,
            "skeleton": name_to_node["pelvis"],
        }],
        "meshes": [{
            "name": "Mannequin",
            "primitives": [{
                "attributes": {"POSITION": 1, "NORMAL": 2, "JOINTS_0": 3, "WEIGHTS_0": 4},
                "indices": 0,
                "material": 0,
            }],
        }],
        "materials": [{
            "name": "Cream",
            "doubleSided": False,
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.96, 0.90, 0.86, 1],
                "metallicFactor": 0,
                "roughnessFactor": 0.62,
            },
        }],
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": views,
        "accessors": accessors,
    }
    js = pad(json.dumps(gltf, separators=(",", ":")).encode())
    bin_blob = pad(bin_blob)
    total = 12 + 8 + len(js) + 8 + len(bin_blob)
    out = b"glTF" + struct.pack("<II", 2, total)
    out += struct.pack("<I", len(js)) + b"JSON" + js
    out += struct.pack("<I", len(bin_blob)) + b"BIN\x00" + bin_blob
    gltf_embedded = dict(gltf)
    gltf_embedded["buffers"] = [{
        "byteLength": len(bin_blob),
        "uri": "data:application/octet-stream;base64," + base64.b64encode(bin_blob).decode("ascii"),
    }]
    return out, json.dumps(gltf_embedded, separators=(",", ":"))


def sole_local(bone, verts):
    """Lowest heel vertex, in the foot bone's bind frame."""
    side = "r" if bone["name"].endswith("_r") else "l"
    head = np.array(bone["head"])
    near = np.linalg.norm(verts - head, axis=1) < 0.09
    candidates = verts[near]
    heel = candidates[np.argmin(candidates[:, 1])]
    x, y, z = bone["axes"]
    offset = heel - head
    return [float(np.dot(offset, x)), float(np.dot(offset, y)), float(np.dot(offset, z))]


def write_js(bones, verts):
    payload = []
    for bone in bones:
        entry = {
            "name": bone["name"],
            "parent": bone["parent"],
            "translation": [round(float(v), 6) for v in bone["translation"]],
            "restQuat": [round(float(v), 6) for v in bone["restQuat"]],
            "length": round(float(bone["length"]), 6),
            "bindX": [round(float(v), 6) for v in bone["axes"][0]],
            "bindY": [round(float(v), 6) for v in bone["axes"][1]],
            "bindZ": [round(float(v), 6) for v in bone["axes"][2]],
        }
        if bone["name"].startswith("foot_"):
            entry["sole"] = [round(v, 6) for v in sole_local(bone, verts)]
        payload.append(entry)
    dofs = [
        {"key": "pelvisTilt", "bone": "pelvis", "probe": "lumbar", "expect": [0, 0, 1]},
        {"key": "pelvisObliquity", "bone": "pelvis", "probe": "femur_r", "expect": [0, 1, 0]},
        {"key": "pelvisRotation", "bone": "pelvis", "probe": "femur_r", "expect": [0, 0, 1]},
        {"key": "lumbarFlex", "bone": "lumbar", "probe": "thoracic", "expect": [0, 0, 1]},
        {"key": "lumbarLat", "bone": "lumbar", "probe": "clavicle_r", "expect": [0, -1, 0]},
        {"key": "lumbarRot", "bone": "lumbar", "probe": "clavicle_r", "expect": [0, 0, 1]},
        {"key": "cervicalFlex", "bone": "cervical", "probe": "skull", "expect": [0, 0, 1]},
        {"key": "cervicalLat", "bone": "cervical", "probe": "skull", "expect": [-1, 0, 0]},
        {"key": "cervicalRot", "bone": "cervical", "offset": [0.06, 0.04, 0.04], "expect": [1, 0, 0]},
        {"key": "headNod", "bone": "skull", "offset": [0, 0.08, 0.04], "expect": [0, -0.35, 0.93]},
    ]
    for side, outward in (("R", -1), ("L", 1)):
        tag = side.lower()
        dofs.extend([
            {"key": f"hipFlex.{side}", "bone": f"femur_{tag}", "probe": f"tibia_{tag}", "expect": [0, 0, 1]},
            {"key": f"hipAbd.{side}", "bone": f"femur_{tag}", "probe": f"tibia_{tag}", "expect": [outward, 0, 0]},
            {"key": f"hipRot.{side}", "bone": f"femur_{tag}", "offset": [0, 0.15, 0.08], "expect": [outward, 0, 0]},
            {"key": f"knee.{side}", "bone": f"tibia_{tag}", "probe": f"foot_{tag}", "expect": [0, 0, -1]},
            {"key": f"ankle.{side}", "bone": f"foot_{tag}", "probe": f"toes_{tag}", "expect": [0, 1, 0]},
            {"key": f"toe.{side}", "bone": f"toes_{tag}", "offset": [0, 0.04, 0], "expect": [0, 1, 0]},
            {"key": f"shoulderElev.{side}", "bone": f"clavicle_{tag}", "probe": f"humerus_{tag}", "expect": [0, 1, 0]},
            {"key": f"shoulderRetract.{side}", "bone": f"clavicle_{tag}", "probe": f"humerus_{tag}", "expect": [-outward, 0, -1]},
            {"key": f"shoulderFlex.{side}", "bone": f"humerus_{tag}", "probe": f"forearm_{tag}", "expect": [0, 0, 1]},
            {"key": f"shoulderAbd.{side}", "bone": f"humerus_{tag}", "probe": f"forearm_{tag}", "expect": [outward, 0, 0]},
            {"key": f"shoulderRot.{side}", "bone": f"humerus_{tag}", "offset": [0, 0.12, 0.08], "expect": [outward, 0, 0]},
            {"key": f"elbow.{side}", "bone": f"forearm_{tag}", "probe": f"hand_{tag}", "expect": [0, 0.35, 0.94]},
            {"key": f"forearmSup.{side}", "bone": f"forearm_{tag}", "offset": [0, 0.12, 0.08], "expect": [outward, 0, 0]},
            {"key": f"wrist.{side}", "bone": f"hand_{tag}", "offset": [0, 0.06, 0], "expect": [-outward * 0.4, 0.3, 0.85]},
        ])
    text = """/* Generated by tools/make_body.py. Do not edit by hand.
 * MakeHuman hm08 young-adult female, skinned to the Body Map rig.
 * Y up, facing +Z, anatomical right is -X.
 * restQuat is xyzw. translation is the joint in the parent frame.
 */
export const RIG = 
"""
    floor = 0.004
    text += json.dumps({"height": 1.68, "floor": floor, "bones": payload, "dofs": dofs}, indent=2)
    text += ";\n"
    OUT_JS.write_text(text)


def main():
    raw, groups = load_obj(SRC / "base.obj")
    shaped = shape_female(raw)
    raw_joints = build_joints(groups, shaped)
    body_faces = dict(groups)["body"]
    body_ids = sorted({i for face in body_faces for i in face})
    # Modest edits happen in the original units, then we scale.
    shaped = modest_surface(shaped, body_faces, raw_joints)
    compact, faces = compact_body(shaped, body_faces)
    body_min_y = shaped[body_ids, 1].min()
    height = shaped[body_ids, 1].max() - body_min_y
    scale = 1.68 / height
    def place_many(points):
        p = np.asarray(points, np.float64).copy()
        p[:, 1] -= body_min_y
        return p * scale

    def place_one(point):
        p = np.asarray(point, np.float64).copy()
        p[1] -= body_min_y
        return p * scale

    verts = place_many(shaped[body_ids])
    joints = {name: place_one(point) for name, point in raw_joints.items()}
    preview = make_bones(joints, verts)
    arm_i, arm_w = skin_weights(verts.astype(np.float32), preview)
    verts, joints = repose_arms(verts, faces, joints, preview, arm_i, arm_w)
    verts, joints = ease_upper_arm_in(verts, joints, preview, arm_i, arm_w)
    verts = smooth_mannequin_chest(verts, faces)
    tris = triangulate(faces)
    normals = vertex_normals(verts, tris)
    outward = np.mean(np.einsum("ij,ij->i", normals, verts - verts.mean(0)))
    if outward < 0:
        tris = tris[:, ::-1]
        normals = vertex_normals(verts, tris)
    normals = smooth_chest_normals(verts, normals, tris)
    bones = make_bones(joints, verts)
    for bone in bones:
        parent_q = (1, 0, 0, 0)  # placeholder, checked below
    world_q = {}
    world_p = {}
    for bone in bones:
        if bone["parent"] is None:
            world_q[bone["name"]] = bone["restQuat"]
            world_p[bone["name"]] = bone["translation"]
        else:
            parent_q = world_q[bone["parent"]]
            world_q[bone["name"]] = quat_mul(parent_q, bone["restQuat"])
            world_p[bone["name"]] = vadd(world_p[bone["parent"]], quat_rot(parent_q, bone["translation"]))
        err = vlen(vsub(world_p[bone["name"]], bone["head"]))
        if err > 1e-3:
            raise SystemExit(f"{bone['name']} bind error {err}")
    print(f"mesh {len(verts)} verts, {len(tris)} tris, height {verts[:,1].max()-verts[:,1].min():.3f}")
    # Reuse the clean A-pose skin weights (arm_i, arm_w) computed while arms were
    # far from the torso and thighs, so hands/humerus never steal thigh or breast skin.
    weights_i, weights_w = arm_i, arm_w
    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    glb_data, gltf_data = glb_bytes(verts, normals, tris, bones, weights_i, weights_w)
    OUT_GLB.write_bytes(glb_data)
    OUT_GLTF.write_text(gltf_data, encoding="utf-8")
    write_js(bones, verts)
    print(f"wrote {OUT_GLB} ({OUT_GLB.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
