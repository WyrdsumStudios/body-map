/**
 * Forward kinematics for the mannequin rig.
 *
 * The bind pose matches assets/body/female-mannequin.glb. Anatomical
 * degrees are applied on top of each bone's rest rotation, about the
 * local axis chosen so a positive angle moves the probe point in the
 * direction recorded on that degree of freedom.
 *
 * Y is up, the figure faces +Z, and anatomical right is -X.
 */

import { RIG } from "./rig-generated.js";
import { shapeScales } from "./body-shape.js";

const AXES = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
};

let prepared = null;

export function quatMul(a, b) {
  const ax = a[0];
  const ay = a[1];
  const az = a[2];
  const aw = a[3];
  const bx = b[0];
  const by = b[1];
  const bz = b[2];
  const bw = b[3];
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatRot(q, v) {
  const x = q[0];
  const y = q[1];
  const z = q[2];
  const w = q[3];
  const cx = y * v[2] - z * v[1];
  const cy = z * v[0] - x * v[2];
  const cz = x * v[1] - y * v[0];
  const tx = y * cz - z * cy;
  const ty = z * cx - x * cz;
  const tz = x * cy - y * cx;
  return [v[0] + 2 * w * cx + 2 * tx, v[1] + 2 * w * cy + 2 * ty, v[2] + 2 * w * cz + 2 * tz];
}

function quatAxis(axis, radians) {
  const half = radians * 0.5;
  const s = Math.sin(half);
  const c = Math.cos(half);
  const base = AXES[axis];
  return [base[0] * s, base[1] * s, base[2] * s, c];
}

function add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function norm(v) {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

function deltaQuat(boneName, pose, applications) {
  let q = [0, 0, 0, 1];
  for (const app of applications) {
    if (app.bone !== boneName) continue;
    const radians = ((pose[app.key] || 0) * Math.PI) / 180;
    q = quatMul(q, quatAxis(app.axis, app.sign * radians));
  }
  return q;
}

function pelvisQuat(bones, applications, pose) {
  return quatMul(bones.pelvis.restQuat, deltaQuat("pelvis", pose, applications));
}

/**
 * Pelvis tilt and hike must change muscle lengths, so they cannot be a
 * rigid spin of the whole body. The spine follows a forward tilt but not a
 * hike (the shoulders stay level). The thighs keep the hip angles, while
 * the hip sockets still move with the pelvis.
 */
function poseWorld(bones, order, applications, pose) {
  const qLevel = pelvisQuat(bones, applications, { ...pose, pelvisObliquity: 0 });
  const qLegs = pelvisQuat(bones, applications, { ...pose, pelvisTilt: 0, pelvisObliquity: 0 });
  const world = {};
  for (const name of order) {
    const bone = bones[name];
    const localQuat = quatMul(bone.restQuat, deltaQuat(name, pose, applications));
    const localTrans = bone.translation.slice();
    if (name === "pelvis" && Number.isFinite(pose.pelvisY)) localTrans[1] = pose.pelvisY;
    const parent = bone.parent ? world[bone.parent] : null;
    if (!parent) {
      world[name] = { pos: localTrans, quat: localQuat };
    } else {
      let parentQuat = parent.quat;
      if (name === "lumbar") parentQuat = qLevel;
      if (name === "femur_r" || name === "femur_l") parentQuat = qLegs;
      world[name] = {
        pos: add(parent.pos, quatRot(parent.quat, localTrans)),
        quat: quatMul(parentQuat, localQuat),
      };
    }
  }
  return world;
}

function probePoint(world, dof) {
  if (dof.probe) return world[dof.probe].pos;
  const bone = world[dof.bone];
  return add(bone.pos, quatRot(bone.quat, dof.offset));
}

function pickApplications(bones, order) {
  const applications = [];
  for (const dof of RIG.dofs) {
    let best = null;
    const expect = norm(dof.expect);
    for (const axis of ["x", "y", "z"]) {
      for (const sign of [1, -1]) {
        const trial = [{ key: dof.key, bone: dof.bone, axis, sign }];
        const rest = poseWorld(bones, order, trial, { pelvisY: bones.pelvis.translation[1] });
        const movedPose = { pelvisY: bones.pelvis.translation[1] };
        movedPose[dof.key] = 8;
        const posed = poseWorld(bones, order, trial, movedPose);
        const moved = sub(probePoint(posed, dof), probePoint(rest, dof));
        const length = Math.hypot(moved[0], moved[1], moved[2]);
        if (length < 1e-4) continue;
        const score = dot(norm(moved), expect);
        if (!best || score > best.score) {
          best = {
            key: dof.key,
            bone: dof.bone,
            axis,
            sign,
            score,
            moved: moved.map((n) => Number(n.toFixed(4))),
          };
        }
      }
    }
    if (!best) throw new Error(`No axis for ${dof.key}`);
    applications.push(best);
  }
  return applications;
}

/**
 * Small sagittal upper-back bend (thoracic flexion), used only by the
 * standing righting reflex so the upper back can round a little while the
 * lower back arches. Positive degrees bend the chest forward, like
 * lumbarFlex. It is added here rather than in the generated rig, and no
 * muscle pulls on it, so the solver leaves it at 0 unless the reflex sets it.
 */
function addThoracicFlex(bones, order, applications) {
  if (applications.some((app) => app.key === "thoracicFlex")) return;
  const dof = { key: "thoracicFlex", bone: "thoracic", probe: "cervical", expect: [0, 0, 1] };
  const expect = norm(dof.expect);
  let best = null;
  for (const axis of ["x", "y", "z"]) {
    for (const sign of [1, -1]) {
      const trial = [...applications, { key: dof.key, bone: dof.bone, axis, sign }];
      const rest = poseWorld(bones, order, trial, { pelvisY: bones.pelvis.translation[1] });
      const movedPose = { pelvisY: bones.pelvis.translation[1], thoracicFlex: 8 };
      const posed = poseWorld(bones, order, trial, movedPose);
      const moved = sub(probePoint(posed, dof), probePoint(rest, dof));
      const length = Math.hypot(moved[0], moved[1], moved[2]);
      if (length < 1e-4) continue;
      const score = dot(norm(moved), expect);
      if (!best || score > best.score) best = { key: dof.key, bone: dof.bone, axis, sign, score, moved };
    }
  }
  if (best) applications.push(best);
}

export function prepareRig() {
  if (prepared) return prepared;
  const bones = {};
  const order = [];
  for (const spec of RIG.bones) {
    bones[spec.name] = spec;
    order.push(spec.name);
  }
  const applications = pickApplications(bones, order);
  addThoracicFlex(bones, order, applications);
  prepared = {
    bones,
    order,
    applications,
    height: RIG.height,
    floor: RIG.floor,
    standPelvisY: bones.pelvis.translation[1],
  };
  return prepared;
}

/** World joints for a pose. Angles are degrees. `pelvisY` is meters. */
export function poseWorldPublic(pose) {
  const rig = prepareRig();
  return poseWorld(rig.bones, rig.order, rig.applications, pose);
}

export function standingPose() {
  const rig = prepareRig();
  const pose = { pelvisY: rig.standPelvisY };
  for (const app of rig.applications) pose[app.key] = 0;
  return pose;
}

export function solePoint(world, side) {
  const name = side === "R" ? "foot_r" : "foot_l";
  const bone = world[name];
  const spec = prepareRig().bones[name];
  return add(bone.pos, quatRot(bone.quat, spec.sole));
}

const MIDLINE = new Set(["pelvis", "lumbar", "thoracic", "cervical", "skull"]);

export function boneName(bone, side) {
  if (MIDLINE.has(bone)) return bone;
  return `${bone}_${side === "R" ? "r" : "l"}`;
}

/**
 * A point on a muscle path.
 * `u` is 0 at the bone's near joint and 1 at the far joint.
 * `outward` is meters away from the midline, `forward` is toward the belly,
 * `up` is world up. The offset is converted into the bone's bind frame so
 * it swings with the bone when the pose changes.
 */
export function pathPoint(world, point, side) {
  const rig = prepareRig();
  const name = boneName(point.bone, side);
  const spec = rig.bones[name];
  const bone = world[name];
  const sideOut = side === "R" ? -1 : 1;
  const girth = spec.girth || 1;
  const offset = [
    sideOut * (point.outward || 0) * girth,
    (point.up || 0) * girth,
    (point.forward || 0) * girth,
  ];
  const local = [
    dot(offset, spec.bindX),
    dot(offset, spec.bindY) + point.u * spec.length,
    dot(offset, spec.bindZ),
  ];
  return add(bone.pos, quatRot(bone.quat, local));
}

export function dofApplication(key) {
  return prepareRig().applications.find((app) => app.key === key) || null;
}

export function dofReport() {
  return prepareRig().applications.map((app) => ({
    key: app.key,
    bone: app.bone,
    axis: app.axis,
    sign: app.sign,
    score: Number(app.score.toFixed(3)),
    moved: app.moved,
  }));
}

function kindOf(name) {
  return name.replace(/_[rl]$/, "");
}

/**
 * Scale the bind skeleton to a measurement profile.
 * Angles are untouched, including the forward lean. Calling this with the
 * default profile restores the generated rig exactly.
 */
export function applyBodyProfile(profile) {
  const rig = prepareRig();
  if (!rig.original) {
    rig.original = {};
    for (const name of rig.order) {
      const bone = rig.bones[name];
      rig.original[name] = {
        translation: bone.translation.slice(),
        length: bone.length,
        sole: bone.sole ? bone.sole.slice() : null,
      };
    }
  }
  const scales = shapeScales(profile || {});
  for (const name of rig.order) {
    const bone = rig.bones[name];
    const orig = rig.original[name];
    const kind = kindOf(name);
    const along = scales.length[kind] || scales.height;
    const across = scales.width[kind] || scales.height;
    const girth = scales.girth[kind] || scales.fat;
    // The pelvis translation is the hip height, so it follows leg length.
    // Child bone translation along Y sits at the parent bone's tail, so it
    // follows the parent bone's length scale (keeping shoulders & joints locked).
    const parentKind = bone.parent ? kindOf(bone.parent) : null;
    const parentAlong = parentKind ? (scales.length[parentKind] || scales.height) : scales.leg;
    const yScale = kind === "pelvis" ? scales.leg : parentAlong;
    const lengthScale = kind === "pelvis" ? scales.torso : along;
    bone.translation = [orig.translation[0] * across, orig.translation[1] * yScale, orig.translation[2] * scales.height];
    bone.length = orig.length * lengthScale;
    bone.girth = girth;
    if (orig.sole) bone.sole = [orig.sole[0] * girth, orig.sole[1] * along, orig.sole[2] * girth];
  }
  rig.standPelvisY = rig.bones.pelvis.translation[1];
  rig.height = Number(profile.height) / 100 || rig.height;
  rig.profile = profile;
  return scales;
}

export function currentScales() {
  return prepareRig().profile ? shapeScales(prepareRig().profile) : null;
}

export function segmentLength(a, b) {
  const rig = prepareRig();
  const pose = standingPose();
  const world = poseWorld(rig.bones, rig.order, rig.applications, pose);
  const pa = world[a].pos;
  const pb = world[b].pos;
  return Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
}
