import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// @mediapipe/hands is a Closure-compiled UMD that installs `Hands` etc. onto the
// global object as a side effect and exposes no real ES export, while declaring
// `sideEffects: []` — so a bundler tree-shakes it away entirely. We alias the
// bare specifier to a shim that emits hands.js as an asset, injects it as a
// classic <script> (its designed usage), and re-exports the resulting globals.
// See src/shims/mediapipe-hands.js for the full explanation.
//
// The shim imports '@mediapipe/hands/hands.js?url'; the anchored alias below does
// NOT match that deeper path, so there is no resolution loop.
//
// The MediaPipe WASM / model assets are still fetched at runtime from
// `solutionPath` (a CDN) — see src/handTracker.js. To run fully offline, copy
// node_modules/@mediapipe/hands/*.{wasm,data,tflite,binarypb,js} into /public
// and point solutionPath at that local path.
const mediapipeShim = fileURLToPath(
  new URL('./src/shims/mediapipe-hands.js', import.meta.url)
);

export default defineConfig({
  resolve: {
    alias: [{ find: /^@mediapipe\/hands$/, replacement: mediapipeShim }],
  },
  // Keep hand-pose-detection out of esbuild prebundling so the alias above is
  // applied to its internal `import { Hands } from '@mediapipe/hands'` by Vite's
  // main resolver, consistently in dev and build.
  optimizeDeps: {
    exclude: ['@tensorflow-models/hand-pose-detection'],
  },
  server: {
    host: true, // expose on the LAN (handy for testing on a phone)
    open: true,
  },
  build: {
    target: 'es2020',
    sourcemap: true,
    chunkSizeWarningLimit: 1600,
  },
});
