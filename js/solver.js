/**
 * Muscle-driven walk.
 *
 * Each frame starts from the walk curves in js/model.js. Muscle tension
 * then pulls the joints. The pose we keep is the one that stays close to
 * that walk while balancing the pulls: a damped step downhill on
 *
 *   tracking error  +  muscle energy
 *
 * Whole-body compensation (pelvis tilt and hike, trunk lean, a shorter
 * step) is just the joints with a softer tracking spring, so a tight hip
 * flexor can tip the pelvis instead of only stopping the thigh. The stance
 * foot is then planted with a small damped IK so the sole stays on the
 * floor and does not skate.
 *
 * Tightness is 0..1 per muscle id. Zero tightness does not pull, so an
 * easy stride stays on the walk curves.
 */

import { poseWorldPublic, prepareRig, solePoint, standingPose } from "./fk.js";
import { JOINTS, walkPose } from "./model.js";
import { muscleById } from "./muscles.js";
import { evaluateMuscles, lengthSlope } from "./muscle-model.js";

const ROM = {
  pelvisTilt: JOINTS.pelvis.anteriorTilt,
  pelvisObliquity: JOINTS.pelvis.obliquity,
  pelvisRotation: JOINTS.pelvis.rotation,
  lumbarFlex: JOINTS.lumbar.flexion,
  lumbarLat: JOINTS.lumbar.lateralFlexion,
  lumbarRot: JOINTS.lumbar.rotation,
  cervicalFlex: JOINTS.cervical.flexion,
  cervicalLat: JOINTS.cervical.lateralFlexion,
  cervicalRot: JOINTS.cervical.rotation,
  headNod: { min: -25, max: 25 },
  hipFlex: JOINTS.hip.flexion,
  hipAbd: JOINTS.hip.abduction,
  hipRot: { min: -30, max: 35 },
  knee: JOINTS.knee.flexion,
  ankle: JOINTS.ankle.dorsiflexion,
  toe: { min: -35, max: 40 },
  // Shoulder abduction is measured from the arms-down rest pose.
  shoulderAbd: { min: -75, max: 80 },
  shoulderFlex: JOINTS.shoulder.flexion,
  shoulderRot: { min: -45, max: 55 },
  shoulderElev: JOINTS.scapula.elevation,
  shoulderRetract: JOINTS.scapula.retraction,
  elbow: { min: -12, max: 135 },
  forearmSup: { min: -60, max: 60 },
  wrist: { min: -50, max: 60 },
};

const GIVE = {
  hipFlex: 11,
  knee: 14,
  ankle: 12,
  pelvisTilt: 10,
  pelvisObliquity: 6,
  pelvisRotation: 5,
  lumbarFlex: 9,
  lumbarLat: 7,
  lumbarRot: 7,
  shoulderElev: 10,
  shoulderRetract: 10,
  shoulderFlex: 12,
  shoulderAbd: 10,
  shoulderRot: 14,
  elbow: 16,
  forearmSup: 14,
  wrist: 14,
  hipAbd: 10,
  hipRot: 12,
  cervicalFlex: 8,
  cervicalLat: 7,
  headNod: 10,
};

