/**
 * Three.js view of the mannequin.
 *
 * The pose comes from js/solver.js. This file only draws: cream or muscle
 * colours, the muscle strands, the torque arrows, and the orbit camera.
 * Pixel ratio is capped at 2 so a phone does not render a desktop buffer.
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { muscleById } from "./muscles.js";
import { applyBodyProfile, dofApplication, poseWorldPublic, prepareRig, standingPose } from "./fk.js";
import { musclePathList } from "./muscle-data.js";
import { assignRegions, clearRestLengths, musclePolyline } from "./muscle-model.js";
import { shapeScales } from "./body-shape.js";
import { idlePose } from "./solver.js?v=32";

const CREAM = new THREE.Color("#f3e7dc");
const BLUSH = new THREE.Color("#c9847c");
const STIFF_COLOR = new THREE.Color("#c84a5b");
const SORE_COLOR = new THREE.Color("#e88c44");
const SORE_GLOW = new THREE.Color("#ffb660");
// Weak: a cool slate blue / indigo, distinct from Stiff crimson, Sore amber, and selected teal.
const WEAK_COLOR = new THREE.Color("#4a78c2");
const WORK_GLOW = new THREE.Color("#f29d8d");
// Soft warm gold for muscles compensating to keep standing posture upright.
// Kept yellower than Sore amber and Walk's peach strain glow.
const COMP_GLOW = new THREE.Color("#f2c230");
const COMP_GLOW_BASE = new THREE.Color("#e8b923");
const FLOOR = 0.012;
// Selection highlight: a luminous teal that no muscle pastel, Stiff crimson,
// or Sore amber uses, so the picked muscle reads at a glance in either layer.
const SELECT_FILL = new THREE.Color("#1fd8c6");
const SELECT_CORE = new THREE.Color("#b8fff4");
const SELECT_RIM = new THREE.Color("#ffffff");
const SELECT_HALO = new THREE.Color("#19d3c2");
const BASE_SKIN = new THREE.Color("#f6eae0");

const PRESETS = {
  three: new THREE.Vector3(1.7, 0.95, 3.35),
  front: new THREE.Vector3(0.0, 0.86, 3.9),
  side: new THREE.Vector3(-3.9, 0.9, 0.55),
  back: new THREE.Vector3(0.0, 0.86, -3.9),
};

let renderer;
let scene;
let camera;
let controls;
let mesh;
let floorMesh;
let groundOffset = 0;
let strand;
let arrows = [];
let regionIds = [];
let baseColors = [];
let fibre = new Float32Array();
let edge = new Float32Array();
let coverage = new Float32Array();
let adjacency = null;
let selectionHalo = null;
let elapsed = 0;
let basePositions = null;
let baseFrames = null;
let host;
let onPick = () => {};
let loopOn = false;
let ready = false;
let look = {
  layer: "muscles",
  selected: null,
  tightness: {},
  marks: {},
  glow: {},
  debug: false,
  playing: false,
  walking: false,
  reducedMotion: false,
};
let currentPose = null;
// Displayed pose follows the solved target. Walk playback stays locked to the
// solved frame so a smooth cycle is not lagged. Pose changes while standing,
// and the ease back to standing after Pause, use frame-rate-independent damping.
// Starting Walk blends from the pose on screen into the stride over 400 ms.
let displayPoseState = null;
let blendFrom = null;
let blendElapsed = 0;
let blendDuration = 0.4;
let wasPlaying = false;
let lastWalkPose = null;
const POSE_TAU = 0.13;
let tensions = {};
let guarding = {};
let activity = {};
// Standing righting reflex: muscles working overtime to hold the body upright.
let compensation = {};
let blame = {};
let cameraPreset = "three";
let cameraFrom = new THREE.Vector3();
let cameraTo = PRESETS.three.clone();
let cameraLerp = 1;
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const clock = new THREE.Clock();

export function mountBody(element, pick) {
  host = element;
  onPick = pick || (() => {});
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = !location.search.includes("noshadow=1");
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = "body-canvas";
  host.replaceChildren(renderer.domElement);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 0.05, 30);
  camera.position.copy(PRESETS.three);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.84, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 1.15;
  controls.maxDistance = 4.4;
  controls.maxPolarAngle = Math.PI * 0.92;
  controls.minPolarAngle = 0.2;
  controls.update();

  const hemi = new THREE.HemisphereLight("#fffaf5", "#e7d6cb", 0.98);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight("#fff8f0", 1.22);
  sun.position.set(1.3, 2.5, 1.9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 0.4;
  sun.shadow.camera.far = 6;
  sun.shadow.camera.left = -1.2;
  sun.shadow.camera.right = 1.2;
  sun.shadow.camera.top = 1.2;
  sun.shadow.camera.bottom = -0.4;
  sun.shadow.bias = -0.0004;
  scene.add(sun);
  const fill = new THREE.DirectionalLight("#f4e8f0", 0.46);
  fill.position.set(-1.6, 1.25, 0.8);
  scene.add(fill);
  const rim = new THREE.DirectionalLight("#fff1e4", 0.58);
  rim.position.set(-1.1, 1.85, -1.9);
  scene.add(rim);

  // Soft radial-faded floor disc so the shadow blends seamlessly into the card
  const discCanvas = document.createElement("canvas");
  discCanvas.width = 128;
  discCanvas.height = 128;
  const dctx = discCanvas.getContext("2d");
  const grad = dctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, "rgba(255, 255, 255, 0.82)");
  grad.addColorStop(0.55, "rgba(255, 255, 255, 0.45)");
  grad.addColorStop(1, "rgba(255, 255, 255, 0)");
  dctx.fillStyle = grad;
  dctx.fillRect(0, 0, 128, 128);
  const discAlpha = new THREE.CanvasTexture(discCanvas);
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(0.68, 48),
    new THREE.MeshStandardMaterial({
      color: "#f5ede5",
      roughness: 1,
      metalness: 0,
      transparent: true,
      alphaMap: discAlpha,
      depthWrite: false,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.001;
  floor.receiveShadow = true;
  floorMesh = floor;
  scene.add(floor);

  const strandGeom = new THREE.BufferGeometry();
  strandGeom.setAttribute("position", new THREE.BufferAttribute(new Float32Array(82 * 8 * 3), 3));
  strandGeom.setAttribute("color", new THREE.BufferAttribute(new Float32Array(82 * 8 * 3), 3));
  strand = new THREE.LineSegments(
    strandGeom,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.32 }),
  );
  strand.frustumCulled = false;
  strand.visible = false;
  scene.add(strand);

  const down = { x: 0, y: 0 };
  renderer.domElement.addEventListener("pointerdown", (event) => {
    down.x = event.clientX;
    down.y = event.clientY;
  });
  renderer.domElement.addEventListener("pointerup", (event) => {
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8) return;
    pickAt(event);
  });

  const observer = new ResizeObserver(() => resize());
  observer.observe(host);
  resize();
  loadMesh();
}

export function setBodyActive(active) {
  loopOn = active && ready;
  if (!renderer) return;
  renderer.setAnimationLoop(active ? render : null);
  if (active) resize();
}

export function setBodyLook(next) {
  look = { ...look, ...next };
}

export function setBodyPose(result) {
  if (!result) return;
  currentPose = result.pose;
  tensions = result.tensions || {};
  guarding = result.guarding || {};
  activity = result.activity || {};
  compensation = result.compensation || {};
  blame = result.blame || {};
}

export function setBodyCamera(preset) {
  const next = PRESETS[preset] || PRESETS.three;
  cameraPreset = preset in PRESETS ? preset : "three";
  cameraFrom.copy(camera.position);
  cameraTo.copy(next);
  cameraLerp = 0;
  controls.target.set(0, 0.84, 0);
}

export function bodyPreset() {
  return cameraPreset;
}

function resize() {
  if (!renderer || !host) return;
  const width = Math.max(1, host.clientWidth);
  const height = Math.max(1, host.clientHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

const MODEL_FILES = {
  female: "assets/body/female-mannequin.gltf?v=32",
  male: "assets/body/male-mannequin.gltf?v=32",
};
let bodyModel = "female";
let loadedModel = null;
let meshToken = 0;
// Unscaled rig frames, captured once before any profile is applied. Both
// mannequins are bound to the same rig, so a swapped-in mesh reuses them.
let unscaledFrames = null;
const meshCache = new Map();

async function fetchModel(kind) {
  if (!meshCache.has(kind)) {
    meshCache.set(kind, fetch(MODEL_FILES[kind]).then((response) => {
      if (!response.ok) throw new Error(`Could not load ${MODEL_FILES[kind]}`);
      return response.arrayBuffer();
    }).catch((error) => {
      meshCache.delete(kind);
      throw error;
    }));
  }
  return meshCache.get(kind);
}

function installMesh(buffer) {
  const built = parseGlb(buffer);
  if (mesh) {
    scene.remove(mesh);
    mesh.geometry.dispose();
  }
  mesh = built.mesh;
  scene.add(mesh);
  const positions = mesh.geometry.attributes.position;
  const normalsAttr = mesh.geometry.attributes.normal;
  const vertices = [];
  const normals = [];
  for (let i = 0; i < positions.count; i += 1) {
    vertices.push([positions.getX(i), positions.getY(i), positions.getZ(i)]);
    normals.push([normalsAttr.getX(i), normalsAttr.getY(i), normalsAttr.getZ(i)]);
  }
  const regions = assignRegions(vertices, normals);
  regionIds = regions.ids;
  baseColors = regions.colors.map((hex) => new THREE.Color(hex));
  fibre = regions.fibre;
  edge = regions.edge;
  coverage = regions.coverage;
  coverage = regions.coverage;
  adjacency = buildAdjacency(mesh.geometry);
  const colors = new Float32Array(positions.count * 3);
  mesh.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  basePositions = new Float32Array(mesh.geometry.attributes.position.array);
  if (!unscaledFrames) unscaledFrames = captureFrames();
  baseFrames = unscaledFrames;
  haloKey = null;
  ready = true;
  polishChest(mesh.geometry);
  window.__mesh = mesh; window.__cam = camera; window.__ren = renderer;
  paintColors(0);
  if (queuedShape) applyBodyShape(queuedShape);
  resize();
  setBodyActive(true);
}

async function loadMesh() {
  const kind = bodyModel;
  const token = ++meshToken;
  let buffer;
  try {
    buffer = await fetchModel(kind);
  } catch (error) {
    // A reload or navigation can cancel the request; nothing to draw then.
    console.warn(error);
    return;
  }
  if (token !== meshToken) return;
  installMesh(buffer);
  loadedModel = kind;
}

/**
 * Swap between the female and male mannequins. The camera, orbit angle,
 * muscle marks, layer and walk/pause state all live outside the mesh, so
 * they carry over. Resolves to the model actually shown.
 */
