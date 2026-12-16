/**
 * Skeleton and gait model for later phases.
 *
 * Phase 1 does not animate. A later walk cycle should drive these joints,
 * then pass the pose through `limitedPose` together with stiffness records
 * (`js/records.js`) so a tight right hip flexor shortens right hip extension
 * and a one-sided mark makes the stride asymmetric.
 *
 * Signed degrees from anatomical neutral:
 *   hip       +flexion (thigh forward), −extension (thigh back)
 *   knee      +flexion, 0 is straight
 *   ankle     +dorsiflexion, −plantarflexion
 *   lumbar    +flexion, −extension; lateralFlexion and rotation are separate
 *   cervical  +flexion, −extension; lateralFlexion and rotation are separate
 *   shoulder  +flexion, −extension; abduction is separate and positive
 *   elbow     +flexion, 0 is straight
 *   pelvis    anteriorTilt +, obliquity + means the right side is higher
 */

export const JOINTS = {
  hip: {
    flexion: { min: -20, max: 120 },
    abduction: { min: -25, max: 45 },
    internalRotation: { min: -45, max: 40 },
  },
  knee: {
    flexion: { min: 0, max: 140 },
  },
  ankle: {
    dorsiflexion: { min: -45, max: 20 },
  },
  lumbar: {
    flexion: { min: -25, max: 60 },
    lateralFlexion: { min: -25, max: 25 },
    rotation: { min: -10, max: 10 },
  },
  thoracic: {
    flexion: { min: -20, max: 45 },
    rotation: { min: -35, max: 35 },
  },
  cervical: {
    flexion: { min: -60, max: 50 },
    lateralFlexion: { min: -45, max: 45 },
    rotation: { min: -80, max: 80 },
  },
  shoulder: {
    flexion: { min: -50, max: 180 },
    abduction: { min: 0, max: 180 },
  },
  elbow: {
    flexion: { min: 0, max: 145 },
  },
  pelvis: {
    anteriorTilt: { min: -15, max: 20 },
    obliquity: { min: -10, max: 10 },
    rotation: { min: -8, max: 8 },
  },
  scapula: {
    elevation: { min: -20, max: 40 },
    retraction: { min: -20, max: 25 },
  },
};

/** Parent links for a future rig. Sided bones exist as left and right. */
export const SKELETON = [
  { bone: "pelvis", parent: null },
  { bone: "lumbar", parent: "pelvis" },
  { bone: "thoracic", parent: "lumbar" },
  { bone: "cervical", parent: "thoracic" },
  { bone: "skull", parent: "cervical" },
  { bone: "femur", parent: "pelvis", sided: true },
  { bone: "tibia", parent: "femur", sided: true },
  { bone: "foot", parent: "tibia", sided: true },
  { bone: "humerus", parent: "thoracic", sided: true },
  { bone: "forearm", parent: "humerus", sided: true },
  { bone: "hand", parent: "forearm", sided: true },
];

/**
 * One stride, right heel strike at t = 0. Values are degrees.
 * The left leg uses the same curve half a cycle later.
 * hip is signed flexion. knee is flexion. ankle is signed dorsiflexion.
 */
export const WALK_CYCLE = {
  frames: [
    { t: 0.0, hip: 25, knee: 8, ankle: 0 },
    { t: 0.1, hip: 20, knee: 18, ankle: -6 },
    { t: 0.3, hip: 4, knee: 8, ankle: 8 },
    { t: 0.5, hip: -8, knee: 14, ankle: -10 },
    { t: 0.62, hip: -16, knee: 45, ankle: -22 },
    { t: 0.8, hip: 18, knee: 65, ankle: 0 },
    { t: 1.0, hip: 25, knee: 8, ankle: 0 },
  ],
};

function lerp(a, b, u) {
  return a + (b - a) * u;
}

