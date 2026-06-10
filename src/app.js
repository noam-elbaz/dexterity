// Dexterity — real-time two-hand 3D tracking in the browser.
//
// Pipeline:  camera ─► MediaPipe/TFJS hand-pose-detection ─► One Euro smoothing
//            ─► metric→world transform (depth + xyz rotation) ─► three.js mesh
//
// State machine:  boot ─► calibrate ─► track   (recalibrate returns to calibrate)

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { OutlineEffect } from 'three/examples/jsm/effects/OutlineEffect.js';

import { HandTracker } from './handTracker.js';
import { Calibrator } from './calibration.js';
import { HandMesh } from './handModel.js';
import { ArraySmoother } from './oneEuroFilter.js';
import {
  NUM_LANDMARKS,
  HAND_CONNECTIONS,
  WRIST,
  MIDDLE_MCP,
} from './constants.js';

// ───────────────────────────── tuning constants ─────────────────────────────
const CAMERA_DIST = 18;          // nominal camera distance from origin
const FOV = 50;                  // vertical field of view (deg)
const TARGET_SPAN = 3.4;         // rendered world size of wrist→middle_mcp span
const BASE_UNIT = 0.5;           // world size of one joint-radius unit
const DEPTH_GAIN = 10;           // apparent-size → z translation strength
const DEPTH_CLAMP = 9;           // max |z| translation from depth
// Playful, candy-bright palette (3D mesh + matching PiP overlay).
const HAND_COLORS = { Left: 0x35e3c4, Right: 0xff77c8 };
const HAND_CSS = { Left: '#35e3c4', Right: '#ff77c8' };

// ───────────────────────────── DOM references ───────────────────────────────
const $ = (id) => document.getElementById(id);
const els = {
  cam: $('cam'),
  pip: $('pip-overlay'),
  status: $('status'),
  calibPanel: $('calib-panel'),
  calibText: $('calib-text'),
  calibRing: $('calib-ring'),
  calibPct: $('calib-pct'),
  btnStart: $('btn-start'),
  btnSkip: $('btn-skip'),
  fps: $('fps'),
  handCount: $('hand-count'),
  depthL: $('depth-l'),
  depthR: $('depth-r'),
  runtime: $('runtime'),
  smoothing: $('smoothing'),
  responsiveness: $('responsiveness'),
  palmToggle: $('palm-toggle'),
  btnRecal: $('btn-recal'),
  btnResetView: $('btn-reset-view'),
  error: $('error'),
  errorText: $('error-text'),
  toast: $('toast'),
};

// ───────────────────────────── app singletons ───────────────────────────────
const tracker = new HandTracker();
const calibrator = new Calibrator({ requiredFrames: 90 });

let scene, camera, renderer, outline, controls, pipCtx;
let planeW = 16, planeH = 16, videoW = 640, videoH = 480;
let state = 'boot';
let running = true;
let latestHands = [];
let lerp = 0.3;
let minCutoff = 1.5;

// FPS bookkeeping
let frames = 0, lastFpsT = performance.now(), fps = 0;

// Per-hand slot state (smoothers + mesh + scratch buffers).
const slots = {};

// reusable scratch
const raw3D = new Array(NUM_LANDMARKS * 3);
const rawRoot = new Array(3);

// ───────────────────────────── scene setup ──────────────────────────────────
function initScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0e1a);
  scene.fog = new THREE.Fog(0x0a0e1a, 26, 58);

  camera = new THREE.PerspectiveCamera(FOV, window.innerWidth / window.innerHeight, 0.1, 200);
  camera.position.set(0, 0, CAMERA_DIST);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.domElement.id = 'three-canvas';
  document.body.appendChild(renderer.domElement);

  // Cartoon ink outline around every mesh (pairs with the toon materials).
  outline = new OutlineEffect(renderer, {
    defaultThickness: 0.0045,
    defaultColor: [0.03, 0.03, 0.08],
    defaultAlpha: 0.9,
    defaultKeepAlive: true,
  });

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = 8;
  controls.maxDistance = 40;
  controls.target.set(0, 0, 0);

  // Lighting — bright & cheerful: strong hemisphere fill, a warm key, a cool
  // rim, and a soft front fill so the toon shading stays vivid head-on.
  scene.add(new THREE.HemisphereLight(0xdcecff, 0x2a2740, 1.15));
  const key = new THREE.DirectionalLight(0xfff3e0, 1.15);
  key.position.set(6, 10, 12);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x9ad7ff, 0.75);
  rim.position.set(-8, 4, -6);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0xffffff, 0.45);
  fill.position.set(0, 1, 14);
  scene.add(fill);

  // Faint floor grid + far wall as depth references.
  const grid = new THREE.GridHelper(80, 40, 0x2a3550, 0x18203a);
  grid.position.y = -9;
  scene.add(grid);

  computePlane();
  window.addEventListener('resize', onResize);
}

