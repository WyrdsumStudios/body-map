import { PLATES } from "./plates.js?v=13";
import { GROUP_LABELS, GROUP_ORDER, moveLine, muscleById, MUSCLES, sideLabel } from "./muscles.js";
import { limitedPose, walkPose } from "./model.js";
import { clampStrength, createRecord, statesFromRecords } from "./records.js";
import { changeLines, DEFAULT_STRIDE_MS, framePose, GROUND_Y, muscleWorking, trunkSway } from "./walk.js";
import { applyBodyShape, mountBody, setBodyActive, setBodyCamera, setBodyLook, setBodyModel, setBodyPose } from "./body3d.js?v=32";
import { solveFrame, solveRest } from "./solver.js?v=32";
import { BASE_PROFILE, MALE_PROFILE, SHAPE_FIELDS, downloadProfile, profileFromForm } from "./body-shape.js?v=32";

const NS = "http://www.w3.org/2000/svg";

const SEGMENT = { 1: "trunk", 2: "upper-arm", 3: "forearm", 4: "thigh", 5: "shank", 6: "foot" };
// These sit under the hanging hand on the plate, so the occupancy map
// would pin them to the forearm. They belong to the hip and the trunk.
const SEGMENT_OVERRIDE = {
  "tensor-fasciae-latae": "thigh",
  "gluteus-medius": "thigh",
  "quadratus-lumborum": "trunk",
};
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const state = {
  surface: "body",
  layer: "muscles",
  view: "front",
  camera: "three",
  facing: "right",
  selected: null,
  listOpen: window.matchMedia("(min-width: 960px)").matches,
  walk: false,
  playing: false,
  strideMs: DEFAULT_STRIDE_MS,
  walkT: 0,
  frozen: false,
  records: [],
  tightness: {},
  debug: false,
  body: "female",
};

// Each body model keeps its own measurements, so editing one never
// overwrites the other. The female profile keeps its original storage key.
const SHAPE_STORE = { female: "body-map-shape", male: "body-map-shape-male" };
const SHAPE_FILE = { female: "data/body-profile.json", male: "data/body-profile-male.json" };
const profiles = { female: null, male: null };
const profileFiles = { female: null, male: null };

let appliedCamera = null;
let lastPose = null;
let bodyResult = null;

let puppet = null;
let occupancy = null;
let rig = null;
let raf = 0;
let lastTick = 0;

const figureHost = document.getElementById("figure");
const bodyHost = document.getElementById("body-view");
const detailHost = document.getElementById("detail");
const listHost = document.getElementById("muscle-list");
const listToggle = document.getElementById("list-toggle");
const viewLabel = document.getElementById("view-label");
const sideToggle = document.getElementById("side-toggle");

restore();
bindControls();
bindServiceWorker();
checkModel();
loadPuppet();
mountBody(bodyHost, (id) => select(id));
if (state.body === "male") setBodyModel("male");
loadShape();
render();

function readSavedProfile(kind) {
  try {
    const saved = JSON.parse(localStorage.getItem(SHAPE_STORE[kind]) || "null");
    if (saved && typeof saved === "object") {
      if (saved.biacromialCm == null && saved.shoulderWidth != null) saved.biacromialCm = saved.shoulderWidth;
      return saved;
    }
  } catch {
    /* private mode */
  }
  return null;
}

function defaultProfile(kind) {
  const base = kind === "male" ? MALE_PROFILE : BASE_PROFILE;
  return { ...base, ...(profileFiles[kind] || {}) };
}

function currentProfile(kind) {
  const saved = readSavedProfile(kind);
  if (saved) return { ...defaultProfile(kind), ...saved };
  return profiles[kind] ? { ...profiles[kind] } : defaultProfile(kind);
}

function loadShape() {
  const panel = document.getElementById("body-shape");
  const params = new URLSearchParams(location.search);
  if (params.get("shape") === "1") panel.hidden = false;
  Promise.all(
    ["female", "male"].map((kind) =>
      fetch(SHAPE_FILE[kind])
        .then((response) => response.json())
        .then((file) => {
          profileFiles[kind] = file;
        })
        .catch(() => {}),
    ),
  ).finally(() => {
    profiles.female = currentProfile("female");
    profiles.male = currentProfile("male");
    showShapeFor(state.body);
  });
}

function showShapeFor(kind) {
  const profile = profiles[kind] || defaultProfile(kind);
  profiles[kind] = profile;
  buildShape(document.getElementById("shape-fields"), profile, kind);
  applyBodyShape(profile);
  syncBody();
}

