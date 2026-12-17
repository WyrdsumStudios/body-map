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
const SOLE = [448, 1104];

/** Plate row of the standing sole. Positive screen y is down. */
export const GROUND_Y = SOLE[1];
/** About 1.5% of the 1152px body. The pelvis may rise this far, not drop through it. */
export const BOB_UP = 17;
/** The pelvis never sinks more than a few pixels below standing height. */
export const DROP_MAX = 4;

/**
 * SVG degrees. Positive rotation swings a hanging bone toward the face.
 * The stance leg stays nearly straight. Only the swing leg bends, up to about 60°.
 * Stiffness is already in `pose`, so a shorter back swing stays shorter.
 */
export function boneAngles(pose, side, strideT) {
  const u = wrap(strideT);
  const inStance = side === "right" ? u < 0.5 : u >= 0.5;
  const hip = (pose[`hip.${side}.flexion`] || 0) * 0.72;
  let knee = pose[`knee.${side}.flexion`] || 0;
  knee = inStance ? clamp(knee, 0, 15) : clamp(knee, 12, 60);
  const ankle = pose[`ankle.${side}.dorsiflexion`] || 0;
  const phase = side === "left" ? strideT + 0.5 : strideT;
  return {
    hip,
    knee: -knee,
    ankle: ankle * (inStance ? 0.35 : 0.5),
    shoulder: -hip * 0.78,
    elbow: -(20 + Math.sin(phase * Math.PI * 2) * 4),
    kneeFlexion: knee,
  };
}

/**
 * How far to move the whole body, in plate pixels. Positive is down.
 * It follows the stance leg's forward kinematics, then stays inside a
 * gentle bob: up to {@link BOB_UP}px above standing, at most {@link DROP_MAX}px below.
 */
export function pelvisTranslateY(strideT, rightAngles, leftAngles) {
  const stance = wrap(strideT) < 0.5 ? rightAngles : leftAngles;
  const sole = solePoint(stance)[1];
  return clamp(GROUND_Y - sole, -BOB_UP, DROP_MAX);
}

/** One stride sample: both legs, which one is stance, and the pelvis shift. */
export function framePose(t, states) {
  const { pose, hike } = gaitPose(t, states);
  const right = boneAngles(pose, "right", t);
  const left = boneAngles(pose, "left", t);
  const drop = pelvisTranslateY(t, right, left);
  const stance = wrap(t) < 0.5 ? "right" : "left";
  return { pose, hike, right, left, drop, stance };
}

/** Lowest of a few sole samples, in plate pixels before the pelvis shift. */
export function soleY(angles) {
  const samples = [SOLE, [498, 1094], [408, 1098]];
  let lowest = 0;
  for (const sample of samples) {
    const point = footPoint(sample, angles);
    if (point[1] > lowest) lowest = point[1];
  }
  return lowest;
}

function solePoint(angles) {
  return footPoint(SOLE, angles);
}

function footPoint(sample, angles) {
  let point = rotateAround(sample, ANKLE, angles.ankle);
  point = rotateAround(point, KNEE, angles.knee);
  return rotateAround(point, HIP, angles.hip);
}

function wrap(t) {
  return ((t % 1) + 1) % 1;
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