function computePlane() {
  const fovRad = (camera.fov * Math.PI) / 180;
  planeH = 2 * CAMERA_DIST * Math.tan(fovRad / 2);
  planeW = planeH * camera.aspect;
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  outline.setSize(window.innerWidth, window.innerHeight);
  computePlane();
}

function initSlots() {
  for (const handed of ['Left', 'Right']) {
    slots[handed] = {
      mesh: new HandMesh(scene, { color: HAND_COLORS[handed], baseUnit: BASE_UNIT }),
      smoother3D: new ArraySmoother(NUM_LANDMARKS * 3, { minCutoff, beta: 4.0, dCutoff: 1.0 }),
      smootherRoot: new ArraySmoother(3, { minCutoff, beta: 1.0, dCutoff: 1.0 }),
      worldPoints: Array.from({ length: NUM_LANDMARKS }, () => new THREE.Vector3()),
      present: false,
      wasPresent: false,
      depth: 0,
    };
  }
}

// ───────────────────────── detection → world transform ──────────────────────
// Converts one detection into 21 world-space points, with One Euro smoothing.
function transformHand(slot, hand, calib, t) {
  // 1) smooth raw metric keypoints3D (wrist-relative shape → xyz rotation)
  const kp3 = hand.keypoints3D;
  for (let i = 0; i < NUM_LANDMARKS; i++) {
    raw3D[i * 3] = kp3[i].x;
    raw3D[i * 3 + 1] = kp3[i].y;
    raw3D[i * 3 + 2] = kp3[i].z;
  }
  if (slot.present && !slot.wasPresent) slot.smoother3D.reset();
  const s3 = slot.smoother3D.filter(raw3D, t);

  // 2) smooth the screen-space root (x, y) + apparent size (→ depth)
  const kp2 = hand.keypoints;
  const apparent = Math.hypot(
    kp2[WRIST].x - kp2[MIDDLE_MCP].x,
    kp2[WRIST].y - kp2[MIDDLE_MCP].y,
  ) / videoW;
  rawRoot[0] = kp2[WRIST].x / videoW;       // nx
  rawRoot[1] = kp2[WRIST].y / videoH;       // ny
  rawRoot[2] = apparent;                     // normalized span
  if (slot.present && !slot.wasPresent) slot.smootherRoot.reset();
  const sr = slot.smootherRoot.filter(rawRoot, t);

  // 3) world placement
  const worldScale = TARGET_SPAN / Math.max(1e-4, calib.size3);
  const mirroredX = 1 - sr[0];
  const rootX = (mirroredX - 0.5) * planeW;
  const rootY = (0.5 - sr[1]) * planeH;
  const ratio = sr[2] / Math.max(1e-4, calib.size2);
  const rootZ = THREE.MathUtils.clamp((ratio - 1) * DEPTH_GAIN, -DEPTH_CLAMP, DEPTH_CLAMP);
  slot.depth = rootZ;

  // wrist is the local origin; axes flipped: x mirrored, y up, z toward-camera.
  const wx = s3[WRIST * 3], wy = s3[WRIST * 3 + 1], wz = s3[WRIST * 3 + 2];
  for (let i = 0; i < NUM_LANDMARKS; i++) {
    const lx = s3[i * 3] - wx;
    const ly = s3[i * 3 + 1] - wy;
    const lz = s3[i * 3 + 2] - wz;
    slot.worldPoints[i].set(
      -lx * worldScale + rootX,
      -ly * worldScale + rootY,
      -lz * worldScale + rootZ,
    );
  }
  slot.mesh.setTargets(slot.worldPoints);
}