function wrap(t) {
  return ((t % 1) + 1) % 1;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function romFor(key) {
  return ROM[key.split(".")[0]] || { min: -35, max: 35 };
}

function giveFor(key) {
  return GIVE[key.split(".")[0]] || 10;
}

function weightFor(key) {
  const name = key.split(".")[0];
  if (name === "hipFlex") return 0.0055;
  if (name === "knee") return 0.0075;
  if (name === "ankle") return 0.005;
  if (name === "pelvisTilt") return 0.0016;
  if (name === "pelvisObliquity") return 0.002;
  if (name === "lumbarFlex") return 0.0042;
  if (name === "lumbarLat") return 0.0026;
  if (name === "shoulderElev" || name === "shoulderRetract") return 0.0016;
  if (name === "shoulderFlex" || name === "shoulderAbd") return 0.0026;
  if (name === "shoulderRot") return 0.0018;
  if (name === "elbow") return 0.0026;
  if (name === "forearmSup" || name === "wrist") return 0.0018;
  if (name === "hipRot") return 0.0025;
  if (name === "cervicalFlex" || name === "cervicalLat" || name === "headNod") return 0.002;
  return 0.0036;
}

export function standingPelvisY() {
  return prepareRig().standPelvisY;
}

/**
 * Resting trunk. With no profile this is the original forward lean
 * (pelvis 6°, lumbar flexion 4°). Her profile replaces that with an
 * anterior pelvic tilt and a lumbar arch; a tight hip flexor still pulls
 * the tilt further forward from whatever this returns.
 */
function restTrunk() {
  const posture = prepareRig().profile && prepareRig().profile.posture;
  const pelvisTilt = Number(posture && posture.pelvisTilt);
  const lumbarFlex = Number(posture && posture.lumbarFlex);
  const shoulderFlex = Number(posture && posture.shoulderFlex);
  const tilt = Number.isFinite(pelvisTilt) ? pelvisTilt : 6;
  const lumbar = Number.isFinite(lumbarFlex) ? lumbarFlex : 4;
  const shoulder = Number.isFinite(shoulderFlex) ? shoulderFlex : 0;
  const shoulderAbd = Number(posture && posture.shoulderAbd);
  return {
    pelvisTilt: tilt,
    lumbarFlex: lumbar,
    shoulderFlex: shoulder,
    shoulderAbd: Number.isFinite(shoulderAbd) ? shoulderAbd : 0,
    cervicalFlex: 2 + Math.max(0, 4 - lumbar) * 0.35,
  };
}

/** Target degrees for one moment of the walk, before muscles pull. */
export function gaitTarget(t) {
  const w = walkPose(t);
  const hipR = w["hip.right.flexion"];
  const hipL = w["hip.left.flexion"];
  const ankleR = w["ankle.right.dorsiflexion"];
  const ankleL = w["ankle.left.dorsiflexion"];
  const pose = standingPose();
  const trunk = restTrunk();
  Object.assign(pose, {
    "hipFlex.R": hipR,
    "hipFlex.L": hipL,
    "knee.R": w["knee.right.flexion"],
    "knee.L": w["knee.left.flexion"],
    "ankle.R": ankleR,
    "ankle.L": ankleL,
    "toe.R": Math.min(0, ankleR) * 0.4,
    "toe.L": Math.min(0, ankleL) * 0.4,
    pelvisRotation: w["pelvis.midline.rotation"],
    pelvisObliquity: w["pelvis.midline.obliquity"],
    pelvisTilt: trunk.pelvisTilt,
    lumbarFlex: trunk.lumbarFlex,
    lumbarLat: -w["pelvis.midline.obliquity"] * 0.35,
    lumbarRot: -w["pelvis.midline.rotation"] * 0.7,
    cervicalFlex: trunk.cervicalFlex,
    cervicalRot: w["pelvis.midline.rotation"] * 0.32,
    "shoulderFlex.R": -hipR * 0.74 + trunk.shoulderFlex,
    "shoulderFlex.L": -hipL * 0.74 + trunk.shoulderFlex,
    "shoulderAbd.R": trunk.shoulderAbd + 3.5 + Math.max(0, -hipR) * 0.08,
    "shoulderAbd.L": trunk.shoulderAbd + 3.5 + Math.max(0, -hipL) * 0.08,
    "shoulderRot.R": -hipR * 0.14,
    "shoulderRot.L": -hipL * 0.14,
    // Natural elbow follow-through: bends softly on forward arm swing, relaxes on back swing
    "elbow.R": 12 + Math.max(0, -hipR) * 0.42 + Math.sin((t + 0.12) * Math.PI * 2) * 3.5,
    "elbow.L": 12 + Math.max(0, -hipL) * 0.42 + Math.sin((t + 0.62) * Math.PI * 2) * 3.5,
    "wrist.R": Math.sin((t + 0.2) * Math.PI * 2) * 4,
    "wrist.L": Math.sin((t + 0.7) * Math.PI * 2) * 4,
    pelvisY: standingPelvisY(),
  });
  return pose;
}

function dofKeys() {
  return prepareRig().applications.map((app) => app.key);
}

function copyPose(pose) {
  return { ...pose };
}

/**
 * One damped solve toward `target`. Returns the pose and the muscle that
 * contributed the most pull on each degree of freedom.
 */
function balance(target, tightness, marks = {}) {
  const keys = dofKeys();
  const pose = copyPose(target);
  const blame = {};
  for (let iter = 0; iter < 5; iter += 1) {
    const muscles = evaluateMuscles(pose, tightness, marks);
    const grad = {};
    for (const key of keys) {
      grad[key] = weightFor(key) * ((pose[key] || 0) - (target[key] || 0));
      blame[key] = blame[key] || null;
    }
    for (const muscle of muscles) {
      if (muscle.force < 0.4) continue;
      for (const dof of muscle.dofs) {
        if (!(dof in grad)) continue;
        const slope = lengthSlope(pose, muscle, dof);
        const pull = muscle.force * slope;
        grad[dof] += pull;
        const size = Math.abs(pull);
        if (!blame[dof] || size > blame[dof].size) {
          blame[dof] = { id: muscle.id, size, pull, mode: muscle.mode };
        }
      }
    }
    let moved = 0;
    for (const key of keys) {
      const step = grad[key] / weightFor(key);
      const delta = clamp(-0.72 * step, -4.5, 4.5);
      const room = romFor(key);
      const next = clamp(pose[key] + delta, target[key] - giveFor(key), target[key] + giveFor(key));
      pose[key] = clamp(next, room.min, room.max);
      moved = Math.max(moved, Math.abs(delta));
    }
    if (moved < 0.05) break;
  }
  return { pose, blame };
}

function stanceSide(t) {
  return wrap(t) < 0.5 ? "R" : "L";
}

function stancePhase(t, side) {
  const u = wrap(t);
  if (side === "R") return u < 0.5 ? u / 0.5 : null;
  return u >= 0.5 ? (u - 0.5) / 0.5 : null;
}

/** Muscle torque on one hip, used only to scale the step. Positive increases flexion. */
function hipPull(side, angle, tightness) {
  const pose = standingPose();
  pose[`hipFlex.${side}`] = angle;
  pose.pelvisTilt = restTrunk().pelvisTilt;
  const muscles = evaluateMuscles(pose, tightness);
  let pull = 0;
  const dof = `hipFlex.${side}`;
  for (const muscle of muscles) {
    if (muscle.force < 0.4 || !muscle.dofs.includes(dof)) continue;
    pull += muscle.force * lengthSlope(pose, muscle, dof);
  }
  return pull;
}

function stepOffsets(tightness) {
  // A negative pull at a flexed hip means something is holding the thigh back.
  const forwardR = hipPull("R", 22, tightness);
  const forwardL = hipPull("L", 22, tightness);
  // A positive pull at an extended hip means something is pulling the thigh forward.
  const backR = hipPull("R", -14, tightness);
  const backL = hipPull("L", -14, tightness);
  const scale = (pull, resistSign) => {
    const resist = resistSign * pull;
    if (resist <= 0) return 1;
    return clamp(1 - resist * 0.55, 0.58, 1);
  };
  const offsets = {
    R: { forward: 0.072 * scale(forwardR, 1), back: 0.058 * scale(backR, -1), pullF: forwardR, pullB: backR },
    L: { forward: 0.072 * scale(forwardL, 1), back: 0.058 * scale(backL, -1), pullF: forwardL, pullB: backL },
  };
  return offsets;
}

function soleOf(pose, side) {
  return solePoint(poseWorldPublic(pose), side);
}

function plantStance(pose, preferred, side, lock) {
  const hip = `hipFlex.${side}`;
  const abd = `hipAbd.${side}`;
  const knee = `knee.${side}`;
  const ankle = `ankle.${side}`;
  const keys = [hip, abd, knee, ankle, "pelvisY"];
  const stand = standingPelvisY();
  for (let iter = 0; iter < 12; iter += 1) {
    const sole = soleOf(pose, side);
    const err = [sole[0] - lock.x, sole[1] - prepareRig().floor, sole[2] - lock.z];
    if (err[0] * err[0] + err[1] * err[1] + err[2] * err[2] < 1e-6) break;
    for (const key of keys) {
      const eps = key === "pelvisY" ? 0.004 : 1.2;
      const before = pose[key];
      pose[key] = before + eps;
      const next = soleOf(pose, side);
      pose[key] = before;
      const slope = [
        (next[0] - sole[0]) / eps,
        (next[1] - sole[1]) / eps,
        (next[2] - sole[2]) / eps,
      ];
      // One-variable Gauss-Newton step. Angles are degrees and the pelvis
      // is meters, so a raw Jacobian transpose barely moves the hip.
      const denom = slope[0] * slope[0] + slope[1] * slope[1] + slope[2] * slope[2] + 1e-8;
      const delta = (-0.85 * (slope[0] * err[0] + slope[1] * err[1] + slope[2] * err[2])) / denom;
      const limit = key === "pelvisY" ? 0.015 : 8;
      pose[key] = before + clamp(delta, -limit, limit);
    }
    pose.pelvisY = clamp(pose.pelvisY, stand - 0.028, stand + 0.016);
    const room = romFor(knee);
    pose[knee] = clamp(pose[knee], room.min, Math.min(room.max, 72));
    const ankleRoom = preferred[ankle] ?? 0;
    pose[ankle] = clamp(pose[ankle], ankleRoom - 8, ankleRoom + 10);
    pose[ankle] = clamp(pose[ankle], romFor(ankle).min, romFor(ankle).max);
  }
  // A tight muscle may want the knee more bent than the plant does. Bend
  // it only while the sole can be set back on the floor inside the bob.
  if (pose[knee] < preferred[knee] - 1) {
    const parked = pose[knee];
    const pelvisParked = pose.pelvisY;
    pose[knee] = Math.min(preferred[knee], parked + 12);
    let settled = false;
    for (let i = 0; i < 6; i += 1) {
      const sole = soleOf(pose, side);
      const sink = prepareRig().floor - sole[1];
      if (Math.abs(sink) <= 0.004) {
        settled = true;
        break;
      }
      const nextY = clamp(pose.pelvisY - sink, stand - 0.028, stand + 0.016);
      if (Math.abs(nextY - pose.pelvisY) < 0.0008) break;
      pose.pelvisY = nextY;
    }
    if (!settled) {
      pose[knee] = parked;
      pose.pelvisY = pelvisParked;
    }
  }
}

function clearSwing(pose, side) {
  const knee = `knee.${side}`;
  for (let i = 0; i < 8; i += 1) {
    const sole = soleOf(pose, side);
    if (sole[1] >= prepareRig().floor - 0.002) return;
    pose[knee] = Math.min(68, pose[knee] + 3);
  }
}

function footLock(pose, side, offsets) {
  const world = poseWorldPublic(pose);
  const hipName = side === "R" ? "femur_r" : "femur_l";
  const hip = world[hipName].pos;
  return { x: hip[0], z: hip[2] + offsets };
}

/**
 * Solve one frame.
 * `tightness` maps muscle ids to 0..1.
 * `prev`, when passed, blends this frame toward the last one after the
 * plant so a live walk does not jitter. The automated check omits it.
 */
/** Quiet standing pose with the same pulls, used when the walk is off. */
export function solveRest(tightness = {}, marks = {}) {
  const target = standingPose();
  const trunk = restTrunk();
  target.pelvisTilt = trunk.pelvisTilt;
  target.lumbarFlex = trunk.lumbarFlex;
  target.cervicalFlex = trunk.cervicalFlex;
  target["shoulderFlex.R"] = trunk.shoulderFlex;
  target["shoulderFlex.L"] = trunk.shoulderFlex;
  target["shoulderAbd.R"] = trunk.shoulderAbd;
  target["shoulderAbd.L"] = trunk.shoulderAbd;
  target["elbow.R"] = 12;
  target["elbow.L"] = 12;
  const { pose, blame } = balance(target, tightness, marks);
  const preferred = { ...pose };
  pose.pelvisY = standingPelvisY();
  // Keep standing feet naturally flat and level on the floor
  const soleR = soleOf(pose, "R");
  const soleL = soleOf(pose, "L");
  const lowest = Math.min(soleR[1], soleL[1]);
  pose.pelvisY += prepareRig().floor - lowest;
  const world = poseWorldPublic(pose);
  const muscles = evaluateMuscles(pose, tightness, marks);
  const tensions = {};
  const guarding = {};
  const activity = {};
  let peak = 1;
  for (const muscle of muscles) peak = Math.max(peak, muscle.force);
  for (const muscle of muscles) {
    tensions[muscle.id] = muscle.force / peak;
    guarding[muscle.id] = muscle.guardLoad;
    activity[muscle.id] = Math.max(muscle.stretchLoad * 0.65, muscle.guardLoad, Math.min(1, muscle.stiffForce / 42));
  }
  return {
    t: 0,
    pose,
    target,
    blame,
    tensions,
    guarding,
    activity,
    muscles,
    pelvisY: pose.pelvisY,
    standPelvisY: standingPelvisY(),
    knees: { R: pose["knee.R"], L: pose["knee.L"] },
    hips: { R: pose["hipFlex.R"], L: pose["hipFlex.L"] },
    ankles: { R: pose["ankle.R"], L: pose["ankle.L"] },
    soles: { R: solePoint(world, "R"), L: solePoint(world, "L") },
    notes: describe(pose, target, blame, tightness, marks),
  };
}

export function solveFrame(t, tightness = {}, prev = null, marks = {}) {
  const target = gaitTarget(t);
  const { pose: balanced, blame } = balance(target, tightness, marks);
  const pose = balanced;
  const preferred = copyPose(pose);
  const scales = stepOffsets(tightness, marks);
  const stand = standingPelvisY();
  pose.pelvisY = stand;

  for (const side of ["R", "L"]) {
    const phase = stancePhase(t, side);
    if (phase == null) {
      const swingPhase = side === "R" ? (wrap(t) - 0.5) / 0.5 : wrap(t) / 0.5;
      if (swingPhase > 0.1 && swingPhase < 0.78) clearSwing(pose, side);
      continue;
    }
    const span = scales[side];
    const z = phase < 0.5 ? span.forward * Math.cos(phase * Math.PI) : -span.back * Math.sin((phase - 0.5) * Math.PI);
    let lock = footLock(pose, side, z);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      plantStance(pose, preferred, side, lock);
      const sole = soleOf(pose, side);
      if (sole[1] <= prepareRig().floor + 0.007) break;
      const hip = poseWorldPublic(pose)[side === "R" ? "femur_r" : "femur_l"].pos;
      lock = {
        x: hip[0] + (lock.x - hip[0]) * 0.55,
        z: hip[2] + (lock.z - hip[2]) * 0.55,
      };
    }
  }

  if (prev) {
    const keys = dofKeys();
    for (const key of keys) pose[key] = prev[key] * 0.28 + pose[key] * 0.72;
    pose.pelvisY = (prev.pelvisY ?? stand) * 0.28 + pose.pelvisY * 0.72;
    const side = stanceSide(t);
    const phase = stancePhase(t, side);
    if (phase != null) {
      const span = scales[side];
      const z = phase < 0.5 ? span.forward * Math.cos(phase * Math.PI) : -span.back * Math.sin((phase - 0.5) * Math.PI);
      plantStance(pose, pose, side, footLock(pose, side, z));
    }
  }

  const world = poseWorldPublic(pose);
  const muscles = evaluateMuscles(pose, tightness, marks);
  const tensions = {};
  const guarding = {};
  const activity = {};
  let peak = 1;
  for (const muscle of muscles) peak = Math.max(peak, muscle.force);
  for (const muscle of muscles) {
    tensions[muscle.id] = muscle.force / peak;
    guarding[muscle.id] = muscle.guardLoad;
    activity[muscle.id] = Math.max(muscle.stretchLoad, muscle.guardLoad, Math.min(1, muscle.stiffForce / 42));
  }

  return {
    t: wrap(t),
    pose,
    target,
    blame,
    tensions,
    guarding,
    activity,
    muscles,
    pelvisY: pose.pelvisY,
    standPelvisY: stand,
    knees: { R: pose["knee.R"], L: pose["knee.L"] },
    hips: { R: pose["hipFlex.R"], L: pose["hipFlex.L"] },
    ankles: { R: pose["ankle.R"], L: pose["ankle.L"] },
    soles: { R: solePoint(world, "R"), L: solePoint(world, "L") },
    notes: describe(pose, target, blame, tightness, marks),
  };
}

