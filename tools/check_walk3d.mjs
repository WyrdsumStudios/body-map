/**
 * Samples the 3D walk and checks the skeleton, not the pixels.
 * Pelvis height stays near standing, the stance knee stays nearly straight
 * at mid-stance, and neither sole drops through the floor.
 *
 *   node tools/check_walk3d.mjs
 */

import { MUSCLES } from "../js/muscles.js";
import { musclePathList } from "../js/muscle-data.js";
import { solveFrame } from "../js/solver.js";

const keys = new Set(Object.keys(MUSCLES));
const paths = new Set(musclePathList().map((muscle) => muscle.key));
const missing = [...keys].filter((key) => !paths.has(key));
if (missing.length) throw new Error(`Missing muscle paths: ${missing.join(", ")}`);

const stiff = {
  "r-iliopsoas": 0.8,
  "r-rectus-femoris": 0.8,
  "r-biceps-femoris": 0.8,
  "r-semitendinosus": 0.8,
  "r-semimembranosus": 0.8,
};

function frames(tightness) {
  const out = [];
  for (let i = 0; i < 24; i += 1) out.push(solveFrame(i / 24, tightness));
  return out;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function finite(frame) {
  for (const value of [frame.pelvisY, frame.knees.R, frame.knees.L, frame.hips.R, frame.hips.L, frame.soles.R[1], frame.soles.L[1]]) {
    if (!Number.isFinite(value)) throw new Error(`non-finite pose at t=${frame.t}`);
  }
}

function checkSet(label, tightness, kneeLimit) {
  const set = frames(tightness);
  const stand = set[0].standPelvisY;
  for (const frame of set) {
    finite(frame);
    const bob = frame.pelvisY - stand;
    assert(bob <= 0.02 && bob >= -0.032, `${label} pelvis bob ${bob.toFixed(3)} at t=${frame.t.toFixed(2)}`);
    assert(frame.soles.R[1] >= 0.0, `${label} right sole ${frame.soles.R[1].toFixed(3)} at t=${frame.t.toFixed(2)}`);
    assert(frame.soles.L[1] >= 0.0, `${label} left sole ${frame.soles.L[1].toFixed(3)} at t=${frame.t.toFixed(2)}`);
  }
  const midR = solveFrame(0.25, tightness);
  const midL = solveFrame(0.75, tightness);
  assert(midR.knees.R < kneeLimit, `${label} right stance knee ${midR.knees.R.toFixed(1)}`);
  assert(midL.knees.L < kneeLimit, `${label} left stance knee ${midL.knees.L.toFixed(1)}`);
  assert(midR.knees.L > 35, `${label} swing knee ${midR.knees.L.toFixed(1)}`);
  assert(Math.abs(midR.soles.R[1] - midR.standPelvisY) > 0 || midR.soles.R[1] < 0.03, "stance sole planted");
  assert(midR.soles.R[1] < 0.03, `${label} stance sole not down (${midR.soles.R[1].toFixed(3)})`);
  return set;
}

// The MakeHuman feet are a little longer than the first mannequin, so the
// planted stance knee sits a couple of degrees higher. It is still the
// straight leg; the swing knee stays up near 60°.
const easy = checkSet("easy", {}, 22);
const held = checkSet("stiff", stiff, 24);
const easyBack = solveFrame(0.62, {});
const stiffBack = solveFrame(0.62, stiff);
assert(
  stiffBack.hips.R > easyBack.hips.R + 4,
  `back swing did not shorten (${stiffBack.hips.R.toFixed(1)} vs ${easyBack.hips.R.toFixed(1)})`,
);
assert(stiffBack.notes.length > 0, "stiff walk produced no caption");

const ql = solveFrame(0.25, { "r-quadratus-lumborum": 0.9 });
assert(ql.pose.pelvisObliquity > solveFrame(0.25, {}).pose.pelvisObliquity + 2, "QL did not hike the hip");
const trap = solveFrame(0.25, { "r-upper-trapezius": 0.9 });
assert(trap.pose["shoulderElev.R"] > 4, "upper trapezius did not lift the shoulder");

let worst = 0;
for (let i = 1; i < easy.length; i += 1) {
  worst = Math.max(worst, Math.abs(easy[i].hips.R - easy[i - 1].hips.R));
}
assert(worst < 22, `easy hip jumped ${worst.toFixed(1)}° between frames`);

console.log(`ok 24 frames, pelvis bob within -0.032..0.02 m, stance knee under the limit, soles on or above the floor`);
console.log(`easy midstance knee ${solveFrame(0.25, {}).knees.R.toFixed(1)}°, stiff back-swing hip ${stiffBack.hips.R.toFixed(1)}° (easy ${easyBack.hips.R.toFixed(1)}°)`);
console.log(stiffBack.notes.join(" "));