// Assign detections to Left/Right slots (handedness, with collision fallback).
function assignSlots(hands) {
  const assigned = { Left: null, Right: null };
  for (const h of hands) {
    if (!h.keypoints3D || !h.keypoints) continue;
    let key = h.handedness === 'Left' ? 'Left' : 'Right';
    if (assigned[key]) key = key === 'Left' ? 'Right' : 'Left'; // both same label
    if (!assigned[key]) assigned[key] = h;
  }
  return assigned;
}

function processToMeshes(hands) {
  const t = performance.now() / 1000;
  const assigned = assignSlots(hands);
  for (const handed of ['Left', 'Right']) {
    const slot = slots[handed];
    const hand = assigned[handed];
    slot.wasPresent = slot.present;
    slot.present = !!hand;
    if (hand) {
      transformHand(slot, hand, calibrator.getFor(handed), t);
    } else {
      slot.mesh.markMissing();
      slot.depth = 0;
    }
  }
}

// ───────────────────────────── detection loop ───────────────────────────────
async function detectionLoop() {
  while (running) {
    const hands = await tracker.estimate();
    latestHands = hands;

    if (state === 'calibrate') {
      calibrator.addFrame(hands, videoW);
      updateCalibUI();
      if (calibrator.isComplete) finishCalibration();
    }
    if (state === 'idle' || state === 'calibrate' || state === 'track') {
      processToMeshes(hands); // live 3D preview even before calibration finishes
    }
    // pace to display refresh; estimateHands already yields heavily
    await new Promise((r) => requestAnimationFrame(() => r()));
  }
}

// ───────────────────────────── render loop ──────────────────────────────────
function renderLoop() {
  requestAnimationFrame(renderLoop);
  controls.update();
  if (slots.Left) {
    slots.Left.mesh.update(lerp);
    slots.Right.mesh.update(lerp);
  }
  outline.render(scene, camera);
  drawPip();
  updateHud();
}

// ───────────────────────────── camera PiP overlay ───────────────────────────
function drawPip() {
  if (!pipCtx) return;
  const c = els.pip;
  pipCtx.clearRect(0, 0, c.width, c.height);
  if (!latestHands.length) return;

  const sx = c.width / videoW;
  const sy = c.height / videoH;
  pipCtx.save();
  pipCtx.translate(c.width, 0); // mirror to match the mirrored video
  pipCtx.scale(-1, 1);

  for (const h of latestHands) {
    if (!h.keypoints) continue;
    const color = HAND_CSS[h.handedness === 'Left' ? 'Left' : 'Right'];
    pipCtx.strokeStyle = color;
    pipCtx.fillStyle = color;
    pipCtx.lineWidth = 2;
    for (const [a, b] of HAND_CONNECTIONS) {
      pipCtx.beginPath();
      pipCtx.moveTo(h.keypoints[a].x * sx, h.keypoints[a].y * sy);
      pipCtx.lineTo(h.keypoints[b].x * sx, h.keypoints[b].y * sy);
      pipCtx.stroke();
    }
    for (const p of h.keypoints) {
      pipCtx.beginPath();
      pipCtx.arc(p.x * sx, p.y * sy, 2.4, 0, Math.PI * 2);
      pipCtx.fill();
    }
  }
  pipCtx.restore();
}

// ───────────────────────────── HUD ──────────────────────────────────────────
function updateHud() {
  frames++;
  const now = performance.now();
  if (now - lastFpsT >= 500) {
    fps = Math.round((frames * 1000) / (now - lastFpsT));
    frames = 0;
    lastFpsT = now;
    els.fps.textContent = fps;
  }
  const count = (slots.Left?.present ? 1 : 0) + (slots.Right?.present ? 1 : 0);
  els.handCount.textContent = count;
  els.depthL.textContent = slots.Left?.present ? slots.Left.depth.toFixed(1) : '—';
  els.depthR.textContent = slots.Right?.present ? slots.Right.depth.toFixed(1) : '—';
}