function buildShape(fields, profile, kind = state.body) {
  fields.replaceChildren();
  const fallback = kind === "male" ? MALE_PROFILE : BASE_PROFILE;
  for (const [key, label, min, max, step] of SHAPE_FIELDS) {
    const row = document.createElement("label");
    row.className = "shape-row";
    const name = document.createElement("span");
    // On the male figure the chest measurements read as chest, not bust.
    name.textContent = kind === "male" && key === "bust" ? "Chest" : kind === "male" && key === "underbust" ? "Lower chest" : label;
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(profile[key] ?? fallback[key]);
    input.dataset.shape = key;
    input.setAttribute("aria-label", name.textContent);
    const read = document.createElement("span");
    read.textContent = input.value;
    input.addEventListener("input", () => {
      read.textContent = input.value;
      const next = profileFromForm(document.getElementById("body-shape"), profile);
      profiles[kind] = next;
      try {
        localStorage.setItem(SHAPE_STORE[kind], JSON.stringify(next));
      } catch {
        /* private mode */
      }
      if (kind !== state.body) return;
      applyBodyShape(next);
      syncBody();
    });
    row.append(name, input, read);
    fields.appendChild(row);
  }
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem("body-map-ui") || "{}");
    if (saved.surface === "body" || saved.surface === "flat") state.surface = saved.surface;
    if (saved.camera === "three" || saved.camera === "front" || saved.camera === "side" || saved.camera === "back") {
      state.camera = saved.camera;
    }
    if (saved.layer === "base" || saved.layer === "muscles") state.layer = saved.layer;
    if (saved.tightness && typeof saved.tightness === "object") state.tightness = saved.tightness;
    if (saved.view === "front" || saved.view === "side" || saved.view === "back") state.view = saved.view;
    if (saved.facing === "left" || saved.facing === "right") state.facing = saved.facing;
    if (Array.isArray(saved.records)) state.records = saved.records.map((record) => createRecord(record));
    for (const record of state.records) {
      if (state.tightness[record.muscleId] == null) state.tightness[record.muscleId] = tightnessPreset(record.kind);
    }
  } catch {
    /* private mode */
  }
  const params = new URLSearchParams(location.search);
  if (params.get("surface") === "flat" || params.get("surface") === "body") state.surface = params.get("surface");
  if (params.get("layer") === "base" || params.get("layer") === "muscles") state.layer = params.get("layer");
  if (params.get("view") === "front" || params.get("view") === "side" || params.get("view") === "back") {
    state.view = params.get("view");
  }
  if (params.get("facing") === "left" || params.get("facing") === "right") state.facing = params.get("facing");
  if (params.has("marks")) {
    state.records = params
      .get("marks")
      .split(",")
      .filter(Boolean)
      .map((item) => {
        const [muscleId, kind, intensity] = item.split(":");
        // Weak marks may carry strength as a percentage: r-soleus:weak:35
        if (kind === "weak") return createRecord({ muscleId, kind, intensity: 3, strength: intensity ? Number(intensity) / 100 : undefined });
        return createRecord({ muscleId, kind, intensity: intensity || 3 });
      });
    state.tightness = {};
    for (const record of state.records) state.tightness[record.muscleId] = tightnessPreset(record.kind);
  }
  if (params.get("walk") === "1") {
    state.walk = true;
    if (state.surface === "flat") state.view = "side";
  }
  if (params.has("t")) {
    state.walk = true;
    if (state.surface === "flat") state.view = "side";
    state.walkT = Number(params.get("t")) || 0;
    state.frozen = true;
  }
  if (params.get("play") === "1" && !reduceMotion.matches && !state.frozen) {
    state.walk = true;
    state.playing = true;
    if (state.surface === "flat") state.view = "side";
  }
  if (params.get("camera") === "front" || params.get("camera") === "side" || params.get("camera") === "back" || params.get("camera") === "three") {
    state.camera = params.get("camera");
  }
  if (params.get("debug") === "1") state.debug = true;
  try {
    const savedBody = localStorage.getItem("body-map-body");
    if (savedBody === "male" || savedBody === "female") state.body = savedBody;
  } catch {
    /* private mode */
  }
  if (params.get("body") === "male" || params.get("body") === "female") state.body = params.get("body");
}

let bodySwap = 0;
async function setBodyChoice(kind, updateUrl = true) {
  if (kind !== "male" && kind !== "female") return;
  state.body = kind;
  try {
    localStorage.setItem("body-map-body", kind);
  } catch {
    /* private mode */
  }
  if (updateUrl) {
    const url = new URL(location.href);
    if (kind === "male") url.searchParams.set("body", "male");
    else if (url.searchParams.has("body")) url.searchParams.set("body", "female");
    history.replaceState(history.state, "", url);
  }
  syncPressed("[data-body]", state.body, "body");
  const ticket = ++bodySwap;
  await setBodyModel(kind);
  if (ticket !== bodySwap) return;
  // Marks, tightness, layer, camera and walk/pause live in state, so the
  // new mesh picks them up. Only the measurement profile follows the model.
  showShapeFor(kind);
}

function tightnessPreset(kind) {
  if (kind === "stiff") return 0.8;
  if (kind === "sore") return 0;
  return 0;
}

function persist() {
  try {
    localStorage.setItem(
      "body-map-ui",
      JSON.stringify({
        surface: state.surface,
        layer: state.layer,
        view: state.view,
        camera: state.camera,
        facing: state.facing,
        records: state.records,
        tightness: state.tightness,
      }),
    );
  } catch {
    /* private mode */
  }
}

