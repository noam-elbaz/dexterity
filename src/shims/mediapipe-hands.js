// Shim for @mediapipe/hands.
//
// @mediapipe/hands is a Closure-compiled UMD that installs `Hands`,
// `HAND_CONNECTIONS`, and `VERSION` onto the global object as a *side effect*
// (e.g. `za("Hands", od)`) and exposes no real ES export. Its package.json also
// declares `sideEffects: []`, so a bundler will happily tree-shake the whole
// thing away — leaving `globalThis.Hands` undefined at runtime.
//
// tfjs `@tensorflow-models/hand-pose-detection` does
// `import { Hands } from '@mediapipe/hands'` (resolved here via the alias in
// vite.config.js). We therefore:
//   1) emit hands.js as a plain asset with `?url` (so it is never tree-shaken),
//   2) inject it as a classic <script> — its intended usage, which runs the UMD
//      and populates the globals, and
//   3) re-export those globals as *live* ES bindings so hand-pose-detection sees
//      `Hands` as soon as we've ensured it is loaded.
//
// The hands.js script only provides the `Hands` class; its WASM / model files
// are fetched separately at runtime from `solutionPath` (see handTracker.js).

import handsScriptUrl from '@mediapipe/hands/hands.js?url';

// Live bindings — populated once the script has executed.
export let Hands;
export let HAND_CONNECTIONS;
export let VERSION;

let loadPromise = null;

function adoptGlobals() {
  Hands = globalThis.Hands;
  HAND_CONNECTIONS = globalThis.HAND_CONNECTIONS;
  VERSION = globalThis.VERSION;
  return Hands;
}

/**
 * Ensure the @mediapipe/hands UMD has been loaded and its globals adopted.
 * Idempotent; safe to call before every detector creation.
 * @returns {Promise<Function>} the `Hands` constructor
 */
export function ensureMediapipeHands() {
  if (globalThis.Hands) return Promise.resolve(adoptGlobals());
  if (loadPromise) return loadPromise;

  loadPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = handsScriptUrl;
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.onload = () => {
      if (adoptGlobals()) resolve(Hands);
      else reject(new Error('@mediapipe/hands loaded but the Hands global is missing.'));
    };
    s.onerror = () => reject(new Error('Failed to load the @mediapipe/hands script.'));
    document.head.appendChild(s);
  });
  return loadPromise;
}

export default ensureMediapipeHands;
