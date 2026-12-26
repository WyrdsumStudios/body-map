/**
 * Parametric body size.
 *
 * Measurements are centimetres in data/body-profile.json. The sliders
 * edit a copy of that file. BASE_PROFILE is the unscaled mesh, so the
 * file's numbers reshape it. Walk joint curves stay the same. The resting
 * pelvic tilt and lumbar arch come from profile.posture, and a tight hip
 * flexor still pulls that tilt further forward.
 *
 * Height and leg length scale bone translations. Bust, waist, hips and the
 * limb girths scale the distance of each vertex and each muscle attachment
 * out from the bone, which is what the moment arm is made of.
 */

// Measured off the unscaled MakeHuman mesh. Ratios are profile ÷ these.
export const BASE_PROFILE = {
  height: 168,
  biacromialCm: 33,
  bust: 91,
  underbust: 70,
  waist: 70,
  hips: 93,
  thigh: 56,
  calf: 35.4,
  upperArm: 31,
  inseam: 70,
  legLength: 87,
  fat: 50,
};

// Default male measurements (data/body-profile-male.json): the male
// mannequin's own proportions, scaled from its 168 cm mesh to 180 cm.
export const MALE_PROFILE = {
  height: 180,
  biacromialCm: 35.4,
  bust: 97.5,
  underbust: 75,
  waist: 75,
  hips: 99.6,
  thigh: 60,
  calf: 37.9,
  upperArm: 33.2,
  inseam: 75,
  legLength: 93.2,
  fat: 50,
};

export const SHAPE_FIELDS = [
  ["height", "Height", 150, 185, 0.5],
  ["biacromialCm", "Shoulders", 32, 48, 0.5],
  ["bust", "Bust", 75, 120, 0.5],
  ["underbust", "Underbust", 65, 105, 0.5],
  ["waist", "Waist", 58, 110, 0.5],
  ["hips", "Hips", 80, 130, 0.5],
  ["thigh", "Thigh", 42, 78, 0.5],
  ["calf", "Calf", 28, 50, 0.5],
  ["upperArm", "Upper arm", 22, 42, 0.5],
  ["inseam", "Inseam", 68, 90, 0.5],
  ["legLength", "Leg length", 74, 100, 0.5],
  ["fat", "Body fat", 0, 100, 1],
];

function ratio(profile, key) {
  return Number(profile[key]) / BASE_PROFILE[key];
}

/** Fat 50 leaves girth alone. 0 is leaner, 100 is fuller. */
export function fatScale(profile) {
  const fat = Math.max(0, Math.min(100, Number(profile.fat)));
  return 0.84 + (fat / 100) * 0.32;
}

/**
 * Per-bone length, width and girth multipliers against the default mesh.
 * Length moves joints. Girth moves the surface and the muscle offsets.
 */
export function shapeScales(profile) {
  const height = ratio(profile, "height");
  const leg = ratio(profile, "legLength");
  const inseam = ratio(profile, "inseam");
  const torso = (Number(profile.height) - Number(profile.legLength)) / (BASE_PROFILE.height - BASE_PROFILE.legLength);
  const shoulder = ratio(profile, "biacromialCm");
  const hips = ratio(profile, "hips");
  const fat = fatScale(profile);
  const bust = ratio(profile, "bust") * fat;
  const underbust = ratio(profile, "underbust") * fat;
  const waistRatio = ratio(profile, "waist") * fat;
  // The soft belly sits forward of the ribs. A smaller waist pulls it back.
  const belly = Math.max(0, waistRatio - 0.96) * 0.22;
  // Pelvis girth already carries hip circumference; keep glute offset at 0 so side profile stays natural.
  const glute = 0;
  const girth = {
    pelvis: hips * fat,
    lumbar: ratio(profile, "waist") * fat,
    thoracic: bust * 0.65 + underbust * 0.35,
    cervical: height,
    skull: height,
    clavicle: fat,
    humerus: ratio(profile, "upperArm") * fat,
    forearm: height * fat,
    hand: height,
    femur: ratio(profile, "thigh") * fat,
    tibia: ratio(profile, "calf") * fat,
    foot: height,
    toes: height,
  };
  const length = {
    pelvis: torso,
    lumbar: torso,
    thoracic: torso,
    cervical: torso,
    skull: height,
    clavicle: 1 + (shoulder - 1) * 0.08,
    humerus: height,
    forearm: height,
    hand: height,
    femur: leg,
    tibia: leg,
    foot: inseam,
    toes: inseam,
  };
  // Shoulder width moves the shoulder joints out. Hip circumference is a
  // girth, so it does not also push the hip joints apart.
  // biacromial 40 vs the mesh's 33 used to push the shoulders well past the
  // ribcage and open a gap under the arms. Keep most of the measured width,
  // but do not stretch the shoulder joints that far out.
  const shoulderBlend = 1 + (shoulder - 1) * 0.08;
  const width = {
    clavicle: shoulderBlend,
    humerus: shoulderBlend,
  };
  return { height, leg, torso, shoulder, hips, fat, bust, underbust, belly, glute, girth, length, width };
}

export function profileFromForm(root, base = {}) {
  const profile = { ...base, units: "cm" };
  for (const [key] of SHAPE_FIELDS) {
    const input = root.querySelector(`[data-shape="${key}"]`);
    profile[key] = input ? Number(input.value) : (profile[key] ?? BASE_PROFILE[key]);
  }
  return profile;
}

export function downloadProfile(profile, filename = "body-profile.json") {
  const text = `${JSON.stringify({ units: "cm", note: "Measured centimetres for Body Map.", ...profile }, null, 2)}\n`;
  const blob = new Blob([text], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
  if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
  return text;
}
