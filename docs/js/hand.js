// Draws a tracked hand as a blue nitrile lab glove.
//
// The glove is one continuous skin: a flattened tube for the cuff, wrist and palm, and a tapering
// tube with a rounded tip for each finger. Its vertices are recomputed from the 21 tracked joints
// every frame. That is about a thousand vertices in a single mesh, so it costs one draw call.
import * as THREE from 'three';

// MediaPipe numbers its 21 hand landmarks like this:
// 0 wrist, 1-4 thumb, 5-8 index, 9-12 middle, 13-16 ring, 17-20 little finger (knuckle to tip).
export const WRIST = 0;
export const THUMB_TIP = 4;
export const INDEX_KNUCKLE = 5;
export const INDEX_TIP = 8;
export const MIDDLE_KNUCKLE = 9;
export const MIDDLE_TIP = 12;
export const RING_KNUCKLE = 13;
export const RING_TIP = 16;
export const LITTLE_KNUCKLE = 17;
export const LANDMARK_COUNT = 21;

// ---- Shape of the glove. Lengths are centimetres of a real hand. ------------------------------
/** Joints along each finger (knuckle to tip) and the glove's radius at each of them. */
const FINGERS = [
  { joints: [5, 6, 7, 8], radii: [1.0, 0.9, 0.8, 0.72] },          // index
  { joints: [9, 10, 11, 12], radii: [1.02, 0.92, 0.82, 0.74] },    // middle
  { joints: [13, 14, 15, 16], radii: [0.95, 0.86, 0.77, 0.7] },    // ring
  { joints: [17, 18, 19, 20], radii: [0.85, 0.76, 0.68, 0.62] },   // little
];
const THUMB = { joints: [1, 2, 3, 4], radii: [1.5, 1.2, 1.02, 0.9] };
const INDEX_FINGER = 0;

const FINGER_SIDES = 12;            // vertices round a finger
const BODY_SIDES = 20;              // vertices round the palm and cuff
const RINGS_PER_BONE = 3;           // rings of vertices between one joint and the next
const CUFF_LENGTH = 5.0;            // from the wrist to the flat end of the glove
const CUFF_RIM = 1.07;              // the rolled rim is this much wider than the cuff
const HIGHLIGHT_FROM = 0.74;        // share of a finger's length where the pinch highlight begins (the last joint)
const MAX_VERTICES = 1200;

const GLOVE_BLUE = new THREE.Color('#2b66c9');
const PINCHING_BLUE = new THREE.Color('#0b2559');      // thumb and index fingertips while pinching
const CUFF_END_BLUE = new THREE.Color('#1c4690');      // the flat end, darker so it reads as the opening

// Working vectors, reused every frame so that drawing the glove creates no garbage.
// Only one glove is ever being rebuilt at a time, so they can be shared.
const work = Object.fromEntries([
  'alongHand', 'knuckleLine', 'palmNormal', 'acrossHand', 'handedness', 'knuckleCentre',   // the hand's frame
  'bodyCentre', 'bodyAxis',                                                                 // palm and cuff
  'fingerRoot', 'boneDirection',                                                            // setting up a finger
  'ringCentre', 'ringDirection', 'ringUp', 'ringAcross', 'capPoint', 'ringPoint',           // building a finger
].map((name) => [name, new THREE.Vector3()]));

/** Point on a smooth curve through `points`, between points[bone] and points[bone + 1] (t = 0..1). */
function curvePoint(out, points, bone, t) {
  const before = points[Math.max(0, bone - 1)];
  const from = points[bone];
  const to = points[bone + 1];
  const after = points[Math.min(points.length - 1, bone + 2)];
  const t2 = t * t;
  const t3 = t2 * t;
  return out.set(0, 0, 0)
    .addScaledVector(before, -0.5 * t3 + t2 - 0.5 * t)
    .addScaledVector(from, 1.5 * t3 - 2.5 * t2 + 1)
    .addScaledVector(to, -1.5 * t3 + 2 * t2 + 0.5 * t)
    .addScaledVector(after, 0.5 * t3 - 0.5 * t2);
}
/** Direction of that curve at the same place. */
function curveDirection(out, points, bone, t) {
  const before = points[Math.max(0, bone - 1)];
  const from = points[bone];
  const to = points[bone + 1];
  const after = points[Math.min(points.length - 1, bone + 2)];
  const t2 = t * t;
  return out.set(0, 0, 0)
    .addScaledVector(before, -1.5 * t2 + 2 * t - 0.5)
    .addScaledVector(from, 4.5 * t2 - 5 * t)
    .addScaledVector(to, -4.5 * t2 + 4 * t + 0.5)
    .addScaledVector(after, 1.5 * t2 - t)
    .normalize();
}

