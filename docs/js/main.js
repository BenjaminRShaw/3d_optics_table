// Ties everything together: the viewpoint that follows your head, the gloved hands,
// taking hold of things, the on-screen readout and the frame loop.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { LAB, INTERACTION } from './config.js';
import { OneEuroFilter, smoothingAmount, clamp, wrapAngle, withDeadZone } from './filters.js';
import { buildLab } from './world.js';
import {
  Glove, WRIST, THUMB_TIP, INDEX_KNUCKLE, INDEX_TIP, MIDDLE_KNUCKLE, MIDDLE_TIP, RING_KNUCKLE, RING_TIP,
  LITTLE_KNUCKLE, LANDMARK_COUNT,
} from './hand.js';
import { Physics } from './physics.js';
import { Tracker } from './tracking.js';
import { Sound } from './audio.js';

const element = (id) => document.getElementById(id);
const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const WORLD_UP = vec(0, 1, 0);
const isPhone = /Android|Mobile/i.test(navigator.userAgent);
const query = new URLSearchParams(location.search);

// Face landmarks used for head tracking: the outer corners of the two eyes.
const RIGHT_EYE_OUTER = 33;
const LEFT_EYE_OUTER = 263;

// ================================================================ settings and session state
/** Values the Settings panel changes. The sliders in index.html open in the middle at these. */
const settings = {
  sceneDepth: 0.22,        // how strongly the view shifts when your head moves
  reach: 0.33,             // how far forward you must reach to get to the back of the lab
  handSize: 'medium',      // size of YOUR hand, used to judge its distance from the phone
};

const session = {
  mode: 'intro',           // 'intro' (title panel), 'camera' (head and hand tracking) or 'touch'
  hasUsedHands: false,     // true once something has been pinched, after which coaching hints stop
  headLastSeen: -Infinity, // seconds
  handLastSeen: -Infinity,
  headDistanceCm: 33,
  cameraStartedAt: 0,
  hintsQuietUntil: 0,
  wasAligned: false,
  laserColourIndex: 0,     // which of LAB.laserColours is selected; tapping the laser steps through them
  width: 0,
  height: 0,
};

const sound = new Sound();

