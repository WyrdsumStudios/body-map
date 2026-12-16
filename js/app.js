import { VIEWBOX, VIEWS } from "./figures.js?v=5";
import { PLATES } from "./plates.js?v=5";
import { GROUP_LABELS, GROUP_ORDER, moveLine, muscleById, sideLabel } from "./muscles.js";
import { limitedPose, walkPose } from "./model.js";
import { statesFromRecords } from "./records.js";
import { MUSCLES } from "./muscles.js";

const NS = "http://www.w3.org/2000/svg";
const ARM_KEYS = new Set([
  "deltoid",
  "biceps-brachii",
  "brachialis",
  "triceps-brachii",
  "brachioradialis",
  "forearm-flexors",
  "forearm-extensors",
]);

const state = {
  layer: "muscles",
  view: "front",
  facing: "right",
  selected: null,
  listOpen: window.matchMedia("(min-width: 960px)").matches,
};

const figureHost = document.getElementById("figure");
const detailHost = document.getElementById("detail");
const listHost = document.getElementById("muscle-list");
const listToggle = document.getElementById("list-toggle");
const viewLabel = document.getElementById("view-label");
const sideToggle = document.getElementById("side-toggle");

restore();
bindControls();
bindServiceWorker();
checkModel();
render();

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem("body-map-ui") || "{}");
    if (saved.layer === "base" || saved.layer === "muscles") state.layer = saved.layer;
    if (saved.view === "front" || saved.view === "side" || saved.view === "back") state.view = saved.view;
    if (saved.facing === "left" || saved.facing === "right") state.facing = saved.facing;
  } catch {
    /* private mode */
  }
  const params = new URLSearchParams(location.search);
  if (params.get("layer") === "base" || params.get("layer") === "muscles") state.layer = params.get("layer");
  if (params.get("view") === "front" || params.get("view") === "side" || params.get("view") === "back") {
    state.view = params.get("view");
  }
  if (params.get("facing") === "left" || params.get("facing") === "right") state.facing = params.get("facing");
}

function persist() {
  try {
    localStorage.setItem(
      "body-map-ui",
      JSON.stringify({ layer: state.layer, view: state.view, facing: state.facing }),
    );
  } catch {
    /* private mode */
  }
}

function bindControls() {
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
  listToggle.addEventListener("click", () => {
    state.listOpen = !state.listOpen;
    renderList();
    listToggle.setAttribute("aria-expanded", String(state.listOpen));
  });
  document.getElementById("credits-open").addEventListener("click", () => {
    document.getElementById("credits").hidden = false;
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
  syncPressed("[data-layer]", state.layer, "layer");
  syncPressed("[data-view]", state.view, "view");
  syncPressed("[data-facing]", state.facing, "facing");
  sideToggle.hidden = state.view !== "side";
  viewLabel.textContent = viewTitle();
  drawFigure();
  renderDetail();
  renderList();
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
  if (PLATES[state.view]) return PLATES[state.view].muscles;
  return VIEWS[state.view].muscles;
}

function drawFigure() {
  if (PLATES[state.view]) {
    drawPlate(PLATES[state.view]);
    return;
  }
  const spec = VIEWS[state.view];
  const svg = el("svg", {
    viewBox: VIEWBOX,
    class: "figure-svg",
    role: "img",
    "aria-label": `${viewTitle()} view of the body`,
  });
  const defs = el("defs");
  defs.innerHTML = `
    <linearGradient id="skin" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#F7E4D8"/>
      <stop offset="0.55" stop-color="#F0D0C2"/>
      <stop offset="1" stop-color="#E4BCAE"/>
    </linearGradient>
    <clipPath id="body-clip"><path d="${spec.body}"/></clipPath>
    ${spec.arm ? `<clipPath id="arm-clip"><path d="${spec.arm}"/></clipPath>` : ""}
  `;
  svg.appendChild(defs);

  const root = el("g");
  if (state.view === "side" && state.facing === "left") {
    root.setAttribute("transform", "translate(500 0) scale(-1 1)");
  }
  svg.appendChild(root);

  root.appendChild(el("ellipse", {
    cx: "250",
    cy: "1004",
    rx: "150",
    ry: "12",
    fill: "rgba(176, 132, 116, 0.16)",
  }));
  root.appendChild(el("path", { d: spec.body, class: "skin", fill: "url(#skin)" }));
  if (spec.arm) root.appendChild(el("path", { d: spec.arm, class: "skin", fill: "url(#skin)" }));
  appendForms(root, spec, "under");

  if (state.layer === "muscles") {
    const bodyMuscles = el("g", { "clip-path": "url(#body-clip)" });
    const armMuscles = spec.arm ? el("g", { "clip-path": "url(#arm-clip)" }) : null;
    for (const muscle of spec.muscles) {
      const target = armMuscles && ARM_KEYS.has(muscle.key) ? armMuscles : bodyMuscles;
      target.appendChild(muscleShape(muscle));
      if (muscle.fibers && muscle.fibers.length) {
        const clipId = `fib-${muscle.id}`;
        const clip = el("clipPath", { id: clipId });
        clip.appendChild(el("path", { d: muscle.d }));
        svg.querySelector("defs").appendChild(clip);
        const fibers = el("g", { "clip-path": `url(#${clipId})` });
        for (const d of muscle.fibers) fibers.appendChild(el("path", { d, class: "fiber" }));
        target.appendChild(fibers);
      }
      target.appendChild(muscleHit(muscle));
    }
    root.appendChild(bodyMuscles);
    if (armMuscles) root.appendChild(armMuscles);
    for (const d of spec.guides || []) {
      root.appendChild(el("path", { d, class: "guide" }));
    }
  }
  appendForms(root, spec, "over");

  for (const d of spec.landmarks) root.appendChild(el("path", { d, class: "landmark" }));
  spec.hair.forEach((d, index) => {
    root.appendChild(el("path", { d, class: index ? "hair hair-dark" : "hair" }));
  });
  for (const part of spec.face) root.appendChild(el("path", { d: part.d, class: part.kind }));
  root.appendChild(el("path", { d: spec.body, class: "outline" }));
  if (spec.arm) root.appendChild(el("path", { d: spec.arm, class: "outline" }));

  for (const label of spec.labels) {
    const text = el("text", { class: "side-mark", x: label.x, y: label.y });
    text.textContent = label.text;
    root.appendChild(text);
  }

  svg.addEventListener("click", onFigurePointer);
  svg.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onFigurePointer(event);
  });

  figureHost.replaceChildren(svg);
  paintSelection();
}