// ───────────────────────────── calibration UI ───────────────────────────────
function updateCalibUI() {
  const p = calibrator.progress;
  els.calibRing.style.setProperty('--p', p);
  els.calibPct.textContent = `${Math.round(p * 100)}%`;
  if (p === 0) {
    els.calibText.textContent = 'Hold BOTH hands open, palms toward the camera…';
  } else if (p < 1) {
    els.calibText.textContent = 'Great — keep them steady and spread your fingers…';
  }
}

function startCalibration() {
  state = 'calibrate';
  calibrator.start();
  els.calibPanel.classList.remove('hidden');
  els.btnStart.classList.add('hidden');
  els.btnSkip.classList.remove('hidden'); // keep Skip as an escape hatch
  els.calibText.textContent = 'Hold BOTH hands open, palms toward the camera…';
  setStatus('Calibrating — registering your hands');
  updateCalibUI();
}

function finishCalibration() {
  const res = calibrator.finish();
  state = 'track';
  els.calibPanel.classList.add('hidden');
  setStatus('Tracking');
  showToast(
    res.sampleCount
      ? `Calibrated from ${res.sampleCount} samples — move your hands!`
      : 'Using default calibration — move your hands!'
  );
}

function skipCalibration() {
  calibrator.useDefaults();
  state = 'track';
  els.calibPanel.classList.add('hidden');
  setStatus('Tracking (default calibration)');
  showToast('Skipped calibration — move your hands!');
}

function recalibrate() {
  for (const k of ['Left', 'Right']) {
    slots[k].smoother3D.reset();
    slots[k].smootherRoot.reset();
  }
  startCalibration();
}

// ───────────────────────────── small UI helpers ─────────────────────────────
function setStatus(text) {
  els.status.textContent = text;
}
let toastTimer = null;
function showToast(text) {
  els.toast.textContent = text;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 3200);
}
function showError(message) {
  els.errorText.textContent = message;
  els.error.classList.remove('hidden');
  setStatus('Error');
}

// ───────────────────────────── controls wiring ──────────────────────────────
function wireControls() {
  // Smoothing slider → minCutoff (lower = smoother). Range 0.3 … 5.
  els.smoothing.addEventListener('input', () => {
    minCutoff = parseFloat(els.smoothing.value);
    for (const k of ['Left', 'Right']) {
      slots[k].smoother3D.setParams({ minCutoff });
      slots[k].smootherRoot.setParams({ minCutoff });
    }
  });
  // Responsiveness slider → per-frame lerp.
  els.responsiveness.addEventListener('input', () => {
    lerp = parseFloat(els.responsiveness.value);
  });
  els.palmToggle.addEventListener('change', () => {
    const show = els.palmToggle.checked;
    slots.Left.mesh.setVisibleParts({ palm: show });
    slots.Right.mesh.setVisibleParts({ palm: show });
  });
  els.btnRecal.addEventListener('click', recalibrate);
  els.btnResetView.addEventListener('click', () => {
    camera.position.set(0, 0, CAMERA_DIST);
    controls.target.set(0, 0, 0);
    controls.update();
  });
  els.btnStart.addEventListener('click', startCalibration);
  els.btnSkip.addEventListener('click', skipCalibration);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'c' || e.key === 'C') recalibrate();
  });
}

// ───────────────────────────── boot ─────────────────────────────────────────
async function boot() {
  initScene();
  initSlots();
  wireControls();
  pipCtx = els.pip.getContext('2d');
  renderLoop();

  try {
    setStatus('Requesting camera…');
    const dim = await tracker.startCamera(els.cam);
    videoW = dim.width || 640;
    videoH = dim.height || 480;
    // size the PiP overlay canvas to the displayed video aspect
    const pipW = els.pip.clientWidth || 260;
    els.pip.width = pipW;
    els.pip.height = Math.round((pipW * videoH) / videoW);

    setStatus('Loading hand model…');
    const rt = await tracker.createDetector();
    els.runtime.textContent = rt;

    // ready to calibrate
    state = 'idle';
    setStatus('Ready');
    els.calibText.textContent =
      'We will register your hand size for accurate depth & scale.';
    els.calibRing.style.setProperty('--p', 0);
    els.calibPct.textContent = '0%';
    els.btnStart.classList.remove('hidden');
    els.btnSkip.classList.remove('hidden');

    detectionLoop();
  } catch (err) {
    console.error(err);
    showError(err.message || String(err));
  }
}

boot();
