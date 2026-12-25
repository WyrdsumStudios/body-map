/**
 * Length, passive tension, and moment arms.
 *
 * A muscle is a polyline from origin to insertion. Tightness shortens the
 * length it will tolerate (its slack length) and adds a small resting pull.
 * Past that slack length, tension rises with the square of the stretch, so
 * the first bit of tightness is gentle and the end of a stride is firmer.
 * The pull on a joint is tension times the moment arm, and the moment arm
 * is how much the path length changes when that joint moves.
 */

import { boneName, pathPoint, poseWorldPublic, prepareRig, standingPose } from "./fk.js";
import { MUSCLES } from "./muscles.js";
import { musclePath, musclePathList } from "./muscle-data.js";

const SIDES = ["R", "L"];

let restLengths = null;

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function pathLength(world, spec, side) {
  const pts = spec.points;
  let length = 0;
  let prev = pathPoint(world, pts[0], side);
  for (let i = 1; i < pts.length; i += 1) {
    const next = pathPoint(world, pts[i], side);
    length += dist(prev, next);
    prev = next;
  }
  return length;
}

export function clearRestLengths() {
  restLengths = null;
}

function ensureRest() {
  if (restLengths) return restLengths;
  const world = poseWorldPublic(standingPose());
  restLengths = new Map();
  for (const spec of musclePathList()) {
    for (const side of SIDES) {
      restLengths.set(`${side}:${spec.key}`, pathLength(world, spec, side));
    }
  }
  return restLengths;
}

/** Slack length in meters. Tightness is 0..1. */
export function slackOf(spec, rest, tightness) {
  const drop = spec.slack ?? 0.3;
  return rest * (1.24 - drop * tightness);
}

export function tensionOf(spec, length, rest, tightness) {
  if (tightness <= 0) return 0;
  const slack = slackOf(spec, rest, tightness);
  const stretch = (length - slack) / rest;
  // Stiffness is scaled so a muscle that is actually lengthened can out-pull
  // its resting tone. Tone alone stays a small posture bias.
  const passive = stretch > 0 ? spec.stiffness * 18 * rest * stretch * stretch : 0;
  const tonic = tightness * (spec.tonic || 0) * 0.22;
  return passive + tonic;
}

const UNSIDED = new Set([
  "hipFlex",
  "hipAbd",
  "hipRot",
  "knee",
  "ankle",
  "toe",
  "shoulderElev",
  "shoulderRetract",
  "shoulderFlex",
  "shoulderAbd",
  "shoulderRot",
  "elbow",
  "forearmSup",
  "wrist",
]);

export function resolveDof(name, side) {
  if (name.includes(".")) return name;
  if (UNSIDED.has(name)) return `${name}.${side}`;
  return name;
}

function sidedId(key, side) {
  return `${side === "R" ? "r" : "l"}-${key}`;
}

/**
 * Every sided muscle at this pose: length, tension, and the dofs it crosses.
 * `tightness` maps muscle ids (`r-iliopsoas`) to 0..1.
 */
export function evaluateMuscles(pose, tightness) {
  const world = poseWorldPublic(pose);
  const rests = ensureRest();
  const muscles = [];
  for (const spec of musclePathList()) {
    for (const side of SIDES) {
      const id = sidedId(spec.key, side);
      const amount = Math.max(0, Math.min(1, Number(tightness?.[id]) || 0));
      const rest = rests.get(`${side}:${spec.key}`);
      const length = pathLength(world, spec, side);
      muscles.push({
        id,
        key: spec.key,
        side,
        spec,
        rest,
        length,
        tightness: amount,
        force: tensionOf(spec, length, rest, amount),
        dofs: (spec.dofs || []).map((dof) => resolveDof(dof, side)).filter((dof) => prepareRig().applications.some((app) => app.key === dof)),
      });
    }
  }
  return muscles;
}

/** Meters of path-length change per degree, for one muscle about one dof. */
export function lengthSlope(pose, muscle, dof) {
  const before = pose[dof] || 0;
  const eps = 1;
  pose[dof] = before + eps;
  const longer = pathLength(poseWorldPublic(pose), muscle.spec, muscle.side);
  pose[dof] = before - eps;
  const shorter = pathLength(poseWorldPublic(pose), muscle.spec, muscle.side);
  pose[dof] = before;
  let slope = (longer - shorter) / (2 * eps);
  if (slope > 0.004) slope = 0.004;
  if (slope < -0.004) slope = -0.004;
  return slope;
}

export function musclePolyline(world, spec, side, samples) {
  const source = samples || spec.region || spec.points;
  return source.map((point) => pathPoint(world, point, side));
}

