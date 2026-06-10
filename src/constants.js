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
  [0, 1, 5],
  [0, 5, 9],
  [0, 9, 13],
  [0, 13, 17],
];

// Per-landmark joint radius multipliers (× baseUnit). The wrist is the chunkiest
// joint, knuckles next, finger tips smallest — this taper makes the assembled
// spheres + bones read like a real hand.
export const JOINT_RADII = (() => {
  const r = new Array(NUM_LANDMARKS).fill(0.34);
  r[WRIST] = 0.95;
  // CMC / MCP knuckle row
  for (const i of [1, 5, 9, 13, 17]) r[i] = 0.6;
  // PIP / IP row
  for (const i of [2, 6, 10, 14, 18]) r[i] = 0.5;
  // DIP row
  for (const i of [3, 7, 11, 15, 19]) r[i] = 0.42;
  // finger tips
  for (const i of [4, 8, 12, 16, 20]) r[i] = 0.32;
  return r;
})();
