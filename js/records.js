/**
 * Storage seam for later phases. The phase 1 screen does not write records.
 *
 * A date-coloured pain map, notes, and a Field Record style encrypted sync
 * should all speak this shape, and should stay out of the figure code.
 * `limitedPose` in model.js already accepts `{ [muscleId]: { kind, intensity } }`.
 */

export const RECORD_VERSION = 1;

/**
 * @typedef {Object} BodyRecord
 * @property {string} id
 * @property {string} date   YYYY-MM-DD, local calendar day
 * @property {string} muscleId
 * @property {"stiff"|"sore"|"weak"} kind
 * @property {number} [strength]  Weak only: 0..1, 1 = normal strength (default 0.35)
 * @property {0|1|2|3} intensity
 * @property {string} note
 */

export function createRecord(partial = {}) {
  const record = {
    id: partial.id || "",
    date: partial.date || "",
    muscleId: partial.muscleId || "",
    kind: partial.kind === "sore" || partial.kind === "weak" ? partial.kind : "stiff",
    intensity: clampIntensity(partial.intensity),
    note: partial.note || "",
  };
  if (record.kind === "weak") record.strength = clampStrength(partial.strength);
  return record;
}

/** Strength of a Weak muscle, 0..1. Defaults to 35% when Weak is first tapped. */
export function clampStrength(value) {
  if (value == null || value === "") return 0.35;
  const number = Number(value);
  if (!Number.isFinite(number)) return 0.35;
  return Math.max(0, Math.min(1, number));
}

export function clampIntensity(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return 1;
  return Math.max(0, Math.min(3, number));
}

/** Fold records into the map `limitedPose` expects. Later wins on the same muscle. */
export function statesFromRecords(records) {
  const states = {};
  for (const record of records || []) {
    if (!record || !record.muscleId) continue;
    states[record.muscleId] = {
      kind: record.kind,
      intensity: clampIntensity(record.intensity),
    };
    if (record.kind === "weak") states[record.muscleId].strength = clampStrength(record.strength);
  }
  return states;
}