/**
 * Bind-pose region id for each vertex. Returns an array of muscle ids,
 * one per vertex, covering every key in js/muscles.js on both sides.
 */
export function assignRegions(vertices) {
  const world = poseWorldPublic(standingPose());
  const claims = [];
  for (const spec of musclePathList()) {
    if (!MUSCLES[spec.key]) continue;
    for (const side of SIDES) {
      const line = musclePolyline(world, spec, side, spec.region || spec.points);
      claims.push({
        id: sidedId(spec.key, side),
        line,
        radius: spec.regionRadius || 0.05,
        priority: spec.priority || 1,
        color: spec.color || "#e7c4bc",
      });
    }
  }
  const ids = new Array(vertices.length);
  const colors = new Array(vertices.length);
  const fibre = new Float32Array(vertices.length);
  const edge = new Float32Array(vertices.length);
  const coverage = new Float32Array(vertices.length);
  for (let i = 0; i < vertices.length; i += 1) {
    const v = vertices[i];
    let best = null;
    let bestScore = Infinity;
    let secondScore = Infinity;
    let nearest = null;
    let nearestDist = Infinity;
    let secondNearestDist = Infinity;
    let nearestAlong = 0;
    let bestAlong = 0;
    let bestDist = Infinity;
    let bestRadius = 0.05;
    for (const claim of claims) {
      let dist = Infinity;
      let along = 0;
      const line = claim.line;
      let walked = 0;
      for (let s = 0; s < line.length - 1; s += 1) {
        const hit = segmentHit(v, line[s], line[s + 1]);
        if (hit.dist < dist) {
          dist = hit.dist;
          along = walked + hit.travel;
        }
        walked += hit.length;
      }
      if (line.length === 1) dist = Math.hypot(v[0] - line[0][0], v[1] - line[0][1], v[2] - line[0][2]);
      if (dist < nearestDist) {
        secondNearestDist = nearestDist;
        nearestDist = dist;
        nearest = claim;
        nearestAlong = along;
      } else if (dist < secondNearestDist) {
        secondNearestDist = dist;
      }
      if (dist <= claim.radius) {
        const score = dist - claim.priority * 0.008;
        if (score < bestScore) {
          secondScore = bestScore;
          bestScore = score;
          best = claim;
          bestAlong = along;
          bestDist = dist;
          bestRadius = claim.radius;
        } else if (score < secondScore) {
          secondScore = score;
        }
      }
    }
    const winner = best || nearest;
    ids[i] = winner ? winner.id : null;
    colors[i] = winner ? winner.color : "#efe4da";
    fibre[i] = best ? bestAlong : nearestAlong;
    // Boundary seam factor: peaks cleanly right where two neighboring muscles meet
    const margin = best && Number.isFinite(secondScore)
      ? Math.max(0, secondScore - bestScore)
      : Math.max(0, secondNearestDist - nearestDist);
    edge[i] = Math.max(0, 1 - margin / 0.014);
    // Coverage 1 inside muscle territory, fading smoothly to 0 on face/hands/feet
    const dUse = best ? bestDist : nearestDist;
    const rUse = best ? bestRadius : (nearest?.radius || 0.05);
    coverage[i] = Math.max(0, Math.min(1, 1 - (dUse - rUse * 0.95) / 0.045));
  }
  return { ids, colors, fibre, edge, coverage };
}

function segmentHit(point, a, b) {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const length = Math.hypot(abx, aby, abz) || 1;
  const denom = abx * abx + aby * aby + abz * abz || 1;
  let t = ((point[0] - a[0]) * abx + (point[1] - a[1]) * aby + (point[2] - a[2]) * abz) / denom;
  if (t < 0) t = 0;
  if (t > 1) t = 1;
  const x = a[0] + abx * t - point[0];
  const y = a[1] + aby * t - point[1];
  const z = a[2] + abz * t - point[2];
  return { dist: Math.hypot(x, y, z), travel: t * length, length };
}

function segmentDistance(point, a, b) {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const denom = abx * abx + aby * aby + abz * abz || 1;
  let t = ((point[0] - a[0]) * abx + (point[1] - a[1]) * aby + (point[2] - a[2]) * abz) / denom;
  if (t < 0) t = 0;
  if (t > 1) t = 1;
  const x = a[0] + abx * t - point[0];
  const y = a[1] + aby * t - point[1];
  const z = a[2] + abz * t - point[2];
  return Math.hypot(x, y, z);
}

export function colorFor(key) {
  const spec = musclePath(key);
  return spec ? spec.color : "#efe4da";
}

export function knownMuscleIds() {
  const ids = [];
  for (const spec of musclePathList()) {
    ids.push(`r-${spec.key}`, `l-${spec.key}`);
  }
  return ids;
}

export { boneName };