function bindControls() {
  document.querySelectorAll("[data-surface]").forEach((button) => {
    button.addEventListener("click", () => {
      state.surface = button.dataset.surface;
      if (state.surface === "flat" && state.playing && state.view !== "side") {
        state.playing = false;
        stopLoop();
      }
      persist();
      render();
    });
  });
  document.querySelectorAll("[data-body]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.body !== state.body) setBodyChoice(button.dataset.body);
    });
  });
  document.querySelectorAll("[data-layer]").forEach((button) => {
    button.addEventListener("click", () => {
      state.layer = button.dataset.layer;
      persist();
      render();
    });
  });
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      state.view = button.dataset.view;
      if (state.surface === "body") {
        state.camera = state.view;
        setBodyCamera(state.camera);
      } else if (state.view !== "side" && state.playing) {
        state.playing = false;
        stopLoop();
      }
      persist();
      render();
    });
  });
  document.querySelectorAll("[data-facing]").forEach((button) => {
    button.addEventListener("click", () => {
      state.facing = button.dataset.facing;
      persist();
      render();
    });
  });
  document.getElementById("walk-toggle").addEventListener("click", () => {
    if (state.playing) {
      // Pause freezes the stride right where it is, so the mid-step pose
      // (and any sore-muscle sparks) can be looked at closely.
      state.playing = false;
      stopLoop();
      render();
      return;
    }
    // Walk from standing, or resume from a paused mid-step at the same walkT.
    state.walk = true;
    state.playing = true;
    if (state.surface === "flat" && state.view !== "side") state.view = "side";
    persist();
    render();
    startLoop();
  });
  document.getElementById("stand-toggle").addEventListener("click", () => {
    if (!state.walk) return;
    state.playing = false;
    state.walk = false;
    stopLoop();
    render();
  });
  document.getElementById("reset-view").addEventListener("click", () => {
    state.camera = "three";
    setBodyCamera("three");
    persist();
    render();
  });
  document.getElementById("debug-toggle").addEventListener("click", () => {
    state.debug = !state.debug;
    persist();
    render();
  });
  document.getElementById("stride").addEventListener("input", (event) => {
    state.strideMs = Number(event.target.value) * 1000;
    const read = document.getElementById("stride-readout");
    read.textContent = `${Number(event.target.value).toFixed(1)} s`;
  });
  detailHost.addEventListener("click", (event) => {
    const button = event.target.closest("[data-mark]");
    if (!button || !state.selected) return;
    setMark(state.selected, button.dataset.mark);
  });
  detailHost.addEventListener("input", onDetailInput);
  // The same detail controls also appear inline under a tapped row in the muscle list.
  listHost.addEventListener("click", (event) => {
    const button = event.target.closest("[data-mark]");
    if (!button || !state.selected) return;
    setMark(state.selected, button.dataset.mark);
  });
  listHost.addEventListener("input", onDetailInput);
  listToggle.addEventListener("click", () => {
    state.listOpen = !state.listOpen;
    renderList();
    listToggle.setAttribute("aria-expanded", String(state.listOpen));
  });
  document.getElementById("credits-open").addEventListener("click", () => {
    document.getElementById("credits").hidden = false;
  });
  document.querySelector("[data-open-shape]").addEventListener("click", () => {
    const panel = document.getElementById("body-shape");
    panel.hidden = false;
    panel.open = true;
    document.getElementById("credits").hidden = true;
    panel.scrollIntoView({ block: "nearest" });
  });
  document.getElementById("shape-export").addEventListener("click", () => {
    downloadProfile(profileFromForm(document.getElementById("body-shape"), profiles[state.body] || {}), state.body === "male" ? "body-profile-male.json" : "body-profile.json");
  });
  document.querySelectorAll("[data-close-credits]").forEach((node) => {
    node.addEventListener("click", () => {
      document.getElementById("credits").hidden = true;
    });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") document.getElementById("credits").hidden = true;
  });
}

function render() {
  syncPressed("[data-surface]", state.surface, "surface");
  syncPressed("[data-layer]", state.layer, "layer");
  syncPressed("[data-body]", state.body, "body");
  const modelToggle = document.getElementById("body-model-toggle");
  if (modelToggle) modelToggle.hidden = state.surface !== "body";
  syncPressed("[data-view]", state.surface === "body" ? state.camera : state.view, "view");
  syncPressed("[data-facing]", state.facing, "facing");
  const onBody = state.surface === "body";
  sideToggle.hidden = onBody || state.view !== "side";
  document.getElementById("view-tools").hidden = !onBody;
  bodyHost.hidden = !onBody;
  figureHost.hidden = onBody;
  const debug = document.getElementById("debug-toggle");
  debug.setAttribute("aria-pressed", String(state.debug));
  const walkButton = document.getElementById("walk-toggle");
  walkButton.setAttribute("aria-pressed", String(state.playing));
  walkButton.textContent = state.playing ? "Pause" : "Walk";
  const standButton = document.getElementById("stand-toggle");
  standButton.hidden = !state.walk;
  const speed = document.getElementById("walk-speed");
  speed.hidden = !(state.walk && (onBody || state.view === "side"));
  viewLabel.textContent = onBody ? cameraTitle() : viewTitle();
  if (onBody) {
    setBodyActive(true);
    if (appliedCamera !== state.camera) {
      setBodyCamera(state.camera);
      appliedCamera = state.camera;
    }
    syncBody();
  } else {
    setBodyActive(false);
    drawFigure();
  }
  renderNote();
  renderDetail();
  renderList();
}

function cameraTitle() {
  if (state.camera === "front") return "Front";
  if (state.camera === "back") return "Back";
  if (state.camera === "side") return "Side";
  return "Three-quarter";
}