function sampleFrames(frames, t) {
  const wrapped = ((t % 1) + 1) % 1;
  for (let i = 0; i < frames.length - 1; i += 1) {
    const a = frames[i];
    const b = frames[i + 1];
    if (wrapped >= a.t && wrapped <= b.t) {
      const u = (wrapped - a.t) / (b.t - a.t || 1);
      return {
        hip: lerp(a.hip, b.hip, u),
        knee: lerp(a.knee, b.knee, u),
        ankle: lerp(a.ankle, b.ankle, u),
      };
    }
  }
  return { ...frames[0] };
}

/** Pose keys are `joint.side.motion`, for example `hip.right.flexion`. */
export function walkPose(t) {
  const right = sampleFrames(WALK_CYCLE.frames, t);
  const left = sampleFrames(WALK_CYCLE.frames, t + 0.5);
  return {
    "hip.right.flexion": right.hip,
    "knee.right.flexion": right.knee,
    "ankle.right.dorsiflexion": right.ankle,
    "hip.left.flexion": left.hip,
    "knee.left.flexion": left.knee,
    "ankle.left.dorsiflexion": left.ankle,
    "pelvis.midline.rotation": Math.sin(t * Math.PI * 2) * 4,
    "pelvis.midline.obliquity": Math.sin(t * Math.PI * 2) * 3,
  };
}

/**
 * Clamp a pose using stiffness on muscle records.
 *
 * `states` is `{ [muscleId]: { kind: "stiff"|"sore", intensity: 0..3 } }`.
 * Intensity 3 applies the full `degreesAtFull` from that muscle's gait block.
 * Soreness does not change range here; a later phase can use it for colour
 * and for shortening the painful part of the stride.
 *
 * Hip `extension` limits raise the lower bound of signed hip flexion
 * (the leg cannot reach as far back). Knee `extension` limits raise the
 * lower bound of knee flexion, so the knee does not fully straighten.
 */
export function limitedPose(pose, states, muscles) {
  const next = { ...pose };
  const floors = {};
  const ceilings = {};

  for (const [id, state] of Object.entries(states || {})) {
    if (!state || state.kind !== "stiff") continue;
    const intensity = Math.max(0, Math.min(3, Number(state.intensity) || 0));
    if (!intensity) continue;
    const muscle = muscles[id] || muscles[id.replace(/^[lr]-/, "")];
    const cuts = muscle && muscle.gait && muscle.gait.tightReduces;
    if (!cuts) continue;
    const side = id.startsWith("l-") ? "left" : id.startsWith("r-") ? "right" : "midline";
    const scale = intensity / 3;
    for (const cut of cuts) {
      const amount = cut.degreesAtFull * scale;
      const key = poseKey(cut.joint, side, cut.motion);
      if (isLowerBoundCut(cut)) floors[key] = (floors[key] || 0) + amount;
      else ceilings[key] = (ceilings[key] || 0) + amount;
    }
  }

  for (const [key, value] of Object.entries(next)) {
    let number = value;
    if (floors[key]) {
      const floor = rangeFor(key).min + floors[key];
      if (number < floor) number = floor;
    }
    if (ceilings[key]) {
      const ceiling = rangeFor(key).max - ceilings[key];
      if (number > ceiling) number = ceiling;
    }
    next[key] = number;
  }
  return next;
}

function poseKey(joint, side, motion) {
  if (joint === "hip" && motion === "extension") return `hip.${side}.flexion`;
  if (joint === "knee" && motion === "extension") return `knee.${side}.flexion`;
  if (joint === "ankle" && motion === "dorsiflexion") return `ankle.${side}.dorsiflexion`;
  return `${joint}.${side}.${motion}`;
}

function isLowerBoundCut(cut) {
  return (
    (cut.joint === "hip" && cut.motion === "extension") ||
    (cut.joint === "knee" && cut.motion === "extension") ||
    (cut.joint === "ankle" && cut.motion === "dorsiflexion")
  );
}

function rangeFor(key) {
  const [joint, , motion] = key.split(".");
  const spec = JOINTS[joint] && JOINTS[joint][motion];
  return spec || { min: -180, max: 180 };
}
