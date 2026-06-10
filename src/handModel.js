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
  HAND_CONNECTIONS,
  PALM_FACES,
  JOINT_RADII,
} from './constants.js';

const UP = new THREE.Vector3(0, 1, 0);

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

    // Shared, fade-able material for joints + bones.
    this.solidMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.45,
      metalness: 0.15,
      transparent: true,
      opacity: 0,
    });
    this.palmMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.7,
      metalness: 0.05,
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
    const sphere = new THREE.SphereGeometry(1, 18, 14); // unit sphere, scaled per joint
    this.joints = JOINT_RADII.map((mult) => {
      const mesh = new THREE.Mesh(sphere, this.solidMat);
      const radius = mult * this.baseUnit;
      mesh.scale.setScalar(radius);
      this.group.add(mesh);
      return { mesh, radius };
    });
  }

  _buildBones() {
    // Unit cylinder aligned to +Y; we reposition/orient/scale it each frame.
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true);
    this.bones = HAND_CONNECTIONS.map(([a, b]) => {
      const mesh = new THREE.Mesh(cyl, this.solidMat);
      // Bone is as thick as the thinner of its two end joints (slight taper feel).
      const radius = Math.min(this.joints[a].radius, this.joints[b].radius) * 0.82;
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
    for (let i = 0; i < NUM_LANDMARKS; i++) {
      this.joints[i].mesh.position.copy(this.points[i]);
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