export async function setBodyModel(kind) {
  const next = kind === "male" ? "male" : "female";
  bodyModel = next;
  if (!scene || loadedModel === next) return loadedModel;
  const token = ++meshToken;
  let buffer;
  try {
    buffer = await fetchModel(next);
  } catch (error) {
    console.warn(error);
    return loadedModel;
  }
  if (token !== meshToken) return loadedModel;
  installMesh(buffer);
  loadedModel = next;
  return loadedModel;
}

export function currentBodyModel() {
  return loadedModel || bodyModel;
}

let queuedShape = null;

/** Reshape the mesh and the skeleton. Walk angles, including the lean, stay put. */
export function applyBodyShape(profile) {
  if (!mesh || !basePositions || !baseFrames) {
    queuedShape = profile;
    return;
  }
  applyBodyProfile(profile);
  clearRestLengths();
  const after = captureFrames();
  const scales = shapeScales(profile);
  const positions = mesh.geometry.attributes.position;
  const index = mesh.geometry.attributes.skinIndex;
  const weight = mesh.geometry.attributes.skinWeight;
  const names = mesh.skeleton.bones.map((bone) => bone.name);
  const out = new Float32Array(basePositions.length);
  const count = basePositions.length / 3;
  for (let i = 0; i < count; i += 1) {
    const vertex = [basePositions[i * 3], basePositions[i * 3 + 1], basePositions[i * 3 + 2]];
    const moved = [0, 0, 0];
    let sum = 0;
    for (let k = 0; k < 4; k += 1) {
      const influence = weight.getComponent(i, k);
      if (influence < 1e-4) continue;
      const name = names[index.getComponent(i, k)];
      const from = baseFrames[name];
      const to = after[name];
      if (!from || !to) continue;
      const local = quatRot(quatInv(from.quat), [
        vertex[0] - from.pos[0],
        vertex[1] - from.pos[1],
        vertex[2] - from.pos[2],
      ]);
      let girth = to.girth || 1;
      if (name === "thoracic") {
        const u = Math.max(0, Math.min(1, local[1] / (from.length || 1)));
        girth = (scales.underbust || 1) * (1 - u) + (scales.bust || 1) * u;
      }
      const along = (to.length || from.length) / (from.length || 1);
      // Smoothly taper upper thoracic width toward shoulder width so armpits flow without pinching,
      // and keep posterior pelvis depth balanced so side profile stays natural.
      const alongU0 = Math.max(0, Math.min(1, local[1] / (from.length || 1)));
      let xGirth = girth;
      let zGirth = girth;
      if (name === "thoracic" && alongU0 > 0.45) {
        const t = (alongU0 - 0.45) / 0.55;
        const smoothT = t * t * (3 - 2 * t);
        const targetX = scales.width.clavicle || girth;
        xGirth = girth + (targetX - girth) * smoothT * 0.55;
      }
      if (name === "pelvis" && local[2] < 0) {
        zGirth = Math.min(girth, 0.9);
      }
      local[0] *= xGirth;
      local[2] *= zGirth;
      local[1] *= along;
      // Front of the belly and back of the hips, so a soft middle reads as
      // a belly that sits forward and glutes that sit back, not a wider tube.
      const alongU = Math.max(0, Math.min(1, local[1] / (from.length || 1)));
      if ((name === "lumbar" || name === "thoracic") && local[2] > 0) {
        const front = Math.min(1, local[2] / 0.07);
        const low = name === "lumbar" ? 1 - Math.abs(alongU - 0.42) * 0.7 : (1 - alongU) * 0.5;
        local[2] += (scales.belly || 0) * front * Math.max(0, low);
      }
      if ((name === "pelvis" || name === "femur_r" || name === "femur_l") && local[2] < 0) {
        const back = Math.min(1, -local[2] / 0.075);
        const smoothBack = back * back * (3 - 2 * back);
        const proximal = name === "pelvis" ? Math.sin(alongU * Math.PI) * 0.65 + 0.35 : Math.max(0, 1 - alongU / 0.35) ** 2;
        local[2] -= (scales.glute || 0) * smoothBack * proximal;
      }
      const placed = quatRot(to.quat, local);
      moved[0] += (to.pos[0] + placed[0]) * influence;
      moved[1] += (to.pos[1] + placed[1]) * influence;
      moved[2] += (to.pos[2] + placed[2]) * influence;
      sum += influence;
    }
    if (sum < 1e-4) {
      out[i * 3] = vertex[0];
      out[i * 3 + 1] = vertex[1];
      out[i * 3 + 2] = vertex[2];
    } else {
      out[i * 3] = moved[0] / sum;
      out[i * 3 + 1] = moved[1] / sum;
      out[i * 3 + 2] = moved[2] / sum;
    }
  }
  positions.array.set(out);
  positions.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  polishChest(mesh.geometry);
  const rig = prepareRig();
  for (const bone of mesh.skeleton.bones) {
    const spec = rig.bones[bone.name];
    if (!spec) continue;
    bone.position.fromArray(spec.translation);
    bone.quaternion.fromArray(spec.restQuat);
  }
  mesh.updateMatrixWorld(true);
  mesh.skeleton.calculateInverses();
  const regions = assignRegions(packedVertices(out), packedVertices(mesh.geometry.attributes.normal.array));
  regionIds = regions.ids;
  baseColors = regions.colors.map((hex) => new THREE.Color(hex));
  fibre = regions.fibre;
  edge = regions.edge;
}

function captureFrames() {
  const rig = prepareRig();
  const world = poseWorldPublic(standingPose());
  const frames = {};
  for (const name of rig.order) {
    frames[name] = {
      pos: world[name].pos.slice(),
      quat: world[name].quat.slice(),
      length: rig.bones[name].length,
      girth: rig.bones[name].girth || 1,
    };
  }
  return frames;
}

function packedVertices(array) {
  const vertices = [];
  for (let i = 0; i < array.length; i += 3) vertices.push([array[i], array[i + 1], array[i + 2]]);
  return vertices;
}

function copyPoseValues(pose) {
  return pose ? { ...pose } : null;
}

function blendPoses(from, to, u) {
  const out = { ...to };
  const keys = new Set([...Object.keys(from || {}), ...Object.keys(to || {})]);
  for (const key of keys) {
    const a = Number(from?.[key]);
    const b = Number(to?.[key]);
    if (!Number.isFinite(a) && !Number.isFinite(b)) continue;
    const av = Number.isFinite(a) ? a : 0;
    const bv = Number.isFinite(b) ? b : 0;
    out[key] = av + (bv - av) * u;
  }
  return out;
}

function poseDistance(a, b) {
  if (!a || !b) return Infinity;
  let worst = 0;
  for (const key of Object.keys(b)) {
    if (typeof b[key] !== "number") continue;
    worst = Math.max(worst, Math.abs((a[key] ?? 0) - b[key]));
  }
  return worst;
}

function smoothstep(u) {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
}

