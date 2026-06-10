// HandMesh — an articulated 3D hand built from joint spheres + bone cylinders +
// a rough palm surface. It is driven entirely by 21 world-space landmark points
// supplied each frame, so every joint bend is represented automatically.
//
// Two layers of smoothing combine for fluid motion:
//   1) One Euro filtering of the raw signal (done upstream, in app.js)
//   2) per-frame critically-damped lerp toward the target here (visual polish,
//      and it lets the 60fps render loop interpolate between ~30fps detections)

import * as THREE from 'three';
import {
  NUM_LANDMARKS,
  SIMPLE_POINTS,
  SIMPLE_BONES,
  PALM_FACES,
  JOINT_RADII,
} from './constants.js';

const UP = new THREE.Vector3(0, 1, 0);

// A small stepped gradient gives MeshToonMaterial its flat, cel-shaded "cartoon"
// banding. Shared across all hand meshes.
function makeToonGradientMap(steps = 4) {
  const data = new Uint8Array(steps);
  for (let i = 0; i < steps; i++) data[i] = Math.round((i / (steps - 1)) * 255);
  const tex = new THREE.DataTexture(data, steps, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
const TOON_GRADIENT = makeToonGradientMap(4);

export class HandMesh {
  /**
   * @param {THREE.Object3D} parent  Scene (or group) to attach to.
   * @param {object} opts
   * @param {number} opts.color     Base color for joints/bones.
   * @param {number} opts.baseUnit  World size of one radius unit.
   */
  constructor(parent, { color = 0x66ccff, baseUnit = 0.5 } = {}) {
    this.baseUnit = baseUnit;
    this.group = new THREE.Group();
    this.group.visible = false;
    parent.add(this.group);

    // Live (rendered) points and the targets we ease toward.
    this.points = Array.from({ length: NUM_LANDMARKS }, () => new THREE.Vector3());
    this.targets = Array.from({ length: NUM_LANDMARKS }, () => new THREE.Vector3());

    this.hasData = false;
    this.justAppeared = false;
    this.visibleAmt = 0; // 0..1 fade factor

    // Shared, fade-able cel-shaded materials for a cartoon look.
    const emissive = new THREE.Color(color).multiplyScalar(0.14);
    this.solidMat = new THREE.MeshToonMaterial({
      color,
      gradientMap: TOON_GRADIENT,
      emissive,
      transparent: true,
      opacity: 0,
    });
    this.palmMat = new THREE.MeshToonMaterial({
      color,
      gradientMap: TOON_GRADIENT,
      emissive: new THREE.Color(color).multiplyScalar(0.1),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
    });

    this._buildJoints();
    this._buildBones();
    this._buildPalm();

    // reusable scratch vectors
    this._dir = new THREE.Vector3();
    this._mid = new THREE.Vector3();
  }

  _buildJoints() {
    // One rounded sphere per *retained* landmark (wrist, knuckles, tips).
    const sphere = new THREE.SphereGeometry(1, 24, 18); // unit sphere, scaled per joint
    this.joints = SIMPLE_POINTS.map((idx) => {
      const mesh = new THREE.Mesh(sphere, this.solidMat);
      const radius = JOINT_RADII[idx] * this.baseUnit;
      mesh.scale.setScalar(radius);
      this.group.add(mesh);
      return { mesh, radius, idx };
    });
  }

  _buildBones() {
    // One fat finger segment (knuckle → tip) per SIMPLE_BONES entry.
    // Unit cylinder aligned to +Y; we reposition/orient/scale it each frame.
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 18, 1, true);
    this.bones = SIMPLE_BONES.map(([a, b]) => {
      const mesh = new THREE.Mesh(cyl, this.solidMat);
      // Chunky finger: a bit thinner than its end caps so the tips read round.
      const radius = Math.min(JOINT_RADII[a], JOINT_RADII[b]) * this.baseUnit * 0.82;
      this.group.add(mesh);
      return { mesh, a, b, radius };
    });
  }

  _buildPalm() {
    this.palmGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(PALM_FACES.length * 3 * 3);
    this.palmGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.palmGeo.setIndex([...Array(PALM_FACES.length * 3).keys()]);
    this.palm = new THREE.Mesh(this.palmGeo, this.palmMat);
    this.palm.frustumCulled = false;
    this.group.add(this.palm);
  }

  /** Supply this frame's 21 world-space landmark points (array of Vector3). */
  setTargets(worldPoints) {
    if (!this.hasData) this.justAppeared = true; // transition: hidden -> visible
    for (let i = 0; i < NUM_LANDMARKS; i++) this.targets[i].copy(worldPoints[i]);
    this.hasData = true;
  }

  /** Mark the hand as not detected this frame (it will fade out). */
  markMissing() {
    this.hasData = false;
  }

  /**
   * Advance the render state.
   * @param {number} lerp  Easing factor toward targets (0..1). Higher = snappier.
   */
  update(lerp) {
    const targetVis = this.hasData ? 1 : 0;
    this.visibleAmt += (targetVis - this.visibleAmt) * 0.18;

    if (!this.hasData && this.visibleAmt < 0.02) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;

    // On (re)appearance, snap straight to targets so the hand doesn't fly in.
    if (this.justAppeared) {
      for (let i = 0; i < NUM_LANDMARKS; i++) this.points[i].copy(this.targets[i]);
      this.justAppeared = false;
    } else {
      for (let i = 0; i < NUM_LANDMARKS; i++) this.points[i].lerp(this.targets[i], lerp);
    }

    this._updateJoints();
    this._updateBones();
    this._updatePalm();

    this.solidMat.opacity = this.visibleAmt;
    this.palmMat.opacity = this.visibleAmt * 0.85;
  }

  _updateJoints() {
    for (const j of this.joints) {
      j.mesh.position.copy(this.points[j.idx]);
    }
  }

  _updateBones() {
    for (const bone of this.bones) {
      const a = this.points[bone.a];
      const b = this.points[bone.b];
      this._dir.subVectors(b, a);
      const len = this._dir.length() || 1e-4;
      this._mid.addVectors(a, b).multiplyScalar(0.5);
      bone.mesh.position.copy(this._mid);
      bone.mesh.quaternion.setFromUnitVectors(UP, this._dir.divideScalar(len));
      bone.mesh.scale.set(bone.radius, len, bone.radius);
    }
  }

  _updatePalm() {
    const pos = this.palmGeo.attributes.position.array;
    let k = 0;
    for (const face of PALM_FACES) {
      for (const idx of face) {
        const p = this.points[idx];
        pos[k++] = p.x;
        pos[k++] = p.y;
        pos[k++] = p.z;
      }
    }
    this.palmGeo.attributes.position.needsUpdate = true;
    this.palmGeo.computeVertexNormals();
  }

  setVisibleParts({ palm = true } = {}) {
    this.palm.visible = palm;
  }

  setColor(color) {
    this.solidMat.color.set(color);
    this.palmMat.color.set(color);
  }
}
