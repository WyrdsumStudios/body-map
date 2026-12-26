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

import { poseWorldPublic, prepareRig, quatRot, solePoint, standingPose } from "./fk.js";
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


/**
 * Smooth 3D walk curves. The flat side-view puppet keeps the original
 * keyframes in model.js; the 3D figure uses these periodic cubic curves so
 * the knees follow a natural double wave without velocity kinks.
 *
 * Right heel strike at t = 0. Knee: slightly bent at heel strike, soft
 * loading bend, gentle mid-stance straighten without locking, nearly
 * straight into toe-off, then the swing bend and a smooth extension back
 * into the next heel strike.
 */
const SMOOTH_WALK = [
  { t: 0.0, hip: 16, knee: 11, ankle: 4 },
  { t: 0.12, hip: 11, knee: 16, ankle: -2 },
  { t: 0.32, hip: 2, knee: 5, ankle: 8 },
  { t: 0.5, hip: -11, knee: 7, ankle: -8 },
  { t: 0.62, hip: -15, knee: 40, ankle: -18 },
  { t: 0.73, hip: 4, knee: 62, ankle: 0 },
  { t: 0.88, hip: 15, knee: 24, ankle: 4 },
  { t: 1.0, hip: 16, knee: 11, ankle: 4 },
];

function sampleSmoothWalk(t) {
  const keys = SMOOTH_WALK;
  const n = keys.length - 1;
  const h = [];
  for (let i = 0; i < n; i += 1) h.push(keys[i + 1].t - keys[i].t);
  const wrapped = wrap(t);
  const out = {};
  for (const field of ["hip", "knee", "ankle"]) {
    const y = keys.map((key) => key[field]);
    const d = [];
    for (let i = 0; i < n; i += 1) d.push((y[i + 1] - y[i]) / (h[i] || 1));
    const tangent = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const prev = (i - 1 + n) % n;
      const dp = d[prev];
      const dn = d[i];
      if (dp * dn <= 0) tangent[i] = 0;
      else {
        const w1 = 2 * h[i] + h[prev];
        const w2 = h[i] + 2 * h[prev];
        tangent[i] = (w1 + w2) / (w1 / dp + w2 / dn);
      }
    }
    let i = 0;
    while (i < n - 1 && wrapped > keys[i + 1].t) i += 1;
    const u = (wrapped - keys[i].t) / (h[i] || 1);
    const u2 = u * u;
    const u3 = u2 * u;
    const next = (i + 1) % n;
    out[field] =
      (2 * u3 - 3 * u2 + 1) * y[i] +
      (u3 - 2 * u2 + u) * h[i] * tangent[i] +
      (-2 * u3 + 3 * u2) * y[i + 1] +
      (u3 - u2) * h[i] * tangent[next];
  }
  return out;
}