function followPose(dt) {
  if (!currentPose) return null;
  const snap = Boolean(look.snapPose) || Boolean(look.reducedMotion);
  const playing = Boolean(look.playing && look.walking);
  if (!displayPoseState || snap) {
    displayPoseState = copyPoseValues(currentPose);
    blendFrom = null;
    blendElapsed = 0;
    wasPlaying = playing;
    if (look.walking) lastWalkPose = copyPoseValues(currentPose);
    return displayPoseState;
  }
  if (playing && !wasPlaying) {
    blendFrom = copyPoseValues(displayPoseState);
    blendElapsed = 0;
    blendDuration = 0.4;
  }
  wasPlaying = playing;
  if (playing) {
    lastWalkPose = copyPoseValues(currentPose);
    if (blendFrom) {
      blendElapsed += dt;
      const u = smoothstep(blendElapsed / blendDuration);
      displayPoseState = blendPoses(blendFrom, currentPose, u);
      if (blendElapsed >= blendDuration) blendFrom = null;
      return displayPoseState;
    }
    displayPoseState = copyPoseValues(currentPose);
    return displayPoseState;
  }
  // Paused mid-step: hold the stride pose at the frozen walkT (easing toward it
  // if a slider or mark changed it). Stand: ease back to standing.
  const alpha = 1 - Math.exp(-dt / POSE_TAU);
  displayPoseState = blendPoses(displayPoseState, currentPose, alpha);
  if (poseDistance(displayPoseState, currentPose) < 0.02) displayPoseState = copyPoseValues(currentPose);
  return displayPoseState;
}

function render() {
  if (!renderer) return;
  const dt = Math.min(0.05, clock.getDelta());
  if (cameraLerp < 1) {
    cameraLerp = Math.min(1, cameraLerp + dt * 3.2);
    const u = 1 - (1 - cameraLerp) ** 2;
    camera.position.lerpVectors(cameraFrom, cameraTo, u);
  }
  controls.update();
  elapsed += dt;
  const followed = followPose(dt);
  const idleBase = followed || currentPose;
  const displayPose = idleBase && !look.walking && !look.reducedMotion
    ? idlePose(idleBase, elapsed)
    : idleBase;
  if (mesh && displayPose) applyPose(displayPose);
  const pulse = look.playing ? 0.5 + 0.5 * Math.sin(performance.now() / 220) : 0;
  if (mesh) paintColors(pulse);
  if (mesh && displayPose) updateStrands(displayPose);
  updateArrows();
  updateSparks(dt);
  renderer.render(scene, camera);
}

function lowestFootY() {
  if (!mesh) return 0;
  mesh.skeleton.update();
  const pos = mesh.geometry.attributes.position;
  const index = mesh.geometry.attributes.skinIndex;
  const weight = mesh.geometry.attributes.skinWeight;
  const bones = mesh.skeleton.boneMatrices;
  let minY = Infinity;
  for (let i = 0; i < pos.count; i += 1) {
    const vy = pos.getY(i);
    if (vy > 0.25) continue;
    const vx = pos.getX(i);
    const vz = pos.getZ(i);
    let y = 0;
    const joints = [index.getX(i), index.getY(i), index.getZ(i), index.getW(i)];
    const weights = [weight.getX(i), weight.getY(i), weight.getZ(i), weight.getW(i)];
    for (let k = 0; k < 4; k += 1) {
      const o = joints[k] * 16;
      y += (bones[o + 1] * vx + bones[o + 5] * vy + bones[o + 9] * vz + bones[o + 13]) * weights[k];
    }
    if (y < minY) minY = y;
  }
  return Number.isFinite(minY) ? minY : 0;
}

function applyPose(pose) {
  const rig = prepareRig();
  const world = poseWorldPublic(pose);
  // Drive each three.js bone from the same local rotation the solver uses,
  // by matching the world quaternion the forward kinematics already computed.
  mesh.skeleton.bones.forEach((bone) => {
    const posed = world[bone.name];
    if (!posed) return;
    const parentName = rig.bones[bone.name].parent;
    const parentQuat = parentName ? world[parentName].quat : [0, 0, 0, 1];
    const local = quatMul(quatInv(parentQuat), posed.quat);
    bone.quaternion.set(local[0], local[1], local[2], local[3]);
    if (bone.name === "pelvis") bone.position.y = pose.pelvisY;
  });
  mesh.position.y = 0;
  mesh.updateMatrixWorld(true);
  // Seat the lowest sole vertex cleanly flush on top of the floor disc (zero sinking or floating)
  const floorY = floorMesh ? floorMesh.position.y : 0.001;
  const minY = lowestFootY();
  if (!look.walking) {
    groundOffset = floorY - minY;
    mesh.position.y = groundOffset;
  } else {
    // During walk, prevent any sole vertex dipping below the floor while preserving natural vertical bob
    mesh.position.y = Math.max(groundOffset, floorY - minY);
  }
  mesh.updateMatrixWorld(true);
}


function polishChest(geometry) { if (window.__nop) return;
  const positions = geometry.attributes.position;
  const index = geometry.index;
  if (!positions || !index) return;
  const count = positions.count;
  const nbrs = Array.from({ length: count }, () => []);
  const idx = index.array;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    nbrs[a].push(b, c);
    nbrs[b].push(a, c);
    nbrs[c].push(a, b);
  }

  // Fit each anterior breast from a ring around the nipple, then seat the
  // nipple disk on that surface so a dimple or bump cannot remain.
  for (const sign of [-1, 1]) {
    const cx = sign * 0.090;
    const cy = 1.226;
    const ring = [];
    const disk = [];
    for (let i = 0; i < count; i += 1) {
      const x = positions.getX(i);
      const y = positions.getY(i);
      const z = positions.getZ(i);
      if (z < 0.08 || Math.sign(x || sign) !== sign) continue;
      const r = Math.hypot(x - cx, y - cy);
      if (r < 0.016) disk.push(i);
      else if (r < 0.038 && r > 0.020) ring.push(i);
    }
    if (ring.length < 8 || disk.length < 3) continue;
    // z = a + b*x + c*y + d*x^2 + e*y^2 + f*x*y
    const A = [];
    const rhs = [];
    for (const i of ring) {
      const x = positions.getX(i) - cx;
      const y = positions.getY(i) - cy;
      A.push([1, x, y, x * x, y * y, x * y]);
      rhs.push(positions.getZ(i));
    }
    const coef = fitQuadratic(A, rhs);
    if (!coef) continue;
    for (const i of disk) {
      const x = positions.getX(i) - cx;
      const y = positions.getY(i) - cy;
      const z = coef[0] + coef[1] * x + coef[2] * y + coef[3] * x * x + coef[4] * y * y + coef[5] * x * y;
      positions.setZ(i, z);
    }
  }

  const chest = [];
  for (let i = 0; i < count; i += 1) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    if (Math.abs(x) > 0.025 && Math.abs(x) < 0.13 && y > 1.14 && y < 1.275 && z > 0.08) chest.push(i);
  }
  for (let iter = 0; iter < 16; iter += 1) {
    const next = chest.map((i) => {
      const ring = nbrs[i];
      if (!ring.length) return [positions.getX(i), positions.getY(i), positions.getZ(i)];
      let x = 0, y = 0, z = 0;
      for (const j of ring) {
        x += positions.getX(j);
        y += positions.getY(j);
        z += positions.getZ(j);
      }
      const n = ring.length;
      return [
        positions.getX(i) * 0.25 + (x / n) * 0.75,
        positions.getY(i) * 0.25 + (y / n) * 0.75,
        positions.getZ(i) * 0.15 + (z / n) * 0.85,
      ];
    });
    chest.forEach((i, k) => positions.setXYZ(i, next[k][0], next[k][1], next[k][2]));
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal;
  for (let iter = 0; iter < 20; iter += 1) {
    const next = chest.map((i) => {
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (const j of nbrs[i]) {
        sx += normals.getX(j);
        sy += normals.getY(j);
        sz += Math.max(0.2, normals.getZ(j));
        n += 1;
      }
      if (!n) return [0, 0, 1];
      const x = sx / n;
      const y = sy / n;
      const z = Math.max(0.55, sz / n);
      const len = Math.hypot(x, y, z) || 1;
      return [x / len, y / len, z / len];
    });
    chest.forEach((i, k) => normals.setXYZ(i, next[k][0], next[k][1], next[k][2]));
  }
  normals.needsUpdate = true;
}

function fitQuadratic(A, rhs) {
  const n = 6;
  const M = Array.from({ length: n }, () => Array(n + 1).fill(0));
  for (let r = 0; r < A.length; r += 1) {
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) M[i][j] += A[r][i] * A[r][j];
      M[i][n] += A[r][i] * rhs[r];
    }
  }
  for (let i = 0; i < n; i += 1) {
    let pivot = i;
    for (let r = i + 1; r < n; r += 1) if (Math.abs(M[r][i]) > Math.abs(M[pivot][i])) pivot = r;
    if (Math.abs(M[pivot][i]) < 1e-12) return null;
    [M[i], M[pivot]] = [M[pivot], M[i]];
    const div = M[i][i];
    for (let j = i; j <= n; j += 1) M[i][j] /= div;
    for (let r = 0; r < n; r += 1) {
      if (r === i) continue;
      const f = M[r][i];
      for (let j = i; j <= n; j += 1) M[r][j] -= f * M[i][j];
    }
  }
  return M.map((row) => row[n]);
}

function skinMaterial(vertexColors) {
  return new THREE.MeshPhysicalMaterial({
    color: vertexColors ? "#ffffff" : "#f6eae0",
    roughness: 0.52,
    metalness: 0,
    sheen: 0.9,
    sheenRoughness: 0.36,
    sheenColor: new THREE.Color("#fff8f2"),
    clearcoat: 0.06,
    clearcoatRoughness: 0.72,
    vertexColors,
  });
}

