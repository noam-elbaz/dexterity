// MediaPipe Hands topology and rendering constants.
//
// The MediaPipe / TensorFlow.js hand-pose-detection model returns 21 landmarks
// per hand in a fixed order. Everything in this app keys off these indices.

export const NUM_LANDMARKS = 21;

// Canonical landmark names, in model order (index === position in this array).
export const LANDMARK_NAMES = [
  'wrist',
  'thumb_cmc', 'thumb_mcp', 'thumb_ip', 'thumb_tip',
  'index_mcp', 'index_pip', 'index_dip', 'index_tip',
  'middle_mcp', 'middle_pip', 'middle_dip', 'middle_tip',
  'ring_mcp', 'ring_pip', 'ring_dip', 'ring_tip',
  'pinky_mcp', 'pinky_pip', 'pinky_dip', 'pinky_tip',
];

// Useful named indices.
export const WRIST = 0;
export const MIDDLE_MCP = 9; // used as the stable "span" reference for sizing/depth

// Bone connections (the standard MediaPipe HAND_CONNECTIONS set).
// Each pair [a, b] is drawn as a tapered segment between landmark a and b.
export const HAND_CONNECTIONS = [
  // thumb
  [0, 1], [1, 2], [2, 3], [3, 4],
  // index
  [0, 5], [5, 6], [6, 7], [7, 8],
  // middle
  [5, 9], [9, 10], [10, 11], [11, 12],
  // ring
  [9, 13], [13, 14], [14, 15], [15, 16],
  // pinky
  [13, 17], [17, 18], [18, 19], [19, 20],
  // palm closing edge (wrist -> pinky base)
  [0, 17],
];

// Triangles used to fill in a rough palm surface (fan from wrist across the
// metacarpal ridge). Keeps the model reading as a hand rather than a spider.
export const PALM_FACES = [
  [0, 2, 5],
  [0, 5, 9],
  [0, 9, 13],
  [0, 13, 17],
];

// ── Simplified "cartoon" model ──────────────────────────────────────────────
// Keep only the wrist, the knuckles, and the fingertips — dropping the
// in-between finger joints (PIP/DIP/IP). Each finger collapses to a single
// chunky segment from its knuckle straight to its tip.
export const SIMPLE_POINTS = [
  WRIST, // 0
  2, 5, 9, 13, 17, // knuckles: thumb_mcp + the four finger MCPs
  4, 8, 12, 16, 20, // finger tips
];

export const SIMPLE_BONES = [
  [2, 4], // thumb  (knuckle → tip)
  [5, 8], // index
  [9, 12], // middle
  [13, 16], // ring
  [17, 20], // pinky
];

// Per-landmark joint radius multipliers (× baseUnit). Tuned for a chunky,
// cartoonish hand: a big rounded palm/wrist, fat knuckles, and bulbous
// fingertips. Only the SIMPLE_POINTS indices are actually rendered.
export const JOINT_RADII = (() => {
  const r = new Array(NUM_LANDMARKS).fill(0.5);
  r[WRIST] = 1.2; // chunky palm anchor
  r[2] = 0.72; // thumb knuckle
  r[5] = 0.84; r[9] = 0.88; r[13] = 0.82; r[17] = 0.7; // finger knuckles
  r[4] = 0.66; // thumb tip
  r[8] = 0.72; r[12] = 0.74; r[16] = 0.7; r[20] = 0.62; // finger tips (bulbous)
  return r;
})();