function describe(pose, target, blame, tightness, marks = {}) {
  const lines = [];
  const used = new Set();
  const add = (dof, stiffText, soreText) => {
    const who = blame[dof];
    if (!who) return;
    const isSore = who.mode === "sore" || (marks?.[who.id]?.kind === "sore" && !(tightness[who.id] > 0.15));
    if (!isSore && !(tightness[who.id] > 0.15)) return;
    const name = muscleById(who.id)?.name || who.id;
    const line = isSore && soreText ? soreText(name) : stiffText(name);
    if (used.has(line)) return;
    used.add(line);
    lines.push(line);
  };
  for (const side of ["R", "L"]) {
    const word = side === "R" ? "Right" : "Left";
    const hip = `hipFlex.${side}`;
    const knee = `knee.${side}`;
    const ankle = `ankle.${side}`;
    const elev = `shoulderElev.${side}`;
    if (target[hip] < -5 && pose[hip] - target[hip] > 3.5) {
      add(
        hip,
        (name) => `${word} hip: shorter back swing. ${name} is pulling the thigh forward.`,
        (name) => `${word} hip: guarding back swing. Sore ${name} is protecting against stretch.`,
      );
    }
    if (target[hip] > 12 && target[hip] - pose[hip] > 3.5) {
      add(
        hip,
        (name) => `${word} step: shorter forward reach. ${name} is holding the hip back.`,
        (name) => `${word} step: shorter reach to guard. Sore ${name} is limiting stretch.`,
      );
    }
    if (pose[knee] - target[knee] > 3.8 && target[knee] < 22) {
      add(
        knee,
        (name) => `${word} knee: does not straighten fully. ${name} is pulling it bent.`,
        (name) => `${word} knee: stays slightly soft to guard. Sore ${name} is easing stretch.`,
      );
    }
    if (target[ankle] - pose[ankle] > 3.5 && target[ankle] > 0) {
      add(
        ankle,
        (name) => `${word} ankle: the foot lifts less. ${name} is pulling it down.`,
        (name) => `${word} ankle: guarding dorsiflexion. Sore ${name} is easing the stretch.`,
      );
    }
    if (pose[elev] - target[elev] > 3.2) {
      add(
        elev,
        (name) => `${word} shoulder: sits higher. ${name} is pulling it up.`,
        (name) => `${word} shoulder: hiked slightly to guard. Sore ${name} is protecting the neck and shoulder.`,
      );
    }
    const shFlex = `shoulderFlex.${side}`;
    const shAbd = `shoulderAbd.${side}`;
    const shRot = `shoulderRot.${side}`;
    const elb = `elbow.${side}`;
    const wr = `wrist.${side}`;
    if (Math.abs((pose[shFlex] || 0) - (target[shFlex] || 0)) > 3.2) {
      const dir = pose[shFlex] > target[shFlex] ? "forward" : "back";
      add(
        shFlex,
        (name) => `${word} arm: pulled ${dir}. ${name} is shortening across the shoulder.`,
        (name) => `${word} arm: guarding swing. Sore ${name} is limiting shoulder stretch.`,
      );
    }
    if (Math.abs((pose[shAbd] || 0) - (target[shAbd] || 0)) > 3.2) {
      const dir = pose[shAbd] > target[shAbd] ? "outward" : "in toward the side";
      add(
        shAbd,
        (name) => `${word} arm: pulled ${dir}. ${name} is holding the shoulder.`,
        (name) => `${word} arm: held ${dir} to guard. Sore ${name} is avoiding stretch.`,
      );
    }
    if (Math.abs((pose[shRot] || 0) - (target[shRot] || 0)) > 3.2) {
      const dir = pose[shRot] > target[shRot] ? "outward" : "inward";
      add(
        shRot,
        (name) => `${word} shoulder: rotates ${dir}. ${name} is twisting the upper arm.`,
        (name) => `${word} shoulder: guards ${dir}. Sore ${name} is protecting the joint.`,
      );
    }
    if ((pose[elb] || 0) - (target[elb] || 0) > 3.2) {
      add(
        elb,
        (name) => `${word} elbow: stays bent. ${name} is pulling the forearm up.`,
        (name) => `${word} elbow: held softly bent to guard. Sore ${name} is easing stretch.`,
      );
    }
    if ((target[elb] || 0) - (pose[elb] || 0) > 3.2) {
      add(
        elb,
        (name) => `${word} elbow: held straighter. ${name} is pulling the back of the arm.`,
        (name) => `${word} elbow: guarding bend. Sore ${name} is limiting stretch.`,
      );
    }
    if (Math.abs((pose[wr] || 0) - (target[wr] || 0)) > 3.2) {
      const dir = pose[wr] > target[wr] ? "flexed" : "extended";
      add(
        wr,
        (name) => `${word} wrist: pulled ${dir}. ${name} is tightening across the forearm.`,
        (name) => `${word} wrist: guarding motion. Sore ${name} is limiting stretch.`,
      );
    }
  }
  if (Math.abs((pose.headNod || 0) - (target.headNod || 0)) > 2.5 || Math.abs((pose.cervicalFlex || 0) - (target.cervicalFlex || 0)) > 3.0) {
    const key = Math.abs((pose.headNod || 0) - (target.headNod || 0)) > 2.5 ? "headNod" : "cervicalFlex";
    const dir = (pose[key] || 0) < (target[key] || 0) ? "back" : "forward";
    add(
      key,
      (name) => `Neck: tilts ${dir}. ${name} is pulling at the base of the skull.`,
      (name) => `Neck: guarding ${dir}. Sore ${name} is easing stretch.`,
    );
  }
  if (pose.pelvisTilt - target.pelvisTilt > 3.0) {
    add(
      "pelvisTilt",
      (name) => `Pelvis: tips forward. ${name} is pulling the front of the spine.`,
      (name) => `Pelvis: tips forward to compensate. Sore ${name} is guarding against stretch.`,
    );
  }
  if (target.pelvisTilt - pose.pelvisTilt > 3.0) {
    add(
      "pelvisTilt",
      (name) => `Pelvis: tips back. ${name} is pulling the back of the pelvis down.`,
      (name) => `Pelvis: tips back to compensate. Sore ${name} is easing stretch.`,
    );
  }
  if (pose.pelvisObliquity - target.pelvisObliquity > 2.0) {
    add(
      "pelvisObliquity",
      (name) => `Pelvis: the right hip hikes. ${name} is pulling that side up.`,
      (name) => `Pelvis: right hip compensates upward. Sore ${name} is guarding the side.`,
    );
  }
  if (target.pelvisObliquity - pose.pelvisObliquity > 2.0) {
    add(
      "pelvisObliquity",
      (name) => `Pelvis: the left hip hikes. ${name} is pulling that side up.`,
      (name) => `Pelvis: left hip compensates upward. Sore ${name} is guarding the side.`,
    );
  }
  if (target.lumbarFlex - pose.lumbarFlex > 3.0) {
    add(
      "lumbarFlex",
      (name) => `Trunk: leans back. ${name} is holding the spine upright.`,
      (name) => `Trunk: shifts back to guard. Sore ${name} is protecting the back.`,
    );
  }
  if (pose.lumbarFlex - target.lumbarFlex > 3.0) {
    add(
      "lumbarFlex",
      (name) => `Trunk: bends forward a little more. ${name} is pulling the belly.`,
      (name) => `Trunk: eases forward to guard. Sore ${name} is protecting against stretch.`,
    );
  }
  return lines;
}