const GROUP_PASTEL = {
  neck: "#cbb4e6",
  shoulder: "#b59ad8",
  chest: "#e89aab",
  arm: "#f0b892",
  abdomen: "#e6c48e",
  back: "#8fbfa6",
  hip: "#d496b6",
  thigh: "#e08aa4",
  leg: "#b7a6dc",
};

function regionColor(id, border, along) {
  const muscle = muscleById(id);
  const color = new THREE.Color(GROUP_PASTEL[muscle?.group] || "#f3e7dc");
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl);
  // Hash by unsided muscle key so left and right stay symmetrical while neighboring straps read distinctly
  const key = id.replace(/^[rl]-/, "");
  let hash = 0;
  for (const ch of key) hash = (hash * 33 + ch.charCodeAt(0)) >>> 0;
  hsl.h = (hsl.h + ((hash % 7) - 3) * 0.011 + 1) % 1;
  hsl.s = Math.min(0.48, Math.max(0.28, hsl.s + ((hash % 3) - 1) * 0.03));
  hsl.l = Math.max(0.61, Math.min(0.79, hsl.l + ((hash % 5) - 2) * 0.018));
  // Crisp anatomical seam contour between neighboring muscles + delicate fibre grain
  const seam = border > 0.22 ? (border - 0.22) / 0.78 : 0;
  hsl.l -= Math.min(0.11, seam * seam * 0.11);
  hsl.l += Math.sin((along || 0) * 95) * 0.006;
  color.setHSL(hsl.h, hsl.s, Math.max(0.44, Math.min(0.84, hsl.l)));
  return color;
}

function isSelectedRegion(id) {
  const selected = look.selected;
  if (!selected || !id) return false;
  if (selected === id) return true;
  // A selection without a side lights both sides.
  if (!/^[rl]-/.test(selected)) return id.replace(/^[rl]-/, "") === selected.replace(/^[rl]-/, "");
  return false;
}

/** Dark rim where the picked muscle meets its neighbours, for a crisp outline. */
function selectionRim(i) {
  const e = edge[i] || 0;
  if (e <= 0.3) return 0;
  const t = Math.min(1, (e - 0.3) / 0.5);
  return t * t * (3 - 2 * t);
}

function muscleSelectionColor(base, i, pulse, marked) {
  if (!marked) {
    // Unmarked: a solid luminous teal fill, brightening gently with the pulse.
    const out = SELECT_FILL.clone().lerp(SELECT_CORE, 0.1 + 0.28 * pulse);
    out.lerp(SELECT_RIM, selectionRim(i) * 0.35);
    return out;
  }
  return markedSelectionColor(base, i, pulse);
}

function baseSelectionColor(i, pulse, marked, stateColor) {
  if (marked && stateColor) return markedSelectionColor(stateColor, i, pulse);
  const out = SELECT_FILL.clone().lerp(SELECT_CORE, 0.1 + 0.28 * pulse);
  out.lerp(SELECT_RIM, selectionRim(i) * 0.25);
  return out;
}

/**
 * Stiff/Sore muscle that is also picked: the muscle keeps its state colour
 * (lightly cooled and brightened), and the glowing outline drawn just outside
 * it marks the selection, so both read.
 */
function markedSelectionColor(stateColor, i, pulse) {
  const out = stateColor.clone().lerp(SELECT_FILL, 0.18 + 0.1 * pulse);
  out.lerp(SELECT_CORE, 0.06 + 0.1 * pulse);
  return out;
}

function buildAdjacency(geometry) {
  const count = geometry.attributes.position.count;
  const idx = geometry.index.array;
  const sets = Array.from({ length: count }, () => new Set());
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    sets[a].add(b).add(c);
    sets[b].add(a).add(c);
    sets[c].add(a).add(b);
  }
  return sets.map((set) => Uint32Array.from(set));
}

/**
 * Vertices just outside the picked muscle (one and two edges away), used to
 * draw a clean glowing outline around it. Recomputed when the selection changes.
 */
let haloKey = null;
function updateSelectionHalo() {
  const key = look.selected || "";
  if (key === haloKey && selectionHalo) return;
  haloKey = key;
  const count = regionIds.length;
  selectionHalo = new Uint8Array(count);
  if (!key || !adjacency) return;
  const inside = (i) => isSelectedRegion(regionIds[i]);
  const frontier = [];
  for (let i = 0; i < count; i += 1) {
    if (inside(i)) continue;
    if (adjacency[i].some(inside)) {
      selectionHalo[i] = 1;
      frontier.push(i);
    }
  }
  for (const i of frontier) {
    for (const j of adjacency[i]) {
      if (!inside(j) && !selectionHalo[j]) selectionHalo[j] = 2;
    }
  }
}

/** 0 (normal strength) .. 1 (very weak) for a Weak mark. */
function weaknessLevel(mark) {
  if (!mark || mark.kind !== "weak") return 0;
  const raw = Number(mark.strength);
  const strength = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0.35;
  return 1 - strength;
}

function paintColors(pulse) {
  const colors = mesh.geometry.attributes.color;
  const muscles = look.layer === "muscles";
  // Base body normally draws a plain skin material. While a muscle is picked,
  // switch it to vertex colours so that muscle can light up on the skin too.
  const anyMarked = Object.values(look.marks || {}).some((mark) => mark && mark.kind);
  const anyComp = !look.walking && Object.values(compensation).some((v) => v > 0.05);
  const useVertex = muscles || Boolean(look.selected) || anyMarked || anyComp;
  if (mesh.material.vertexColors !== useVertex) {
    mesh.material = skinMaterial(useVertex);
  }
  const selectPulse = look.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(elapsed * 4.2);
  updateSelectionHalo();
  const breathPulse = look.reducedMotion ? 0 : (0.5 + 0.5 * Math.sin(elapsed * 3.8));
  for (let i = 0; i < regionIds.length; i += 1) {
    const id = regionIds[i];
    let color = muscles ? CREAM : BASE_SKIN;
    const selected = Boolean(id) && isSelectedRegion(id);
    const compLoad = !look.walking && id ? (compensation[id] || 0) : 0;
    if (!muscles && id && !selected && compLoad > 0.05 && !look.marks?.[id]?.kind && !(Number(look.tightness?.[id]) > 0.05)) {
      // Base body: soft gold glow on unmarked muscles holding the upright posture
      const cov = coverage[i] ?? 1;
      color = BASE_SKIN.clone().lerp(COMP_GLOW_BASE, Math.min(0.78, 0.32 + compLoad * 0.62) * Math.max(cov, 0.6));
    } else if (!muscles && id && !selected && look.marks?.[id]?.kind === "weak") {
      const weakness = weaknessLevel(look.marks[id]);
      const cov = coverage[i] ?? 1;
      color = BASE_SKIN.clone().lerp(WEAK_COLOR, (0.42 + 0.4 * weakness) * Math.max(cov, 0.55));
    } else if (!muscles && selected) {
      const mark = look.marks?.[id];
      const tight = Number(look.tightness?.[id]) || 0;
      const isSore = mark?.kind === "sore";
      const isWeak = mark?.kind === "weak";
      const isStiff = mark?.kind === "stiff" || (!isSore && !isWeak && tight > 0.05);
      let stateColor = null;
      if (isSore) stateColor = BASE_SKIN.clone().lerp(SORE_COLOR, 0.7);
      else if (isWeak) stateColor = BASE_SKIN.clone().lerp(WEAK_COLOR, 0.5 + 0.35 * weaknessLevel(mark));
      else if (isStiff) stateColor = BASE_SKIN.clone().lerp(STIFF_COLOR, Math.min(0.8, 0.4 + tight * 0.4));
      color = baseSelectionColor(i, selectPulse, isSore || isStiff || isWeak, stateColor);
    } else if (muscles && id) {
      const cov = coverage[i] ?? 1;
      const tight = Number(look.tightness?.[id]) || 0;
      const mark = look.marks?.[id];
      const isSore = mark?.kind === "sore";
      const isWeak = mark?.kind === "weak";
      const isStiff = mark?.kind === "stiff" || (!isSore && !isWeak && tight > 0.05);
      const guardLoad = guarding[id] || 0;
      const liveTension = tensions[id] || 0;
      const workLoad = look.walking ? (activity[id] || 0) : 0;
      const hasHighlight = isSore || isStiff || isWeak || selected || workLoad > 0.16 || guardLoad > 0.05 || compLoad > 0.05;

      if (cov > 0.02 || hasHighlight) {
        const reg = regionColor(id, edge[i] || 0, fibre[i] || 0);
        if (isSore) {
          // Warm amber/coral base for Sore, glowing brighter golden-amber when actively guarding mid-motion
          const baseMix = 0.52 + 0.12 * breathPulse;
          reg.lerp(SORE_COLOR, baseMix);
          const guardBoost = Math.min(0.75, guardLoad * (0.52 + 0.25 * pulse));
          if (guardBoost > 0.02) reg.lerp(SORE_GLOW, guardBoost);
          if (tight > 0.05) reg.lerp(STIFF_COLOR, Math.min(0.35, tight * 0.35));
        } else if (isWeak) {
          // Cool slate blue for Weak, deeper as strength drops
          const weakMix = Math.min(0.86, 0.46 + 0.38 * weaknessLevel(mark));
          reg.lerp(WEAK_COLOR, weakMix);
        } else if (isStiff) {
          // Deep crimson/rose for Stiff, pulsing brighter at peak tension
          const stiffMix = Math.min(0.84, 0.34 + tight * 0.38 + liveTension * (0.14 + 0.14 * pulse));
          reg.lerp(STIFF_COLOR, stiffMix);
        } else if (compLoad > 0.05) {
          // Soft warm gold: this muscle is working overtime to keep standing upright
          const compMix = Math.min(0.86, 0.42 + compLoad * 0.58 + 0.05 * breathPulse);
          reg.lerp(COMP_GLOW, compMix);
        } else if (workLoad > 0.16) {
          // Live mid-movement strain glow on unmarked working muscles during Walk
          const strainMix = Math.min(0.5, (workLoad - 0.16) * (0.48 + 0.18 * pulse));
          reg.lerp(WORK_GLOW, strainMix);
        }
        const blend = Math.max(cov, hasHighlight ? Math.min(1, cov + 0.38) : 0);
        color = CREAM.clone().lerp(reg, blend);
        if (selected) color = muscleSelectionColor(color, i, selectPulse, isSore || isStiff || isWeak);
      }
    }
    if (look.selected && selectionHalo && selectionHalo[i]) {
      if (selectionHalo[i] !== 1) continue;
      const ring = 0.95;
      color = color.clone().lerp(SELECT_HALO, ring * (0.78 + 0.22 * selectPulse));
    }
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  colors.needsUpdate = true;
}

function updateStrands(pose) {
  const show = look.debug;
  strand.visible = show;
  if (!show) return;
  const world = poseWorldPublic(pose);
  const positions = [];
  const colors = [];
  for (const spec of musclePathList()) {
    for (const side of ["R", "L"]) {
      const id = `${side === "R" ? "r" : "l"}-${spec.key}`;
      const line = musclePolyline(world, spec, side);
      const tension = tensions[id] || 0;
      const guard = guarding[id] || 0;
      const isSore = look.marks?.[id]?.kind === "sore";
      const color = new THREE.Color(spec.color || "#e7cfc4");
      if (isSore || guard > 0.05) color.lerp(new THREE.Color("#e07b2e"), Math.min(1, 0.35 + guard * 0.65));
      else if (look.debug) color.lerp(new THREE.Color("#9a2f40"), Math.min(1, tension));
      else color.lerp(BLUSH, Math.min(0.65, tension * 0.5));
      for (let i = 0; i < line.length - 1; i += 1) {
        positions.push(...line[i], ...line[i + 1]);
        colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
      }
    }
  }
  const geom = strand.geometry;
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geom.computeBoundingSphere();
}

function updateArrows() {
  for (const arrow of arrows) {
    scene.remove(arrow);
    arrow.dispose?.();
  }
  arrows = [];
  if (!look.debug || !currentPose) return;
  const world = poseWorldPublic(currentPose);
  const ranked = Object.entries(blame)
    .filter(([, entry]) => entry && entry.size > 0.01)
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, 6);
  for (const [key, entry] of ranked) {
    const app = dofApplication(key);
    if (!app) continue;
    const bone = world[app.bone];
    if (!bone) continue;
    const axis = app.axis === "x" ? [1, 0, 0] : app.axis === "y" ? [0, 1, 0] : [0, 0, 1];
    const dir = new THREE.Vector3(...quatRot(bone.quat, axis)).multiplyScalar(entry.pull >= 0 ? 1 : -1);
    if (dir.lengthSq() < 1e-6) continue;
    dir.normalize();
    const origin = new THREE.Vector3(...bone.pos);
    const length = Math.min(0.22, 0.05 + entry.size * 1.6);
    const arrowColor = entry.mode === "sore" ? 0xd97b34 : entry.mode === "weak" ? 0x4a78c2 : 0xb74b5a;
    const arrow = new THREE.ArrowHelper(dir, origin, length, arrowColor, 0.04, 0.025);
    scene.add(arrow);
    arrows.push(arrow);
  }
}

