/**
 * Smoothness checks for the 3D walk.
 *   node tools/check_smooth.mjs
 */
import { solveFrame, solveRest } from "../js/solver.js";
import { applyBodyProfile } from "../js/fk.js";
import profile from "../data/body-profile.json" with { type: "json" };

applyBodyProfile(profile);

let fails = 0;
const assert = (c, m) => {
  console.log((c ? "PASS " : "FAIL ") + m);
  if (!c) fails++;
};

const N = 120;
function series(fn) {
  const vals = [];
  for (let i = 0; i < N; i++) vals.push(fn(i / N));
  return vals;
}
function stats(vals) {
  let maxStep = 0;
  let maxVelJump = 0;
  const vel = [];
  for (let i = 0; i < N; i++) {
    const prev = vals[(i - 1 + N) % N];
    const next = vals[(i + 1) % N];
    vel.push((next - prev) * N / 2);
    maxStep = Math.max(maxStep, Math.abs(vals[(i + 1) % N] - vals[i]));
  }
  for (let i = 0; i < N; i++) maxVelJump = Math.max(maxVelJump, Math.abs(vel[(i + 1) % N] - vel[i]));
  const seam = Math.abs(vals[0] - vals[N - 1]);
  return { maxStep, maxVelJump, seam };
}

const knee = series((t) => solveFrame(t, {}).pose["knee.R"]);
const hip = series((t) => solveFrame(t, {}).pose["hipFlex.R"]);
const ankle = series((t) => solveFrame(t, {}).pose["ankle.R"]);
const pelvis = series((t) => solveFrame(t, {}).pose.pelvisY);
const ks = stats(knee);
const hs = stats(hip);
const as = stats(ankle);
const ps = stats(pelvis);

assert(ks.seam < 0.15, `knee loop seam ${ks.seam.toFixed(3)} deg`);
assert(hs.seam < 0.15, `hip loop seam ${hs.seam.toFixed(3)} deg`);
assert(ps.seam < 0.002, `pelvisY loop seam ${ps.seam.toFixed(4)} m`);
assert(ks.maxStep < 3.6, `knee max frame step ${ks.maxStep.toFixed(2)} deg over ${N} samples`);
assert(ks.maxVelJump < 80, `knee max velocity jump ${ks.maxVelJump.toFixed(1)} deg/cycle`);
assert(hs.maxStep < 2.0, `hip max frame step ${hs.maxStep.toFixed(2)} deg`);

const at = (t) => solveFrame(t, {}).pose["knee.R"];
assert(at(0.12) > at(0) + 2, `loading bend ${at(0).toFixed(1)} -> ${at(0.12).toFixed(1)} deg`);
assert(at(0.32) < at(0.12) - 4, `mid-stance straighten ${at(0.12).toFixed(1)} -> ${at(0.32).toFixed(1)} deg`);
assert(at(0.32) > 2, `mid-stance knee stays soft (${at(0.32).toFixed(1)} deg)`);
assert(at(0.73) > 45, `swing peak ${at(0.73).toFixed(1)} deg`);
assert(at(0.98) < 16, `terminal swing extends toward heel strike (${at(0.98).toFixed(1)} deg)`);

let minSole = Infinity;
let minBob = 0;
for (let i = 0; i < N; i++) {
  const f = solveFrame(i / N, {});
  minSole = Math.min(minSole, f.soles.R[1], f.soles.L[1]);
  minBob = Math.min(minBob, f.pelvisY - f.standPelvisY);
}
assert(minSole >= -0.001, `no sole below floor (min ${minSole.toFixed(4)})`);
assert(minBob >= -0.032 - 1e-6, `pelvis bob ${minBob.toFixed(4)} m stays within -0.032`);

const rest = solveRest({});
const walk0 = solveFrame(0, {});
console.log(`info stand knee ${rest.pose["knee.R"].toFixed(1)} deg, walk t=0 knee ${walk0.pose["knee.R"].toFixed(1)} deg`);
console.log(`info knee seam ${ks.seam.toFixed(3)} deg, max step ${ks.maxStep.toFixed(2)} deg, max vel jump ${ks.maxVelJump.toFixed(1)}`);
console.log(`info hip seam ${hs.seam.toFixed(3)} deg, ankle seam ${as.seam.toFixed(3)} deg, pelvis seam ${ps.seam.toFixed(4)}`);

console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