function syncBody() {
  const marks = markStates();
  const result = state.walk
    ? solveFrame(state.walkT, state.tightness, state.playing ? lastPose : null, marks)
    : solveRest(state.tightness, marks);
  lastPose = result.pose;
  bodyResult = result;
  setBodyPose(result);
  setBodyLook({
    layer: state.layer,
    selected: state.selected,
    tightness: state.tightness,
    marks,
    glow: glowMap(result.pose),
    debug: state.debug,
    playing: state.playing && !reduceMotion.matches,
    walking: state.walk && state.surface === "body",
    reducedMotion: reduceMotion.matches,
    // URL-pinned frames stay exact for screenshots and checks.
    snapPose: state.frozen || new URLSearchParams(location.search).has("walk") || new URLSearchParams(location.search).has("play"),
  });
}

function glowMap(pose) {
  const glow = {};
  if (!state.playing || reduceMotion.matches) return glow;
  for (const [id, amount] of Object.entries(state.tightness)) {
    if (amount < 0.2 && !markStates()[id]) continue;
    const tag = id.startsWith("l-") ? "L" : "R";
    const sample = {
      hip: pose[`hipFlex.${tag}`] || 0,
      knee: pose[`knee.${tag}`] || 0,
      ankle: pose[`ankle.${tag}`] || 0,
    };
    if (muscleWorking(id, sample)) glow[id] = true;
  }
  return glow;
}

function viewTitle() {
  if (state.view === "front") return "Front";
  if (state.view === "back") return "Back";
  return state.facing === "left" ? "Left side" : "Right side";
}

function syncPressed(selector, value, attr) {
  document.querySelectorAll(selector).forEach((button) => {
    const on = button.dataset[attr] === value;
    button.setAttribute("aria-pressed", String(on));
  });
}

function activeMuscles() {
  if (state.surface === "body") {
    const list = [];
    for (const key of Object.keys(MUSCLES)) list.push({ id: `r-${key}` }, { id: `l-${key}` });
    return list;
  }
  return PLATES[state.view].muscles;
}

function drawFigure() {
  if (state.walk && state.view === "side" && puppet) drawPuppet();
  else drawPlate(PLATES[state.view]);
}

function drawPlate(plate) {
  const [, , boxW, boxH] = plate.viewBox.split(" ");
  const svg = el("svg", {
    viewBox: plate.viewBox,
    width: boxW,
    height: boxH,
    preserveAspectRatio: "xMidYMid meet",
    class: "figure-svg",
    role: "img",
    "aria-label": `${viewTitle()} view of the body`,
  });
  const root = el("g");
  if (state.view === "side" && state.facing === "left") {
    root.setAttribute("transform", `translate(${boxW} 0) scale(-1 1)`);
  }
  svg.appendChild(root);

  const src = state.layer === "muscles" ? plate.muscle : plate.base;
  const image = el("image", {
    x: "0",
    y: "0",
    width: boxW,
    height: boxH,
    preserveAspectRatio: "xMidYMid meet",
  });
  image.setAttribute("href", src);
  image.setAttributeNS("http://www.w3.org/1999/xlink", "href", src);
  image.setAttribute("pointer-events", "none");
  root.appendChild(image);

  const hits = el("g", { class: "plate-hits" });
  for (const muscle of plate.muscles) hits.appendChild(muscleShape(muscle));
  root.appendChild(hits);

  for (const label of plate.labels) {
    const text = el("text", { class: "side-mark", x: label.x, y: label.y });
    text.textContent = state.view === "side" && state.facing === "left" ? "L" : label.text;
    svg.appendChild(text);
  }

  svg.addEventListener("click", onFigurePointer);
  svg.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onFigurePointer(event);
  });
  figureHost.replaceChildren(svg);
  rig = null;
  paintSelection();
}