/** Target degrees for one moment of the walk, before muscles pull. */
export function gaitTarget(t) {
  const right = sampleSmoothWalk(t);
  const left = sampleSmoothWalk(t + 0.5);
  const hipR = right.hip;
  const hipL = left.hip;
  const ankleR = right.ankle;
  const ankleL = left.ankle;
  const kneeR = right.knee;
  const kneeL = left.knee;
  const pose = standingPose();
  const trunk = restTrunk();
  Object.assign(pose, {
    "hipFlex.R": hipR,
    "hipFlex.L": hipL,
    "knee.R": kneeR,
    "knee.L": kneeL,
    "ankle.R": ankleR,
    "ankle.L": ankleL,
    "toe.R": Math.min(0, ankleR) * 0.4,
    "toe.L": Math.min(0, ankleL) * 0.4,
    pelvisRotation: Math.sin(t * Math.PI * 2) * 4,
    pelvisObliquity: Math.sin(t * Math.PI * 2) * 3,
    pelvisTilt: trunk.pelvisTilt,
    lumbarFlex: trunk.lumbarFlex,
    lumbarLat: -Math.sin(t * Math.PI * 2) * 3 * 0.35,
    lumbarRot: -Math.sin(t * Math.PI * 2) * 4 * 0.7,
    cervicalFlex: trunk.cervicalFlex,
    cervicalRot: Math.sin(t * Math.PI * 2) * 4 * 0.32,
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

function sideWeakness(marks, side, keys) {
  const tag = side === "R" ? "r" : "l";
  let weak = 0;
  for (const key of keys) weak = Math.max(weak, weaknessOfMark(marks, `${tag}-${key}`));
  return weak;
}

const POSTERIOR_HIP = ["gluteus-maximus", "biceps-femoris", "semitendinosus", "semimembranosus"];
const CALVES = ["gastrocnemius", "soleus"];

/**
 * Whole-body compensations for weak muscles that the joint pulls alone
 * do not show: a pelvis that tips forward also deepens the lumbar arch,
 * and soft calves let the knees sit a little bent.
 */
function weakCompensations(pose, marks) {
  if (!marks) return;
  let posterior = 0;
  for (const side of ["R", "L"]) {
    posterior = Math.max(posterior, sideWeakness(marks, side, POSTERIOR_HIP));
    const calf = sideWeakness(marks, side, CALVES);
    if (calf > 0) {
      const knee = `knee.${side}`;
      pose[knee] = clamp((pose[knee] || 0) + 4.5 * calf, romFor(knee).min, romFor(knee).max);
    }
  }
  if (posterior > 0) {
    const extraTilt = Math.max(0, (pose.pelvisTilt || 0) - restTrunk().pelvisTilt);
    // About half a degree of extra lumbar arch per degree of extra anterior tilt.
    pose.lumbarFlex = clamp((pose.lumbarFlex || 0) - Math.min(6, extraTilt * 0.55) * Math.min(1, posterior / 0.5),
      romFor("lumbarFlex").min, romFor("lumbarFlex").max);
  }
}


const THORACIC_ROM = { min: -20, max: 45 };

/** Forward pitch of a bone's long axis, degrees. Positive leans toward the front. */
function bonePitch(world, name) {
  const up = quatRot(world[name].quat, [0, 1, 0]);
  return (Math.atan2(up[2], up[1]) * 180) / Math.PI;
}

function sagittalMetrics(pose) {
  const world = poseWorldPublic(pose);
  // The pelvis does not slide forward or back in standing, while the feet
  // swing forward when the hips flex, so the pelvis is the balance reference.
  const baseZ = world.pelvis.pos[2];
  return {
    thoracicPitch: bonePitch(world, "thoracic"),
    skullPitch: bonePitch(world, "skull"),
    headAhead: world.skull.pos[2] - baseZ,
    chestAhead: world.cervical.pos[2] - baseZ,
  };
}

function restStandingPose() {
  const pose = standingPose();
  const trunk = restTrunk();
  pose.pelvisTilt = trunk.pelvisTilt;
  pose.lumbarFlex = trunk.lumbarFlex;
  pose.cervicalFlex = trunk.cervicalFlex;
  pose["shoulderFlex.R"] = trunk.shoulderFlex;
  pose["shoulderFlex.L"] = trunk.shoulderFlex;
  pose["shoulderAbd.R"] = trunk.shoulderAbd;
  pose["shoulderAbd.L"] = trunk.shoulderAbd;
  pose["elbow.R"] = 12;
  pose["elbow.L"] = 12;
  pose.thoracicFlex = 0;
  return pose;
}

/**
 * Standing righting reflex.
 *
 * When the pelvis tips forward, the spine above it would tip forward too,
 * like a diving board. A standing person instead stacks an S-curve on top:
 * the lower back arches back over the pelvis (lower ribs flare), the upper
 * back rounds forward a little, and the neck and head tilt back so the eyes
 * stay level and the head stays over the feet.
 *
 * Only the extra forward lean beyond her resting posture is corrected, so
 * neutral standing is untouched. Returns how much correcting happened.
 */
function uprightCompensation(pose) {
  pose.thoracicFlex = pose.thoracicFlex || 0;
  const restPose = restStandingPose();
  const rest = sagittalMetrics(restPose);
  const before = sagittalMetrics(pose);
  const extraTilt = (pose.pelvisTilt || 0) - (restPose.pelvisTilt || 0);
  const forwardLean = before.thoracicPitch - rest.thoracicPitch;
  const idle = { active: false, amount: 0, extraTilt, lumbarArch: 0, thoracicRound: 0, neckBack: 0, before, after: before, rest };
  // Needs a pelvis that tipped forward and a trunk that is leaning forward with it.
  if (extraTilt < 1.2 || forwardLean < 1.2) return idle;

  const start = { lumbarFlex: pose.lumbarFlex || 0, cervicalFlex: pose.cervicalFlex || 0, headNod: pose.headNod || 0 };
  // Upper back rounds forward a little: about a third of the extra tilt, up to 5°.
  const round = Math.min(5, forwardLean * 0.32);
  pose.thoracicFlex = clamp(round, THORACIC_ROM.min, THORACIC_ROM.max);

  const lumbarRoom = romFor("lumbarFlex");
  const setLumbar = (value) => { pose.lumbarFlex = clamp(value, lumbarRoom.min, lumbarRoom.max); };
  // Leave the upper chest leaning forward a little (the rounded upper back),
  // so the neck has to tilt back to keep the eyes level.
  const chestLead = Math.min(3.2, pose.thoracicFlex * 0.6);
  // 1° of lumbar extension takes about 1° off the thoracic pitch.
  setLumbar(start.lumbarFlex - (forwardLean + pose.thoracicFlex - chestLead));
  for (let i = 0; i < 4; i += 1) {
    const err = sagittalMetrics(pose).thoracicPitch - (rest.thoracicPitch + chestLead);
    if (Math.abs(err) < 0.05) break;
    setLumbar(pose.lumbarFlex - err);
  }
  // Head stacking is done by the pitch target above: bringing the chest back
  // over the pelvis carries the head back with it. Pulling the head all the
  // way to its resting spot would straighten the upper back and neck again.

  // Neck and head tilt back so the gaze returns to its resting level.
  const levelHead = () => {
    for (let i = 0; i < 4; i += 1) {
      const err = sagittalMetrics(pose).skullPitch - rest.skullPitch;
      if (Math.abs(err) < 0.05) break;
      const cervRoom = romFor("cervicalFlex");
      const nodRoom = romFor("headNod");
      pose.cervicalFlex = clamp((pose.cervicalFlex || 0) - err * 0.65, cervRoom.min, cervRoom.max);
      pose.headNod = clamp((pose.headNod || 0) - err * 0.35, nodRoom.min, nodRoom.max);
    }
  };
  levelHead();
  // Re-check stacking once the head has tilted back, then level again.
  // If the head still sits well ahead of its resting place over the pelvis,
  // arch a little more, but keep the slight chest lead so the S-curve stays.
  for (let i = 0; i < 3; i += 1) {
    const ahead = sagittalMetrics(pose).headAhead - rest.headAhead;
    if (ahead < 0.03) break;
    const next = clamp(pose.lumbarFlex - clamp((ahead - 0.025) * 110, 0, 1.5), lumbarRoom.min, lumbarRoom.max);
    if (Math.abs(next - pose.lumbarFlex) < 1e-4) break;
    pose.lumbarFlex = next;
    levelHead();
  }

  // The reflex never bends the lower back forward past where the muscles left it.
  if (pose.lumbarFlex > start.lumbarFlex) {
    pose.lumbarFlex = start.lumbarFlex;
    levelHead();
  }
  const after = sagittalMetrics(pose);
  const lumbarArch = start.lumbarFlex - (pose.lumbarFlex || 0);
  const neckBack = (start.cervicalFlex - (pose.cervicalFlex || 0)) + (start.headNod - (pose.headNod || 0));
  const amount = clamp(forwardLean / 12, 0, 1);
  return {
    active: lumbarArch > 0.8 || neckBack > 0.8,
    amount,
    extraTilt,
    lumbarArch,
    thoracicRound: pose.thoracicFlex,
    neckBack,
    before,
    after,
    rest,
  };
}

/** Muscles working overtime to hold the upright S-curve, 0..1 each. */
function compensationLoads(upright) {
  const loads = {};
  if (!upright || !upright.active) return loads;
  const erector = clamp(0.18 + upright.lumbarArch * 0.035, 0, 0.72);
  const neck = clamp(0.14 + Math.max(0, upright.neckBack) * 0.04, 0, 0.62);
  for (const side of ["r", "l"]) {
    if (upright.lumbarArch > 0.8) loads[side + "-erector-spinae"] = erector;
    if (upright.neckBack > 0.45) {
      loads[side + "-suboccipitals"] = neck;
      loads[side + "-upper-trapezius"] = neck * 0.8;
    }
  }
  return loads;
}

const UPRIGHT_NOTE = "Upright balance: lower back arches and ribs flare to keep you upright over your pelvis, while the upper back rounds a little and the neck counter-tilts so your eyes stay level (erector spinae and neck extensors working overtime).";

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
      const weak = muscle.weakForce > 0.4;
      if (muscle.force < 0.4 && !weak) continue;
      for (const dof of muscle.dofs) {
        if (!(dof in grad)) continue;
        const slope = lengthSlope(pose, muscle, dof);
        // A weak muscle pulls the opposite way: its missing holding force
        // lets gravity and the opposing muscles drift the joint away from
        // the direction this muscle normally pulls.
        let pull = weak ? -muscle.weakForce * slope : muscle.force * slope;
        // Weak hip extensors tip the pelvis; the thigh itself only drifts
        // forward a little, so standing stays upright and the hands stay clear.
        if (weak && dof.startsWith("hipFlex.")) pull *= 0.4;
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
function hipPull(side, angle, tightness, marks = {}) {
  const pose = standingPose();
  pose[`hipFlex.${side}`] = angle;
  pose.pelvisTilt = restTrunk().pelvisTilt;
  const muscles = evaluateMuscles(pose, tightness, marks);
  let pull = 0;
  const dof = `hipFlex.${side}`;
  for (const muscle of muscles) {
    if (!muscle.dofs.includes(dof)) continue;
    if (muscle.weakForce > 0.4) {
      pull -= muscle.weakForce * lengthSlope(pose, muscle, dof);
      continue;
    }
    if (muscle.force < 0.4) continue;
    pull += muscle.force * lengthSlope(pose, muscle, dof);
  }
  return pull;
}

function weaknessOfMark(marks, id) {
  const mark = marks?.[id];
  if (!mark || mark.kind !== "weak") return 0;
  const raw = Number(mark.strength);
  const strength = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0.35;
  return 1 - strength;
}

/** Weak push-off: soft calves cannot drive the foot back, so the stride shortens. */
function pushOffScale(side, marks) {
  const tag = side === "R" ? "r" : "l";
  let weak = 0;
  for (const key of ["gastrocnemius", "soleus"]) {
    weak = Math.max(weak, weaknessOfMark(marks, `${tag}-${key}`));
  }
  return 1 - 0.22 * weak;
}

function stepOffsets(tightness, marks = {}) {
  // A negative pull at a flexed hip means something is holding the thigh back.
  const forwardR = hipPull("R", 22, tightness, marks);
  const forwardL = hipPull("L", 22, tightness, marks);
  // A positive pull at an extended hip means something is pulling the thigh forward.
  const backR = hipPull("R", -14, tightness, marks);
  const backL = hipPull("L", -14, tightness, marks);
  const scale = (pull, resistSign) => {
    const resist = resistSign * pull;
    if (resist <= 0) return 1;
    return clamp(1 - resist * 0.55, 0.58, 1);
  };
  const pushR = pushOffScale("R", marks);
  const pushL = pushOffScale("L", marks);
  const offsets = {
    R: { forward: 0.072 * scale(forwardR, 1) * pushR, back: 0.058 * scale(backR, -1) * pushR, pullF: forwardR, pullB: backR },
    L: { forward: 0.072 * scale(forwardL, 1) * pushL, back: 0.058 * scale(backL, -1) * pushL, pullF: forwardL, pullB: backL },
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
  weakCompensations(pose, marks);
  const upright = uprightCompensation(pose);
  const compensation = compensationLoads(upright);
  const preferred = { ...pose };
  pose.pelvisY = standingPelvisY();
  // Keep standing feet naturally flat and level on the floor
  const soleR = soleOf(pose, "R");
  const soleL = soleOf(pose, "L");
  const lowest = Math.min(soleR[1], soleL[1]);
  pose.pelvisY += prepareRig().floor - lowest;
  // Keep the bob inside the walk check's gentle range. The clamp only trims
  // about a millimetre at the deepest contact, so the sole stays visually down.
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
  const notes = describe(pose, target, blame, tightness, marks, upright);
  return {
    t: 0,
    pose,
    target,
    blame,
    tensions,
    guarding,
    activity,
    compensation,
    upright,
    muscles,
    pelvisY: pose.pelvisY,
    standPelvisY: standingPelvisY(),
    knees: { R: pose["knee.R"], L: pose["knee.L"] },
    hips: { R: pose["hipFlex.R"], L: pose["hipFlex.L"] },
    ankles: { R: pose["ankle.R"], L: pose["ankle.L"] },
    soles: { R: solePoint(world, "R"), L: solePoint(world, "L") },
    notes,
  };
}

export function solveFrame(t, tightness = {}, prev = null, marks = {}) {
  void prev;
  const target = gaitTarget(t);
  const { pose: balanced, blame } = balance(target, tightness, marks);
  const pose = balanced;
  weakCompensations(pose, marks);
  const preferred = copyPose(pose);
  const scales = stepOffsets(tightness, marks);
  const stand = standingPelvisY();
  pose.pelvisY = stand;

  // Ground the walk by the lowest sole, not by re-solving the stance knee.
  // The old stance IK pinned the foot and then hunted between hip, knee,
  // ankle and pelvis height, which made the stance knee chatter and snapped
  // the leg when stance and swing swapped. The joint curves are already
  // periodic and smooth, so the knees stay on them. Dropping the pelvis so
  // the lower sole rests on the floor keeps contact continuous: at heel
  // strike and toe-off the two soles are close in height, so switching which
  // foot is lowest does not pop the body.
  pose.pelvisY = stand;
  const soleR = soleOf(pose, "R");
  const soleL = soleOf(pose, "L");
  const lowest = Math.min(soleR[1], soleL[1]);
  pose.pelvisY += prepareRig().floor - lowest;
  // Keep the bob inside the walk check's gentle range. The clamp only trims
  // about a millimetre at the deepest contact, so the sole stays visually down.
  pose.pelvisY = Math.max(pose.pelvisY, stand - 0.032);
  // A weak calf shortens push-off. Ease that leg's ankle a little toward
  // neutral during its late stance, scaled by the same push-off factor.
  for (const side of ["R", "L"]) {
    const phase = stancePhase(t, side);
    if (phase == null || phase < 0.62) continue;
    const push = pushOffScale(side, marks);
    if (push >= 0.999) continue;
    const u = (phase - 0.62) / 0.38;
    const ease = u * u * (3 - 2 * u);
    const ankle = `ankle.${side}`;
    pose[ankle] += (0 - pose[ankle]) * (1 - push) * 0.55 * ease;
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

function describe(pose, target, blame, tightness, marks = {}, upright = null) {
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
  // When the righting reflex arched the lower back, the arch is the
  // compensation, not a muscle leaning the trunk back.
  if (target.lumbarFlex - pose.lumbarFlex > 3.0 && !(upright && upright.active)) {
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
  lines.push(...weakNotes(pose, target, marks, blame));
  if (upright && upright.active) lines.push(UPRIGHT_NOTE);
  return lines;
}

function listNames(names) {
  if (names.length <= 1) return names.join("");
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

/** Plain-English notes for muscles marked Weak. */
function weakNotes(pose, target, marks, blame) {
  const lines = [];
  if (!marks) return lines;
  const weakIds = Object.keys(marks).filter((id) => marks[id] && marks[id].kind === "weak" && weaknessOfMark(marks, id) > 0.02);
  if (!weakIds.length) return lines;
  const keyOf = (id) => id.replace(/^[rl]-/, "");
  const sidesOf = (keys) => {
    const sides = new Set();
    for (const id of weakIds) if (keys.includes(keyOf(id))) sides.add(id.startsWith("l-") ? "L" : "R");
    return sides;
  };
  const namesOf = (keys, side = null) => {
    const names = [];
    for (const id of weakIds) {
      if (!keys.includes(keyOf(id))) continue;
      if (side && (id.startsWith("l-") ? "L" : "R") !== side) continue;
      const base = muscleById(id)?.name || id;
      const name = base.replace(/, (right|left)$/i, "");
      if (!names.includes(name)) names.push(name);
    }
    return names;
  };
  const tiltDelta = (pose.pelvisTilt || 0) - (target.pelvisTilt || 0);
  const lumbarDelta = (pose.lumbarFlex || 0) - (target.lumbarFlex || 0);
  const postSides = sidesOf(POSTERIOR_HIP);
  if (postSides.size && tiltDelta > 1.5) {
    const names = namesOf(POSTERIOR_HIP);
    const sideWord = postSides.size === 2 ? "" : (postSides.has("R") ? " on the right" : " on the left");
    const arch = lumbarDelta < -1 ? " and the lower back arches more" : "";
    lines.push(`Pelvis: tilts further forward${arch}. Weak ${listNames(names)}${sideWord} ${names.length > 1 ? "let" : "lets"} the pelvis tip forward.`);
  }
  const absNames = namesOf(["rectus-abdominis", "external-oblique"]);
  if (absNames.length && (lumbarDelta < -1.5 || tiltDelta > 1.5) && !postSides.size) {
    lines.push(`Trunk: the lower back arches more. Weak ${listNames(absNames)} no longer ${absNames.length > 1 ? "hold" : "holds"} the pelvis and spine steady.`);
  } else if (absNames.length && lumbarDelta < -1.5 && tiltDelta <= 1.5) {
    lines.push(`Trunk: the lower back arches more. Weak ${listNames(absNames)} ${absNames.length > 1 ? "stop" : "stops"} holding the trunk steady.`);
  }
  const isWalk = target && (Math.abs(target["hipFlex.R"] || 0) > 0.5 || Math.abs(target["hipFlex.L"] || 0) > 0.5 || Math.abs(target["knee.R"] || 0) > 0.5);
  if (isWalk) {
    for (const side of ["R", "L"]) {
      const word = side === "R" ? "Right" : "Left";
      const hip = `hipFlex.${side}`;
      if (sideWeakness(marks, side, POSTERIOR_HIP) > 0 && target[hip] < -5 && pose[hip] - target[hip] > 3) {
        const names = namesOf(POSTERIOR_HIP, side);
        lines.push(`${word} hip: pushes back less. Weak ${listNames(names)} ${names.length > 1 ? "cannot" : "cannot"} drive hip extension, so the back swing is shorter.`);
      }
    }
    const gmed = sidesOf(["gluteus-medius"]);
    for (const side of gmed) {
      const other = side === "R" ? "left" : "right";
      const drop = side === "R"
        ? pose.pelvisObliquity - target.pelvisObliquity
        : target.pelvisObliquity - pose.pelvisObliquity;
      if (drop > 1.5) {
        lines.push(`Pelvis: the ${other} hip drops while standing on the ${side === "R" ? "right" : "left"} leg. Weak ${side === "R" ? "right" : "left"} Gluteus medius cannot hold the pelvis level.`);
      }
    }
  } else {
    const gmed = sidesOf(["gluteus-medius"]);
    if (gmed.size === 1 && Math.abs(pose.pelvisObliquity - target.pelvisObliquity) > 1.5) {
      const side = gmed.has("R") ? "right" : "left";
      const other = side === "right" ? "left" : "right";
      lines.push(`Pelvis: shifts and the ${other} hip sits lower. Weak ${side} Gluteus medius is not holding that side level.`);
    }
  }
  for (const side of ["R", "L"]) {
    const calf = sideWeakness(marks, side, CALVES);
    if (calf <= 0) continue;
    const word = side === "R" ? "Right" : "Left";
    const names = namesOf(CALVES, side);
    const ankle = `ankle.${side}`;
    if (!isWalk) {
      if (pose[ankle] - target[ankle] > 1) {
        lines.push(`${word} ankle: lets the shin drift forward. Weak ${listNames(names)} ${names.length > 1 ? "give" : "gives"} less ankle support, so the knee sits softer.`);
      }
    } else if (target[ankle] < -6 && pose[ankle] - target[ankle] > 2) {
      lines.push(`${word} ankle: pushes off less. Weak ${listNames(names)} ${names.length > 1 ? "give" : "gives"} a softer push-off and a shorter stride.`);
    }
    if (lines.length > 7) break;
  }
  // Any other weak muscle: describe the joint that drifted furthest from its target.
  const covered = new Set([...POSTERIOR_HIP, ...CALVES, "gluteus-medius", "rectus-abdominis", "external-oblique"]);
  const others = weakIds.filter((id) => !covered.has(keyOf(id)));
  if (others.length && lines.length < 6) {
    let best = null;
    for (const [dof, who] of Object.entries(blame || {})) {
      if (!who || who.mode !== "weak" || !others.includes(who.id)) continue;
      const delta = Math.abs((pose[dof] || 0) - (target[dof] || 0));
      if (delta > 1.5 && (!best || delta > best.delta)) best = { dof, id: who.id, delta };
    }
    if (best) {
      const name = (muscleById(best.id)?.name || best.id);
      lines.push(`${jointPhrase(best.dof)} drifts away from where ${name} normally holds it, because that muscle is weak.`);
    }
  }
  return lines.slice(0, 6);
}

function jointPhrase(dof) {
  const [name, side] = dof.split(".");
  const word = side === "R" ? "Right " : side === "L" ? "Left " : "";
  const labels = {
    shoulderRetract: "shoulder: the shoulder blade",
    shoulderElev: "shoulder",
    shoulderFlex: "shoulder",
    shoulderAbd: "shoulder",
    shoulderRot: "shoulder",
    elbow: "elbow",
    wrist: "wrist",
    forearmSup: "forearm",
    knee: "knee",
    ankle: "ankle",
    hipFlex: "hip",
    hipAbd: "hip",
    hipRot: "hip",
    lumbarFlex: "Trunk: the lower back",
    lumbarLat: "Trunk",
    pelvisTilt: "Pelvis",
    pelvisObliquity: "Pelvis",
    cervicalFlex: "Neck",
    headNod: "Head",
  };
  const label = labels[name] || name;
  if (label.includes(":")) return label;
  return `${word}${label}`.replace(/^(\w)/, (c) => c.toUpperCase());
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