function pickAt(event) {
  if (!mesh) return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hitMesh = deformedMesh();
  const hits = raycaster.intersectObject(hitMesh, false);
  hitMesh.geometry.dispose();
  if (!hits.length) return;
  const face = hits[0].face;
  const ids = [regionIds[face.a], regionIds[face.b], regionIds[face.c]].filter(Boolean);
  if (!ids.length) return;
  onPick(ids[0]);
}

function deformedMesh() {
  mesh.skeleton.update();
  const pos = mesh.geometry.attributes.position;
  const index = mesh.geometry.attributes.skinIndex;
  const weight = mesh.geometry.attributes.skinWeight;
  const bones = mesh.skeleton.boneMatrices;
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    let x = 0;
    let y = 0;
    let z = 0;
    const joints = [index.getX(i), index.getY(i), index.getZ(i), index.getW(i)];
    const weights = [weight.getX(i), weight.getY(i), weight.getZ(i), weight.getW(i)];
    for (let k = 0; k < 4; k += 1) {
      const o = joints[k] * 16;
      const tx = bones[o] * vx + bones[o + 4] * vy + bones[o + 8] * vz + bones[o + 12];
      const ty = bones[o + 1] * vx + bones[o + 5] * vy + bones[o + 9] * vz + bones[o + 13];
      const tz = bones[o + 2] * vx + bones[o + 6] * vy + bones[o + 10] * vz + bones[o + 14];
      x += tx * weights[k];
      y += ty * weights[k];
      z += tz * weights[k];
    }
    out[i * 3] = x;
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = z;
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(out, 3));
  geom.setIndex(mesh.geometry.index);
  geom.computeVertexNormals();
  return new THREE.Mesh(geom);
}


// ---------------------------------------------------------------------------
// Sore-muscle lightning sparks (Walk only).
// Tiny jagged bolts float just off the skin of each muscle marked Sore, anchored
// to the live skinned surface and pushed outward along the surface normal so a
// clear gap stays between the body and the start of every bolt.
// ---------------------------------------------------------------------------
const SPARK_OUTER = new THREE.Color("#e84a10"); // rich electric vermilion
const SPARK_MID = new THREE.Color("#ff6b1a"); // deep amber-orange
const SPARK_CORE = new THREE.Color("#ffd43b"); // crisp bright gold-yellow
const SPARK_GAP = 0.038; // metres from skin to bolt start (~3.8 cm)
const SPARK_BOLTS = 3; // bolts per sore muscle
const SPARK_SEGMENTS = 4;
let sparkRoot = null;
let sparkRegions = null;
const sparkCache = new Map(); // muscle id -> anchor descriptors (bind-pose vertex picks)
const sparkPool = new Map(); // muscle id -> bolt entries
let sparkClock = 0;
let sparkStats = { muscles: [], bolts: 0, visible: 0 };

