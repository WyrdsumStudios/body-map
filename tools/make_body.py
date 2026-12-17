#!/usr/bin/env python3
"""Build the Body Map mannequin.

Original smooth adult-female mannequin, proportioned from published
anthropometry (about 1.68 m). No face, nipple, navel, or genital detail.
The mesh, rig, and generated module are dedicated CC0. Run from the repo
root:

    python3 tools/make_body.py
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import numpy as np
import trimesh
from skimage.measure import marching_cubes

ROOT = Path(__file__).resolve().parents[1]
OUT_GLB = ROOT / "assets" / "body" / "female-mannequin.glb"
OUT_JS = ROOT / "js" / "rig-generated.js"

# Anatomical right is -X. The figure faces +Z. Y is up.

JOINTS = {
    "pelvis": (0.0, 0.905, 0.0),
    "lumbar": (0.0, 1.035, -0.006),
    "thoracic": (0.0, 1.22, -0.012),
    "cervical": (0.0, 1.445, 0.004),
    "skull": (0.0, 1.52, 0.012),
    "head": (0.0, 1.665, 0.012),
    "hip_r": (-0.092, 0.875, 0.004),
    "knee_r": (-0.096, 0.478, 0.012),
    "ankle_r": (-0.098, 0.082, -0.008),
    "ball_r": (-0.10, 0.034, 0.095),
    "toe_r": (-0.102, 0.022, 0.162),
    "clavicle_r": (-0.03, 1.385, 0.012),
    "shoulder_r": (-0.188, 1.365, 0.006),
    "elbow_r": (-0.292, 1.105, 0.03),
    "wrist_r": (-0.36, 0.875, 0.045),
    "hand_r": (-0.40, 0.745, 0.055),
}


def mirror(name, point):
    if name.endswith("_r"):
        return name[:-2] + "_l", (-point[0], point[1], point[2])
    return None


for name, point in list(JOINTS.items()):
    flipped = mirror(name, point)
    if flipped:
        JOINTS[flipped[0]] = flipped[1]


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
    return math.sqrt(vdot(a, a))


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
    u = (x, y, z)
    c = vcross(u, v)
    return tuple(
        v[i] + 2 * w * c[i] + 2 * vcross(u, c)[i]
        for i in range(3)
    )


# name, parent, head joint, tail joint, secondary axis hint
BONE_SPEC = [
    ("pelvis", None, "pelvis", "lumbar", (0, 0, 1)),
    ("lumbar", "pelvis", "lumbar", "thoracic", (0, 0, 1)),
    ("thoracic", "lumbar", "thoracic", "cervical", (0, 0, 1)),
    ("cervical", "thoracic", "cervical", "skull", (0, 0, 1)),
    ("skull", "cervical", "skull", "head", (0, 0, 1)),
    ("clavicle_r", "thoracic", "clavicle_r", "shoulder_r", (0, 0, 1)),
    ("humerus_r", "clavicle_r", "shoulder_r", "elbow_r", (0, 0, 1)),
    ("forearm_r", "humerus_r", "elbow_r", "wrist_r", (0, 0, 1)),
    ("hand_r", "forearm_r", "wrist_r", "hand_r", (0, 0, 1)),
    ("femur_r", "pelvis", "hip_r", "knee_r", (0, 0, 1)),
    ("tibia_r", "femur_r", "knee_r", "ankle_r", (0, 0, 1)),
    ("foot_r", "tibia_r", "ankle_r", "ball_r", (0, 1, 0)),
    ("toes_r", "foot_r", "ball_r", "toe_r", (0, 1, 0)),
]


def with_left(spec):
    bones = list(spec)
    for name, parent, head, tail, secondary in spec:
        if not name.endswith("_r"):
            continue
        bones.append(
            (
                name[:-2] + "_l",
                parent if parent and not parent.endswith("_r") else (parent[:-2] + "_l" if parent else None),
                head[:-2] + "_l" if head.endswith("_r") else head,
                tail[:-2] + "_l" if tail.endswith("_r") else tail,
                secondary,
            )
        )
    return bones


BONES = with_left(BONE_SPEC)


def build_bones():
    by_name = {}
    ordered = []
    for name, parent, head_name, tail_name, secondary in BONES:
        head = JOINTS[head_name]
        tail = JOINTS[tail_name]
        x, y, z = frame_axes(head, tail, secondary)
        quat = mat_to_quat(x, y, z)
        bone = {
            "name": name,
            "parent": parent,
            "head": head,
            "tail": tail,
            "length": vlen(vsub(tail, head)),
            "axes": (x, y, z),
            "worldQuat": quat,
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
    "pelvis": 0.11,
    "lumbar": 0.09,
    "thoracic": 0.105,
    "cervical": 0.046,
    "skull": 0.085,
    "clavicle": 0.04,
    "humerus": 0.042,
    "forearm": 0.034,
    "hand": 0.028,
    "femur": 0.068,
    "tibia": 0.046,
    "foot": 0.034,
    "toes": 0.022,
}


def bone_radius(name):
    base = name
    if base.endswith("_r") or base.endswith("_l"):
        base = base[:-2]
    return BONE_RADIUS[base]


def sd_capsule(points, a, b, ra, rb):
    a = np.asarray(a, dtype=np.float32)
    b = np.asarray(b, dtype=np.float32)
    ba = b - a
    denom = float(np.dot(ba, ba)) or 1.0
    pa = points - a
    h = np.clip((pa @ ba) / denom, 0.0, 1.0)
    radius = ra + (rb - ra) * h
    closest = a + ba * h[:, None]
    return np.linalg.norm(points - closest, axis=1) - radius


def sd_ellipsoid(points, center, radii):
    center = np.asarray(center, dtype=np.float32)
    radii = np.asarray(radii, dtype=np.float32)
    q = (points - center) / radii
    k = float(np.min(radii))
    return (np.linalg.norm(q, axis=1) - 1.0) * k


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b * (1 - h) + a * h - k * h * (1.0 - h)


def field_parts():
    """Smooth volumes. One chest ellipsoid, no nipple or groin detail."""
    j = JOINTS
    parts = []

    def cap(a, b, ra, rb, k=0.03):
        parts.append(("cap", a, b, ra, rb, k))

    def ell(c, r, k=0.04):
        parts.append(("ell", c, r, k))

    ell((0, 1.585, 0.012), (0.078, 0.096, 0.086), 0.035)  # featureless head
    cap(j["cervical"], j["skull"], 0.048, 0.052, 0.03)
    # Bust is a single smooth volume, forward of the ribcage, not two breasts.
    ell((0, 1.30, 0.02), (0.145, 0.105, 0.10), 0.05)
    ell((0, 1.27, 0.045), (0.125, 0.075, 0.095), 0.045)
    ell((0, 1.10, 0.0), (0.108, 0.09, 0.078), 0.045)  # waist
    ell((0, 0.92, -0.005), (0.162, 0.095, 0.105), 0.05)  # hips
    cap(j["lumbar"], j["thoracic"], 0.09, 0.10, 0.04)
    cap(j["thoracic"], j["cervical"], 0.10, 0.055, 0.035)

    for side in ("r", "l"):
        hip, knee, ankle = j[f"hip_{side}"], j[f"knee_{side}"], j[f"ankle_{side}"]
        ball, toe = j[f"ball_{side}"], j[f"toe_{side}"]
        shoulder, elbow = j[f"shoulder_{side}"], j[f"elbow_{side}"]
        wrist, hand = j[f"wrist_{side}"], j[f"hand_{side}"]
        cap(hip, knee, 0.088, 0.055, 0.028)
        cap(knee, ankle, 0.052, 0.034, 0.02)
        ell(knee, (0.05, 0.048, 0.05), 0.02)
        # Foot: a smooth wedge. Heel behind the ankle, toes forward, sole near y=0.
        ell((ankle[0], 0.038, 0.02), (0.038, 0.028, 0.095), 0.02)
        cap(ball, toe, 0.028, 0.02, 0.015)
        cap(shoulder, elbow, 0.048, 0.038, 0.022)
        cap(elbow, wrist, 0.038, 0.03, 0.018)
        ell(elbow, (0.034, 0.034, 0.034), 0.016)
        ell(hand, (0.022, 0.048, 0.016), 0.016)  # mitten, no fingers
        cap(j[f"clavicle_{side}"], shoulder, 0.04, 0.05, 0.03)
        ell(shoulder, (0.055, 0.05, 0.05), 0.03)
    return parts


def sample_field(parts, coords):
    field = np.full(coords.shape[0], 1e3, dtype=np.float32)
    for part in parts:
        if part[0] == "cap":
            _, a, b, ra, rb, k = part
            dist = sd_capsule(coords, a, b, ra, rb)
        else:
            _, c, r, k = part
            dist = sd_ellipsoid(coords, c, r)
        field = smin(field, dist.astype(np.float32), k)
    return field


def build_mesh():
    spacing = 0.009
    lo = np.array([-0.48, -0.01, -0.22], dtype=np.float32)
    hi = np.array([0.48, 1.74, 0.30], dtype=np.float32)
    axes = [np.arange(lo[i], hi[i], spacing, dtype=np.float32) for i in range(3)]
    grid = np.meshgrid(*axes, indexing="ij")
    coords = np.stack([g.reshape(-1) for g in grid], axis=1)
    print(f"sampling {coords.shape[0]} voxels")
    field = sample_field(field_parts(), coords).reshape(grid[0].shape)
    verts, faces, normals, _ = marching_cubes(field, level=0.0, spacing=(spacing, spacing, spacing))
    verts += lo
    mesh = trimesh.Trimesh(vertices=verts, faces=faces, vertex_normals=normals, process=True)
    trimesh.smoothing.filter_laplacian(mesh, lamb=0.45, iterations=8)
    import fast_simplification

    points, faces = fast_simplification.simplify(mesh.vertices, mesh.faces, 0.82)
    mesh = trimesh.Trimesh(vertices=points, faces=faces, process=True)
    mesh.update_faces(mesh.nondegenerate_faces())
    mesh.update_faces(mesh.unique_faces())
    mesh.remove_unreferenced_vertices()
    # Keep the larger shell if the remesh left a speck.
    parts = mesh.split(only_watertight=False)
    mesh = max(parts, key=lambda item: len(item.faces))
    center = mesh.vertices.mean(axis=0)
    outward = np.einsum("ij,ij->i", mesh.vertex_normals, mesh.vertices - center)
    if np.nanmean(outward) < 0:
        mesh.invert()
    mesh.fix_normals()
    print(f"mesh {len(mesh.vertices)} verts, {len(mesh.faces)} faces")
    return mesh


def skin_weights(vertices, bones):
    names = [bone["name"] for bone in bones]
    heads = np.array([bone["head"] for bone in bones], dtype=np.float32)
    tails = np.array([bone["tail"] for bone in bones], dtype=np.float32)
    radii = np.array([bone_radius(bone["name"]) for bone in bones], dtype=np.float32)
    count = len(vertices)
    best_i = np.zeros((count, 4), dtype=np.uint16)
    best_w = np.zeros((count, 4), dtype=np.float32)
    # Chunk so the distance matrix stays modest.
    for start in range(0, count, 2000):
        pts = vertices[start : start + 2000]
        ba = tails - heads
        denom = np.einsum("ij,ij->i", ba, ba)
        denom[denom < 1e-8] = 1
        pa = pts[:, None, :] - heads[None, :, :]
        h = np.clip(np.einsum("vij,ij->vi", pa, ba) / denom, 0, 1)
        closest = heads[None, :, :] + ba[None, :, :] * h[:, :, None]
        dist = np.linalg.norm(pts[:, None, :] - closest, axis=2)
        sigma = np.maximum(radii * 0.62, 0.02)
        weights = np.exp(-((dist / sigma) ** 2)).astype(np.float32)
        index = np.argpartition(-weights, 4, axis=1)[:, :4]
        picked = np.take_along_axis(weights, index, axis=1)
        order = np.argsort(-picked, axis=1)
        index = np.take_along_axis(index, order, axis=1)
        picked = np.take_along_axis(picked, order, axis=1)
        total = picked.sum(axis=1, keepdims=True)
        total[total < 1e-8] = 1
        picked /= total
        best_i[start : start + len(pts)] = index.astype(np.uint16)
        best_w[start : start + len(pts)] = picked
    return best_i, best_w


def pad(data, n=4):
    return data + b"\x00" * ((n - len(data) % n) % n)


def glb_bytes(mesh, bones, joints, weights):
    vertices = np.asarray(mesh.vertices, dtype=np.float32)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float32)
    indices = np.asarray(mesh.faces, dtype=np.uint32).reshape(-1)
    if len(vertices) > 65535:
        index_type = np.uint32
        index_component = 5125
    else:
        index_type = np.uint16
        index_component = 5123
        indices = indices.astype(np.uint16)
    inverse = []
    for bone in bones:
        rot = np.array(bone["axes"], dtype=np.float64).T  # columns are axes
        world = np.eye(4)
        world[:3, :3] = rot
        world[:3, 3] = bone["head"]
        inverse.append(np.linalg.inv(world).T.reshape(-1))  # column-major later
    # Store column-major 4x4.
    ibms = []
    for bone in bones:
        rot = np.array(bone["axes"], dtype=np.float64).T
        world = np.eye(4)
        world[:3, :3] = rot
        world[:3, 3] = bone["head"]
        ibms.append(np.linalg.inv(world).astype(np.float32).T.reshape(-1))
    ibm = np.concatenate(ibms).astype(np.float32)

    blobs = [
        indices.astype(index_type).tobytes(),
        vertices.tobytes(),
        normals.astype(np.float32).tobytes(),
        joints.astype(np.uint16).tobytes(),
        weights.astype(np.float32).tobytes(),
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
    mesh_node = {"name": "Body", "mesh": 0, "skin": 0}
    nodes.append(mesh_node)
    primitives = [{
        "attributes": {"POSITION": 1, "NORMAL": 2, "JOINTS_0": 3, "WEIGHTS_0": 4},
        "indices": 0,
        "material": 0,
    }]
    gltf = {
        "asset": {
            "version": "2.0",
            "generator": "Body Map make_body.py",
            "copyright": "CC0. Original mannequin for Body Map.",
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
        "meshes": [{"name": "Mannequin", "primitives": primitives}],
        "materials": [{
            "name": "Cream",
            "doubleSided": True,
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.93, 0.88, 0.83, 1],
                "metallicFactor": 0,
                "roughnessFactor": 0.86,
            },
        }],
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": views,
        "accessors": accessors,
    }
    js = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    js = pad(js)
    bin_blob = pad(bin_blob)
    total = 12 + 8 + len(js) + 8 + len(bin_blob)
    out = b"glTF" + struct.pack("<II", 2, total)
    out += struct.pack("<I", len(js)) + b"JSON" + js
    out += struct.pack("<I", len(bin_blob)) + b"BIN\x00" + bin_blob
    return out


def sole_local(bone):
    """Bottom of the heel, expressed in the foot bone's bind frame."""
    side = "r" if bone["name"].endswith("_r") else "l"
    ankle = JOINTS[f"ankle_{side}"]
    sole = (ankle[0], 0.012, ankle[2] - 0.02)
    x, y, z = bone["axes"]
    offset = vsub(sole, bone["head"])
    return [vdot(offset, x), vdot(offset, y), vdot(offset, z)]