/**
 * Gentle, organic breathing and micro-sway layered additively on top of the
 * solved rest pose so the figure feels alive while preserving all muscle pulls.
 */
export function idlePose(basePose, seconds) {
  if (!basePose) return basePose;
  const breath = Math.sin(seconds * 1.35);
  const breathLag = Math.sin(seconds * 1.35 - 0.55);
  const sway = Math.sin(seconds * 0.68);
  const pose = { ...basePose };
  pose.lumbarFlex = (pose.lumbarFlex || 0) - breath * 0.65;
  pose.cervicalFlex = (pose.cervicalFlex || 0) + breath * 0.42;
  pose.headNod = (pose.headNod || 0) + breathLag * 0.45;
  pose.pelvisObliquity = (pose.pelvisObliquity || 0) + sway * 0.35;
  pose.lumbarLat = (pose.lumbarLat || 0) - sway * 0.3;
  pose.pelvisRotation = (pose.pelvisRotation || 0) + Math.sin(seconds * 0.45) * 0.4;
  pose.lumbarRot = (pose.lumbarRot || 0) - Math.sin(seconds * 0.45) * 0.3;
  for (const side of ["R", "L"]) {
    pose[`shoulderElev.${side}`] = (pose[`shoulderElev.${side}`] || 0) + breath * 0.85;
    pose[`shoulderRetract.${side}`] = (pose[`shoulderRetract.${side}`] || 0) + breath * 0.6;
    pose[`shoulderAbd.${side}`] = (pose[`shoulderAbd.${side}`] || 0) + breathLag * 0.55;
    pose[`elbow.${side}`] = (pose[`elbow.${side}`] || 0) + breathLag * 0.7;
  }
  return pose;
}

export function easyStride() {
  return "Easy stride.";
}