function sparkHash(text) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h >>> 0;
}
function sparkRand(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/** Group bind-pose vertices by muscle id, remembering each vertex's dominant bone. */
function sparkRegionIndex() {
  if (sparkRegions && sparkRegions.source === regionIds) return sparkRegions;
  const byId = new Map();
  const skinIndex = mesh.geometry.attributes.skinIndex;
  const skinWeight = mesh.geometry.attributes.skinWeight;
  for (let i = 0; i < regionIds.length; i += 1) {
    const id = regionIds[i];
    if (!id) continue;
    if ((coverage[i] ?? 1) < 0.45) continue;
    let list = byId.get(id);
    if (!list) byId.set(id, (list = []));
    list.push(i);
  }
  sparkRegions = { source: regionIds, byId, skinIndex, skinWeight };
  sparkCache.clear();
  return sparkRegions;
}

/**
 * Pick SPARK_BOLTS anchor vertices spread along the muscle, each near the
 * middle of its slice and on the outward-facing skin.
 */
const _pickPos = new THREE.Vector3();
const _pickNrm = new THREE.Vector3();
const _toCam = new THREE.Vector3();

/**
 * Pick SPARK_BOLTS anchor vertices spread along the muscle. Chosen per frame
 * from the live posed surface: each bolt sits on the part of its slice that
 * lies on the visible outline (surface normal roughly side-on to the camera),
 * so pushing it out along the normal moves it into open background beside the
 * body instead of floating in front of the skin where it would overlap.
 */
function sparkAnchorsFor(id) {
  const index = sparkRegionIndex();
  const list = index.byId.get(id) || [];
  const anchors = [];
  if (!list.length) return anchors;
  const pos = mesh.geometry.attributes.position;
  const nrm = mesh.geometry.attributes.normal;
  let fMin = Infinity;
  let fMax = -Infinity;
  for (const i of list) {
    fMin = Math.min(fMin, fibre[i] || 0);
    fMax = Math.max(fMax, fibre[i] || 0);
  }
  const span = Math.max(1e-5, fMax - fMin);
  const stride = Math.max(1, Math.floor(list.length / 260));
  for (let b = 0; b < SPARK_BOLTS; b += 1) {
    const lo = fMin + span * (0.16 + 0.68 * (b / SPARK_BOLTS));
    const hi = fMin + span * (0.16 + 0.68 * ((b + 1) / SPARK_BOLTS));
    const mid = (lo + hi) / 2;
    let best = -1;
    let bestScore = -Infinity;
    for (let li = 0; li < list.length; li += stride) {
      const i = list[li];
      const f = fibre[i] || 0;
      if (f < lo || f > hi) continue;
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const rl = Math.hypot(x, z) || 1;
      const outward = (nrm.getX(i) * x + nrm.getZ(i) * z) / rl;
      sparkSurface({ vertex: i }, _pickPos, _pickNrm);
      _toCam.copy(camera.position).sub(_pickPos).normalize();
      const facing = _pickNrm.dot(_toCam); // 1 = toward camera, 0 = outline, <0 = far side
      let score = -(Math.abs(f - mid) / span) * 1.6 - (edge[i] || 0) * 0.5 + outward * 0.5;
      score -= Math.abs(facing) * 3.2;
      if (facing < -0.12) score -= 2.5; // far side would be hidden behind the body
      if (x * nrm.getX(i) < -0.002) score -= 2.0; // inner faces between the limbs
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) best = list[Math.floor(((b + 0.5) / SPARK_BOLTS) * list.length)];
    anchors.push({ vertex: best, slot: b, lo, hi });
  }
  return anchors;
}

const _sp = new THREE.Vector3();
const _sn = new THREE.Vector3();
const _sq = new THREE.Vector3();

/** Live skinned world position + outward normal of a bind-pose vertex. */
function sparkSurface(anchor, outPos, outNormal) {
  const geo = mesh.geometry;
  const v = anchor.vertex;
  const px = geo.attributes.position.getX(v);
  const py = geo.attributes.position.getY(v);
  const pz = geo.attributes.position.getZ(v);
  _sp.set(px, py, pz);
  mesh.applyBoneTransform(v, _sp);
  outPos.copy(_sp);
  mesh.localToWorld(outPos);
  // Normal: skin the vertex and a point nudged along its normal, then difference.
  const nx = geo.attributes.normal.getX(v);
  const ny = geo.attributes.normal.getY(v);
  const nz = geo.attributes.normal.getZ(v);
  _sn.set(px + nx * 0.01, py + ny * 0.01, pz + nz * 0.01);
  mesh.applyBoneTransform(v, _sn);
  _sq.copy(_sn);
  mesh.localToWorld(_sq);
  outNormal.copy(_sq).sub(outPos);
  if (outNormal.lengthSq() < 1e-10) outNormal.set(nx, ny, nz).transformDirection(mesh.matrixWorld);
  outNormal.normalize();
}

function makeBoltGeometry() {
  // Two crossed ribbons (plus-shaped cross-section) so the bolt keeps visible
  // thickness from any camera angle. SPARK_SEGMENTS segments -> SEGMENTS+1 rows.
  const rows = SPARK_SEGMENTS + 1;
  const verts = rows * 4;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  const idx = [];
  for (let r = 0; r < rows - 1; r += 1) {
    for (let strip = 0; strip < 2; strip += 1) {
      const a = r * 4 + strip * 2;
      const b = a + 1;
      const c = a + 4;
      const d = a + 5;
      idx.push(a, b, d, a, d, c);
    }
  }
  geometry.setIndex(idx);
  return geometry;
}

function makeBolt(id, slot) {
  const group = new THREE.Group();
  const glowMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    toneMapped: false,
  });
  const glow = new THREE.Mesh(makeBoltGeometry(), glowMat);
  glow.renderOrder = 5;
  glow.frustumCulled = false;
  const coreMat = glowMat.clone();
  const core = new THREE.Mesh(makeBoltGeometry(), coreMat);
  core.renderOrder = 6;
  core.frustumCulled = false;
  group.add(glow, core);
  group.visible = false;
  sparkRoot.add(group);
  const rand = sparkRand(sparkHash(id) + slot * 7919);
  return {
    id,
    slot,
    group,
    glow,
    core,
    phase: rand(),
    period: 0.85 + rand() * 0.4,
    tilt: (rand() - 0.5) * 0.9,
    roll: rand() * Math.PI * 2,
    shapeSeed: Math.floor(rand() * 1e9),
    length: 0.059 + rand() * 0.012, // 5.9 - 7.1 cm (drawn ~5.5 - 7 cm)
    lastShape: -1,
  };
}

/**
 * Jagged bolt polyline in a local frame: +Y runs outward along the surface
 * normal, X/Z span the surface. Returns SEGMENTS+1 points.
 */
function boltPoints(entry, shapeStep, length) {
  // Classic lightning silhouette: sharp alternating kinks across the bolt,
  // drawn in the local XY plane (X = camera-facing lateral axis).
  const rand = sparkRand(entry.shapeSeed + shapeStep * 104729);
  const kinks = [
    [0, 0],
    [1, 0.27],
    [-0.75, 0.5],
    [0.85, 0.73],
    [-0.15, 1],
  ];
  const amp = length * (0.2 + rand() * 0.06);
  const flip = entry.slot % 2 === 0 ? 1 : -1;
  return kinks.map(([k, u], i) => {
    const jitter = i === 0 ? 0 : (rand() - 0.5) * 0.25;
    return new THREE.Vector3((k * flip + jitter) * amp, u * length, 0);
  });
}

const _bt = new THREE.Vector3();
const _bs1 = new THREE.Vector3();
const _bs2 = new THREE.Vector3();
const _brow = new THREE.Vector3();

function writeBolt(meshObj, pts, frameX, frameZ, width, colours) {
  const position = meshObj.geometry.attributes.position;
  const color = meshObj.geometry.attributes.color;
  const rows = pts.length;
  for (let r = 0; r < rows; r += 1) {
    const prev = pts[Math.max(0, r - 1)];
    const next = pts[Math.min(rows - 1, r + 1)];
    _bt.copy(next).sub(prev).normalize();
    _bs1.crossVectors(_bt, frameZ);
    if (_bs1.lengthSq() < 1e-8) _bs1.copy(frameX);
    _bs1.normalize();
    _bs2.crossVectors(_bt, _bs1).normalize();
    const u = r / (rows - 1);
    const w = width * (1 - 0.55 * u); // taper toward the tip
    const c = colours(u);
    for (let s = 0; s < 2; s += 1) {
      const side = s === 0 ? _bs1 : _bs2;
      for (let e = 0; e < 2; e += 1) {
        const sign = e === 0 ? -1 : 1;
        _brow.copy(pts[r]).addScaledVector(side, sign * w);
        const vi = r * 4 + s * 2 + e;
        position.setXYZ(vi, _brow.x, _brow.y, _brow.z);
        color.setXYZ(vi, c.r, c.g, c.b);
      }
    }
  }
  position.needsUpdate = true;
  color.needsUpdate = true;
  meshObj.geometry.computeBoundingSphere();
}

const _glowColour = new THREE.Color();
function glowColours(u) {
  // Outer ribbon stays deep vermilion at the root and warms to amber-orange at the tip.
  return _glowColour.copy(SPARK_OUTER).lerp(SPARK_MID, 0.25 + 0.6 * u);
}
const _coreColour = new THREE.Color();
function coreColours(u) {
  return _coreColour.copy(SPARK_CORE).lerp(SPARK_MID, 0.12 * u);
}

function soreSparkIds() {
  if (!look.walking || !mesh) return [];
  const ids = [];
  for (const [id, mark] of Object.entries(look.marks || {})) {
    if (mark && mark.kind === "sore") ids.push(id);
  }
  return ids.sort();
}

const _anchorPos = new THREE.Vector3();
const _anchorNrm = new THREE.Vector3();
const _frameX = new THREE.Vector3();
const _frameZ = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _worldPts = [];


// Skinned body vertices for this frame, used to keep every bolt clear of the skin
// (for example a bolt behind the calf must also stay clear of a heel that sticks out).
let sparkBody = null;
const _cb = new THREE.Vector3();
function cacheSparkBody() {
  const geo = mesh.geometry;
  const count = geo.attributes.position.count;
  if (!sparkBody || sparkBody.length !== count * 3) sparkBody = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    _cb.set(geo.attributes.position.getX(i), geo.attributes.position.getY(i), geo.attributes.position.getZ(i));
    mesh.applyBoneTransform(i, _cb);
    mesh.localToWorld(_cb);
    sparkBody[i * 3] = _cb.x;
    sparkBody[i * 3 + 1] = _cb.y;
    sparkBody[i * 3 + 2] = _cb.z;
  }
}
function sparkClearance(points) {
  let best = Infinity;
  if (!sparkBody) return best;
  for (const p of points) {
    for (let o = 0; o < sparkBody.length; o += 3) {
      const dx = sparkBody[o] - p.x;
      const dy = sparkBody[o + 1] - p.y;
      const dz = sparkBody[o + 2] - p.z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < best) best = d;
    }
  }
  return Math.sqrt(best);
}


