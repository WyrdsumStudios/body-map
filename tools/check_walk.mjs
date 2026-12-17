/**
 * Checks a stride stays a walk: the pelvis only bobs, the stance knee
 * stays nearly straight, and neither foot goes through the ground.
 *
 *   node tools/check_walk.mjs
 */

import { BOB_UP, DROP_MAX, framePose, GROUND_Y, soleY } from "../js/walk.js";

const FRAMES = 24;

const STIFF = {
  "r-iliopsoas": { kind: "stiff", intensity: 3 },
  "r-rectus-femoris": { kind: "stiff", intensity: 3 },
  "r-biceps-femoris": { kind: "stiff", intensity: 3 },
  "r-semitendinosus": { kind: "stiff", intensity: 3 },
  "r-semimembranosus": { kind: "stiff", intensity: 3 },
};

const errors = [...check("easy", {}), ...check("stiff", STIFF)];
if (errors.length) {
  for (const error of errors) console.error(error);
  process.exit(1);
}
console.log(`ok ${FRAMES} frames, pelvis within ${-BOB_UP}..${DROP_MAX}px, stance knee under 20°, feet on or above y=${GROUND_Y}`);

function check(label, states) {
  const errors = [];
  for (let i = 0; i < FRAMES; i += 1) {
    const t = i / FRAMES;
    const frame = framePose(t, states);
    if (frame.drop < -BOB_UP - 0.01 || frame.drop > DROP_MAX + 0.01) {
      errors.push(`${label} t=${t.toFixed(3)} pelvis drop ${frame.drop.toFixed(2)}px`);
    }
    if (near(t, 0.25) && frame.right.kneeFlexion >= 20) {
      errors.push(`${label} t=${t.toFixed(3)} stance knee ${frame.right.kneeFlexion.toFixed(1)}°`);
    }
    if (near(t, 0.75) && frame.left.kneeFlexion >= 20) {
      errors.push(`${label} t=${t.toFixed(3)} stance knee ${frame.left.kneeFlexion.toFixed(1)}°`);
    }
    for (const side of ["right", "left"]) {
      const foot = soleY(frame[side]) + frame.drop;
      if (foot > GROUND_Y + 2) {
        errors.push(`${label} t=${t.toFixed(3)} ${side} sole ${foot.toFixed(1)} is below the ground`);
      }
    }
    if (near(t, 0.25) || near(t, 0.75)) {
      const side = near(t, 0.25) ? "right" : "left";
      const foot = soleY(frame[side]) + frame.drop;
      if (Math.abs(foot - GROUND_Y) > 6) {
        errors.push(`${label} t=${t.toFixed(3)} stance sole ${foot.toFixed(1)} is not on the ground`);
      }
    }
  }
  return errors;
}

function near(t, target) {
  return Math.abs(t - target) < 1 / (FRAMES * 2);
}
