# Dexterity — real-time two-hand 3D tracking in the browser

Tracks **both hands** from your webcam and renders an articulated **3D hand mesh**
for each, in real time, using:

- [`@tensorflow-models/hand-pose-detection`](https://github.com/tensorflow/tfjs-models/tree/master/hand-pose-detection)
  (MediaPipe Hands, 21 landmarks per hand, with metric `keypoints3D`)
- [three.js](https://threejs.org/) for the 3D rendering
- a **One Euro Filter** for low-latency, jitter-free smoothing

![pipeline](https://img.shields.io/badge/camera→detection→smoothing→3D-mesh-4fd1ff)

## Features

- **Two-hand tracking** with per-hand color (left = cyan, right = orange).
- **Articulated 3D hand model** — joint spheres + bone cylinders + a palm
  surface. Every joint bend is reproduced because each bone is re-fit between
  its two tracked landmarks each frame.
- **Calibration step** — register your hand size up front so world **scale** and
  **depth** match your real hands. (Skippable; press **C** to recalibrate.)
- **Depth + full XYZ rotation** — internal shape comes from metric 3D keypoints
  (captures tilt/rotation toward & away from the camera); global depth (toward /
  away from camera) is estimated from apparent hand size vs. your calibration.
- **Two-stage smoothing** — adaptive One Euro filtering of the raw signal plus a
  per-frame eased interpolation, both tunable live.
- **Live camera feed** in the bottom-right with the detected landmarks overlaid.
- **Orbit the 3D view** (drag / scroll) to appreciate the depth.

## Run it

Requires [Node.js](https://nodejs.org/) 18+. The libraries are installed from
npm and bundled by [Vite](https://vite.dev/).

```bash
npm install      # install dependencies
npm run dev      # start the dev server (opens http://localhost:5173)
```

For a production build:

```bash
npm run build    # bundle into dist/
npm run preview  # serve the built dist/ locally
```

The camera API requires a **secure context** — `localhost` (what the dev server
uses) and `https://` both qualify; `file://` does not. Allow camera access when
prompted, click **Start calibration**, hold both hands open toward the camera
for ~3 seconds, and start moving.

## Controls

| Control          | Effect                                                        |
| ---------------- | ------------------------------------------------------------- |
| Smoothing        | Lower = smoother/steadier, higher = more responsive (latency↓)|
| Responsiveness   | Per-frame easing toward the latest detection                  |
| Show palm surface| Toggle the filled palm mesh                                   |
| Recalibrate (C)  | Re-run the hand-size registration                             |
| Reset view       | Recenter the orbit camera                                     |
| Drag / scroll    | Orbit / zoom the 3D scene                                     |

## How it works

```
webcam ─► hand-pose-detection (MediaPipe Hands)
        ├─ keypoints   (2D, px)   ─► screen x/y + apparent size → depth (z)
        └─ keypoints3D (3D, m)    ─► wrist-relative shape → full XYZ rotation
                                   ▼
                        One Euro Filter (per channel)
                                   ▼
                    metric → world-space transform
                                   ▼
              three.js mesh (joints • bones • palm), eased per frame
```

### Project structure

| File                          | Responsibility                                            |
| ----------------------------- | --------------------------------------------------------- |
| `index.html`                  | Layout; loads `src/app.js` as a module (Vite bundles deps) |
| `vite.config.js`              | Build config + `@mediapipe/hands` alias (see note below)  |
| `styles.css`                  | UI styling                                                |
| `src/app.js`                  | State machine, transform, detection + render loops, UI    |
| `src/handTracker.js`          | Camera + detector lifecycle (MediaPipe runtime, TFJS fallback) |
| `src/handModel.js`            | three.js articulated hand mesh                            |
| `src/calibration.js`          | Per-hand size registration                                |
| `src/oneEuroFilter.js`        | One Euro adaptive smoothing                               |
| `src/constants.js`            | Hand topology (landmarks, bones, palm, joint sizing)      |
| `src/shims/mediapipe-hands.js`| Loads the `@mediapipe/hands` UMD as a script (see note)   |

> **`@mediapipe/hands` note.** That package is a Closure-compiled UMD that
> installs a `Hands` global as a side effect and declares `sideEffects: []`, so a
> bundler tree-shakes it away. The shim emits `hands.js` as an asset, injects it
> as a classic `<script>` (its intended usage), and re-exports the resulting
> global as a live binding for `hand-pose-detection`. Its WASM/model files are
> still fetched from `solutionPath` (a CDN); to go fully offline, copy
> `node_modules/@mediapipe/hands/*.{wasm,data,tflite,binarypb,js}` into
> `public/` and point `solutionPath` there.

## Notes & tips

- Best results in even lighting with hands well inside the frame.
- If the MediaPipe WASM assets fail to load, the app automatically falls back to
  the pure-TensorFlow.js runtime (the HUD shows which runtime is active).
- Depth is a monocular estimate (from apparent size + 3D keypoints), not a true
  metric distance — calibrating makes it consistent for *your* hands.
