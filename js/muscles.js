/**
 * Muscle catalog for Body Map.
 *
 * Ids in the figure are `${side}-${key}`, for example `r-iliopsoas`.
 * `joints` and `gait` are the seam for a later walking animation:
 * nothing in the phase 1 screen reads `gait` except to keep the data
 * next to the muscle it describes.
 *
 * Hip angles elsewhere in the model are signed: positive flexion
 * (thigh forward), negative extension (thigh back). A `tightReduces`
 * entry on `extension` means stiffness eats into that backward range.
 */

export const GROUP_ORDER = [
  "neck",
  "shoulder",
  "chest",
  "arm",
  "abdomen",
  "back",
  "hip",
  "thigh",
  "leg",
];

export const GROUP_LABELS = {
  neck: "Neck",
  shoulder: "Shoulder",
  chest: "Chest",
  arm: "Arm",
  abdomen: "Abdomen",
  back: "Back",
  hip: "Hip",
  thigh: "Thigh",
  leg: "Lower leg",
};

export const MUSCLES = {
  "upper-trapezius": {
    name: "Upper trapezius",
    group: "neck",
    priority: true,
    action: "Lifts the shoulder and tips the head, from the base of the skull out to the shoulder.",
    joints: [
      { joint: "cervical", motion: "extension", role: "agonist" },
      { joint: "cervical", motion: "lateralFlexion", role: "agonist" },
      { joint: "scapula", motion: "elevation", role: "agonist" },
    ],
    gait: {
      tightReduces: [{ joint: "cervical", motion: "flexion", degreesAtFull: 12 }],
    },
  },
  "middle-trapezius": {
    name: "Middle trapezius",
    group: "shoulder",
    action: "Draws the shoulder blade in toward the spine.",
    joints: [{ joint: "scapula", motion: "retraction", role: "agonist" }],
    gait: {},
  },
  "lower-trapezius": {
    name: "Lower trapezius",
    group: "back",
    action: "Draws the shoulder blade down and in toward the spine.",
    joints: [{ joint: "scapula", motion: "depression", role: "agonist" }],
    gait: {},
  },
  sternocleidomastoid: {
    name: "Sternocleidomastoid",
    group: "neck",
    action: "Turns the head to the other side and tilts it toward the same shoulder.",
    joints: [
      { joint: "cervical", motion: "rotation", role: "agonist" },
      { joint: "cervical", motion: "lateralFlexion", role: "agonist" },
    ],
    gait: {
      tightReduces: [{ joint: "cervical", motion: "rotation", degreesAtFull: 15 }],
    },
  },
  "levator-scapulae": {
    name: "Levator scapulae",
    group: "neck",
    priority: true,
    action: "Lifts the shoulder blade and helps bend the neck toward that shoulder.",
    joints: [
      { joint: "scapula", motion: "elevation", role: "agonist" },
      { joint: "cervical", motion: "lateralFlexion", role: "synergist" },
    ],
    gait: {
      tightReduces: [{ joint: "cervical", motion: "rotation", degreesAtFull: 10 }],
    },
  },
  suboccipitals: {
    name: "Suboccipitals",
    group: "neck",
    priority: true,
    action: "Small muscles under the base of the skull that tip the head back and nod it.",
    joints: [
      { joint: "cervical", motion: "extension", role: "agonist" },
      { joint: "cervical", motion: "rotation", role: "synergist" },
    ],
    gait: {
      tightReduces: [{ joint: "cervical", motion: "flexion", degreesAtFull: 8 }],
    },
  },
  "rhomboid-minor": {
    name: "Rhomboid minor",
    group: "shoulder",
    priority: true,
    action: "Pulls the top of the shoulder blade in toward the spine. It sits under trapezius.",
    joints: [{ joint: "scapula", motion: "retraction", role: "agonist" }],
    gait: {},
  },
  "rhomboid-major": {
    name: "Rhomboid major",
    group: "shoulder",
    priority: true,
    action: "Pulls the shoulder blade in toward the spine. It sits under trapezius.",
    joints: [{ joint: "scapula", motion: "retraction", role: "agonist" }],
    gait: {},
  },
  deltoid: {
    name: "Deltoid",
    group: "shoulder",
    action: "Lifts the arm out to the side, and the front and back parts swing it forward or back.",
    joints: [
      { joint: "shoulder", motion: "abduction", role: "agonist" },
      { joint: "shoulder", motion: "flexion", role: "synergist" },
    ],
    gait: {},
  },
  "pectoralis-major": {
    name: "Pectoralis major",
    group: "chest",
    action: "Draws the arm across the chest and helps bring it forward.",
    joints: [
      { joint: "shoulder", motion: "flexion", role: "agonist" },
      { joint: "shoulder", motion: "adduction", role: "agonist" },
    ],
    gait: {},
  },
  "serratus-anterior": {
    name: "Serratus anterior",
    group: "chest",
    action: "Reaches the shoulder blade forward around the ribs and holds it against the chest.",
    joints: [{ joint: "scapula", motion: "protraction", role: "agonist" }],
    gait: {},
  },
  "rectus-abdominis": {
    name: "Rectus abdominis",
    group: "abdomen",
    action: "Bends the trunk forward and helps brace the belly.",
    joints: [{ joint: "lumbar", motion: "flexion", role: "agonist" }],
    gait: {},
  },
  "external-oblique": {
    name: "External oblique",
    group: "abdomen",
    action: "Twists the trunk and bends it to the side, and helps brace the belly.",
    joints: [
      { joint: "lumbar", motion: "rotation", role: "agonist" },
      { joint: "lumbar", motion: "lateralFlexion", role: "agonist" },
    ],
    gait: {},
  },
  iliopsoas: {
    name: "Iliopsoas",
    group: "hip",
    priority: true,
    action: "Lifts the thigh toward the belly and helps the leg swing forward.",
    joints: [
      { joint: "hip", motion: "flexion", role: "agonist" },
      {
        joint: "hip",
        motion: "extension",
        role: "limiter",
        note: "When it is tight, the thigh cannot reach as far behind you.",
      },
    ],
    gait: {
      tightReduces: [{ joint: "hip", motion: "extension", degreesAtFull: 14 }],
      painOn: ["forward-swing", "hip-flexion"],
      lengthensOn: ["back-swing", "hip-extension"],
    },
  },
  "tensor-fasciae-latae": {
    name: "Tensor fasciae latae",
    group: "hip",
    priority: true,
    action: "Helps lift and turn the thigh inward, and steadies the knee through the outer-thigh band.",
    joints: [
      { joint: "hip", motion: "flexion", role: "agonist" },
      { joint: "hip", motion: "abduction", role: "synergist" },
      { joint: "hip", motion: "internalRotation", role: "synergist" },
    ],
    gait: {
      tightReduces: [{ joint: "hip", motion: "extension", degreesAtFull: 6 }],
      painOn: ["forward-swing", "hip-flexion"],
    },
  },
  sartorius: {
    name: "Sartorius",
    group: "thigh",
    action: "The long strap across the front of the thigh. It helps lift the thigh and turn it outward.",
    joints: [
      { joint: "hip", motion: "flexion", role: "agonist" },
      { joint: "hip", motion: "externalRotation", role: "synergist" },
      { joint: "knee", motion: "flexion", role: "synergist" },
    ],
    gait: {
      painOn: ["forward-swing"],
    },
  },
  "rectus-femoris": {
    name: "Rectus femoris",
    group: "thigh",
    priority: true,
    action: "Straightens the knee and helps lift the thigh. It is the middle quad, and it also crosses the hip.",
    joints: [
      { joint: "knee", motion: "extension", role: "agonist" },
      { joint: "hip", motion: "flexion", role: "agonist" },
      { joint: "hip", motion: "extension", role: "limiter" },
    ],
    gait: {
      tightReduces: [
        { joint: "hip", motion: "extension", degreesAtFull: 8 },
        { joint: "knee", motion: "flexion", degreesAtFull: 8 },
      ],
      painOn: ["forward-swing", "hip-flexion"],
    },
  },
  "vastus-lateralis": {
    name: "Vastus lateralis",
    group: "thigh",
    action: "Straightens the knee along the outer front of the thigh.",
    joints: [{ joint: "knee", motion: "extension", role: "agonist" }],
    gait: {},
  },
  "vastus-medialis": {
    name: "Vastus medialis",
    group: "thigh",
    action: "Straightens the knee and guides the kneecap. It is the teardrop above the inner knee.",
    joints: [{ joint: "knee", motion: "extension", role: "agonist" }],
    gait: {},
  },
  "adductor-longus": {
    name: "Adductor longus",
    group: "thigh",
    action: "Draws the thigh inward toward the other leg.",
    joints: [{ joint: "hip", motion: "adduction", role: "agonist" }],
    gait: {},
  },
  gracilis: {
    name: "Gracilis",
    group: "thigh",
    action: "Draws the thigh inward and helps bend the knee. It is the strap on the inner thigh.",
    joints: [
      { joint: "hip", motion: "adduction", role: "agonist" },
      { joint: "knee", motion: "flexion", role: "synergist" },
    ],
    gait: {},
  },
  "tibialis-anterior": {
    name: "Tibialis anterior",
    group: "leg",
    action: "Lifts the foot up and turns the sole inward.",
    joints: [
      { joint: "ankle", motion: "dorsiflexion", role: "agonist" },
      { joint: "ankle", motion: "inversion", role: "synergist" },
    ],
    gait: {},
  },
  "fibularis-longus": {
    name: "Fibularis longus",
    group: "leg",
    action: "Points the foot down and turns the sole outward, along the outer shin.",
    joints: [
      { joint: "ankle", motion: "plantarflexion", role: "synergist" },
      { joint: "ankle", motion: "eversion", role: "agonist" },
    ],
    gait: {},
  },
  "biceps-brachii": {
    name: "Biceps brachii",
    group: "arm",
    action: "Bends the elbow and turns the palm upward.",
    joints: [
      { joint: "elbow", motion: "flexion", role: "agonist" },
      { joint: "forearm", motion: "supination", role: "agonist" },
    ],
    gait: {},
  },
  brachialis: {
    name: "Brachialis",
    group: "arm",
    action: "Bends the elbow. It sits under the biceps.",
    joints: [{ joint: "elbow", motion: "flexion", role: "agonist" }],
    gait: {},
  },
  "triceps-brachii": {
    name: "Triceps brachii",
    group: "arm",
    action: "Straightens the elbow.",
    joints: [{ joint: "elbow", motion: "extension", role: "agonist" }],
    gait: {},
  },
  brachioradialis: {
    name: "Brachioradialis",
    group: "arm",
    action: "Bends the elbow when the thumb is turned up.",
    joints: [{ joint: "elbow", motion: "flexion", role: "agonist" }],
    gait: {},
  },
  "forearm-flexors": {
    name: "Forearm flexors",
    group: "arm",
    action: "Bend the wrist and curl the fingers. This is the group on the palm side of the forearm.",
    joints: [{ joint: "wrist", motion: "flexion", role: "agonist" }],
    gait: {},
  },
  "forearm-extensors": {
    name: "Forearm extensors",
    group: "arm",
    action: "Lift the back of the hand and open the fingers.",
    joints: [{ joint: "wrist", motion: "extension", role: "agonist" }],
    gait: {},
  },
  infraspinatus: {
    name: "Infraspinatus",
    group: "shoulder",
    action: "Turns the arm outward and steadies the back of the shoulder.",
    joints: [{ joint: "shoulder", motion: "externalRotation", role: "agonist" }],
    gait: {},
  },
  "teres-major": {
    name: "Teres major",
    group: "shoulder",
    action: "Draws the arm in toward the body and turns it inward.",
    joints: [
      { joint: "shoulder", motion: "extension", role: "agonist" },
      { joint: "shoulder", motion: "internalRotation", role: "synergist" },
    ],
    gait: {},
  },
  "latissimus-dorsi": {
    name: "Latissimus dorsi",
    group: "back",
    priority: true,
    action: "Draws the arm down and back, and helps the trunk twist.",
    joints: [
      { joint: "shoulder", motion: "extension", role: "agonist" },
      { joint: "shoulder", motion: "adduction", role: "agonist" },
    ],
    gait: {},
  },
  "erector-spinae": {
    name: "Erector spinae",
    group: "back",
    priority: true,
    action: "The long muscles beside the spine. They hold you upright and help you bend backward.",
    joints: [
      { joint: "lumbar", motion: "extension", role: "agonist" },
      { joint: "thoracic", motion: "extension", role: "agonist" },
    ],
    gait: {
      tightReduces: [{ joint: "lumbar", motion: "flexion", degreesAtFull: 12 }],
    },
  },
  "quadratus-lumborum": {
    name: "Quadratus lumborum",
    group: "back",
    priority: true,
    action: "Bends the low back to the side and steadies the pelvis and the lowest rib.",
    joints: [
      { joint: "lumbar", motion: "lateralFlexion", role: "agonist" },
      { joint: "pelvis", motion: "obliquity", role: "synergist" },
    ],
    gait: {
      tightReduces: [{ joint: "lumbar", motion: "lateralFlexion", degreesAtFull: 8 }],
      asymmetry: "one-sided stiffness hikes that side of the pelvis and shortens that side of the stride",
    },
  },
  "gluteus-medius": {
    name: "Gluteus medius",
    group: "hip",
    priority: true,
    action: "Lifts the thigh out to the side and keeps the pelvis level when you stand on one leg.",
    joints: [
      { joint: "hip", motion: "abduction", role: "agonist" },
      { joint: "pelvis", motion: "obliquity", role: "stabilizer" },
    ],
    gait: {
      painOn: ["single-leg-stance"],
      asymmetry: "a weak or sore side lets the opposite hip drop during stance",
    },
  },
  "gluteus-maximus": {
    name: "Gluteus maximus",
    group: "hip",
    priority: true,
    action: "Straightens the hip and powers the leg as it swings behind you.",
    joints: [
      { joint: "hip", motion: "extension", role: "agonist" },
      { joint: "hip", motion: "externalRotation", role: "synergist" },
    ],
    gait: {
      painOn: ["back-swing", "hip-extension"],
    },
  },
  "biceps-femoris": {
    name: "Biceps femoris",
    group: "thigh",
    priority: true,
    action: "Bends the knee and helps swing the leg back. This is the outer hamstring.",
    joints: [
      { joint: "knee", motion: "flexion", role: "agonist" },
      { joint: "hip", motion: "extension", role: "agonist" },
    ],
    gait: {
      tightReduces: [{ joint: "knee", motion: "extension", degreesAtFull: 8 }],
      painOn: ["back-swing", "knee-flexion"],
    },
  },
  semitendinosus: {
    name: "Semitendinosus",
    group: "thigh",
    priority: true,
    action: "Bends the knee and helps swing the leg back. This is the cord of the inner hamstring.",
    joints: [
      { joint: "knee", motion: "flexion", role: "agonist" },
      { joint: "hip", motion: "extension", role: "agonist" },
    ],
    gait: {
      tightReduces: [{ joint: "knee", motion: "extension", degreesAtFull: 8 }],
      painOn: ["back-swing"],
    },
  },
  semimembranosus: {
    name: "Semimembranosus",
    group: "thigh",
    priority: true,
    action: "Bends the knee and helps swing the leg back. This is the deeper inner hamstring.",
    joints: [
      { joint: "knee", motion: "flexion", role: "agonist" },
      { joint: "hip", motion: "extension", role: "agonist" },
    ],
    gait: {
      tightReduces: [{ joint: "knee", motion: "extension", degreesAtFull: 8 }],
      painOn: ["back-swing"],
    },
  },
  gastrocnemius: {
    name: "Gastrocnemius",
    group: "leg",
    priority: true,
    action: "Points the foot down and helps bend the knee. This is the calf bulge.",
    joints: [
      { joint: "ankle", motion: "plantarflexion", role: "agonist" },
      { joint: "knee", motion: "flexion", role: "synergist" },
    ],
    gait: {
      tightReduces: [{ joint: "ankle", motion: "dorsiflexion", degreesAtFull: 10 }],
      painOn: ["push-off"],
    },
  },
  soleus: {
    name: "Soleus",
    group: "leg",
    priority: true,
    action: "Points the foot down from under the calf bulge, whether the knee is bent or straight.",
    joints: [{ joint: "ankle", motion: "plantarflexion", role: "agonist" }],
    gait: {
      tightReduces: [{ joint: "ankle", motion: "dorsiflexion", degreesAtFull: 10 }],
      painOn: ["push-off"],
    },
  },
};