// ================================================================ renderer and lighting
const renderer = new THREE.WebGLRenderer({ canvas: element('scene'), antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;       // shadows are refreshed once per frame by hand; see the frame loop

const scene = new THREE.Scene();
scene.background = new THREE.Color('#d9dcdc');
// Soft studio lighting from every direction. It is what makes the metal parts look like metal.
const studio = new THREE.PMREMGenerator(renderer);
scene.environment = studio.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.6;
studio.dispose();

// One overhead lamp for the shadows.
const overheadLamp = new THREE.DirectionalLight('#ffffff', 1.35);
overheadLamp.castShadow = true;
overheadLamp.shadow.mapSize.set(1024, 1024);
overheadLamp.shadow.bias = -0.0008;
overheadLamp.shadow.normalBias = 0.01;
scene.add(overheadLamp, overheadLamp.target);

const sceneCamera = new THREE.PerspectiveCamera();

// ================================================================ fitting the lab to the screen
let viewWidth = 1;          // screen size in scene units; the short edge is always 1
let viewHeight = 1;
let cmPerUnit = 6.5;        // real-world size of one scene unit, i.e. the screen's short edge in centimetres
let lab;
let physics;
let framesSinceReflection = Infinity;

/** (Re)builds the lab whenever the screen changes shape, for example when the phone is rotated. */
function layout() {
  const width = innerWidth;
  const height = innerHeight;
  if (session.width === width && session.height === height) return;
  session.width = width;
  session.height = height;

  const shortEdgePixels = Math.min(width, height);
  viewWidth = width / shortEdgePixels;
  viewHeight = height / shortEdgePixels;
  // CSS pixels are about 160 to the inch on Android and 96 on a PC, which gives the real screen size.
  cmPerUnit = (shortEdgePixels / (isPhone ? 160 : 96)) * 2.54;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(width, height, false);

  // Keep the mirrors where the player left them; everything else is rebuilt.
  release(false);
  const keptHandleAngles = lab?.mirrors.map((mirror) => mirror.handleAngle);
  if (lab) {
    scene.remove(lab.group);
    lab.dispose();
    physics.dispose();
  }
  lab = buildLab(viewWidth, viewHeight, {
    shortEdgePixels: shortEdgePixels * devicePixelRatio,     // physical pixels of the screen
    laserColourIndex: session.laserColourIndex,
  });
  scene.add(lab.group);
  keptHandleAngles?.forEach((angle, index) => lab.mirrors[index].setHandleAngle(angle));
  physics = new Physics(lab);
  physics.onKnock = (strength) => sound.knock(strength);
  framesSinceReflection = Infinity;

  // The lamp hangs almost directly above the visible part of the table, so that the shadow of a hand
  // falls nearly straight below it and shows how far back the hand is.
  const { tableTopY, leftWallX } = lab.room;
  overheadLamp.position.set(leftWallX + 0.72, tableTopY + 2.6, -0.45);
  overheadLamp.target.position.set(leftWallX + 0.62, tableTopY, -0.75);
  const shadowArea = overheadLamp.shadow.camera;
  shadowArea.left = -0.8;
  shadowArea.right = 0.8;
  shadowArea.top = 0.85;
  shadowArea.bottom = -0.95;
  shadowArea.near = 0.1;
  shadowArea.far = 5;
  shadowArea.updateProjectionMatrix();
}

// ================================================================ viewpoint: the screen as a window
const NEUTRAL_EYE = vec(...LAB.neutralEye);
const eye = NEUTRAL_EYE.clone();              // where the lab is drawn from this frame
const eyeGoal = NEUTRAL_EYE.clone();          // where it is heading
const measuredEye = NEUTRAL_EYE.clone();      // where the camera last saw your eyes, relative to the screen centre
const headCentre = { x: 0, y: null };         // set by "Centre view on my head"
const lookAroundDrag = vec();                 // offset from dragging on the screen
const headFilters = [new OneEuroFilter(1.4, 0.9), new OneEuroFilter(1.4, 0.9), new OneEuroFilter(0.7, 0.35)];

/** Where the selfie camera sits relative to the middle of the screen: the top edge, whichever way up the phone is. */
function selfieCameraPosition() {
  const rotation = isPhone ? (screen.orientation?.angle ?? 0) : 0;
  if (rotation === 90) return [-viewWidth / 2, 0];
  if (rotation === 270) return [viewWidth / 2, 0];
  if (rotation === 180) return [0, -viewHeight / 2];
  return [0, viewHeight / 2];
}

/** Called by the tracker for every camera picture. Works out where your eyes are in front of the screen. */
function onFace(face, pictureWidth, pictureHeight, time) {
  if (!face) return;
  const rightCorner = face[RIGHT_EYE_OUTER];
  const leftCorner = face[LEFT_EYE_OUTER];
  const focalPixels = INTERACTION.cameraFocalLength * Math.max(pictureWidth, pictureHeight);
  const eyeSpanPixels = Math.hypot(
    (rightCorner.x - leftCorner.x) * pictureWidth,
    (rightCorner.y - leftCorner.y) * pictureHeight,
    (rightCorner.z - leftCorner.z) * pictureWidth);
  if (eyeSpanPixels < 4) return;

  // Eyes are a known distance apart, so how far apart they look gives the distance to the head.
  const distanceCm = (INTERACTION.eyeSpanCm * focalPixels) / eyeSpanPixels;
  const midpointAcross = (rightCorner.x + leftCorner.x) / 2;
  const midpointDown = (rightCorner.y + leftCorner.y) / 2;
  const [cameraX, cameraY] = selfieCameraPosition();
  const cmPerPixel = distanceCm / focalPixels;

  if (time - session.headLastSeen > 1) headFilters.forEach((filter) => filter.reset());
  session.headLastSeen = time;
  // The picture is mirrored left to right, hence (0.5 - across).
  const position = [
    cameraX + ((0.5 - midpointAcross) * pictureWidth * cmPerPixel) / cmPerUnit,
    cameraY + ((0.5 - midpointDown) * pictureHeight * cmPerPixel) / cmPerUnit,
    distanceCm / cmPerUnit,
  ].map((value, axis) => headFilters[axis].filter(value, time));
  measuredEye.set(...position);
  session.headDistanceCm = measuredEye.z * cmPerUnit;
  session.eyeCorners = [rightCorner, leftCorner];
}

/** Moves the viewpoint and rebuilds the projection so the screen behaves like a window into the lab. */
function updateViewpoint(frameSeconds, time) {
  if (session.mode === 'intro') {
    // Slow drift behind the title panel to show off the depth.
    eyeGoal.set(Math.sin(time * 0.7) * 1.1, NEUTRAL_EYE.y + Math.sin(time * 0.5) * 0.5, NEUTRAL_EYE.z);
  } else {
    const secondsSinceHead = time - session.headLastSeen;
    const headLost = session.mode === 'touch' || secondsSinceHead > 4;   // a raised hand often hides the face briefly
    if (headLost) {
      eyeGoal.lerp(NEUTRAL_EYE, smoothingAmount(Number.isFinite(secondsSinceHead) ? 1 : 8, frameSeconds));
    } else {
      eyeGoal.set(
        (measuredEye.x - headCentre.x) * settings.sceneDepth,
        NEUTRAL_EYE.y + (measuredEye.y - (headCentre.y ?? viewHeight / 2)) * settings.sceneDepth,
        measuredEye.z);
    }
  }
  const limited = eyeGoal.clone().add(lookAroundDrag);
  limited.z = clamp(limited.z, 1.8, 16);
  limited.x = clamp(limited.x, -0.9 * limited.z, 0.9 * limited.z);
  limited.y = clamp(limited.y, -0.6 * limited.z, 0.9 * limited.z);
  eye.lerp(limited, smoothingAmount(session.mode === 'camera' ? 28 : 7, frameSeconds));

  // Off-axis projection: the view pyramid has its tip at your eye and its sides through the edges of the glass.
  const near = eye.z * 0.12;
  const scaleAtNear = near / eye.z;
  sceneCamera.position.copy(eye);
  sceneCamera.projectionMatrix.makePerspective(
    (-viewWidth / 2 - eye.x) * scaleAtNear, (viewWidth / 2 - eye.x) * scaleAtNear,
    (viewHeight / 2 - eye.y) * scaleAtNear, (-viewHeight / 2 - eye.y) * scaleAtNear,
    near, eye.z + LAB.roomDepth + 1);
  sceneCamera.projectionMatrixInverse.copy(sceneCamera.projectionMatrix).invert();
  sceneCamera.updateMatrixWorld();
}

/** The point on the glass where you see `point`. */
function toGlass(point) {
  return eye.clone().lerp(point, eye.z / (eye.z - point.z));
}
/** The point at depth `z` that you see in the same place on screen as `point`. */
function atDepth(point, z) {
  return eye.clone().lerp(point, (z - eye.z) / (point.z - eye.z));
}
/** The point at a given height that you see in the same place on screen as `point`, or null if there is none ahead. */
function atHeight(point, height) {
  const drop = point.y - eye.y;
  if (drop > -1e-4) return null;
  const share = (height - eye.y) / drop;
  return share > 0 && share < 3 ? eye.clone().lerp(point, share) : null;
}

// ================================================================ hands
const GLOVE_UNITS_PER_CM = INTERACTION.gloveScale / 6.5;

/** One hand as followed by the camera: where it is in the lab, what shape it is in, and its glove. */
class TrackedHand {
  constructor() {
    this.glove = new Glove();
    this.glove.unitsPerCm = GLOVE_UNITS_PER_CM;
    scene.add(this.glove.group);

    this.lastSeenTime = -Infinity;
    this.justAppeared = true;
    this.imageLandmarks = null;              // raw picture positions, for the preview and for telling two hands apart
    this.distanceCm = 0;                     // from the camera

    // Gestures
    this.isPinching = false;
    this.pinchStartedAt = -Infinity;
    this.pinchGapCm = Infinity;              // distance between the pinching finger tips
    this.isLoosening = false;                // true while the fingers are opening
    this.isPointing = false;

    // Position and shape. The "pinch point" is midway between thumb tip and index tip.
    this.pinchPointGoal = vec();
    this.pinchPoint = vec();                 // smoothed; the hand's natural position in the lab
    this.jointOffsetsCm = Array.from({ length: LANDMARK_COUNT }, () => vec());   // each joint relative to the pinch point
    this.palmRotationGoal = new THREE.Quaternion();
    this.palmRotation = new THREE.Quaternion();

    // Assistance. Depth is hard to judge on a flat screen, so the drawn glove is shifted to line up with
    // whatever the hand is over or holding.
    this.assistShiftGoal = vec();
    this.assistShift = vec();
    this.fingertipCentre = vec();            // pinch point plus shift: where the glove's pinch point is drawn
    this.indexTipFromPinch = vec();          // drawn index fingertip relative to the natural pinch point
    this.wristSwing = 0;

    this.jointFilters = Array.from({ length: LANDMARK_COUNT * 3 }, () => new OneEuroFilter(1.6, 0.12));
    this.positionFilters = [new OneEuroFilter(1.3, 0.9), new OneEuroFilter(1.3, 0.9), new OneEuroFilter(0.9, 0.5)];
  }

  isVisible(time, withinSeconds = 0.35) {
    return time - this.lastSeenTime < withinSeconds;
  }

  /**
   * Takes one camera picture's worth of tracking for this hand.
   * @param imageLandmarks  21 joints in picture coordinates (0..1)
   * @param worldLandmarks  the same joints in metres, with real proportions, centred on the hand
   */
  read(imageLandmarks, worldLandmarks, pictureWidth, pictureHeight, time) {
    if (time - this.lastSeenTime > 0.5) {
      [...this.jointFilters, ...this.positionFilters].forEach((filter) => filter.reset());
      this.justAppeared = true;
      this.isPinching = false;
      this.isPointing = false;
      this.pinchGapCm = Infinity;
    }
    const previousReadTime = this.lastSeenTime;
    this.lastSeenTime = time;
    this.imageLandmarks = imageLandmarks;

    // ---- Distance from the camera.
    // Compare how big the hand looks (spread of its joints in the picture) with how big it is
    // (spread of the same joints in metres). This works in any pose.
    let pictureCentreX = 0, pictureCentreY = 0, realCentreX = 0, realCentreY = 0;
    for (let joint = 0; joint < LANDMARK_COUNT; joint++) {
      pictureCentreX += (imageLandmarks[joint].x * pictureWidth) / LANDMARK_COUNT;
      pictureCentreY += (imageLandmarks[joint].y * pictureHeight) / LANDMARK_COUNT;
      realCentreX += worldLandmarks[joint].x / LANDMARK_COUNT;
      realCentreY += worldLandmarks[joint].y / LANDMARK_COUNT;
    }
    let pictureSpread = 0, realSpread = 0;
    for (let joint = 0; joint < LANDMARK_COUNT; joint++) {
      pictureSpread += (imageLandmarks[joint].x * pictureWidth - pictureCentreX) ** 2 + (imageLandmarks[joint].y * pictureHeight - pictureCentreY) ** 2;
      realSpread += (worldLandmarks[joint].x - realCentreX) ** 2 + (worldLandmarks[joint].y - realCentreY) ** 2;
    }
    const focalPixels = INTERACTION.cameraFocalLength * Math.max(pictureWidth, pictureHeight);
    const distanceForAverageHand = focalPixels * Math.sqrt(realSpread / Math.max(pictureSpread, 1)) * 100;
    // The "real" sizes assume an average hand. A larger hand is further away than that suggests.
    this.distanceCm = distanceForAverageHand * INTERACTION.handSizeFactors[settings.handSize];

    // ---- Position in the lab.
    // Depth: reaching towards the phone pushes the glove deeper, measured against your head distance.
    const { roomDepth } = LAB;
    const reachShift = (settings.reach - 1) * 0.3;
    const howFarIn = (INTERACTION.reachAtGlass + reachShift - this.distanceCm / session.headDistanceCm)
      / (INTERACTION.reachAtGlass - INTERACTION.reachAtBackWall);
    const depth = clamp(0.12 - howFarIn * roomDepth * 0.85, -roomDepth * 0.9, 0.2);
    // Across and up: from where the pinch point is in the (mirrored) picture, spread wider further back.
    const thumbTip = imageLandmarks[THUMB_TIP];
    const indexTip = imageLandmarks[INDEX_TIP];
    const pinchAcross = (thumbTip.x + indexTip.x) / 2;
    const pinchDown = (thumbTip.y + indexTip.y) / 2;
    const widening = ((NEUTRAL_EYE.z - depth) / NEUTRAL_EYE.z) * 1.15;
    const position = [
      (0.5 - pinchAcross) * viewWidth * widening,
      lab.room.tableTopY + 0.3 + (0.55 - pinchDown) * viewHeight * widening * 0.9,
      depth,
    ].map((value, axis) => this.positionFilters[axis].filter(value, time));
    this.pinchPointGoal.set(...position);

    // ---- Shape: every joint relative to the pinch point, in centimetres.
    // A real finger pointing at the phone points into the screen, so depth keeps its sign while
    // across and up are mirrored.
    const worldThumb = worldLandmarks[THUMB_TIP];
    const worldIndex = worldLandmarks[INDEX_TIP];
    const originX = (worldThumb.x + worldIndex.x) / 2;
    const originY = (worldThumb.y + worldIndex.y) / 2;
    const originZ = (worldThumb.z + worldIndex.z) / 2;
    for (let joint = 0; joint < LANDMARK_COUNT; joint++) {
      const landmark = worldLandmarks[joint];
      const offset = [originX - landmark.x, originY - landmark.y, landmark.z - originZ]
        .map((metres, axis) => this.jointFilters[joint * 3 + axis].filter(metres * 100, time));
      this.jointOffsetsCm[joint].set(...offset);
    }

    // ---- Palm orientation, from the wrist, the middle knuckle and the line of knuckles.
    const alongPalm = vec().subVectors(this.jointOffsetsCm[MIDDLE_KNUCKLE], this.jointOffsetsCm[WRIST]).normalize();
    const acrossKnuckles = vec().subVectors(this.jointOffsetsCm[INDEX_KNUCKLE], this.jointOffsetsCm[LITTLE_KNUCKLE]);
    const outOfPalm = vec().crossVectors(acrossKnuckles, alongPalm).normalize();
    const acrossPalm = vec().crossVectors(alongPalm, outOfPalm);
    this.palmRotationGoal.setFromRotationMatrix(new THREE.Matrix4().makeBasis(acrossPalm, alongPalm, outOfPalm));

    // ---- Gestures.
    const gapCm = (jointA, jointB) => Math.hypot(
      worldLandmarks[jointA].x - worldLandmarks[jointB].x,
      worldLandmarks[jointA].y - worldLandmarks[jointB].y,
      worldLandmarks[jointA].z - worldLandmarks[jointB].z) * 100;
    const thumbToIndexCm = gapCm(THUMB_TIP, INDEX_TIP);
    const thumbToMiddleCm = gapCm(THUMB_TIP, MIDDLE_TIP);

    // Pointing: index finger straight, middle and ring fingers curled, thumb clear of the index.
    // A finger's "extension" is how far its tip is from the wrist compared with its knuckle:
    // about 1.9 when straight, about 1 when curled. Slightly looser limits once pointing avoid flicker.
    const extension = (tip, knuckle) => gapCm(tip, WRIST) / gapCm(knuckle, WRIST);
    const straightLimit = this.isPointing ? 1.5 : 1.6;
    const curledLimit = this.isPointing ? 1.6 : 1.45;
    this.isPointing = extension(INDEX_TIP, INDEX_KNUCKLE) > straightLimit
      && extension(MIDDLE_TIP, MIDDLE_KNUCKLE) < curledLimit
      && extension(RING_TIP, RING_KNUCKLE) < curledLimit
      && thumbToIndexCm > INTERACTION.pointMinThumbGapCm;

    // Pinching: thumb against the index finger. Thumb against the middle finger also counts, but only
    // while the index is close too; otherwise a pointing hand resting its thumb would count as a pinch.
    const indexIsNearThumb = thumbToIndexCm < INTERACTION.pointMinThumbGapCm;
    const previousGapCm = this.pinchGapCm;
    this.pinchGapCm = indexIsNearThumb ? Math.min(thumbToIndexCm, thumbToMiddleCm) : thumbToIndexCm;
    // "Loosening": the tips are no longer together, or are separating quickly. Used to ignore the
    // small hand movements that come with letting go.
    const openingSpeedCm = (this.pinchGapCm - previousGapCm) / Math.max(1e-3, time - previousReadTime);
    this.isLoosening = this.pinchGapCm > INTERACTION.pinchCloseCm + 0.3 || openingSpeedCm > INTERACTION.pinchOpeningSpeedCm;
    if (!this.isPinching && this.pinchGapCm < INTERACTION.pinchCloseCm) {
      this.isPinching = true;
      if (!this.justAppeared) this.pinchStartedAt = time;   // a hand that arrives already pinched grabs nothing
    } else if (this.isPinching && this.pinchGapCm > INTERACTION.pinchOpenCm) {
      this.isPinching = false;
    }

    if (this.justAppeared) {
      this.pinchPoint.copy(this.pinchPointGoal);
      this.palmRotation.copy(this.palmRotationGoal);
      this.assistShift.set(0, 0, 0);
      this.justAppeared = false;
    }
  }

  /** Smooths the hand towards its latest reading and redraws the glove. Called every screen frame. */
  update(frameSeconds, time) {
    this.pinchPoint.lerp(this.pinchPointGoal, smoothingAmount(26, frameSeconds));
    this.palmRotation.slerp(this.palmRotationGoal, smoothingAmount(14, frameSeconds));
    const isHolding = held?.by === this;
    this.assistShift.lerp(this.assistShiftGoal, smoothingAmount(isHolding ? 24 : 10, frameSeconds));
    this.fingertipCentre.addVectors(this.pinchPoint, this.assistShift);
    this.glove.shown += ((this.isVisible(time) ? 1 : 0) - this.glove.shown) * smoothingAmount(14, frameSeconds);

    // Reaching down to the table, swing the wrist up towards you so the forearm stays above the
    // table top instead of passing through it.
    const { tableTopY } = lab.room;
    const wrist = this.jointOffsetsCm[WRIST];
    const wristDistance = Math.hypot(wrist.y, wrist.z) * GLOVE_UNITS_PER_CM;
    const lowestWristOffset = tableTopY + 2.6 * GLOVE_UNITS_PER_CM - this.fingertipCentre.y;
    const armWouldCutTable = this.fingertipCentre.y > tableTopY - 0.03
      && wrist.y * GLOVE_UNITS_PER_CM < lowestWristOffset && wristDistance > 1e-4;
    const swingNeeded = armWouldCutTable
      ? Math.asin(clamp(lowestWristOffset / wristDistance, -1, 0.9)) - Math.atan2(wrist.y, wrist.z)
      : 0;
    this.wristSwing += (swingNeeded - this.wristSwing) * smoothingAmount(12, frameSeconds);
    const cosine = Math.cos(this.wristSwing);
    const sine = Math.sin(this.wristSwing);

    for (let joint = 0; joint < LANDMARK_COUNT; joint++) {
      const offset = this.jointOffsetsCm[joint];
      this.glove.joints[joint]
        .set(offset.x, offset.y * cosine + offset.z * sine, offset.z * cosine - offset.y * sine)
        .multiplyScalar(GLOVE_UNITS_PER_CM)
        .add(this.fingertipCentre);
    }
    this.indexTipFromPinch.subVectors(this.glove.joints[INDEX_TIP], this.fingertipCentre);
    this.glove.setPinching(this.isPinching);
    this.glove.update(this.fingertipCentre);
  }
}
const hands = [new TrackedHand(), new TrackedHand()];

/** Called by the tracker for every camera picture. Matches each detected hand to a TrackedHand. */
function onHands(allImageLandmarks, allWorldLandmarks, pictureWidth, pictureHeight, time) {
  const unclaimed = new Set(hands);
  allImageLandmarks.forEach((imageLandmarks, index) => {
    const worldLandmarks = allWorldLandmarks[index];
    if (!worldLandmarks) return;
    // Give each detection to the TrackedHand whose wrist was nearest last time, so two hands never swap.
    let closest = null;
    let closestDistance = Infinity;
    for (const hand of unclaimed) {
      const distance = hand.isVisible(time, 0.5)
        ? Math.hypot(hand.imageLandmarks[WRIST].x - imageLandmarks[WRIST].x, hand.imageLandmarks[WRIST].y - imageLandmarks[WRIST].y)
        : 0.9 + hands.indexOf(hand) * 0.01;
      if (distance < closestDistance) {
        closestDistance = distance;
        closest = hand;
      }
    }
    if (!closest) return;
    unclaimed.delete(closest);
    closest.read(imageLandmarks, worldLandmarks, pictureWidth, pictureHeight, time);
    session.handLastSeen = time;
  });
}

// ================================================================ taking hold of things
/**
 * Everything that can be pinched: the cube, and each grip on each handwheel.
 * position() is looked up fresh each time because all of these move.
 */
const grabTargets = [
  {
    kind: 'cube',
    hoverRadius: INTERACTION.grabHoverRadius.cube,
    position: () => physics.position.clone().setY(physics.position.y + lab.cubeHalfSize * 0.9),
  },
];
for (let mirrorIndex = 0; mirrorIndex < 2; mirrorIndex++) {
  for (let gripIndex = 0; gripIndex < LAB.handwheel.gripCount; gripIndex++) {
    grabTargets.push({
      kind: 'grip',
      mirrorIndex,
      gripIndex,
      hoverRadius: INTERACTION.grabHoverRadius.grip,
      position: () => lab.mirrors[mirrorIndex].gripPosition(gripIndex),
    });
  }
}

/** What is currently held, or null: { by: TrackedHand | 'touch', target, history, ...details }. */
let held = null;
let wheelTurnLevel = 0;      // 0..1, how fast a wheel is turning, for the friction sound

const MAX_HANDLE_SPEED = LAB.mirrorMaxRpm * ((Math.PI * 2) / 60) * LAB.handwheel.turnsPerMirrorTurn;   // radians per second

/** The grab target the hand is over, judged by where things appear on screen rather than by true depth. */
function nearestGrabTarget(handPoint) {
  let nearest = null;
  let nearestScore = 1;                         // 1 = exactly at the edge of a target's hover radius
  for (const target of grabTargets) {
    const targetPosition = target.position();
    const handAtTargetDepth = atDepth(handPoint, targetPosition.z);
    const score = Math.hypot(handAtTargetDepth.x - targetPosition.x, handAtTargetDepth.y - targetPosition.y) / target.hoverRadius;
    if (score < nearestScore) {
      nearestScore = score;
      nearest = target;
    }
  }
  return nearest;
}

/** Compass heading of a rotation: which way its forward axis points when seen from above. */
function headingOf(rotation) {
  const forward = vec(0, 0, 1).applyQuaternion(rotation);
  return Math.atan2(forward.x, forward.z);
}
/** How far a rotation turns about one of the world axes ('y' = vertical, 'z' = towards you). */
function twistAbout(rotation, axis) {
  return 2 * Math.atan2(rotation[axis], rotation.w);
}

function grab(by, target, handPoint, handRotation) {
  held = { by, target, history: [] };
  if (target.kind === 'cube') {
    held.cubeFromHand = physics.position.clone().sub(handPoint);
    held.headingAtGrab = headingOf(physics.rotation);
    held.handRotationAtGrab = handRotation.clone();
    physics.startCarrying();
  } else {
    held.lastHandOnGlass = toGlass(handPoint);
    held.handSpeed = 0;
  }
  sound.click();
  navigator.vibrate?.(18);
  session.hasUsedHands = true;
}

/**
 * Lets go of whatever is held.
 * @param {boolean} rollBack  rewind to just before the fingers began to open, so that the act of
 *                            letting go does not spoil a careful adjustment
 */
function release(rollBack = true) {
  if (!held) return;
  const { target, history } = held;
  held = null;
  wheelTurnLevel = 0;
  sound.release();
  navigator.vibrate?.(8);

  const latest = history.at(-1);
  const earlier = rollBack && latest
    ? (history.findLast((entry) => entry.time <= latest.time - INTERACTION.releaseRollbackSeconds) ?? history[0])
    : null;
  if (target.kind === 'cube') {
    const wasSetDown = physics.isRestingOnTable;
    physics.stopCarrying();
    const barelyMoved = earlier && earlier.position.distanceTo(physics.position) < 0.04 && Math.abs(earlier.position.y - physics.position.y) < 0.01;
    if (wasSetDown && barelyMoved) physics.place(earlier.position, earlier.rotation);
    framesSinceReflection = Infinity;
  } else if (earlier) {
    lab.mirrors[target.mirrorIndex].setHandleAngle(earlier.handleAngle);
  }
}

/** Moves the carried cube with the hand and turns it as the hand turns. */
function carryCube(handPoint, handRotation, time, gripIsFirm = true) {
  const goal = physics.carryGoal;
  if (!goal) {
    held = null;
    return;
  }
  if (!gripIsFirm) return;                     // hold still while the fingers are opening
  held.history.push({ time, position: physics.position.clone(), rotation: physics.rotation.clone() });

  // The cube stays level so it keeps working as a mirror. Twisting the wrist like a dial, or swinging
  // the hand left and right, both turn it about the vertical.
  const sinceGrab = handRotation.clone().multiply(held.handRotationAtGrab.clone().invert());
  const handTurn = wrapAngle(twistAbout(sinceGrab, 'y') + twistAbout(sinceGrab, 'z'));
  goal.rotation.setFromAxisAngle(WORLD_UP, held.headingAtGrab + withDeadZone(handTurn, INTERACTION.cubeTwistDeadZone));

  goal.position.copy(handPoint).add(held.cubeFromHand);
  const margin = lab.cubeHalfSize;
  const { table, tableTopY, floorY, ceilingY, leftWallX } = lab.room;
  goal.position.x = clamp(goal.position.x, leftWallX + margin, viewWidth / 2 + 0.1);
  goal.position.z = clamp(goal.position.z, -LAB.roomDepth + margin * 1.4, 0);
  const isOverTable = goal.position.x > table.leftX - margin && goal.position.z < table.frontZ + margin;
  goal.position.y = clamp(goal.position.y, (isOverTable ? tableTopY : floorY) + margin, ceilingY - margin);
}

/** Turns a handwheel as the hand moves its grip round. */
function turnWheel(handPoint, frameSeconds, time, gripIsFirm = true) {
  const { mirrorIndex, gripIndex } = held.target;
  const mirror = lab.mirrors[mirrorIndex];
  const handOnGlass = toGlass(handPoint);
  const handMovement = handOnGlass.clone().sub(held.lastHandOnGlass);
  held.lastHandOnGlass.copy(handOnGlass);
  if (!gripIsFirm) {                           // hold still while the fingers are opening
    wheelTurnLevel = 0;
    return;
  }
  held.history.push({ time, handleAngle: mirror.handleAngle });

  // How far, and which way, the grip moves on screen for each radian the wheel turns.
  const probeAngle = 0.01;
  const gripNow = toGlass(mirror.gripPosition(gripIndex));
  const gripAhead = toGlass(mirror.gripPosition(gripIndex, mirror.handleAngle + probeAngle));
  const gripTravelPerRadian = gripAhead.sub(gripNow).divideScalar(probeAngle);
  const travelLength = gripTravelPerRadian.length();
  // Grips at the sides of the wheel move mostly in depth, so they travel little on screen.
  // A floor on that travel stops them from being several times more sensitive than the others.
  const effectiveTravel = Math.max(travelLength, LAB.handwheel.radius * 0.5);
  let turn = travelLength > 1e-6 ? handMovement.dot(gripTravelPerRadian) / travelLength / effectiveTravel : 0;

  // Slow, careful movements count for less, which gives fine control near the answer.
  held.handSpeed += (handMovement.length() / frameSeconds - held.handSpeed) * smoothingAmount(12, frameSeconds);
  turn *= clamp(held.handSpeed / INTERACTION.fineControlBelowSpeed, INTERACTION.fineControlFactor, 1);

  // The drive has a top speed. Movement beyond it is simply lost, so the wheel stops when the hand stops.
  const mostThisFrame = MAX_HANDLE_SPEED * frameSeconds;
  const angleBefore = mirror.handleAngle;
  mirror.setHandleAngle(angleBefore + clamp(turn, -mostThisFrame, mostThisFrame));
  wheelTurnLevel = Math.abs(mirror.handleAngle - angleBefore) / mostThisFrame;
}

/** Once per frame: decides what each hand is over, starts and ends grabs, and moves whatever is held. */
function updateInteraction(frameSeconds, time) {
  const { table, tableTopY } = lab.room;
  const cubeMidHeight = tableTopY + lab.cubeHalfSize;
  let hoveredTarget = null;
  physics.fingertips.length = 0;

  for (const hand of hands) {
    hand.assistShiftGoal.set(0, 0, 0);
    if (!hand.isVisible(time) || held?.by === hand) continue;

    // Pointing: the fingertip glides over the table at cube height, wherever it appears on screen,
    // so it can come at the cube from any side and push it.
    if (hand.isPointing && !held) {
      const naturalFingertip = hand.pinchPoint.clone().add(hand.indexTipFromPinch);
      const onTablePlane = atHeight(naturalFingertip, cubeMidHeight);
      const margin = 0.03;
      const isOverTable = onTablePlane
        && onTablePlane.x > table.leftX - margin && onTablePlane.x < table.rightX + margin
        && onTablePlane.z < table.frontZ + margin && onTablePlane.z > table.backZ - margin;
      if (isOverTable) {
        hand.assistShiftGoal.copy(onTablePlane).sub(naturalFingertip);
        physics.fingertips.push(hand.glove.joints[INDEX_TIP]);
        continue;
      }
    }

    const target = nearestGrabTarget(hand.pinchPoint);
    if (!target) continue;
    hoveredTarget ??= target;
    // Draw the glove at the target's depth, in the same place on screen.
    hand.assistShiftGoal.copy(atDepth(hand.pinchPoint, target.position().z)).sub(hand.pinchPoint);
    const pinchJustStarted = hand.isPinching && time - hand.pinchStartedAt < 0.3;
    if (!held && pinchJustStarted) {
      hand.pinchStartedAt = -Infinity;
      grab(hand, target, hand.pinchPoint, hand.palmRotation);
    }
  }

  if (held) {
    const hand = held.by;
    if (hand === 'touch') {
      if (held.target.kind === 'cube') carryCube(touch.atGrabDepth, touch.rotation, time);
      else turnWheel(touch.onGlass, frameSeconds, time);
    } else if (!hand.isPinching || !hand.isVisible(time, 0.7)) {
      release();                                         // brief tracking dropouts do not drop things
    } else {
      // As the fingers open on the way to letting go, the hand tends to drift. Movement only counts
      // while the pinch is firm, so letting go leaves things exactly where they were put.
      const gripIsFirm = !hand.isLoosening;
      if (held.target.kind === 'cube') carryCube(hand.pinchPoint, hand.palmRotation, time, gripIsFirm);
      else turnWheel(hand.pinchPoint, frameSeconds, time, gripIsFirm);
      // Keep the gloved fingers on whatever they are holding.
      if (held) hand.assistShiftGoal.copy(held.target.position()).sub(hand.pinchPoint);
    }
    // Only the last half second is needed for rolling back on release.
    while (held && held.history.length > 2 && held.history[1].time < time - 0.4) held.history.shift();
  }

  // Highlights: 2 = held, 1 = a hand is over it.
  const levelFor = (matches) => (held && matches(held.target) ? 2 : !held && hoveredTarget && matches(hoveredTarget) ? 1 : 0);
  lab.setCubeHighlight(levelFor((target) => target.kind === 'cube'));
  lab.mirrors.forEach((mirror, mirrorIndex) => mirror.setHighlight(levelFor((target) => target.mirrorIndex === mirrorIndex)));
  session.isHovering = Boolean(hoveredTarget);
}

// ================================================================ touch and mouse
const touch = {
  pointerId: null,
  onGlass: vec(),                  // where the finger is on the screen
  atGrabDepth: vec(),              // the same spot projected to the depth of whatever was grabbed
  grabDepth: 0,
  rotation: new THREE.Quaternion(),
  lastX: 0,
  lastY: 0,
  lastEmptyTapTime: 0,
};
const sceneCanvas = element('scene');

function pointOnGlass(event) {
  return vec((event.clientX / innerWidth - 0.5) * viewWidth, (0.5 - event.clientY / innerHeight) * viewHeight, 0);
}

/** True if the line of sight through a point on the glass meets the laser, with a margin to make it easy to hit. */
function isOverLaser(onGlass) {
  const lineOfSight = new THREE.Ray(eye.clone(), onGlass.clone().sub(eye).normalize());
  return lineOfSight.intersectsBox(lab.laserBox.clone().expandByScalar(0.03));
}

sceneCanvas.addEventListener('pointerdown', (event) => {
  if (session.mode === 'intro' || touch.pointerId !== null) return;
  toggleSettings(false);
  touch.pointerId = event.pointerId;
  sceneCanvas.setPointerCapture(event.pointerId);
  touch.lastX = event.clientX;
  touch.lastY = event.clientY;
  touch.onGlass.copy(pointOnGlass(event));

  const target = !held && nearestGrabTarget(touch.onGlass);
  if (target) {
    touch.grabDepth = target.position().z;
    touch.atGrabDepth.copy(atDepth(touch.onGlass, touch.grabDepth));
    grab('touch', target, target.kind === 'cube' ? touch.atGrabDepth : touch.onGlass, touch.rotation);
    touch.lastEmptyTapTime = 0;
  } else if (isOverLaser(touch.onGlass)) {
    // Tapping the laser steps it to its next colour. Only a finger on the screen can do this.
    session.laserColourIndex = (session.laserColourIndex + 1) % LAB.laserColours.length;
    lab.setLaserColour(session.laserColourIndex);
    sound.click();
    touch.lastEmptyTapTime = 0;
  } else {
    if (event.timeStamp - touch.lastEmptyTapTime < 300) resetEverything();   // double tap on empty space
    touch.lastEmptyTapTime = event.timeStamp;
  }
});

sceneCanvas.addEventListener('pointermove', (event) => {
  if (event.pointerId !== touch.pointerId) return;
  if (held?.by === 'touch') {
    touch.onGlass.copy(pointOnGlass(event));
    touch.atGrabDepth.copy(atDepth(touch.onGlass, touch.grabDepth));
  } else {
    // Dragging empty space looks around.
    const unitsPerPixel = 5 / Math.min(innerWidth, innerHeight);
    lookAroundDrag.x = clamp(lookAroundDrag.x - (event.clientX - touch.lastX) * unitsPerPixel, -4, 4);
    lookAroundDrag.y = clamp(lookAroundDrag.y + (event.clientY - touch.lastY) * unitsPerPixel, -4, 4);
  }
  touch.lastX = event.clientX;
  touch.lastY = event.clientY;
});

function endTouch(event) {
  if (event.pointerId !== touch.pointerId) return;
  touch.pointerId = null;
  if (held?.by === 'touch') release(false);
}
sceneCanvas.addEventListener('pointerup', endTouch);
sceneCanvas.addEventListener('pointercancel', endTouch);

// ================================================================ readout and hints
const readout = element('readout');
const offsetValue = element('offset-value');
const angleValue = element('angle-value');
const apertureValue = element('aperture-value');
const wavelengthValue = element('wavelength-value');
const hint = element('hint');
element('offset-tolerance').textContent = `tol \u00b1${LAB.positionToleranceMm.toFixed(2)} mm`;
element('angle-tolerance').textContent = `tol \u00b1${LAB.angleToleranceMrad.toFixed(1)} mrad`;

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
/** A number with an explicit sign, using a true minus sign so that both signs are the same width. */
function signedNumber(value, decimals) {
  const digits = Math.abs(value).toFixed(decimals);
  return (value < 0 && Number(digits) !== 0 ? '\u2212' : '+') + digits;   // a value that rounds to zero shows as +0
}

/** Updates the instrument strip at the top of the screen, and the coaching hint under it. */
function updateReadout(time) {
  if (lab.aligned && !session.wasAligned) {
    sound.chime();
    navigator.vibrate?.([20, 40, 20]);
  }
  session.wasAligned = lab.aligned;

  const reading = lab.alignment;
  setText(offsetValue, reading.beamOnTarget ? `${signedNumber(reading.offsetMm, 2)} mm` : '\u2013 \u2013');
  // Very large angles drop their decimal so that the reading always fits its cell.
  const angleDecimals = Math.abs(reading.angleMrad) >= 99.95 ? 0 : 1;
  setText(angleValue, reading.beamOnTarget ? `${signedNumber(reading.angleMrad, angleDecimals)} mrad` : '\u2013 \u2013');
  setText(apertureValue, lab.beamPassedHole ? 'CLEAR' : lab.beamStoppedBy === 'plate' ? 'BLOCKED' : 'NO BEAM');
  setText(wavelengthValue, `${LAB.laserColours[lab.laserColourIndex].wavelengthNm} nm laser`);
  offsetValue.classList.toggle('good', reading.beamOnTarget && reading.positionOk);
  angleValue.classList.toggle('good', reading.beamOnTarget && reading.angleOk);
  apertureValue.classList.toggle('blocked', lab.beamStoppedBy === 'plate');
  readout.classList.toggle('aligned', lab.aligned);

  // Offer the next camera if this one has not found a face after a few seconds.
  const cameraSeesNoFace = session.mode === 'camera' && time - Math.max(session.headLastSeen, session.cameraStartedAt) > 4;
  element('next-camera').hidden = !(cameraSeesNoFace && tracker.cameras.length > 1);

  if (session.mode === 'intro' || time < session.hintsQuietUntil) return;
  if (session.mode === 'touch' || held || session.hasUsedHands) return setText(hint, '');
  const handVisible = time - session.handLastSeen < 0.6;
  if (cameraSeesNoFace && !handVisible) setText(hint, "This camera can't see your face");
  else if (!tracker.handsEnabled) setText(hint, '');
  else if (!handVisible) setText(hint, 'Raise a hand between you and the phone');
  else if (session.isHovering) setText(hint, 'Pinch thumb and finger to take hold');
  else setText(hint, 'Reach for a handwheel grip or the cube');
}

// Small mirrored camera picture with the tracked points drawn on, so you can see what the camera sees.
const preview = element('preview');
const previewContext = preview.getContext('2d');
function drawPreview(time) {
  const video = tracker.video;
  if (preview.hidden || !video.videoWidth) return;
  const width = 120;
  const height = Math.round((width * video.videoHeight) / video.videoWidth);
  if (preview.height !== height) preview.height = height;
  previewContext.save();
  previewContext.translate(width, 0);
  previewContext.scale(-1, 1);
  previewContext.drawImage(video, 0, 0, width, height);
  const dot = (landmark, colour, radius) => {
    previewContext.fillStyle = colour;
    previewContext.beginPath();
    previewContext.arc(landmark.x * width, landmark.y * height, radius, 0, Math.PI * 2);
    previewContext.fill();
  };
  if (time - session.headLastSeen < 0.3 && session.eyeCorners) session.eyeCorners.forEach((corner) => dot(corner, '#ffb02e', 3));
  for (const hand of hands) {
    if (!hand.isVisible(time, 0.3)) continue;
    hand.imageLandmarks.forEach((landmark, joint) => {
      const isPinchTip = joint === THUMB_TIP || joint === INDEX_TIP;
      dot(landmark, isPinchTip ? '#ffffff' : '#3d8bf0', isPinchTip ? 4 : 2);
    });
  }
  previewContext.restore();
}

// ================================================================ buttons and settings
function resetEverything() {
  release(false);
  lab.resetMirrors();
  physics.reset();
  lookAroundDrag.set(0, 0, 0);
  framesSinceReflection = Infinity;
}

function toggleSettings(open) {
  element('settings').hidden = !open;
  element('settings-button').setAttribute('aria-expanded', open);
}
element('settings-button').onclick = () => toggleSettings(element('settings').hidden);
element('reset-button').onclick = resetEverything;
element('centre-button').onclick = () => {
  headCentre.x = measuredEye.x;
  headCentre.y = measuredEye.y;
  lookAroundDrag.set(0, 0, 0);
};
element('depth-slider').oninput = (event) => { settings.sceneDepth = Number(event.target.value); };
element('reach-slider').oninput = (event) => { settings.reach = Number(event.target.value); };
element('two-hands').onchange = (event) => tracker.setTwoHands(event.target.checked);
element('hand-toggle').onclick = (event) => {
  tracker.handsEnabled = !tracker.handsEnabled;
  event.currentTarget.setAttribute('aria-pressed', tracker.handsEnabled);
};
element('preview-toggle').onclick = (event) => {
  preview.hidden = !preview.hidden;
  event.currentTarget.setAttribute('aria-pressed', !preview.hidden);
};

// Hand size: tap to step medium -> large -> small -> medium.
const NEXT_HAND_SIZE = { medium: 'large', large: 'small', small: 'medium' };
element('hand-size').onclick = () => {
  settings.handSize = NEXT_HAND_SIZE[settings.handSize];
  element('hand-size').dataset.size = settings.handSize;
  element('hand-size').setAttribute('aria-label', `Your hand size: ${settings.handSize}`);
  element('hand-size-name').textContent = settings.handSize;
};

const tracker = new Tracker({ onHands, onFace });

/** Refreshes the Settings panel and forgets the old camera's head position after a camera change. */
function cameraChanged() {
  element('camera-name').textContent = tracker.cameraName;
  element('camera-button').disabled = tracker.cameras.length < 2;
  session.cameraStartedAt = performance.now() / 1000;
  session.headLastSeen = session.handLastSeen = -Infinity;
  headCentre.x = 0;
  headCentre.y = null;
}

let isSwitchingCamera = false;
async function switchCamera() {
  if (isSwitchingCamera) return;
  isSwitchingCamera = true;
  element('camera-button').disabled = element('next-camera').disabled = true;
  element('camera-name').textContent = 'Switching…';
  release();
  let failed = false;
  try {
    await tracker.nextCamera();
  } catch (error) {
    console.error(error);
    failed = true;
  }
  cameraChanged();
  if (failed) element('camera-name').textContent = 'No camera would open. Reload the page.';
  isSwitchingCamera = false;
  element('next-camera').disabled = false;
}
element('camera-button').onclick = element('next-camera').onclick = switchCamera;

// ================================================================ starting up
function enterMode(mode) {
  session.mode = mode;
  document.body.classList.remove('intro');
  document.body.classList.toggle('touch', mode === 'touch');
  lookAroundDrag.set(0, 0, 0);
  toggleSettings(false);
}

async function keepScreenAwake() {
  try {
    await navigator.wakeLock?.request('screen');
  } catch {
    // Not available on every browser; the lab works without it.
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && session.mode === 'camera') {
    keepScreenAwake();
    tracker.video.play().catch(() => {});
  }
});

function showStartProblem(text) {
  element('note').textContent = text;
  element('note').classList.add('problem');
}
const CAMERA_PROBLEMS = {
  NotAllowedError: 'Camera access is blocked. Tap the icon left of the address, allow Camera, then reload.',
  NotFoundError: 'No camera was found on this device.',
  NotReadableError: 'Another app is using the camera. Close it and try again.',
};

element('start-camera').onclick = async () => {
  const button = element('start-camera');
  sound.unlock();
  if (!navigator.mediaDevices?.getUserMedia) {
    showStartProblem('The camera needs a secure address that starts with https://');
    return;
  }
  button.disabled = true;
  try {
    if (isPhone) {
      document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
        .then(() => screen.orientation?.lock?.('portrait'))
        .catch(() => {});
    }
    button.textContent = 'Starting camera…';
    await tracker.start();
    button.textContent = 'Loading tracking…';
    await tracker.loadModels();
    button.textContent = 'Warming up…';
    await new Promise((resolve) => setTimeout(resolve, 50));   // let the button text paint before the first slow frame
    tracker.run();
    enterMode('camera');
    cameraChanged();
    keepScreenAwake();
    session.hintsQuietUntil = performance.now() / 1000 + 1.5;
  } catch (error) {
    console.error(error);
    tracker.stopCamera();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    showStartProblem(CAMERA_PROBLEMS[error.name] || `Tracking could not start: ${error.message}`);
    button.disabled = false;
    button.textContent = 'Try again';
  }
};

element('start-touch').onclick = () => {
  sound.unlock();
  enterMode('touch');
  setText(hint, 'Drag a handwheel grip or the cube. Drag elsewhere to look around.');
  session.hintsQuietUntil = performance.now() / 1000 + 5;
};

// ================================================================ frame loop
let lastFrameTime = performance.now();
let frameNumber = 0;
let framesPerSecond = 60;

function frame(now) {
  const frameSeconds = clamp((now - lastFrameTime) / 1000, 0.001, 0.1);
  const time = now / 1000;
  lastFrameTime = now;
  frameNumber++;
  framesPerSecond += 0.05 * (1 / frameSeconds - framesPerSecond);

  updateViewpoint(frameSeconds, time);
  updateInteraction(frameSeconds, time);
  for (const hand of hands) hand.update(frameSeconds, time);
  physics.update(frameSeconds);
  lab.cube.position.copy(physics.position);
  lab.cube.quaternion.copy(physics.rotation);
  lab.update(time);

  // One rubbing sound serves both a turning wheel and a sliding cube.
  if (!held || held.target.kind === 'cube') wheelTurnLevel = 0;
  sound.setFriction(Math.max(wheelTurnLevel, physics.slideSpeed / 0.3));

  if (session.mode === 'camera') {
    if (frameNumber % 3 === 0) drawPreview(time);
    if (frameNumber % 20 === 0 && !element('settings').hidden) {
      element('stats').textContent =
        `Drawing ${framesPerSecond.toFixed(0)} fps · tracking ${tracker.picturesPerSecond.toFixed(0)} fps · head ${session.headDistanceCm.toFixed(0)} cm`;
    }
  }
  updateReadout(time);

  if (session.skipDrawing) return;             // set by automated tests that only check behaviour

  // Three views share one set of shadows: the mirror reflections (occasionally), the magnifier, the screen.
  renderer.shadowMap.needsUpdate = true;
  const cubeIsMoving = held?.target.kind === 'cube' || physics.slideSpeed > 0.01;
  if (++framesSinceReflection > (cubeIsMoving ? 10 : 180)) {
    framesSinceReflection = 0;
    lab.captureReflections(renderer, scene);
  }
  lab.renderMagnifier(renderer, scene, eye);
  renderer.render(scene, sceneCamera);
}

// Wait for the label font so that signs and labels are drawn in it; carry on regardless after a moment.
await Promise.race([
  Promise.all([document.fonts.load("600 16px 'IBM Plex Sans'"), document.fonts.load("500 16px 'IBM Plex Mono'")]).catch(() => {}),
  new Promise((resolve) => setTimeout(resolve, 1500)),
]);
await Physics.load();
layout();
addEventListener('resize', layout);
if (!window.isSecureContext) showStartProblem('The camera needs a secure address that starts with https://');

// ?debug exposes the internals to the browser console and to automated tests.
if (query.has('debug')) {
  window.app = {
    session, settings, hands, tracker, eye, lookAroundDrag, sound, onHands, onFace, frame, enterMode, resetEverything,
    get lab() { return lab; },
    get physics() { return physics; },
    get held() { return held; },
  };
}
// ?manual stops the automatic loop so that tests can step the clock themselves.
if (!query.has('manual')) renderer.setAnimationLoop(frame);