function drawPuppet() {
  const plate = PLATES.side;
  const [, , boxW, boxH] = plate.viewBox.split(" ");
  const svg = el("svg", {
    viewBox: plate.viewBox,
    width: boxW,
    height: boxH,
    preserveAspectRatio: "xMidYMid meet",
    class: "figure-svg",
    role: "img",
    "aria-label": `${viewTitle()} view, walking`,
  });
  if (state.playing && !reduceMotion.matches) svg.classList.add("is-playing");
  const root = el("g");
  if (state.facing === "left") root.setAttribute("transform", `translate(${boxW} 0) scale(-1 1)`);
  svg.appendChild(root);

  const layer = puppet.layers[state.layer] || puppet.layers.muscles;
  const pivots = puppet.pivots;
  const groups = {
    trunk: el("g"),
    "upper-arm": el("g"),
    forearm: el("g"),
    thigh: el("g"),
    shank: el("g"),
    foot: el("g"),
  };
  const far = {
    "upper-arm": el("g"),
    forearm: el("g"),
    thigh: el("g"),
    shank: el("g"),
    foot: el("g"),
  };

  const world = el("g");
  const farLeg = el("g");
  const farArm = el("g");
  const nearLeg = el("g");
  const nearArm = el("g");
  const caps = {
    nearElbow: el("g"),
    nearKnee: el("g"),
    farElbow: el("g"),
    farKnee: el("g"),
  };
  // The far arm hangs from the shoulder, behind the torso. The clip keeps
  // the hand from showing up as a loose piece beside the near hip.
  const clip = el("clipPath", { id: "far-arm-clip" });
  clip.appendChild(el("rect", { x: "400", y: "160", width: "170", height: "300" }));
  svg.insertBefore(clip, root);
  farArm.setAttribute("clip-path", "url(#far-arm-clip)");
  // Proximal on top, so the thigh covers the top of the shank and the
  // upper arm covers the top of the forearm.
  farLeg.append(far.foot, far.shank, far.thigh, caps.farKnee);
  farArm.append(far.forearm, far["upper-arm"], caps.farElbow);
  nearLeg.append(groups.foot, groups.shank, groups.thigh, caps.nearKnee);
  nearArm.append(groups.forearm, groups["upper-arm"], caps.nearElbow);
  world.append(farLeg, farArm, groups.trunk, nearLeg, nearArm);
  root.appendChild(world);

  for (const name of Object.keys(groups)) {
    groups[name].appendChild(puppetImage(layer[name].near));
  }
  for (const name of Object.keys(far)) {
    // The far forearm is the piece that was floating beside the hip.
    // The upper arm, behind the torso, is enough to read the far arm.
    if (name === "forearm") continue;
    far[name].appendChild(puppetImage(layer[name].far));
  }
  const cap = layer.caps || {};
  if (cap.hip) groups.trunk.appendChild(puppetImage(cap.hip.near));
  if (cap.shoulder) groups.trunk.appendChild(puppetImage(cap.shoulder.near));
  if (cap.elbow) caps.nearElbow.appendChild(puppetImage(cap.elbow.near));
  if (cap.knee) {
    caps.nearKnee.appendChild(puppetImage(cap.knee.near));
    caps.farKnee.appendChild(puppetImage(cap.knee.far));
  }

  const hits = el("g", { class: "plate-hits" });
  root.appendChild(hits);
  const paths = plate.muscles.map((muscle) => muscleShape(muscle));
  for (const path of paths) hits.appendChild(path);

  const shadow = el("g", { class: "ground" });
  shadow.appendChild(el("ellipse", {
    cx: "456",
    cy: String(GROUND_Y + 8),
    rx: "78",
    ry: "7",
    fill: "rgba(120, 86, 74, 0.16)",
  }));
  shadow.appendChild(el("line", {
    x1: "390",
    y1: String(GROUND_Y + 6),
    x2: "524",
    y2: String(GROUND_Y + 6),
    stroke: "rgba(120, 86, 74, 0.35)",
    "stroke-width": "2",
    "stroke-linecap": "round",
  }));
  svg.appendChild(shadow);

  for (const label of plate.labels) {
    const text = el("text", { class: "side-mark", x: label.x, y: label.y });
    text.textContent = state.facing === "left" ? "L" : label.text;
    svg.appendChild(text);
  }

  svg.addEventListener("click", onFigurePointer);
  svg.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onFigurePointer(event);
  });
  figureHost.replaceChildren(svg);
  for (const path of paths) {
    const box = path.getBBox();
    const key = path.getAttribute("data-id").replace(/^[lr]-/, "");
    const segment = SEGMENT_OVERRIDE[key] || segmentAt(box.x + box.width / 2, box.y + box.height / 2);
    (groups[segment] || groups.trunk).appendChild(path);
  }
  rig = { world, groups, far, farLeg, nearLeg, caps, pivots, svg };
  applyFrame();
  paintSelection();
}

function addBones(groups, pivots, color) {
  const line = (a, b, width) => el("line", {
    x1: String(a[0]),
    y1: String(a[1]),
    x2: String(b[0]),
    y2: String(b[1]),
    stroke: color,
    "stroke-width": String(width),
    "stroke-linecap": "round",
    "pointer-events": "none",
  });
  // Under the artwork, so a bend shows skin instead of a hole.
  groups.thigh.prepend(line(pivots.hip, pivots.knee, 70));
  groups.shank.prepend(line(pivots.knee, pivots.ankle, 52));
  groups.foot.prepend(line(pivots.ankle, [420, 1090], 36));
  groups["upper-arm"].prepend(line(pivots.shoulder, pivots.elbow, 46));
  groups.forearm.prepend(line(pivots.elbow, [424, 640], 36));
}

function puppetImage(piece) {
  const href = `assets/puppet/${piece.file}?v=13`;
  const image = el("image", {
    x: String(piece.x),
    y: String(piece.y),
    width: String(piece.w),
    height: String(piece.h),
    preserveAspectRatio: "xMidYMid meet",
  });
  image.setAttribute("href", href);
  image.setAttributeNS("http://www.w3.org/1999/xlink", "href", href);
  image.setAttribute("pointer-events", "none");
  return image;
}

function applyFrame() {
  if (!rig) return;
  const states = markStates();
  const posed = framePose(state.walkT, states);
  const { pose, hike } = posed;
  const nearSide = state.facing === "left" ? "left" : "right";
  const farSide = nearSide === "right" ? "left" : "right";
  const nearAngles = nearSide === "right" ? posed.right : posed.left;
  const farAngles = farSide === "right" ? posed.right : posed.left;
  poseLimb(rig.groups, nearAngles, rig.pivots, rig.caps.nearElbow, rig.caps.nearKnee);
  poseLimb(rig.far, farAngles, rig.pivots, rig.caps.farElbow, rig.caps.farKnee);
  const sway = trunkSway(pose);
  const hip = rig.pivots.hip;
  rig.groups.trunk.setAttribute(
    "transform",
    `translate(${hip[0]} ${hip[1]}) rotate(${sway}) translate(${-hip[0]} ${-hip[1]})`,
  );
  rig.world.setAttribute("transform", `translate(0 ${posed.drop.toFixed(2)})`);
  rig.nearLeg.setAttribute("transform", `translate(0 ${(-hike[nearSide]).toFixed(2)})`);
  rig.farLeg.setAttribute("transform", `translate(0 ${(-hike[farSide]).toFixed(2)})`);
  paintWorking(pose, nearSide);
}