export class Glove {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.unitsPerCm = 0.01;                  // scene units per centimetre of real hand; set by main.js
    this.shown = 0;                          // 0 = hidden, 1 = fully shown; main.js fades this
    this.isPinching = false;
    /** Joint positions in the lab. main.js writes all 21 every frame. */
    this.joints = Array.from({ length: LANDMARK_COUNT }, () => new THREE.Vector3());

    this.positions = new Float32Array(MAX_VERTICES * 3);
    this.colours = new Float32Array(MAX_VERTICES * 3);
    this.triangles = [];                     // filled in on the first update; the layout never changes after that
    this.trianglesBuilt = false;
    this.vertexCount = 0;

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colours, 3).setUsage(THREE.DynamicDrawUsage));
    const nitrile = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0 });
    this.mesh = new THREE.Mesh(this.geometry, nitrile);
    this.mesh.frustumCulled = false;         // the shape changes every frame, so skip the stale bounds check
    this.mesh.castShadow = true;
    this.group.add(this.mesh);

    // Finger centre lines: five points each, reused every frame.
    this.fingerPath = Array.from({ length: 5 }, () => new THREE.Vector3());
    this.fingerRadii = [0, 0, 0, 0, 0];
  }

  /** While pinching, the thumb and index fingertips turn dark blue to confirm the pinch has registered. */
  setPinching(isPinching) {
    this.isPinching = isPinching;
  }

  // ---------------------------------------------------------------- writing vertices and triangles
  addVertex(position, colour) {
    const index = this.vertexCount * 3;
    this.positions[index] = position.x;
    this.positions[index + 1] = position.y;
    this.positions[index + 2] = position.z;
    this.colours[index] = colour.r;
    this.colours[index + 1] = colour.g;
    this.colours[index + 2] = colour.b;
    return this.vertexCount++;
  }

  /**
   * Adds a closed ring of vertices round `centre`, lying in the plane of axisU and axisV.
   * `squareness` 2 gives an ellipse; higher values flatten the sides, as a palm is flattened.
   * @returns the index of the ring's first vertex
   */
  addRing(centre, axisU, axisV, radiusU, radiusV, sides, colour, squareness = 2) {
    const first = this.vertexCount;
    const point = work.ringPoint;
    for (let side = 0; side < sides; side++) {
      const angle = (side / sides) * Math.PI * 2;
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      const u = Math.sign(cosine) * Math.abs(cosine) ** (2 / squareness);
      const w = Math.sign(sine) * Math.abs(sine) ** (2 / squareness);
      this.addVertex(point.copy(centre).addScaledVector(axisU, radiusU * u).addScaledVector(axisV, radiusV * w), colour);
    }
    return first;
  }

  /** Joins two rings with a band of triangles. */
  joinRings(ringA, ringB, sides) {
    if (this.trianglesBuilt) return;
    for (let side = 0; side < sides; side++) {
      const next = (side + 1) % sides;
      this.triangles.push(ringA + side, ringA + next, ringB + side, ringA + next, ringB + next, ringB + side);
    }
  }

  /** Closes the end of a tube with a fan of triangles meeting at one point. */
  closeRing(ring, sides, point, colour, isStartOfTube = false) {
    const apex = this.addVertex(point, colour);
    if (this.trianglesBuilt) return;
    for (let side = 0; side < sides; side++) {
      const next = (side + 1) % sides;
      if (isStartOfTube) this.triangles.push(ring + next, ring + side, apex);
      else this.triangles.push(ring + side, ring + next, apex);
    }
  }

  // ---------------------------------------------------------------- parts of the glove
  /**
   * A tapering tube along a smooth curve through `path`, closed with a rounded tip at its last point.
   * @param path        five points: root (inside the palm), three joints, and the centre of the fingertip
   * @param radii       the tube's radius at each of those points
   * @param palmNormal  keeps the rings from twisting as the finger bends
   * @param highlight   true to colour the last joint and tip for pinching
   */
  addFinger(path, radii, palmNormal, highlight) {
    const bones = path.length - 1;
    const rings = bones * RINGS_PER_BONE;
    const centre = work.ringCentre;
    const direction = work.ringDirection;
    const ringUp = work.ringUp;
    const ringAcross = work.ringAcross;
    const point = work.capPoint;
    let previousRing = -1;

    for (let ring = 0; ring <= rings; ring++) {
      const alongFinger = ring / rings;
      const bone = Math.min(bones - 1, Math.floor(alongFinger * bones));
      const alongBone = alongFinger * bones - bone;
      curvePoint(centre, path, bone, alongBone);
      curveDirection(direction, path, bone, alongBone);

      // Carry the ring's orientation along from the previous ring, kept square to the finger.
      if (ring === 0) ringUp.copy(palmNormal);
      ringUp.addScaledVector(direction, -ringUp.dot(direction)).normalize();
      ringAcross.crossVectors(direction, ringUp);

      const radius = radii[bone] + (radii[bone + 1] - radii[bone]) * alongBone;
      const colour = highlight && alongFinger >= HIGHLIGHT_FROM ? PINCHING_BLUE : GLOVE_BLUE;
      const thisRing = this.addRing(centre, ringUp, ringAcross, radius, radius, FINGER_SIDES, colour);
      if (previousRing < 0) {
        // Rounded root, hidden inside the palm.
        this.closeRing(thisRing, FINGER_SIDES, point.copy(centre).addScaledVector(direction, -radius * 0.7), GLOVE_BLUE, true);
      } else {
        this.joinRings(previousRing, thisRing, FINGER_SIDES);
      }
      previousRing = thisRing;
    }

    // Fingertip: two shrinking rings and a final point, together forming a dome.
    const tipRadius = radii[radii.length - 1];
    const tipCentre = path[path.length - 1];
    const tipColour = highlight ? PINCHING_BLUE : GLOVE_BLUE;
    for (const height of [0.45, 0.8]) {
      const domeRadius = tipRadius * Math.sqrt(1 - height * height);
      const domeRing = this.addRing(point.copy(tipCentre).addScaledVector(direction, tipRadius * height),
        ringUp, ringAcross, domeRadius, domeRadius, FINGER_SIDES, tipColour);
      this.joinRings(previousRing, domeRing, FINGER_SIDES);
      previousRing = domeRing;
    }
    this.closeRing(previousRing, FINGER_SIDES, point.copy(tipCentre).addScaledVector(direction, tipRadius), tipColour);
  }

  /**
   * Rebuilds the glove from this.joints.
   * @param {THREE.Vector3} growFrom  the point the glove grows from as it fades in and out
   */
  update(growFrom) {
    const shown = this.shown;
    this.group.visible = shown > 0.02;
    if (!this.group.visible) return;
    // Fading in and out scales the whole glove about growFrom.
    this.mesh.scale.setScalar(shown);
    this.mesh.position.copy(growFrom).multiplyScalar(1 - shown);

    this.vertexCount = 0;
    const joints = this.joints;
    const cm = this.unitsPerCm;
    const wrist = joints[WRIST];

    // ---- The hand's own directions.
    const alongHand = work.alongHand.subVectors(joints[MIDDLE_KNUCKLE], wrist).normalize();         // wrist towards the fingers
    const knuckleLine = work.knuckleLine.subVectors(joints[INDEX_KNUCKLE], joints[LITTLE_KNUCKLE]);   // little finger side to index side
    const knuckleSpan = knuckleLine.length();
    knuckleLine.normalize();
    const palmNormal = work.palmNormal.crossVectors(knuckleLine, alongHand).normalize();
    const acrossHand = work.acrossHand.crossVectors(alongHand, palmNormal).normalize();
    // Left and right hands are mirror images. Flipping the normal for one of them keeps every
    // triangle facing outwards on both.
    if (work.handedness.crossVectors(acrossHand, palmNormal).dot(alongHand) < 0) palmNormal.negate();
    const knuckleCentre = work.knuckleCentre.addVectors(joints[INDEX_KNUCKLE], joints[LITTLE_KNUCKLE]).multiplyScalar(0.5);

    // ---- Body: one flattened tube running from the flat end of the cuff to the knuckles.
    const centre = work.bodyCentre;
    const axis = work.bodyAxis;
    const behindWrist = (centimetres) => centre.copy(wrist).addScaledVector(alongHand, -centimetres * cm);
    const bodyRing = (ringCentre, ringAxis, halfWidth, halfThickness, colour, squareness) =>
      this.addRing(ringCentre, ringAxis, palmNormal, halfWidth * cm, halfThickness * cm, BODY_SIDES, colour, squareness);

    // Flat end. It has its own ring of vertices so that the edge stays crisp.
    const endRing = bodyRing(behindWrist(CUFF_LENGTH), acrossHand, 3.0 * CUFF_RIM, 2.1 * CUFF_RIM, CUFF_END_BLUE, 2.2);
    this.closeRing(endRing, BODY_SIDES, centre, CUFF_END_BLUE, true);

    const body = [
      bodyRing(behindWrist(CUFF_LENGTH), acrossHand, 3.0 * CUFF_RIM, 2.1 * CUFF_RIM, GLOVE_BLUE, 2.2),          // rolled rim...
      bodyRing(behindWrist(CUFF_LENGTH - 0.35), acrossHand, 3.0 * CUFF_RIM, 2.1 * CUFF_RIM, GLOVE_BLUE, 2.2),
      bodyRing(behindWrist(CUFF_LENGTH - 0.5), acrossHand, 3.0, 2.1, GLOVE_BLUE, 2.2),                            // ...stepping down to the cuff
      bodyRing(behindWrist(1.6), acrossHand, 2.85, 1.9, GLOVE_BLUE, 2.2),                                         // narrowest at the wrist
      bodyRing(behindWrist(0.2), acrossHand, 2.95, 1.75, GLOVE_BLUE, 2.4),
      bodyRing(centre.lerpVectors(wrist, knuckleCentre, 0.5).addScaledVector(acrossHand, 0.25 * cm),              // widest across the palm
        axis.lerpVectors(acrossHand, knuckleLine, 0.5).normalize(), 4.2, 1.55, GLOVE_BLUE, 3),
      bodyRing(knuckleCentre, knuckleLine, knuckleSpan / 2 / cm + 1.0, 1.2, GLOVE_BLUE, 3),                       // knuckles
      bodyRing(centre.copy(knuckleCentre).addScaledVector(alongHand, 0.8 * cm), knuckleLine, knuckleSpan / 2 / cm + 0.5, 0.75, GLOVE_BLUE, 3),
    ];
    for (let ring = 1; ring < body.length; ring++) this.joinRings(body[ring - 1], body[ring], BODY_SIDES);
    this.closeRing(body[body.length - 1], BODY_SIDES, centre.copy(knuckleCentre).addScaledVector(alongHand, 1.1 * cm), GLOVE_BLUE);

    // ---- Fingers and thumb.
    const path = this.fingerPath;
    const radii = this.fingerRadii;
    const direction = work.boneDirection;
    /** Fills `path` and `radii` for a finger whose root is at `root`, then adds it. */
    const buildFinger = (spec, root, rootRadiusScale, highlight) => {
      path[0].copy(root);
      for (let joint = 0; joint < 3; joint++) path[joint + 1].copy(joints[spec.joints[joint]]);
      // The tracked tip is the very end of the finger, so the dome's centre sits one radius back from it.
      const tip = joints[spec.joints[3]];
      const tipRadius = spec.radii[3] * cm;
      direction.subVectors(tip, joints[spec.joints[2]]).normalize();
      path[4].copy(tip).addScaledVector(direction, -tipRadius);
      radii[0] = spec.radii[0] * cm * rootRadiusScale;
      for (let joint = 0; joint < 3; joint++) radii[joint + 1] = spec.radii[joint] * cm;
      radii[4] = tipRadius;
      this.addFinger(path, radii, palmNormal, highlight);
    };

    const root = work.fingerRoot;
    FINGERS.forEach((spec, finger) => {
      // Each finger starts a little way inside the palm so that it joins without a gap.
      direction.subVectors(joints[spec.joints[1]], joints[spec.joints[0]]).normalize();
      root.copy(joints[spec.joints[0]]).addScaledVector(direction, -0.3 * cm).addScaledVector(alongHand, -0.7 * cm);
      buildFinger(spec, root, 1.05, this.isPinching && finger === INDEX_FINGER);
    });
    // The thumb starts in the heel of the palm.
    root.lerpVectors(wrist, knuckleCentre, 0.25).lerp(joints[THUMB.joints[0]], 0.45);
    buildFinger(THUMB, root, 1.12, this.isPinching);

    if (!this.trianglesBuilt) {
      this.geometry.setIndex(this.triangles);
      this.trianglesBuilt = true;
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
    this.geometry.computeVertexNormals();      // smooth shading follows the new shape
  }
}
