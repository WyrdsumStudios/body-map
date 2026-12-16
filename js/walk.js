/**
 * Turns the side-view puppet with the gait model.
 *
 * `walkPose` and `limitedPose` stay the source of the joint curves.
 * A few stride effects are applied afterwards because the walk cycle
 * never reaches the bound `limitedPose` would clamp: a tight hamstring
 * keeps the knee bent and shortens the forward reach, a tight calf
 * lifts the toes less, a tight quadratus lumborum hikes that hip, and
 * tight erector spinae lean the trunk back.
 */

import { MUSCLES } from "./muscles.js";
import { limitedPose, walkPose } from "./model.js";

export const DEFAULT_STRIDE_MS = 1100;

const PHRASES = {
  "hip.extension": (side) => `${side} hip: shorter back swing`,
  "knee.extension": (side) => `${side} knee: does not straighten fully`,
  "knee.reach": (side) => `${side} step: shorter forward reach`,
  "ankle.dorsiflexion": (side) => `${side} ankle: less toe lift`,
  "lumbar.flexion": (side) => `${side} trunk: less forward bend`,
  "lumbar.lateralFlexion": (side) => `${side} pelvis: that hip hikes`,
};

/** Pose plus the pixel hike of each hip (positive lifts that hip). */
export function gaitPose(t, states) {
  const pose = limitedPose(walkPose(t), states, muscleTable(states));
  const hike = { right: 0, left: 0 };
  for (const [id, state] of stiffEntries(states)) {
    const scale = state.intensity / 3;
    const side = limbSide(id);
    for (const cut of cutsOf(id)) {
      const amount = cut.degreesAtFull * scale;
      if (cut.joint === "knee" && cut.motion === "extension") {
        pose[`knee.${side}.flexion`] += amount;
        pose[`hip.${side}.flexion`] -= amount * 0.45;
      } else if (cut.joint === "ankle" && cut.motion === "dorsiflexion") {
        pose[`ankle.${side}.dorsiflexion`] -= amount * 0.55;
      } else if (cut.joint === "lumbar" && cut.motion === "lateralFlexion") {
        hike[side] += 10 * scale;
        const sign = side === "right" ? 1 : -1;
        pose["pelvis.midline.obliquity"] += sign * 4 * scale;
      } else if (cut.joint === "lumbar" && cut.motion === "flexion") {
        pose["lumbar.midline.flexion"] = (pose["lumbar.midline.flexion"] || 0) - 6 * scale;
      }
    }
  }
  return { pose, hike };
}

/** Plain sentences, grouped so three hamstrings read as one line. */
export function changeLines(states) {
  const groups = new Map();
  for (const [id] of stiffEntries(states)) {
    const side = sideWord(id);
    const name = muscleName(id);
    const keys = new Set();
    for (const cut of cutsOf(id)) {
      const key = `${cut.joint}.${cut.motion}`;
      if (PHRASES[key]) keys.add(key);
      if (cut.joint === "knee" && cut.motion === "extension") keys.add("knee.reach");
    }
    for (const key of keys) {
      const label = PHRASES[key](side);
      if (!groups.has(label)) groups.set(label, []);
      const names = groups.get(label);
      if (!names.includes(name)) names.push(name);
    }
  }
  return [...groups.entries()].map(([label, names]) => `${label} from tight ${joinNames(names)}`);
}

/**
 * True while this muscle is doing the part of the stride that loads it.
 * `sample` is one side of a pose: { hip, knee, ankle } in model degrees.
 */