function poseLimb(groups, angles, pivots, elbowCap, kneeCap) {
  const hip = pivots.hip;
  const knee = pivots.knee;
  const ankle = pivots.ankle;
  const shoulder = pivots.shoulder;
  const elbow = pivots.elbow;
  groups.thigh.setAttribute("transform", chain([[hip, angles.hip]]));
  groups.shank.setAttribute("transform", chain([[hip, angles.hip], [knee, angles.knee]]));
  groups.foot.setAttribute("transform", chain([[hip, angles.hip], [knee, angles.knee], [ankle, angles.ankle]]));
  groups["upper-arm"].setAttribute("transform", chain([[shoulder, angles.shoulder]]));
  groups.forearm.setAttribute("transform", chain([[shoulder, angles.shoulder], [elbow, angles.elbow]]));
  if (kneeCap) {
    kneeCap.setAttribute(
      "transform",
      `${chain([[hip, angles.hip]])} translate(${knee[0]} ${knee[1]}) scale(1.12) translate(${-knee[0]} ${-knee[1]})`,
    );
  }
  if (elbowCap) {
    elbowCap.setAttribute(
      "transform",
      `${chain([[shoulder, angles.shoulder]])} translate(${elbow[0]} ${elbow[1]}) scale(1.12) translate(${-elbow[0]} ${-elbow[1]})`,
    );
  }
}

function chain(steps) {
  return steps
    .map(([pivot, angle]) => `translate(${pivot[0]} ${pivot[1]}) rotate(${angle.toFixed(2)}) translate(${-pivot[0]} ${-pivot[1]})`)
    .join(" ");
}

function paintWorking(pose, nearSide) {
  const sample = {
    hip: pose[`hip.${nearSide}.flexion`],
    knee: pose[`knee.${nearSide}.flexion`],
    ankle: pose[`ankle.${nearSide}.dorsiflexion`],
  };
  figureHost.querySelectorAll(".muscle").forEach((path) => {
    const id = resolvedId(path.getAttribute("data-id"));
    const marked = markStates()[id];
    const working = marked && muscleWorking(id, sample);
    path.classList.toggle("is-working", Boolean(working));
  });
}

function segmentAt(x, y) {
  if (!occupancy) return "trunk";
  const ix = Math.max(0, Math.min(863, Math.round(x)));
  const iy = Math.max(0, Math.min(1151, Math.round(y)));
  const code = occupancy[(iy * 864 + ix) * 4];
  return SEGMENT[code] || "trunk";
}

function startLoop() {
  if (!state.playing || state.frozen) return;
  stopLoop();
  lastTick = 0;
  raf = requestAnimationFrame(tick);
}

function stopLoop() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
}

function tick(now) {
  if (!state.playing) return;
  if (!lastTick) lastTick = now;
  const dt = Math.min(48, now - lastTick);
  lastTick = now;
  state.walkT = (state.walkT + dt / state.strideMs) % 1;
  if (state.surface === "body") syncBody();
  else applyFrame();
  raf = requestAnimationFrame(tick);
}

function markStates() {
  return statesFromRecords(state.records);
}

function setMark(id, kind) {
  state.records = state.records.filter((record) => record.muscleId !== id);
  if (kind === "stiff" || kind === "sore" || kind === "weak") {
    state.records.push(createRecord({ muscleId: id, kind, intensity: 3 }));
    // A weak muscle is not tight: its tightness stays at 0 and strength takes over.
    state.tightness[id] = tightnessPreset(kind);
  } else {
    delete state.tightness[id];
  }
  persist();
  renderDetail();
  renderNote();
  renderList();
  if (state.surface === "body") syncBody();
  else if (state.walk && state.view === "side") applyFrame();
  if (state.surface !== "body") paintSelection();
}

function onDetailInput(event) {
  const slider = event.target;
  if (slider.matches("[data-strength-slider]") && state.selected) {
    const id = state.selected;
    const record = state.records.find((item) => item.muscleId === id && item.kind === "weak");
    if (!record) return;
    record.strength = clampStrength(Number(slider.value) / 100);
    const read = slider.parentElement ? slider.parentElement.querySelector("[data-strength-readout]") : null;
    if (read) read.textContent = slider.value + "%";
    persist();
    if (state.surface === "body") syncBody();
    else paintSelection();
    renderNote();
    return;
  }
  if (!slider.matches("[data-tightness-slider]") || !state.selected) return;
  state.tightness[state.selected] = Number(slider.value) / 100;
  const read = slider.parentElement ? slider.parentElement.querySelector("[data-tight-readout]") : null;
  if (read) read.textContent = slider.value + "%";
  persist();
  if (state.surface === "body") syncBody();
  renderNote();
}