def write_js(bones):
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
            entry["sole"] = [round(float(v), 6) for v in sole_local(bone)]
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
    ]
    for side, outward in (("R", -1), ("L", 1)):
        tag = side.lower()
        dofs.extend([
            {"key": f"hipFlex.{side}", "bone": f"femur_{tag}", "probe": f"tibia_{tag}", "expect": [0, 0, 1]},
            {"key": f"hipAbd.{side}", "bone": f"femur_{tag}", "probe": f"tibia_{tag}", "expect": [outward, 0, 0]},
            {"key": f"knee.{side}", "bone": f"tibia_{tag}", "probe": f"foot_{tag}", "expect": [0, 0, -1]},
            {"key": f"ankle.{side}", "bone": f"foot_{tag}", "probe": f"toes_{tag}", "expect": [0, 1, 0]},
            {"key": f"toe.{side}", "bone": f"toes_{tag}", "offset": [0, 0.05, 0], "expect": [0, 1, 0]},
            {"key": f"shoulderElev.{side}", "bone": f"clavicle_{tag}", "probe": f"humerus_{tag}", "expect": [0, 1, 0]},
            {"key": f"shoulderRetract.{side}", "bone": f"clavicle_{tag}", "probe": f"humerus_{tag}", "expect": [-outward, 0, -1]},
            {"key": f"shoulderFlex.{side}", "bone": f"humerus_{tag}", "probe": f"forearm_{tag}", "expect": [0, 0, 1]},
            {"key": f"shoulderAbd.{side}", "bone": f"humerus_{tag}", "probe": f"forearm_{tag}", "expect": [outward, 0, 0]},
            {"key": f"elbow.{side}", "bone": f"forearm_{tag}", "probe": f"hand_{tag}", "expect": [0, 0.35, 1]},
            {"key": f"wrist.{side}", "bone": f"hand_{tag}", "offset": [0, 0.06, 0], "expect": [0, 1, 0.4]},
        ])
    text = """/* Generated by tools/make_body.py. Do not edit by hand.
 * Adult female mannequin rig. Y up, facing +Z, anatomical right is -X.
 * restQuat is xyzw. translation is the joint in the parent frame.
 * bindX/Y/Z are the bone axes in world space at the bind pose.
 */
export const RIG = 
"""
    text += json.dumps({"height": 1.68, "floor": 0.012, "bones": payload, "dofs": dofs}, indent=2)
    text += ";\n"
    OUT_JS.write_text(text)


