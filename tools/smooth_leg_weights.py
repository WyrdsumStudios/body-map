
"""Pass 10: smooth knee (femur/tibia) and hip (pelvis/femur) skinning weights.

Reads the Pass 9 mannequin from a backup copy, writes assets/body/female-mannequin.gltf
and .glb. Only POSITION (base, compensated so the runtime body-profile shaping
lands on exactly the same resting surface), JOINTS_0 and WEIGHTS_0 change.
"""
import base64, json, struct, sys
import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, "/workspace/body-map-pass10")
from fix import DW0, P, knee, hip
from wlib import pack
from shaper import shape, bone_transform, FR, NAMES

SRC = "/workspace/body-map-pass10/assets/body/"
DST = "/workspace/body-map-work/assets/body/"

def build_weights():
    K = knee(DW0)
    H = hip(K, 15)
    tree = cKDTree(P)
    _, mir = tree.query(P * np.array([-1.0, 1, 1]))
    swap = np.arange(21)
    for a, b in [(5, 13), (6, 14), (7, 15), (8, 16), (9, 17), (10, 18), (11, 19), (12, 20)]:
        swap[a] = b; swap[b] = a
    S = 0.5 * (H + H[mir][:, swap])
    return S

def shaped_one(i, v, SI, SW):
    moved = np.zeros(3); s = 0.0
    for k in range(4):
        w = SW[i, k]
        if w < 1e-4:
            continue
        moved += bone_transform(NAMES[SI[i, k]], v, FR["scales"]) * w
        s += w
    return moved / s if s >= 1e-4 else v.copy()

def compensate(base0, J0, W0, J1, W1):
    target = shape(base0, J0, W0)
    base = base0.copy()
    for it in range(20):
        worst = 0.0
        for i in range(len(base)):
            s = shaped_one(i, base[i], J1, W1)
            err = target[i] - s
            e = np.linalg.norm(err)
            if e < 1e-10:
                continue
            worst = max(worst, e)
            Jm = np.zeros((3, 3)); h = 1e-5
            for c in range(3):
                dv = np.zeros(3); dv[c] = h
                Jm[:, c] = (shaped_one(i, base[i] + dv, J1, W1) - s) / h
            base[i] += np.linalg.solve(Jm, err)
        print("compensation iter", it, "max err", worst)
        if worst < 1e-8:
            break
    return base, target

def main():
    S = build_weights()
    J1, W1 = pack(S)
    m = np.load("/workspace/body-map-pass10/mesh.npz")
    base0 = m["P"].astype(np.float64)
    J0 = m["J"].astype(int); W0 = m["W"].astype(np.float64)
    base, target = compensate(base0, J0, W0, J1.astype(int), W1.astype(np.float64))
    chk = shape(base, J1.astype(int), W1.astype(np.float64))
    print("shaped residual", np.abs(chk - target).max())
    print("base moved max", np.linalg.norm(base - base0, axis=1).max(), "verts", int((np.linalg.norm(base - base0, axis=1) > 1e-7).sum()))

    g = json.load(open(SRC + "female-mannequin.gltf"))
    uri = g["buffers"][0]["uri"]
    prefix = uri[: uri.index(",") + 1]
    buf = bytearray(base64.b64decode(uri[uri.index(",") + 1:]))
    def view_off(acc):
        a = g["accessors"][acc]; bv = g["bufferViews"][a["bufferView"]]
        return bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    pos = base.astype("<f4")
    buf[view_off(1): view_off(1) + pos.nbytes] = pos.tobytes()
    jj = J1.astype("<u2")
    buf[view_off(3): view_off(3) + jj.nbytes] = jj.tobytes()
    ww = W1.astype("<f4")
    buf[view_off(4): view_off(4) + ww.nbytes] = ww.tobytes()
    g["accessors"][1]["min"] = [float(x) for x in pos.min(0)]
    g["accessors"][1]["max"] = [float(x) for x in pos.max(0)]
    g["buffers"][0]["uri"] = prefix + base64.b64encode(bytes(buf)).decode()
    g["buffers"][0]["byteLength"] = len(buf)
    open(DST + "female-mannequin.gltf", "w", encoding="utf-8").write(json.dumps(g, separators=(",", ":")))

    # GLB: same JSON chunk layout as original, same BIN
    raw = open(SRC + "female-mannequin.glb", "rb").read()
    jl = struct.unpack("<I", raw[12:16])[0]
    gj = json.loads(raw[20:20 + jl].decode().rstrip("\x00 "))
    gj["accessors"][1]["min"] = g["accessors"][1]["min"]
    gj["accessors"][1]["max"] = g["accessors"][1]["max"]
    js = json.dumps(gj, separators=(",", ":")).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    bin_ = bytes(buf) + b"\x00" * ((4 - len(buf) % 4) % 4)
    out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(bin_))
    out += struct.pack("<II", len(js), 0x4E4F534A) + js
    out += struct.pack("<II", len(bin_), 0x004E4942) + bin_
    open(DST + "female-mannequin.glb", "wb").write(out)
    np.savez("/workspace/body-map-pass10/final_result.npz", base=base, J=J1, W=W1, DW=S)
    print("wrote", DST)

if __name__ == "__main__":
    main()