// Screen-space occupancy of the body this frame, so a bolt that would be drawn
// on top of the skin (in front of it) can be moved to another spot on its muscle.
const SPARK_CELL = 0.012;
let sparkScreen = new Map();
const _pj = new THREE.Vector3();
function cacheSparkScreen() {
  sparkScreen = new Map();
  if (!sparkBody) return;
  for (let o = 0; o < sparkBody.length; o += 3) {
    _pj.set(sparkBody[o], sparkBody[o + 1], sparkBody[o + 2]).project(camera);
    const key = Math.floor(_pj.x / SPARK_CELL) + "," + Math.floor(_pj.y / SPARK_CELL);
    const prev = sparkScreen.get(key);
    if (prev === undefined || _pj.z < prev) sparkScreen.set(key, _pj.z);
  }
}
/** How many bolt points land on top of the body (in front of the skin) on screen. */
function sparkScreenOverlap(points) {
  let hits = 0;
  for (const p of points) {
    _pj.copy(p).project(camera);
    const cx = Math.floor(_pj.x / SPARK_CELL);
    const cy = Math.floor(_pj.y / SPARK_CELL);
    let front = Infinity;
    let covered = false;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const z = sparkScreen.get((cx + dx) + "," + (cy + dy));
        if (z !== undefined) {
          covered = true;
          front = Math.min(front, z);
        }
      }
    }
    if (covered && _pj.z < front - 0.0004) hits += 1;
  }
  return hits;
}


/** Try other vertices in the anchor's slice; return the placement with the least screen overlap. */
function sparkAlternateAnchor(id, anchor, bolt, pop, strain, shapeStep) {
  const index = sparkRegionIndex();
  const list = index.byId.get(id) || [];
  if (!list.length || anchor.lo === undefined) return null;
  const pos = mesh.geometry.attributes.position;
  const stride = Math.max(1, Math.floor(list.length / 260));
  const length = bolt.length * (0.92 + 0.08 * pop) * (strain ? 1.08 : 1);
  const local = boltPoints(bolt, shapeStep, length);
  let best = null;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let li = 0; li < list.length; li += stride) {
    const i = list[li];
    const f = fibre[i] || 0;
    if (i === anchor.vertex) continue;
    const inSlice = f >= anchor.lo && f <= anchor.hi;
    const x = pos.getX(i);
    if (x * mesh.geometry.attributes.normal.getX(i) < -0.002) continue;
    sparkSurface({ vertex: i }, p, n);
    _toCam.copy(camera.position).sub(p).normalize();
    if (n.dot(_toCam) < -0.12) continue;
    const q = new THREE.Quaternion().setFromUnitVectors(_up, n);
    const fx = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const tiltDir = fx.clone().applyAxisAngle(n, bolt.roll);
    const dir = n.clone().addScaledVector(tiltDir, 0.18 + Math.abs(bolt.tilt) * 0.25).normalize();
    let gap = SPARK_GAP + 0.005 * pop + (strain ? 0.003 : 0);
    let start = p.clone().addScaledVector(n, gap);
    const view = camera.position.clone().sub(start).normalize();
    let lateral = new THREE.Vector3().crossVectors(dir, view);
    if (lateral.lengthSq() < 0.04) lateral.crossVectors(dir, Math.abs(dir.y) < 0.9 ? _up : fx);
    lateral.normalize();
    const pts = local.map((lp) => start.clone().addScaledVector(dir, lp.y).addScaledVector(lateral, lp.x));
    let clearance = sparkClearance(pts);
    for (let tries = 0; tries < 4 && clearance < 0.024; tries += 1) {
      gap += Math.min(0.02, 0.024 - clearance + 0.002);
      start = p.clone().addScaledVector(n, gap);
      pts.forEach((w, pi) => w.copy(start).addScaledVector(dir, local[pi].y).addScaledVector(lateral, local[pi].x));
      clearance = sparkClearance(pts);
    }
    const overlap = sparkScreenOverlap(pts);
    const facing = Math.abs(n.dot(_toCam));
    const score = overlap * 10 + facing + (inSlice ? 0 : 1.5);
    if (!best || score < best.score) {
      best = { score, overlap, anchor: { ...anchor, vertex: i }, dir, lateral, gap, start, pts, clearance };
      if (overlap === 0 && facing < 0.25) break;
    }
  }
  return best && best.overlap === 0 ? best : null;
}


let sparkBodyCentre = null;
function cacheSparkBodyCentre() {
  if (!sparkBody) return;
  let x = 0;
  let y = 0;
  let n = 0;
  for (let o = 0; o < sparkBody.length; o += 3) {
    _pj.set(sparkBody[o], sparkBody[o + 1], sparkBody[o + 2]).project(camera);
    x += _pj.x;
    y += _pj.y;
    n += 1;
  }
  sparkBodyCentre = n ? { x: x / n, y: y / n } : null;
}

function updateSparks(dt) {
  if (!mesh || !scene) return;
  if (!sparkRoot) {
    sparkRoot = new THREE.Group();
    sparkRoot.name = "sore-sparks";
    scene.add(sparkRoot);
  }
  const ids = soreSparkIds();
  const active = new Set(ids);
  for (const [id, bolts] of sparkPool) {
    if (!active.has(id)) for (const bolt of bolts) bolt.group.visible = false;
  }
  sparkStats = { muscles: [], bolts: 0, visible: 0 };
  if (!ids.length) {
    sparkRoot.visible = false;
    return;
  }
  sparkRoot.visible = true;
  mesh.skeleton.update();
  mesh.updateMatrixWorld(true);
  cacheSparkBody();
  cacheSparkScreen();
  cacheSparkBodyCentre();

  const reduced = Boolean(look.reducedMotion);
  const animating = Boolean(look.playing) && !reduced;
  if (animating) sparkClock += dt;
  // Frozen / paused walk frames (and reduced motion) show one crisp, steady pose.
  const still = !animating;

  for (const id of ids) {
    let bolts = sparkPool.get(id);
    if (!bolts) {
      bolts = [];
      for (let s = 0; s < SPARK_BOLTS; s += 1) bolts.push(makeBolt(id, s));
      sparkPool.set(id, bolts);
    }
    const anchors = sparkAnchorsFor(id);
    const strain = look.glow?.[id] ? 1 : 0;
    const muscleInfo = { id, strain: Boolean(strain), bolts: [] };
    anchors.forEach((picked, s) => {
      let anchor = picked;
      const bolt = bolts[s];
      if (!bolt) return;
      sparkSurface(anchor, _anchorPos, _anchorNrm);

      // Burst timing: each bolt pops, holds, and fades on its own staggered clock.
      let alpha;
      let pop;
      let shapeStep;
      if (still) {
        alpha = [0.95, 0.8, 0.9][s % 3];
        pop = 0.25;
        shapeStep = 0;
      } else {
        // Staggered flicker: each bolt stays clearly lit for most of its cycle and
        // only dips briefly (never fully out), so at least 2 of 3 bolts per sore
        // muscle read clearly at any moment during live playback.
        const period = bolt.period * (strain ? 0.72 : 1);
        const cycle = sparkClock / period + s / SPARK_BOLTS + bolt.phase * 0.08;
        const t = cycle % 1;
        const dip = t < 0.12 ? Math.sin((t / 0.12) * Math.PI) : 0;
        alpha = 1 - (strain ? 0.18 : 0.28) * dip;
        pop = 0.25 + 0.75 * dip;
        shapeStep = Math.floor(cycle) + s;
      }
      if (alpha <= 0.01) {
        bolt.group.visible = false;
        muscleInfo.bolts.push({ slot: s, alpha: 0 });
        return;
      }

      // Bolt axis: outward normal, tilted slightly so it angles away from the skin.
      _quat.setFromUnitVectors(_up, _anchorNrm);
      _frameX.set(1, 0, 0).applyQuaternion(_quat);
      const tiltDir = _frameX.clone().applyAxisAngle(_anchorNrm, bolt.roll);
      let dir = _anchorNrm.clone().addScaledVector(tiltDir, 0.18 + Math.abs(bolt.tilt) * 0.25).normalize();

      let gap = SPARK_GAP + 0.005 * pop + (strain ? 0.003 : 0);
      let start = _anchorPos.clone().addScaledVector(_anchorNrm, gap);
      const length = bolt.length * (0.92 + 0.08 * pop) * (strain ? 1.08 : 1);
      const local = boltPoints(bolt, shapeStep, length);
      // Zig-zag plane faces the camera so the lightning silhouette always reads.
      const view = camera.position.clone().sub(start).normalize();
      let lateral = new THREE.Vector3().crossVectors(dir, view);
      if (lateral.lengthSq() < 0.04) lateral.crossVectors(dir, Math.abs(dir.y) < 0.9 ? _up : _frameX);
      lateral.normalize();
      _worldPts.length = 0;
      for (const p of local) {
        _worldPts.push(start.clone().addScaledVector(dir, p.y).addScaledVector(lateral, p.x));
      }
      // Clearance: if any part of the bolt comes within ~2.4 cm of any skin
      // (another limb, the heel, the other leg), slide it further out along the normal.
      let clearance = sparkClearance(_worldPts);
      for (let tries = 0; tries < 4 && clearance < 0.024; tries += 1) {
        const push = Math.min(0.02, 0.024 - clearance + 0.002);
        gap += push;
        start = _anchorPos.clone().addScaledVector(_anchorNrm, gap);
        for (let pi = 0; pi < local.length; pi += 1) {
          _worldPts[pi].copy(start).addScaledVector(dir, local[pi].y).addScaledVector(lateral, local[pi].x);
        }
        clearance = sparkClearance(_worldPts);
      }
      let overlap = sparkScreenOverlap(_worldPts);
      if (overlap > 0) {
        // Drawn over the skin from this camera: look for another spot in the same
        // slice of this muscle where the bolt floats in open space.
        const alt = sparkAlternateAnchor(id, anchor, bolt, pop, strain, shapeStep);
        if (alt) {
          anchor = alt.anchor;
          sparkSurface(anchor, _anchorPos, _anchorNrm);
          dir = alt.dir;
          lateral = alt.lateral;
          gap = alt.gap;
          start = alt.start;
          _worldPts.length = 0;
          for (const p of alt.pts) _worldPts.push(p);
          clearance = alt.clearance;
          overlap = alt.overlap;
        }
      }
      if (overlap > 0 && sparkBodyCentre) {
        // Still drawn over the skin (for example the legs overlap in side view at
        // heel strike): slide the bolt sideways on screen, away from the body
        // centre, until it floats in open space, never letting it near the skin.
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
        const upv = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
        const here = start.clone().project(camera);
        let sx = here.x - sparkBodyCentre.x;
        let sy = here.y - sparkBodyCentre.y;
        const sl = Math.hypot(sx, sy) || 1;
        sx /= sl;
        sy /= sl;
        const shift = right.clone().multiplyScalar(sx).addScaledVector(upv, sy).normalize();
        const base = _worldPts.map((p) => p.clone());
        for (let step = 1; step <= 14 && overlap > 0; step += 1) {
          const moved = base.map((p) => p.clone().addScaledVector(shift, step * 0.008));
          const clear = sparkClearance(moved);
          if (clear < 0.024) continue;
          const ov = sparkScreenOverlap(moved);
          if (ov < overlap) {
            overlap = ov;
            clearance = clear;
            _worldPts.length = 0;
            for (const p of moved) _worldPts.push(p);
            start = start.clone();
          }
        }
      }
      const depth = new THREE.Vector3().crossVectors(lateral, dir).normalize();
      const glowWidth = 0.0046 * 1.7 * (strain ? 1.15 : 1);
      writeBolt(bolt.glow, _worldPts, lateral, depth, glowWidth, glowColours);
      writeBolt(bolt.core, _worldPts, lateral, depth, glowWidth * 0.45, coreColours);
      if (overlap > 0) {
        // No open space found beside the body from this camera: skip this bolt
        // rather than draw it on top of the skin.
        bolt.group.visible = false;
        muscleInfo.bolts.push({ slot: s, alpha: 0, overlap });
        return;
      }
      bolt.glow.material.opacity = alpha;
      bolt.core.material.opacity = alpha;
      bolt.group.visible = true;
      sparkStats.bolts += 1;
      sparkStats.visible += 1;
      muscleInfo.bolts.push({
        slot: s,
        alpha: Number(alpha.toFixed(3)),
        skin: _anchorPos.toArray().map((v) => Number(v.toFixed(4))),
        vertex: anchor.vertex,
        region: regionIds[anchor.vertex],
        pts: _worldPts.map((p) => p.toArray().map((v) => Number(v.toFixed(4)))),
        start: start.toArray().map((v) => Number(v.toFixed(4))),
        normal: _anchorNrm.toArray().map((v) => Number(v.toFixed(4))),
        gap: Number(gap.toFixed(4)),
        clearance: Number(clearance.toFixed(4)),
        overlap,
        length: Number(length.toFixed(4)),
      });
    });
    sparkStats.muscles.push(muscleInfo);
  }
}