def preview(mesh):
    try:
        from PIL import Image
    except ImportError:
        return
    verts = mesh.vertices
    for name, axis in (("front", 2), ("side", 0)):
        u = verts[:, 0] if axis == 2 else verts[:, 2]
        v = verts[:, 1]
        span_u = (u.min(), u.max())
        span_v = (v.min(), v.max())
        w, h = 280, 520
        img = Image.new("RGB", (w, h), (243, 235, 227))
        pix = img.load()
        depth = np.full((w, h), 1e9)
        for i, p in enumerate(verts):
            x = int((p[0 if axis == 2 else 2] - span_u[0]) / (span_u[1] - span_u[0] + 1e-6) * (w - 1))
            y = int((1 - (p[1] - span_v[0]) / (span_v[1] - span_v[0] + 1e-6)) * (h - 1))
            z = p[axis]
            if 0 <= x < w and 0 <= y < h and z < depth[x, y]:
                depth[x, y] = z
                pix[x, y] = (196, 164, 150)
        path = Path("/tmp") / f"mannequin-{name}.png"
        img.save(path)
        print("wrote", path)


def main():
    bones = build_bones()
    # Confirm the bind chain reproduces joint positions.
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
        if err > 1e-4:
            raise SystemExit(f"{bone['name']} bind error {err}")
    print("bind chain ok", len(bones), "bones")
    mesh = build_mesh()
    joints, weights = skin_weights(np.asarray(mesh.vertices, dtype=np.float32), bones)
    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    OUT_GLB.write_bytes(glb_bytes(mesh, bones, joints, weights))
    write_js(bones)
    preview(mesh)
    print(f"wrote {OUT_GLB} ({OUT_GLB.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