const MOTION_WORDS = {
  flexion: "flexion",
  extension: "extension",
  abduction: "abduction",
  adduction: "adduction",
  lateralFlexion: "side bending",
  rotation: "rotation",
  internalRotation: "inward rotation",
  externalRotation: "outward rotation",
  dorsiflexion: "lifting the foot",
  plantarflexion: "pointing the foot",
  inversion: "turning the sole in",
  eversion: "turning the sole out",
  elevation: "lifting",
  depression: "drawing down",
  retraction: "drawing in",
  protraction: "reaching forward",
  supination: "turning the palm up",
  obliquity: "tilt",
};

export function muscleById(id) {
  if (!id) return null;
  const side = id.startsWith("l-") ? "left" : id.startsWith("r-") ? "right" : "midline";
  const key = id.replace(/^[lr]-/, "");
  const spec = MUSCLES[key];
  if (!spec) return null;
  return { id, key, side, ...spec };
}

export function sideLabel(side) {
  if (side === "left") return "Left";
  if (side === "right") return "Right";
  return "";
}

export function moveLine(muscle) {
  const agonist = (muscle.joints || []).find((joint) => joint.role === "agonist");
  if (!agonist) return "";
  const motion = MOTION_WORDS[agonist.motion] || agonist.motion;
  return `Mainly ${agonist.joint} ${motion}.`;
}