/** Debug/verification hook: current spark placement. */
export function soreSparkDebug() {
  if (!mesh || !sparkBody) return null;
  const body = [];
  for (let o = 0; o < sparkBody.length; o += 9) {
    _cb.set(sparkBody[o], sparkBody[o + 1], sparkBody[o + 2]).project(camera);
    body.push([Number(_cb.x.toFixed(3)), Number(_cb.y.toFixed(3)), Number(_cb.z.toFixed(4))]);
  }
  const bolts = [];
  for (const m of sparkStats.muscles) for (const b of m.bolts) {
    if (!b.pts) continue;
    bolts.push({ id: m.id, slot: b.slot, region: b.region, pts: b.pts.map((q) => { _cb.fromArray(q).project(camera); return [Number(_cb.x.toFixed(3)), Number(_cb.y.toFixed(3)), Number(_cb.z.toFixed(4))]; }) });
  }
  return { body, bolts };
}

export function soreSparkScene() {
  const out = [];
  scene.traverse((o) => {
    if (!o.isMesh || o === mesh) return;
    const wp = new THREE.Vector3();
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    o.localToWorld(wp.copy(o.geometry.boundingSphere.center));
    const pr = wp.clone().project(camera);
    out.push({ name: o.parent?.name || "", visible: o.visible && o.parent?.visible && (o.parent?.parent?.visible ?? true), opacity: o.material?.opacity, world: wp.toArray().map((v) => +v.toFixed(4)), ndc: [+pr.x.toFixed(3), +pr.y.toFixed(3)] });
  });
  const canvas = renderer.domElement.getBoundingClientRect();
  const frame = document.getElementById("figure-frame").getBoundingClientRect();
  return { out, canvas: { x: canvas.x, y: canvas.y, w: canvas.width, h: canvas.height }, frame: { x: frame.x, y: frame.y, w: frame.width, h: frame.height }, cam: camera.position.toArray() };
}

export function soreSparkStats() {
  return sparkStats;
}

function quatMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

function quatInv(q) {
  return [-q[0], -q[1], -q[2], q[3]];
}

function quatRot(q, v) {
  const p = quatMul(quatMul(q, [v[0], v[1], v[2], 0]), quatInv(q));
  return [p[0], p[1], p[2]];
}

function parseGlb(buffer) {
  const view = new DataView(buffer);
  let json;
  let bin;
  if (view.getUint32(0, true) === 0x46546c67) {
    const jsonLength = view.getUint32(12, true);
    json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)).replaceAll("\0", ""));
    const binStart = 20 + jsonLength + 8;
    bin = new Uint8Array(buffer, binStart);
  } else {
    json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer)));
    const uri = json.buffers[0].uri;
    const b64 = uri.slice(uri.indexOf(",") + 1);
    const raw = atob(b64);
    bin = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bin[i] = raw.charCodeAt(i);
  }
  const views = json.bufferViews;
  const accessors = json.accessors;

  function bytes(accessorIndex) {
    const accessor = accessors[accessorIndex];
    const bufferView = views[accessor.bufferView];
    const start = bufferView.byteOffset || 0;
    return bin.slice(start, start + bufferView.byteLength);
  }

  const indexBytes = bytes(0);
  const indexArray = indexBytes.byteLength / 2 === accessors[0].count
    ? new Uint16Array(indexBytes.buffer, indexBytes.byteOffset, accessors[0].count)
    : new Uint32Array(indexBytes.buffer, indexBytes.byteOffset, accessors[0].count);
  const positions = new Float32Array(bytes(1).buffer, bytes(1).byteOffset, accessors[1].count * 3);
  const normals = new Float32Array(bytes(2).buffer, bytes(2).byteOffset, accessors[2].count * 3);
  const joints = new Uint16Array(bytes(3).buffer, bytes(3).byteOffset, accessors[3].count * 4);
  const weights = new Float32Array(bytes(4).buffer, bytes(4).byteOffset, accessors[4].count * 4);
  const inverses = new Float32Array(bytes(5).buffer, bytes(5).byteOffset, accessors[5].count * 16);

  // Typed-array views on a sliced Uint8Array can be offset. Copy to be safe.
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions.slice(), 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals.slice(), 3));
  geometry.setAttribute("skinIndex", new THREE.BufferAttribute(joints.slice(), 4));
  geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weights.slice(), 4));
  geometry.setIndex(new THREE.BufferAttribute(indexArray.slice(), 1));

  const nodes = json.nodes;
  const boneOf = new Map();
  for (let i = 0; i < nodes.length; i += 1) {
    if (nodes[i].mesh !== undefined) continue;
    const bone = new THREE.Bone();
    bone.name = nodes[i].name;
    if (nodes[i].translation) bone.position.fromArray(nodes[i].translation);
    if (nodes[i].rotation) bone.quaternion.fromArray(nodes[i].rotation);
    boneOf.set(i, bone);
  }
  for (let i = 0; i < nodes.length; i += 1) {
    const bone = boneOf.get(i);
    if (!bone || !nodes[i].children) continue;
    for (const child of nodes[i].children) {
      if (boneOf.has(child)) bone.add(boneOf.get(child));
    }
  }
  const skin = json.skins[0];
  const ordered = skin.joints.map((index) => boneOf.get(index));
  const inverseMatrices = ordered.map((_, i) => new THREE.Matrix4().fromArray(inverses.slice(i * 16, i * 16 + 16)));
  const material = skinMaterial(true);
  const skinned = new THREE.SkinnedMesh(geometry, material);
  skinned.castShadow = true;
  skinned.frustumCulled = false;
  skinned.add(boneOf.get(skin.skeleton));
  const skeleton = new THREE.Skeleton(ordered, inverseMatrices);
  skinned.bind(skeleton);
  return { mesh: skinned };
}

void FLOOR;