function drawPlate(plate) {
  const svg = el("svg", {
    viewBox: plate.viewBox,
    class: "figure-svg",
    role: "img",
    "aria-label": `${viewTitle()} view of the body`,
  });
  const [, , boxW, boxH] = plate.viewBox.split(" ");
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
  svg.appendChild(image);

  if (state.layer === "muscles") {
    const hits = el("g", { class: "plate-hits" });
    for (const muscle of plate.muscles) hits.appendChild(muscleShape(muscle));
    svg.appendChild(hits);
  }

  for (const label of plate.labels) {
    const text = el("text", { class: "side-mark", x: label.x, y: label.y });
    text.textContent = label.text;
    svg.appendChild(text);
  }

  svg.addEventListener("click", onFigurePointer);
  svg.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onFigurePointer(event);
  });
  figureHost.replaceChildren(svg);
  paintSelection();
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
  state.selected = id;
  if (state.layer !== "muscles") {
    state.layer = "muscles";
    persist();
    render();
    return;
  }
  paintSelection();
  renderDetail();
  renderList();
}

function paintSelection() {
  figureHost.querySelectorAll(".muscle").forEach((path) => {
    const on = state.selected && resolvedId(path.getAttribute("data-id")) === state.selected;
    path.classList.toggle("is-selected", Boolean(on));
    if (on) path.setAttribute("aria-current", "true");
    else path.removeAttribute("aria-current");
  });
}

function renderDetail() {
  const muscle = muscleById(state.selected);
  if (!muscle) {
    detailHost.innerHTML = `
      <p class="quiet">Tap a muscle to see its name and what it does.</p>
      <p class="quiet small">R and L are the body's own left and right.</p>
    `;
    return;
  }
  const move = moveLine(muscle);
  detailHost.innerHTML = `
    <p class="side-pill">${sideLabel(muscle.side)}</p>
    <h2>${escapeHtml(muscle.name)}</h2>
    <p class="action">${escapeHtml(muscle.action)}</p>
    ${move ? `<p class="move">${escapeHtml(move)}</p>` : ""}
  `;
}

function renderList() {
  listToggle.setAttribute("aria-expanded", String(state.listOpen));
  listToggle.textContent = state.listOpen ? "Hide muscle list" : "Muscle list";
  listHost.hidden = !state.listOpen;
  if (!state.listOpen) {
    listHost.replaceChildren();
    return;
  }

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
      button.dataset.id = muscle.id;
      button.innerHTML = `<span>${escapeHtml(muscle.name)}</span><span class="chip-side">${sideLabel(muscle.side).slice(0, 1)}</span>`;
      button.addEventListener("click", () => select(muscle.id));
      block.appendChild(button);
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
