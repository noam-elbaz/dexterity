// Calibration — "register your hands" before tracking begins.
//
// While active, the user holds both hands open and facing the camera. We collect
// samples of two per-hand measurements:
//
//   size3  — metric span wrist→middle_mcp from keypoints3D (meters). Drives the
//            world scale so the rendered model matches the user's hand size.
//   size2  — apparent span wrist→middle_mcp from 2D keypoints, normalized by
//            video width. Becomes the "reference distance" against which live
//            apparent size is compared to estimate depth (closer = bigger).
//
// We keep per-handedness medians (robust to outlier frames) and fall back
// gracefully to combined / default values when a hand wasn't seen enough.

import { WRIST, MIDDLE_MCP } from './constants.js';

const DEFAULTS = { size3: 0.085, size2: 0.16 }; // sensible "arm's length" guess

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}
function dist2(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((p, q) => p - q);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export class Calibrator {
  constructor({ requiredFrames = 90 } = {}) {
    this.requiredFrames = requiredFrames;
    this.reset();
    this.result = null; // populated by finish()
  }

  reset() {
    this.samples = { Left: [], Right: [] };
    this.frames = 0;
    this.active = false;
    this.progress = 0;
  }

  start() {
    this.reset();
    this.active = true;
  }

  get isActive() {
    return this.active;
  }

  /** Feed one detection frame. `videoWidth` normalizes the 2D span. */
  addFrame(hands, videoWidth) {
    if (!this.active || !hands.length) return;
    let used = false;
    for (const h of hands) {
      if (!h.keypoints3D || !h.keypoints) continue;
      const handed = h.handedness === 'Left' ? 'Left' : 'Right';
      const size3 = dist3(h.keypoints3D[WRIST], h.keypoints3D[MIDDLE_MCP]);
      const size2 = dist2(h.keypoints[WRIST], h.keypoints[MIDDLE_MCP]) / videoWidth;
      if (size3 > 0 && size2 > 0) {
        this.samples[handed].push({ size3, size2 });
        used = true;
      }
    }
    if (used) this.frames++;
    this.progress = Math.min(1, this.frames / this.requiredFrames);
  }

  get isComplete() {
    return this.progress >= 1;
  }

  /** Compute and store the calibration. Returns a result object. */
  finish() {
    const combined = [...this.samples.Left, ...this.samples.Right];
    const combinedSize3 = median(combined.map((s) => s.size3));
    const combinedSize2 = median(combined.map((s) => s.size2));

    const perHand = (list) => {
      if (list.length >= 8) {
        return {
          size3: median(list.map((s) => s.size3)),
          size2: median(list.map((s) => s.size2)),
        };
      }
      return {
        size3: combinedSize3 ?? DEFAULTS.size3,
        size2: combinedSize2 ?? DEFAULTS.size2,
      };
    };

    this.active = false;
    this.result = {
      Left: perHand(this.samples.Left),
      Right: perHand(this.samples.Right),
      sampleCount: combined.length,
    };
    return this.result;
  }

  /** Use uncalibrated defaults (Skip button). */
  useDefaults() {
    this.active = false;
    this.result = {
      Left: { ...DEFAULTS },
      Right: { ...DEFAULTS },
      sampleCount: 0,
    };
    return this.result;
  }

  /** Reference measurements for a given handedness, with safe fallback. */
  getFor(handedness) {
    if (!this.result) return { ...DEFAULTS };
    return this.result[handedness === 'Left' ? 'Left' : 'Right'] || { ...DEFAULTS };
  }
}