function renderNote() {
  const note = document.getElementById("walk-note");
  const onBody = state.surface === "body";
  const walking = state.walk && (onBody || state.view === "side");
  const lines = onBody ? bodyResult?.notes || [] : changeLines(markStates());
  if (!walking && !lines.length) {
    note.hidden = true;
    note.replaceChildren();
    return;
  }
  note.hidden = false;
  note.replaceChildren();
  const title = document.createElement("span");
  title.className = "note-title";
  title.textContent = "What's changing";
  note.appendChild(title);
  if (!lines.length) {
    const easy = document.createElement("span");
    easy.textContent = "Easy stride.";
    note.appendChild(easy);
    return;
  }
  for (const line of lines) {
    const item = document.createElement("span");
    item.textContent = line;
    note.appendChild(item);
  }
}

function appendForms(parent, spec, slot) {
  for (const form of spec.forms || []) {
    if ((form.slot || "over") !== slot) continue;
    const when = form.when || "both";
    if (when === "base" && state.layer !== "base") continue;
    if (when === "muscles" && state.layer !== "muscles") continue;
    parent.appendChild(el("path", { d: form.d, class: form.class || "form" }));
  }
}

function muscleShape(muscle) {
  const info = muscleById(resolvedId(muscle.id));
  const plateHit = Boolean(PLATES[state.view]);
  return el("path", {
    d: muscle.d,
    class: plateHit ? "muscle plate-hit" : "muscle",
    fill: plateHit ? "rgba(186, 98, 90, 0.01)" : muscle.fill,
    "data-id": muscle.id,
    role: "button",
    tabindex: "0",
    "aria-label": info ? `${info.name}, ${sideLabel(info.side)}` : muscle.id,
  });
}

function muscleHit(muscle) {
  return el("path", {
    d: muscle.d,
    class: "muscle-hit",
    "data-id": muscle.id,
  });
}

function onFigurePointer(event) {
  const node = event.target.closest("[data-id]");
  if (!node || !figureHost.contains(node)) return;
  select(resolvedId(node.getAttribute("data-id")));
}

function resolvedId(id) {
  if (state.view === "side" && state.facing === "left") return id.replace(/^r-/, "l-");
  return id;
}

function select(id) {
  const muscle = muscleById(id);
  if (!muscle) return;
  // Tapping the muscle that is already open collapses it and clears the highlight.
  state.selected = state.selected === id ? null : id;
  // Stay on whichever layer (Muscles or Base body) and camera the user chose.
  paintSelection();
  renderDetail();
  renderList();
  if (state.surface === "body") syncBody();
}

function paintSelection() {
  figureHost.querySelectorAll(".muscle").forEach((path) => {
    const on = state.selected && resolvedId(path.getAttribute("data-id")) === state.selected;
    path.classList.toggle("is-selected", Boolean(on));
    if (on) path.setAttribute("aria-current", "true");
    else path.removeAttribute("aria-current");
    const kind = markStates()[resolvedId(path.getAttribute("data-id"))]?.kind;
    path.classList.toggle("is-weak", kind === "weak");
    path.classList.toggle("is-stiff", kind === "stiff");
    path.classList.toggle("is-sore", kind === "sore");
  });
}

/** How hard this muscle is working to hold the upright standing posture, 0..1. */
function compensationFor(id) {
  if (state.surface !== "body" || state.walk || !bodyResult) return 0;
  return Number(bodyResult.compensation?.[id]) || 0;
}

function muscleDetailMarkup(muscle) {
  const move = moveLine(muscle);
  const mark = markStates()[muscle.id];
  const pct = Math.round((state.tightness[muscle.id] || 0) * 100);
  return `
    <p class="side-pill">${sideLabel(muscle.side)}</p>
    <h2>${escapeHtml(muscle.name)}</h2>
    <p class="action">${escapeHtml(muscle.action)}</p>
    ${move ? `<p class="move">${escapeHtml(move)}</p>` : ""}
    ${compensationFor(muscle.id) > 0.05 ? `<p class="comp-readout">Compensating: working ${Math.round(compensationFor(muscle.id) * 100)}% to keep you upright</p>` : ""}
    <div class="mark-row" role="group" aria-label="How this muscle feels">
      <button type="button" data-mark="stiff" aria-pressed="${mark && mark.kind === "stiff" ? "true" : "false"}">Stiff</button>
      <button type="button" data-mark="sore" aria-pressed="${mark && mark.kind === "sore" ? "true" : "false"}">Sore</button>
      <button type="button" data-mark="weak" aria-pressed="${mark && mark.kind === "weak" ? "true" : "false"}">Weak</button>
      <button type="button" data-mark="clear" ${mark ? "" : "hidden"}>Clear</button>
    </div>
    ${mark && mark.kind === "weak" ? `<label class="tightness strength">
      <span>Strength <b data-strength-readout>${Math.round(clampStrength(mark.strength) * 100)}%</b></span>
      <input data-strength-slider type="range" min="0" max="100" step="1" value="${Math.round(clampStrength(mark.strength) * 100)}" aria-label="How strong this muscle is, 100% is normal">
      <span class="quiet small slider-hint">100% is normal strength. Lower means weaker.</span>
    </label>` : `<label class="tightness">
      <span>Tightness <b data-tight-readout>${pct}%</b></span>
      <input data-tightness-slider type="range" min="0" max="100" step="1" value="${pct}" aria-label="How tight this muscle is">
    </label>`}
    <p class="quiet small">Stiff sets 80% tightness and pulls even at rest. Sore guards against stretch during movement without forcing resting tightness. Weak means the muscle can't hold its share, so the joints drift the other way and other muscles compensate.</p>
  `;
}

