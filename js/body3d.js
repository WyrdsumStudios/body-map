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
import { idlePose } from "./solver.js?v=29";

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
  renderer.shadowMap.enabled = true;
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

async function loadMesh() {
  const response = await fetch("assets/body/female-mannequin.gltf?v=29");
  const buffer = await response.arrayBuffer();
  const built = parseGlb(buffer);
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
  baseFrames = captureFrames();
  ready = true;
  polishChest(mesh.geometry);
  paintColors(0);
  if (queuedShape) applyBodyShape(queuedShape);
  resize();
  setBodyActive(true);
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
  // Pause: the app returns the target to standing. Ease out of the last stride
  // instead of freezing or snapping.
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


function polishChest(geometry) {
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