export function muscleWorking(id, sample) {
  const muscle = resolveMuscle(id);
  const tags = new Set([
    ...((muscle && muscle.gait && muscle.gait.painOn) || []),
    ...((muscle && muscle.gait && muscle.gait.lengthensOn) || []),
  ]);
  if (!tags.size || !sample) return false;
  if ((tags.has("forward-swing") || tags.has("hip-flexion")) && sample.hip > 10) return true;
  if ((tags.has("back-swing") || tags.has("hip-extension")) && sample.hip < -4) return true;
  if (tags.has("knee-flexion") && sample.knee > 36) return true;
  if (tags.has("push-off") && sample.ankle < -8) return true;
  if (tags.has("single-leg-stance") && sample.hip < 8 && sample.hip > -12) return true;
  return false;
}

const HIP = [456, 604];
const KNEE = [450, 784];
const ANKLE = [462, 1012];

/** The sole sits on this plate row. The body drops so the stance foot meets it. */
export const GROUND_Y = 1108;

/**
 * SVG degrees. Positive rotation swings a hanging bone toward the face.
 * Stiffness is already in `pose`, so a shorter back swing stays shorter.
 * Knee flexion stays near 34° while the thigh is still behind, so the heel
 * lifts a little at toe-off, then rises to about 60° once the thigh is through.
 */
export function boneAngles(pose, side, t) {
  let hip = pose[`hip.${side}.flexion`] || 0;
  let knee = pose[`knee.${side}.flexion`] || 0;
  const ankle = pose[`ankle.${side}.dorsiflexion`] || 0;
  const through = clamp((hip + 4) / 16, 0, 1);
  const kneeCap = 34 + through * 28;
  knee = Math.min(Math.max(knee, 6), kneeCap);
  hip *= 0.86;
  const hipSvg = hip;
  const kneeSvg = -knee;
  // Stance sole stays level with the ground. Swing keeps the model's ankle.
  const flatAnkle = -(hipSvg + kneeSvg);
  const modelAnkle = ankle * 0.55;
  const ankleSvg = flatAnkle * (1 - through) + modelAnkle * through;
  const shoulder = -hipSvg * 0.78;
  const elbow = -(20 + Math.sin(t * Math.PI * 2) * 4);
  return { hip: hipSvg, knee: kneeSvg, ankle: ankleSvg, shoulder, elbow };
}

/** Lowest sole sample after the leg rotations, in plate pixels. */
export function soleY(angles) {
  const samples = [[498, 1092], [456, 1102], [408, 1096]];
  let lowest = 0;
  for (const sample of samples) {
    let point = rotateAround(sample, ANKLE, angles.ankle);
    point = rotateAround(point, KNEE, angles.knee);
    point = rotateAround(point, HIP, angles.hip);
    if (point[1] > lowest) lowest = point[1];
  }
  return lowest;
}

function rotateAround(point, pivot, degrees) {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const x = point[0] - pivot[0];
  const y = point[1] - pivot[1];
  return [pivot[0] + x * cos - y * sin, pivot[1] + x * sin + y * cos];
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function trunkSway(pose) {
  return (pose["pelvis.midline.rotation"] || 0) * 0.4 + (pose["lumbar.midline.flexion"] || 0);
}

function muscleTable(states) {
  const table = {};
  for (const id of Object.keys(states || {})) {
    const muscle = resolveMuscle(id);
    if (muscle) table[id] = muscle;
  }
  return table;
}

function stiffEntries(states) {
  return Object.entries(states || {}).filter(([, state]) => state && state.kind === "stiff" && state.intensity > 0);
}

function cutsOf(id) {
  const muscle = resolveMuscle(id);
  return (muscle && muscle.gait && muscle.gait.tightReduces) || [];
}

function resolveMuscle(id) {
  if (!id) return null;
  return MUSCLES[id] || MUSCLES[id.replace(/^[lr]-/, "")] || null;
}

function muscleName(id) {
  const muscle = resolveMuscle(id);
  return muscle ? muscle.name.toLowerCase() : id;
}

function limbSide(id) {
  return id.startsWith("l-") ? "left" : "right";
}

function sideWord(id) {
  return id.startsWith("l-") ? "Left" : "Right";
}

function joinNames(names) {
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}