function renderDetail() {
  const muscle = muscleById(state.selected);
  if (!muscle) {
    detailHost.hidden = false;
    detailHost.innerHTML = `
      <p class="quiet">Tap a muscle to see its name and what it does.</p>
      <p class="quiet small">R and L are the body's own left and right.</p>
    `;
    return;
  }
  // When the muscle list is open, show the detail + controls inline right underneath the tapped row
  if (state.listOpen) {
    detailHost.hidden = true;
    return;
  }
  detailHost.hidden = false;
  detailHost.innerHTML = muscleDetailMarkup(muscle);
}

function renderList() {
  listToggle.setAttribute("aria-expanded", String(state.listOpen));
  listToggle.textContent = state.listOpen ? "Hide muscle list" : "Muscle list";
  listHost.hidden = !state.listOpen;
  if (!state.listOpen) {
    listHost.replaceChildren();
    return;
  }

  const marks = markStates();
  const present = new Map();
  for (const muscle of activeMuscles()) {
    const id = resolvedId(muscle.id);
    if (!present.has(id)) present.set(id, muscleById(id));
  }

  const byGroup = new Map();
  for (const muscle of present.values()) {
    if (!muscle) continue;
    if (!byGroup.has(muscle.group)) byGroup.set(muscle.group, []);
    byGroup.get(muscle.group).push(muscle);
  }

  const fragment = document.createDocumentFragment();
  for (const group of GROUP_ORDER) {
    const items = byGroup.get(group);
    if (!items || !items.length) continue;
    items.sort((a, b) => a.name.localeCompare(b.name) || a.side.localeCompare(b.side));
    const block = document.createElement("section");
    block.className = "muscle-group";
    const heading = document.createElement("h3");
    heading.textContent = GROUP_LABELS[group] || group;
    block.appendChild(heading);
    for (const muscle of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chip";
      if (muscle.id === state.selected) button.classList.add("is-selected");
      const m = marks[muscle.id];
      if (m?.kind === "stiff") button.classList.add("is-stiff");
      else if (m?.kind === "sore") button.classList.add("is-sore");
      else if (m?.kind === "weak") button.classList.add("is-weak");
      button.dataset.id = muscle.id;
      const comp = compensationFor(muscle.id);
      if (comp > 0.05) button.classList.add("is-compensating");
      button.innerHTML = `<span>${escapeHtml(muscle.name)}</span>${comp > 0.05 ? `<span class="comp-pill" title="Working overtime to keep you upright">Compensating ${Math.round(comp * 100)}%</span>` : ""}<span class="chip-side">${sideLabel(muscle.side).slice(0, 1)}</span>`;
      button.addEventListener("click", () => select(muscle.id));
      block.appendChild(button);
      if (muscle.id === state.selected) {
        const inline = document.createElement("div");
        inline.className = "inline-detail";
        inline.innerHTML = muscleDetailMarkup(muscle);
        block.appendChild(inline);
      }
    }
    fragment.appendChild(block);
  }
  listHost.replaceChildren(fragment);
}

function el(name, attrs = {}) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function bindServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  const banner = document.getElementById("update-banner");
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").then((registration) => {
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener("statechange", () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) {
            banner.hidden = false;
          }
        });
      });
    }).catch(() => {
      /* offline or file:// */
    });
  });
  banner.addEventListener("click", () => {
    banner.hidden = true;
    navigator.serviceWorker.getRegistration().then((registration) => {
      if (registration && registration.waiting) {
        registration.waiting.postMessage({ type: "skip-waiting" });
      }
    });
  });
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      window.location.reload();
    });
  }
}

/**
 * Confirms the later-phase gait hook: a fully stiff right iliopsoas
 * must stop the right thigh from reaching the full back-swing.
 * Logs only if that contract breaks.
 */
function loadPuppet() {
  const image = new Image();
  const ready = new Promise((resolve) => {
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 864;
      canvas.height = 1152;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      occupancy = context.getImageData(0, 0, 864, 1152).data;
      resolve();
    };
    image.onerror = () => resolve();
  });
  image.src = "assets/puppet/occupancy.png";
  Promise.all([fetch("assets/puppet/puppet.json").then((response) => response.json()), ready])
    .then(([data]) => {
      puppet = data;
      if (state.walk && state.view === "side") render();
      if (state.playing) startLoop();
    })
    .catch(() => {
      /* the standing plate stays up */
    });
}

function checkModel() {
  const pose = walkPose(0.62);
  const states = statesFromRecords([
    { muscleId: "r-iliopsoas", kind: "stiff", intensity: 3 },
  ]);
  const limited = limitedPose(pose, states, { "r-iliopsoas": MUSCLES.iliopsoas });
  const free = pose["hip.right.flexion"];
  const held = limited["hip.right.flexion"];
  if (!(free < 0 && held > free)) {
    console.error("Body Map gait model did not limit right hip extension.");
  }
}
