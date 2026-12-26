import { applyBodyProfile } from "../js/fk.js";
import profile from "../data/body-profile.json" with { type: "json" };
import { solveRest, solveFrame } from "../js/solver.js";
import { knownMuscleIds } from "../js/muscle-model.js";
import { createRecord, statesFromRecords } from "../js/records.js";
applyBodyProfile(profile);
let fails = 0;
const assert = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const f = (x) => x.toFixed(2);
const keys = ["gluteus-maximus", "biceps-femoris", "semitendinosus", "semimembranosus", "gastrocnemius", "soleus"];
const weak = {};
for (const k of keys) for (const s of ["r", "l"]) weak[`${s}-${k}`] = { kind: "weak", intensity: 3, strength: 0.35 };
const ids = knownMuscleIds();
assert(ids.length === 82, `82 sided muscles (${ids.length})`);
const rest = solveRest({}, {});
const wr = solveRest({}, weak);
assert(wr.pose.pelvisTilt > rest.pose.pelvisTilt + 3, `standing pelvisTilt ${f(rest.pose.pelvisTilt)} -> ${f(wr.pose.pelvisTilt)} (delta +${f(wr.pose.pelvisTilt - rest.pose.pelvisTilt)})`);
assert(wr.pose.lumbarFlex < rest.pose.lumbarFlex - 2, `standing lumbarFlex ${f(rest.pose.lumbarFlex)} -> ${f(wr.pose.lumbarFlex)} (delta ${f(wr.pose.lumbarFlex - rest.pose.lumbarFlex)}, more arch)`);
assert(wr.pose["ankle.R"] > rest.pose["ankle.R"] + 1.5, `standing ankle dorsiflexion ${f(rest.pose["ankle.R"])} -> ${f(wr.pose["ankle.R"])}`);
assert(wr.pose["knee.R"] > rest.pose["knee.R"] + 1, `standing knee ${f(rest.pose["knee.R"])} -> ${f(wr.pose["knee.R"])}`);
assert(wr.notes.some((n) => /Weak/.test(n)), `standing weak notes: ${wr.notes.join(" | ")}`);
let walkDiff = 0;
for (let i = 0; i < 24; i++) {
  const a = solveFrame(i / 24, {}, null, {});
  const b = solveFrame(i / 24, {}, null, weak);
  for (const k of ["pelvisTilt", "lumbarFlex", "hipFlex.R", "hipFlex.L", "ankle.R", "ankle.L", "knee.R", "knee.L"]) walkDiff = Math.max(walkDiff, Math.abs(a.pose[k] - b.pose[k]));
  for (const s of ["R", "L"]) assert(b.soles[s][1] >= 0, `weak walk sole ${s} on floor at ${i}`) ;
}
assert(walkDiff > 3, `walk gait changes with weak posterior chain (max joint delta ${f(walkDiff)} deg)`);
const e62 = solveFrame(0.62, {}, null, {});
const w62 = solveFrame(0.62, {}, null, weak);
assert(w62.pose["hipFlex.R"] > e62.pose["hipFlex.R"] + 3, `walk t=0.62 right hip extension ${f(e62.pose["hipFlex.R"])} -> ${f(w62.pose["hipFlex.R"])} (less extension)`);
assert(w62.pose["ankle.R"] > e62.pose["ankle.R"] + 2, `walk t=0.62 right ankle push-off ${f(e62.pose["ankle.R"])} -> ${f(w62.pose["ankle.R"])} (less plantarflexion)`);
console.log("walk weak notes:", w62.notes.join(" | "));
const gm = solveFrame(0.25, {}, null, { "r-gluteus-medius": { kind: "weak", strength: 0.35 } });
const g0 = solveFrame(0.25, {}, null, {});
assert(gm.pose.pelvisObliquity > g0.pose.pelvisObliquity + 1.5, `walk t=0.25 (right stance) weak right glute med obliquity ${f(g0.pose.pelvisObliquity)} -> ${f(gm.pose.pelvisObliquity)}; notes: ${gm.notes.join(" | ")}`);
// strength slider scales the effect
const mild = {}; for (const id of Object.keys(weak)) mild[id] = { kind: "weak", strength: 0.8 };
const mr = solveRest({}, mild);
// Pelvis tilt reaches the rig's 20° anterior-tilt limit for both, so compare the hip drift, which is not capped.
assert(mr.pose.pelvisTilt > rest.pose.pelvisTilt && mr.pose["hipFlex.R"] > rest.pose["hipFlex.R"] && mr.pose["hipFlex.R"] < wr.pose["hipFlex.R"], `80% strength gives a smaller effect (tilt ${f(mr.pose.pelvisTilt)}, hip ${f(mr.pose["hipFlex.R"])}) than 35% (tilt ${f(wr.pose.pelvisTilt)}, hip ${f(wr.pose["hipFlex.R"])})`);
const full = {}; for (const id of Object.keys(weak)) full[id] = { kind: "weak", strength: 1 };
assert(Math.abs(solveRest({}, full).pose.pelvisTilt - rest.pose.pelvisTilt) < 1e-6, "100% strength behaves like normal");
// general rule samples
for (const [k, dof, dir] of [["rectus-abdominis", "lumbarFlex", -1], ["rhomboid-major", "shoulderRetract.R", -1], ["vastus-lateralis", "knee.R", 1], ["middle-trapezius", "shoulderRetract.R", -1]]) {
  const r = solveRest({}, { [`r-${k}`]: { kind: "weak", strength: 0.35 }, [`l-${k}`]: { kind: "weak", strength: 0.35 } });
  const d = r.pose[dof] - rest.pose[dof];
  assert(d * dir > 1, `weak ${k}: ${dof} ${f(rest.pose[dof])} -> ${f(r.pose[dof])}; notes: ${r.notes.join(" | ")}`);
}
// stiff and sore unchanged vs the previous version, except for the standing
// upright counter-balance (pass 7). Expected deltas from that reflex:
//  - standing with a pelvis that tipped forward (stiff hip flexors) now arches
//    the lower back, rounds the upper back a little (new thoracicFlex angle,
//    0 before) and tilts the neck/head back so the eyes stay level, and adds
//    one "Upright balance" note;
//  - every Walk frame, and standing poses where the pelvis did not tip
//    forward (sore marks), stay identical; thoracicFlex stays 0 there.
const backup = await import("/workspace/body-map-pass6-backup/js/solver.js");
const { applyBodyProfile: applyOld } = await import("/workspace/body-map-pass6-backup/js/fk.js");
const stiff = { "r-iliopsoas": 0.8, "r-rectus-femoris": 0.8, "l-erector-spinae": 0.6 };
const stiffMarks = { "r-iliopsoas": { kind: "stiff", intensity: 3 } };
const soreMarks = { "r-biceps-femoris": { kind: "sore", intensity: 3 }, "l-gastrocnemius": { kind: "sore", intensity: 3 } };
const UPRIGHT_KEYS = new Set(["lumbarFlex", "thoracicFlex", "cervicalFlex", "headNod"]);
let maxDiff = 0;
let standDiff = 0;
for (const [t, tight, marks] of [[null, stiff, stiffMarks], [null, {}, soreMarks], [0.3, stiff, stiffMarks], [0.62, {}, soreMarks], [0.62, stiff, {}]]) {
  const now = t == null ? solveRest(tight, marks) : solveFrame(t, tight, null, marks);
  applyOld(profile);
  const old = t == null ? backup.solveRest(tight, marks) : backup.solveFrame(t, tight, null, marks);
  applyBodyProfile(profile);
  const standingReflex = t == null && Boolean(now.upright && now.upright.active);
  // Walk frames were intentionally resmoothed (pass 8): the stance IK that
  // chattered the knees was replaced, and the 3D gait curves are periodic
  // cubics. Standing poses are still compared with the previous version.
  if (t != null) {
    assert((now.pose.thoracicFlex || 0) === 0, "thoracicFlex stays 0 outside standing compensation (t=" + t + ")");
    continue;
  }
  for (const k of Object.keys(now.pose)) {
    if (typeof now.pose[k] !== "number") continue;
    const before = old.pose[k] ?? (k === "thoracicFlex" ? 0 : undefined);
    const d = Math.abs(now.pose[k] - before);
    if (standingReflex && UPRIGHT_KEYS.has(k)) { standDiff = Math.max(standDiff, d); continue; }
    maxDiff = Math.max(maxDiff, d);
  }
  if (t != null || !standingReflex) assert((now.pose.thoracicFlex || 0) === 0, "thoracicFlex stays 0 outside standing compensation (t=" + t + ")");
  if (t != null) continue;
  const nowNotes = now.notes.filter((n) => !n.startsWith("Upright balance:"));
  if (JSON.stringify(nowNotes) !== JSON.stringify(old.notes)) { console.log("notes differ", now.notes, old.notes); maxDiff = 99; }
  if (standingReflex) assert(now.notes.some((n) => n.startsWith("Upright balance:")), "standing stiff pose carries the upright balance note");
}
assert(maxDiff < 1e-9, "standing stiff/sore poses identical to previous version, apart from the upright reflex (walk frames intentionally resmoothed) (max diff " + maxDiff + ")");
assert(standDiff > 1, "standing stiff hip flexors now counter-balance upright (largest spine/neck change " + f(standDiff) + " deg)");
// records persistence
const rec = createRecord({ muscleId: "r-soleus", kind: "weak" });
assert(rec.kind === "weak" && rec.strength === 0.35, "weak record keeps kind and defaults to 35% strength");
const round = JSON.parse(JSON.stringify([createRecord({ muscleId: "l-soleus", kind: "weak", strength: 0.2 }), createRecord({ muscleId: "r-soleus", kind: "sore" })]));
const st = statesFromRecords(round);
assert(st["l-soleus"].kind === "weak" && st["l-soleus"].strength === 0.2 && st["r-soleus"].kind === "sore", "saved weak marks reload with strength; sore unchanged");
console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
