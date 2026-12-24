// Builds the lab: room, optical table, laser, two steerable mirrors, reflective cube,
// orifice plate, target and magnifier. Also owns the beam and the two "views within the view"
// (mirror reflections and the magnifier).
//
// Units: 1 = the short edge of the screen. The glass is z = 0; the lab runs back into -z.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { LAB } from './config.js';
import { traceBeam, sidewaysAxis } from './optics.js';
import * as art from './textures.js';
import { BeamMonitor } from './monitor.js';

const QUARTER_TURN = Math.PI / 2;
const MACHINED_EDGE = 0.002;                 // chamfer on metal parts: just enough to catch the light
const HIGHLIGHT_GLOW = [0, 0.35, 0.95];      // none, hand is over it, being held
const CUBE_EDGE_COLOURS = ['#56606c', '#ffb347', '#ff5a1a'];   // the cube's edges, for the same three states
const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Shared surface finishes. Metals pick up the studio lighting set in main.js. */
function createMaterials() {
  const painted = (color, roughness = 0.85) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
  const metal = (color, roughness = 0.4, metalness = 1) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  return {
    painted,
    metal,
    wall: painted('#dfe2e1', 0.95),
    ceiling: painted('#e6e8e7', 0.95),
    floor: painted('#868e97', 0.55),
    pvc: painted('#eceeec', 0.5),
    pvcSeam: painted('#bfc5cb', 0.6),
    tableSkin: metal('#b3b8be', 0.45, 0.9),
    tableFrame: painted('#39414e', 0.55),
    blackAnodised: metal('#1b1e23', 0.5, 0.7),
    steel: metal('#c4c8cc', 0.3, 1),
    laserHousing: metal('#252d38', 0.5, 0.6),
    brass: metal('#b9974a', 0.35, 1),
    shelf: painted('#dde1e4', 0.7),
    printed: (map, extra) => new THREE.MeshStandardMaterial({ map, roughness: 0.8, metalness: 0, ...extra }),
  };
}

/**
 * @param {number} viewWidth   screen width in scene units (1 on a phone held upright)
 * @param {number} viewHeight  screen height in scene units
 * @param {object} options
 *   shortEdgePixels   physical pixels along the screen's short edge
 *   laserColourIndex  which entry of LAB.laserColours the laser starts on
 */
export function buildLab(viewWidth, viewHeight, { shortEdgePixels = 800, laserColourIndex = 0 } = {}) {
  const group = new THREE.Group();
  const materials = createMaterials();

  // ---------------------------------------------------------------- key dimensions
  const screenBottomY = -viewHeight / 2;
  const leftWallX = -viewWidth / 2;
  const backWallZ = -LAB.roomDepth;
  const farRightX = viewWidth / 2 + 2.4;      // there is no right-hand wall: the lab carries on out of sight
  const tableTopY = screenBottomY + LAB.tableTopHeightOnScreen * viewHeight;
  const trunkingY = screenBottomY + LAB.trunkingHeightOnScreen * viewHeight;
  const floorY = screenBottomY - LAB.floorBelowScreen * viewHeight;
  const ceilingY = viewHeight / 2 + LAB.ceilingAboveScreen * viewHeight;
  const tableLeftX = leftWallX + LAB.wallToTableGap;
  const tableRightX = tableLeftX + LAB.table.width;
  const tableFrontZ = LAB.table.frontZ;
  const tableBackZ = tableFrontZ - LAB.table.depth;
  const tableCentreX = (tableLeftX + tableRightX) / 2;
  const tableCentreZ = (tableFrontZ + tableBackZ) / 2;
  const beamY = tableTopY + LAB.beamHeight;
  const mmPerUnit = LAB.millimetresPerUnit;

  /** Converts an [across, back] table position from config.js into a point in the lab. */
  const onTable = ([across, back], heightAboveTable = 0) =>
    vec(tableLeftX + across, tableTopY + heightAboveTable, tableFrontZ - back);

  const room = {
    viewWidth, viewHeight, leftWallX, backZ: backWallZ, floorY, ceilingY, tableTopY,
    table: { leftX: tableLeftX, rightX: tableRightX, frontZ: tableFrontZ, backZ: tableBackZ },
  };

  // ---------------------------------------------------------------- small building helpers
  /** Adds a solid part that casts and receives shadows. */
  const place = (geometry, material, x, y, z, parent = group) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  /** Adds a flat shape (disc, ring) facing +z unless tilted or turned. It receives shadows but casts none. */
  const flat = (geometry, material, x, y, z, tiltX = 0, turnY = 0, parent = group) => {
    const mesh = place(geometry, material, x, y, z, parent);
    mesh.rotation.set(tiltX, turnY, 0);
    mesh.castShadow = false;
    return mesh;
  };
  /** Adds a rectangular panel: a wall, label or sign. */
  const panel = (width, height, material, ...where) => flat(new THREE.PlaneGeometry(width, height), material, ...where);
  const block = (width, height, depth, edge = MACHINED_EDGE) =>
    new RoundedBoxGeometry(width, height, depth, 2, Math.min(edge, width / 2, height / 2, depth / 2));
  const rod = (radius, length, sides = 24) => new THREE.CylinderGeometry(radius, radius, length, sides);

  // Things on the table the cube can bump into. physics.js turns these into colliders.
  const obstacles = [];

  // ================================================================ room shell
  const roomHeight = ceilingY - floorY;
  const roomMidY = (ceilingY + floorY) / 2;
  const roomWidth = farRightX - leftWallX;
  const roomMidX = (farRightX + leftWallX) / 2;
  panel(LAB.roomDepth, roomHeight, materials.wall, leftWallX, roomMidY, backWallZ / 2, 0, QUARTER_TURN);
  panel(roomWidth, roomHeight, materials.wall, roomMidX, roomMidY, backWallZ, 0, 0);
  panel(roomWidth, LAB.roomDepth, materials.floor, roomMidX, floorY, backWallZ / 2, -QUARTER_TURN, 0);
  panel(roomWidth, LAB.roomDepth, materials.ceiling, roomMidX, ceilingY, backWallZ / 2, QUARTER_TURN, 0);

  // Flooring curves up into each wall, continues as an upstand and finishes under a capping strip.
  {
    const radius = LAB.floorCoveRadius;
    const upstand = LAB.floorUpstandHeight;
    const coveProfile = new THREE.Shape();
    coveProfile.moveTo(0, 0);
    coveProfile.lineTo(radius, 0);
    coveProfile.absarc(radius, radius, radius, -QUARTER_TURN, -Math.PI, true);
    coveProfile.closePath();
    const cove = (length) => new THREE.ExtrudeGeometry(coveProfile, { depth: length, bevelEnabled: false, curveSegments: 8 });

    // Left wall: the profile already faces +x, extruded from the back wall towards the glass.
    place(cove(LAB.roomDepth), materials.floor, leftWallX, floorY, backWallZ);
    place(block(0.004, upstand - radius, LAB.roomDepth, 0.001), materials.floor, leftWallX + 0.002, floorY + (upstand + radius) / 2, backWallZ / 2);
    place(block(0.008, 0.012, LAB.roomDepth), materials.pvcSeam, leftWallX + 0.004, floorY + upstand, backWallZ / 2);
    // Back wall: the same profile turned to face the room.
    place(cove(roomWidth), materials.floor, farRightX, floorY, backWallZ).rotation.y = -QUARTER_TURN;
    place(block(roomWidth, upstand - radius, 0.004, 0.001), materials.floor, roomMidX, floorY + (upstand + radius) / 2, backWallZ + 0.002);
    place(block(roomWidth, 0.012, 0.008), materials.pvcSeam, roomMidX, floorY + upstand, backWallZ + 0.004);
  }

  // Ceiling light panel. It is rarely in view but shows up in the mirror reflections.
  place(block(0.6, 0.02, 1.0), new THREE.MeshBasicMaterial({ color: '#ffffff' }), leftWallX + 0.7, ceilingY - 0.012, backWallZ / 2).castShadow = false;

  // ================================================================ left wall: cable trunking and sockets
  {
    const trunkingDepth = 0.04;               // how far it stands off the wall
    const trunkingHeight = 0.18;
    const faceX = leftWallX + trunkingDepth;
    place(block(trunkingDepth, trunkingHeight, LAB.roomDepth, 0.004), materials.pvc, leftWallX + trunkingDepth / 2, trunkingY, backWallZ / 2);
    // Lid seams along the length.
    for (const seamY of [-0.058, 0.058]) {
      place(block(0.002, 0.004, LAB.roomDepth, 0.0005), materials.pvcSeam, faceX, trunkingY + seamY, backWallZ / 2);
    }
    // Vertical riser taking cables up to the ceiling.
    const riserBottom = trunkingY + trunkingHeight / 2;
    place(block(trunkingDepth, ceilingY - riserBottom, 0.08, 0.004), materials.pvc, leftWallX + trunkingDepth / 2, (ceilingY + riserBottom) / 2, backWallZ + 0.2);
    // Twin sockets.
    const socketFace = materials.printed(art.socketTexture(), { roughness: 0.5 });
    for (const socketZ of [-0.36, -0.8, -1.16]) {
      place(block(0.008, 0.11, 0.22, 0.003), materials.pvc, faceX + 0.004, trunkingY, socketZ);
      panel(0.21, 0.1, socketFace, faceX + 0.0085, trunkingY, socketZ, 0, QUARTER_TURN);
    }
  }

  // ================================================================ back wall: beam monitor, safety signs, shelf
  // The monitor's picture is drawn by monitor.js. It needs to know how large it will appear on the
  // phone so that its red centre lines come out the right number of screen pixels wide.
  const monitorOnScreen = LAB.monitor.width * (LAB.neutralEye[2] / (LAB.neutralEye[2] + LAB.roomDepth));
  const monitor = new BeamMonitor(monitorOnScreen * shortEdgePixels);
  {
    const wallFaceZ = backWallZ + 0.001;

    // ---- Beam monitor, on the left, with its lower edge just above the equipment on the table.
    const displayWidth = LAB.monitor.width;
    const displayHeight = displayWidth / LAB.monitor.aspect;
    const bezel = 0.012;
    const caseDepth = 0.024;
    const standOff = 0.02;                                  // gap between the wall and the back of the case
    const monitorX = leftWallX + 0.07 + bezel + displayWidth / 2;
    const monitorY = tableTopY + 0.3 + bezel + displayHeight / 2;
    const caseFrontZ = wallFaceZ + standOff + caseDepth;
    place(block(0.14, 0.14, standOff, 0.002), materials.blackAnodised, monitorX, monitorY, wallFaceZ + standOff / 2);   // wall bracket
    place(block(displayWidth + 2 * bezel, displayHeight + 2 * bezel, caseDepth, 0.003), materials.painted('#6b6f74', 0.6), monitorX, monitorY, caseFrontZ - caseDepth / 2);
    panel(displayWidth, displayHeight, new THREE.MeshBasicMaterial({ map: monitor.texture, toneMapped: false }), monitorX, monitorY, caseFrontZ + 0.0006);

    // Its cable drops down the wall behind the table, reaches the floor and trails off to the far right corner.
    const cableX = monitorX + displayWidth / 2 - 0.08;
    const cableZ = wallFaceZ + 0.01;
    const cableRoute = new THREE.CatmullRomCurve3([
      vec(cableX, monitorY - displayHeight / 2 - bezel + 0.01, cableZ + 0.01),
      vec(cableX + 0.006, tableTopY + 0.05, cableZ),
      vec(cableX - 0.004, tableTopY - 0.5, cableZ),
      vec(cableX + 0.01, floorY + LAB.floorUpstandHeight + 0.05, cableZ),
      vec(cableX + 0.03, floorY + 0.09, cableZ + 0.03),
      vec(cableX + 0.16, floorY + 0.007, cableZ + 0.12),
      vec(cableX + 0.7, floorY + 0.007, cableZ + 0.2),
      vec(cableX + 1.4, floorY + 0.007, cableZ + 0.1),
      vec(farRightX - 0.05, floorY + 0.007, cableZ + 0.09),
    ]);
    place(new THREE.TubeGeometry(cableRoute, 96, 0.006, 6), materials.painted('#17191c', 0.7), 0, 0, 0);

    // ---- Safety signs, one above the other, under an illuminated warning box.
    const signSize = 0.17;
    const signGap = 0.02;
    const signX = monitorX + displayWidth / 2 + bezel + 0.05 + signSize / 2;
    const lowerSignY = tableTopY + 0.3 + signSize / 2;
    const upperSignY = lowerSignY + signSize + signGap;
    const signBoard = (texture, y) => {
      place(block(signSize, signSize, 0.006, 0.002), materials.painted('#ffffff', 0.6), signX, y, wallFaceZ + 0.003);
      panel(signSize - 0.006, signSize - 0.006, materials.printed(texture, { roughness: 0.6 }), signX, y, wallFaceZ + 0.0065);
    };
    signBoard(art.safetySignTexture(art.drawLaserHazard), upperSignY);
    signBoard(art.safetySignTexture(art.drawEyeProtection), lowerSignY);
    const lampHeight = 0.06;
    const lampY = upperSignY + signSize / 2 + signGap + lampHeight / 2;
    place(block(0.2, lampHeight, 0.03, 0.003), materials.blackAnodised, signX, lampY, wallFaceZ + 0.015);
    panel(0.185, lampHeight - 0.014, new THREE.MeshBasicMaterial({ map: art.laserOnTexture() }), signX, lampY, wallFaceZ + 0.0305);

    // ---- Shelf with storage boxes, above the signs.
    const shelfWidth = 0.8;
    const shelfDepth = 0.16;
    const shelfX = leftWallX + 0.86;
    const shelfY = tableTopY + 0.95;
    const shelfZ = backWallZ + shelfDepth / 2;
    place(block(shelfWidth, 0.018, shelfDepth, 0.002), materials.shelf, shelfX, shelfY, shelfZ);
    for (const bracketSide of [-1, 1]) {
      place(block(0.012, 0.09, shelfDepth - 0.02, 0.001), materials.steel, shelfX + bracketSide * (shelfWidth / 2 - 0.06), shelfY - 0.054, shelfZ);
    }
    const boxes = [
      { colour: '#3f6fbf', width: 0.13, height: 0.13 },
      { colour: '#d9a441', width: 0.11, height: 0.17 },
      { colour: '#e7e9ea', width: 0.3, height: 0.11, smallPrint: 'BEngineer.Ben Labs' },
      { colour: '#3f9c86', width: 0.11, height: 0.15 },
    ];
    let boxLeft = shelfX - shelfWidth / 2 + 0.03;
    for (const box of boxes) {
      const boxX = boxLeft + box.width / 2;
      const boxY = shelfY + 0.009 + box.height / 2;
      const faceWidth = box.width - 0.008;
      const faceHeight = box.height - 0.008;
      place(block(box.width, box.height, 0.11, 0.004), materials.painted(box.colour, 0.7), boxX, boxY, shelfZ);
      panel(faceWidth, faceHeight, materials.printed(art.storageBoxTexture(box.colour, box.smallPrint, faceWidth / faceHeight)), boxX, boxY, shelfZ + 0.0555);
      boxLeft += box.width + 0.025;
    }
  }

  // ================================================================ optical table
  let controllerPanel;                         // front of the laser controller; relabelled when the laser colour changes
  {
    const { width, depth, thickness, holePitch } = LAB.table;
    place(block(width, thickness, depth, 0.004), materials.tableSkin, tableCentreX, tableTopY - thickness / 2, tableCentreZ);
    // Grid of threaded mounting holes, stopping short of the edges.
    const holes = art.tableHoleTexture();
    const border = 0.03;
    holes.repeat.set(Math.round((width - 2 * border) / holePitch), Math.round((depth - 2 * border) / holePitch));
    panel(width - 2 * border, depth - 2 * border, new THREE.MeshStandardMaterial({ map: holes, roughness: 0.42, metalness: 0.85 }),
      tableCentreX, tableTopY + 0.0006, tableCentreZ, -QUARTER_TURN, 0);
    // A see-through sheet that only darkens where a shadow falls. It deepens the shadows on the table
    // top so that the shadow under your hand shows clearly how far back the hand is.
    panel(width, depth, new THREE.ShadowMaterial({ opacity: LAB.tableShadowStrength }), tableCentreX, tableTopY + 0.0012, tableCentreZ, -QUARTER_TURN, 0);

    // Welded steel frame: four legs on levelling feet, rails under the top and near the floor.
    const legSize = 0.07;
    const legTop = tableTopY - thickness;
    const legHeight = legTop - floorY - 0.03;
    const legInsetX = 0.1;
    const legInsetZ = 0.1;
    const legXs = [tableLeftX + legInsetX, tableRightX - legInsetX];
    const legZs = [tableFrontZ - legInsetZ, tableBackZ + legInsetZ];
    for (const legX of legXs) {
      for (const legZ of legZs) {
        place(block(legSize, legHeight, legSize, 0.004), materials.tableFrame, legX, legTop - legHeight / 2, legZ);
        place(rod(0.045, 0.03, 20), materials.blackAnodised, legX, floorY + 0.015, legZ);
      }
    }
    const railLengthX = legXs[1] - legXs[0] - legSize;
    const railLengthZ = legZs[0] - legZs[1] - legSize;
    const shelfY = Math.max(floorY + 0.25, tableTopY - 0.7);
    for (const railY of [legTop - 0.04, shelfY - 0.04]) {
      for (const legZ of legZs) place(block(railLengthX, 0.06, 0.04, 0.003), materials.tableFrame, tableCentreX, railY, legZ);
      for (const legX of legXs) place(block(0.04, 0.06, railLengthZ, 0.003), materials.tableFrame, legX, railY, tableCentreZ);
    }

    // Lower shelf carrying the laser controller.
    place(block(railLengthX + legSize, 0.016, railLengthZ + legSize, 0.002), materials.shelf, tableCentreX, shelfY - 0.002, tableCentreZ);
    const controllerX = tableLeftX + 0.5;
    const controllerZ = tableFrontZ - 0.32;
    place(block(0.44, 0.16, 0.3, 0.004), materials.laserHousing, controllerX, shelfY + 0.086, controllerZ);
    controllerPanel = new THREE.MeshBasicMaterial();
    panel(0.42, 0.14, controllerPanel, controllerX, shelfY + 0.086, controllerZ + 0.1505);
  }

  // ================================================================ mirror reflections
  // A cube-shaped photograph of the lab is taken from where the cube sits. For every pixel of a mirror
  // the shader works out where its reflected ray meets the walls of the room and looks that spot up in
  // the photograph, so reflections shift correctly as you move your head or the mirror.
  // Two photographs are kept because one cannot be drawn into while it is also being looked at.
  const reflectionPhotos = [0, 1].map(() =>
    new THREE.WebGLCubeRenderTarget(256, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, type: THREE.HalfFloatType }));
  const reflectionCameras = reflectionPhotos.map((photo) => new THREE.CubeCamera(0.02, 8, photo));
  const mirrorSurface = new THREE.ShaderMaterial({
    uniforms: {
      photo: { value: reflectionPhotos[0].texture },
      photoTakenFrom: { value: vec() },
      roomMin: { value: vec(leftWallX, tableTopY, backWallZ) },
      roomMax: { value: vec(farRightX, ceilingY, 2.5) },
    },
    vertexShader: /* glsl */ `
      varying vec3 worldPosition;
      varying vec3 worldNormal;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        worldPosition = world.xyz;
        worldNormal = mat3(modelMatrix) * normal;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform samplerCube photo;
      uniform vec3 photoTakenFrom, roomMin, roomMax;
      varying vec3 worldPosition;
      varying vec3 worldNormal;
      void main() {
        vec3 normal = normalize(worldNormal);
        vec3 viewRay = normalize(worldPosition - cameraPosition);
        vec3 reflected = reflect(viewRay, normal) + 1e-5;
        // Distance along the reflected ray to the nearest wall of the room.
        vec3 toWalls = max((roomMin - worldPosition) / reflected, (roomMax - worldPosition) / reflected);
        vec3 wallPoint = worldPosition + reflected * min(toWalls.x, min(toWalls.y, toWalls.z));
        vec3 colour = textureCube(photo, wallPoint - photoTakenFrom).rgb;
        // Slight cool tint, plus a brighter rim at glancing angles.
        float glancing = pow(1.0 - abs(dot(viewRay, normal)), 3.0);
        gl_FragColor = vec4(colour * vec3(0.78, 0.84, 0.9) + glancing * 0.1, 1.0);
        #include <colorspace_fragment>
      }`,
  });

  // ================================================================ where the optics stand
  const laserOrigin = onTable(LAB.laserAperture, LAB.beamHeight);
  const laserDirection = vec(-1, 0, 0);
  const mirror1Position = onTable(LAB.mirror1, LAB.beamHeight);
  const mirror2Position = onTable(LAB.mirror2, LAB.beamHeight);
  const cubeBeamSpot = onTable(LAB.cubeBeamSpot, LAB.beamHeight);
  const targetPosition = onTable(LAB.target, LAB.beamHeight);

  /** The direction a mirror at `at` must face to send a beam arriving from `from` on towards `to`. */
  const facingToRedirect = (from, at, to) => {
    const arriving = vec().subVectors(at, from).normalize();
    const leaving = vec().subVectors(to, at).normalize();
    return leaving.sub(arriving).normalize();
  };

  // ================================================================ laser
  let laserLabel;                              // classification label; relabelled when the laser colour changes
  const laserBox = new THREE.Box3();           // the housing, for telling whether a tap landed on it
  {
    const housingLength = 0.5;
    const housingHeight = 0.09;
    const housingDepth = 0.1;
    const nozzleLength = 0.03;
    const housingStartX = laserOrigin.x + nozzleLength;
    const housingCentreX = housingStartX + housingLength / 2;
    const housingFrontZ = laserOrigin.z + housingDepth / 2;
    place(block(housingLength, housingHeight, housingDepth, 0.003), materials.laserHousing, housingCentreX, beamY, laserOrigin.z);
    place(rod(0.02, nozzleLength, 24).rotateZ(QUARTER_TURN), materials.blackAnodised, laserOrigin.x + nozzleLength / 2, beamY, laserOrigin.z);
    place(rod(0.024, 0.008, 24).rotateZ(QUARTER_TURN), materials.steel, housingStartX - 0.004, beamY, laserOrigin.z);
    // Two riser blocks on a base plate.
    const riserHeight = LAB.beamHeight - housingHeight / 2 - 0.008;
    for (const along of [0.08, housingLength - 0.08]) {
      place(block(0.05, riserHeight, housingDepth, 0.002), materials.blackAnodised, housingStartX + along, tableTopY + 0.008 + riserHeight / 2, laserOrigin.z);
    }
    place(block(housingLength, 0.008, housingDepth + 0.04, 0.002), materials.steel, housingCentreX, tableTopY + 0.004, laserOrigin.z);

    // Labels: hazard symbol beside the aperture, then the classification label, and an aperture arrow on top.
    const sticker = (texture, extra) => materials.printed(texture, { roughness: 0.55, ...extra });
    panel(0.06, 0.06, sticker(art.hazardStickerTexture(), { transparent: true }), housingStartX + 0.036, beamY, housingFrontZ + 0.0006);
    laserLabel = sticker(null);
    panel(0.3, 0.08, laserLabel, housingStartX + 0.075 + 0.15, beamY, housingFrontZ + 0.0006);
    panel(0.13, 0.0325, sticker(art.apertureLabelTexture()), housingStartX + 0.075, beamY + housingHeight / 2 + 0.0006, laserOrigin.z, -QUARTER_TURN, 0);

    laserBox.set(
      vec(laserOrigin.x, tableTopY, laserOrigin.z - housingDepth / 2),
      vec(housingStartX + housingLength, beamY + housingHeight / 2, housingFrontZ));
    obstacles.push({ shape: 'box', position: vec(housingCentreX, tableTopY + 0.08, laserOrigin.z), halfSize: [housingLength / 2 + nozzleLength, 0.08, housingDepth / 2 + 0.02], heading: 0 });
  }

  // ================================================================ steerable mirrors
  /**
   * A round mirror on a pedestal, turned about its vertical axis by a large handwheel above it.
   * The wheel drives the mirror through a reduction, so big hand movements make small corrections.
   *
   * @param {string} name                 engraved on the base, e.g. "M1"
   * @param {THREE.Vector3} pivot         centre of the mirror face
   * @param {THREE.Vector3} alignedFacing the direction the mirror faces when the beam is perfectly aligned
   */
  function buildSteeringMirror(name, pivot, alignedFacing) {
    const wheel = LAB.handwheel;
    const alignedHeading = Math.atan2(alignedFacing.x, alignedFacing.z);
    const wheelLift = wheel.heightAboveTable - LAB.beamHeight;       // wheel height above the pivot
    const tableBelow = -LAB.beamHeight;                              // table surface, measured from the pivot
    const maxHandleAngle = THREE.MathUtils.degToRad(LAB.mirrorTravelDegrees) * wheel.turnsPerMirrorTurn;
    const cellRadius = LAB.mirrorRadius + 0.01;

    const assembly = new THREE.Group();
    assembly.position.copy(pivot);
    group.add(assembly);

    // Fixed parts: base, short pedestal, name plate.
    const carrierBottom = -cellRadius - 0.012;
    const pedestalLength = carrierBottom - (tableBelow + 0.012);
    place(rod(0.055, 0.012, 40), materials.blackAnodised, 0, tableBelow + 0.006, 0, assembly);
    place(rod(0.013, pedestalLength), materials.steel, 0, tableBelow + 0.012 + pedestalLength / 2, 0, assembly);
    panel(0.05, 0.019, materials.printed(art.partLabelTexture(name)), 0, tableBelow + 0.0126, 0.036, -QUARTER_TURN, 0, assembly);

    // Rotating head: mirror in its cell, and a carrier that reaches round the back up to the wheel.
    const head = new THREE.Group();
    assembly.add(head);
    place(rod(cellRadius, 0.022, 48).rotateX(QUARTER_TURN), materials.blackAnodised, 0, 0, -0.0115, head);
    place(new THREE.CircleGeometry(LAB.mirrorRadius, 48), mirrorSurface, 0, 0, 0.0002, head).castShadow = false;
    place(new THREE.TorusGeometry(LAB.mirrorRadius + 0.003, 0.003, 8, 48), materials.blackAnodised, 0, 0, 0.001, head);
    const carrierTop = wheelLift - 0.02;
    place(block(0.028, carrierTop - carrierBottom, 0.012), materials.blackAnodised, 0, (carrierTop + carrierBottom) / 2, -0.03, head);
    place(block(0.028, 0.012, 0.042), materials.blackAnodised, 0, carrierBottom + 0.006, -0.015, head);
    place(block(0.028, 0.012, 0.042), materials.blackAnodised, 0, carrierTop - 0.006, -0.015, head);

    // Handwheel: hub, spokes, rim and grips. Its own materials so it can light up when touched.
    const rimMaterial = materials.metal('#23272d', 0.45, 0.8);
    const gripMaterial = materials.metal('#d8731f', 0.42, 0.8);
    rimMaterial.emissive.set('#ff8a1f');
    gripMaterial.emissive.set('#ff8a1f');
    const wheelGroup = new THREE.Group();
    wheelGroup.position.y = wheelLift;
    assembly.add(wheelGroup);
    place(rod(0.022, 0.034, 32), materials.blackAnodised, 0, -0.003, 0, wheelGroup);
    place(block(0.005, 0.002, 0.02, 0.0005), materials.painted('#f2f4f5', 0.5), 0, 0.0145, 0.011, wheelGroup); // index mark
    place(new THREE.TorusGeometry(wheel.radius, 0.0065, 10, 96).rotateX(QUARTER_TURN), rimMaterial, 0, 0, 0, wheelGroup);
    const gripSpacing = (Math.PI * 2) / wheel.gripCount;
    for (let grip = 0; grip < wheel.gripCount; grip++) {
      const around = grip * gripSpacing;
      // A spoke from the hub out to each grip.
      place(rod(0.0045, wheel.radius, 10).rotateX(QUARTER_TURN).translate(0, 0, wheel.radius / 2).rotateY(around), materials.steel, 0, 0, 0, wheelGroup);
      // Twelve flat sides give the grips a knurled look.
      place(rod(wheel.gripRadius, wheel.gripHeight, 12), gripMaterial,
        Math.sin(around) * wheel.radius, wheel.gripHeight * 0.25, Math.cos(around) * wheel.radius, wheelGroup);
    }

    const mirror = {
      name,
      position: pivot,
      radius: LAB.mirrorRadius,
      normal: alignedFacing.clone(),         // kept up to date for the beam tracer
      handleAngle: 0,                        // wheel rotation in radians; 0 = perfectly aligned

      /** Turns the wheel to an angle (limited to its travel) and the mirror by the geared-down amount. */
      setHandleAngle(angle) {
        mirror.handleAngle = THREE.MathUtils.clamp(angle, -maxHandleAngle, maxHandleAngle);
        wheelGroup.rotation.y = mirror.handleAngle;
        const heading = alignedHeading + mirror.handleAngle / wheel.turnsPerMirrorTurn;
        head.rotation.y = heading;
        mirror.normal.set(Math.sin(heading), 0, Math.cos(heading));
      },

      /** Where one of the grips is, either now or if the wheel were at another angle. */
      gripPosition(gripIndex, atHandleAngle = mirror.handleAngle) {
        const around = atHandleAngle + gripIndex * gripSpacing;
        return vec(pivot.x + Math.sin(around) * wheel.radius, pivot.y + wheelLift + wheel.gripHeight * 0.4, pivot.z + Math.cos(around) * wheel.radius);
      },

      /** 0 = normal, 1 = a hand is over it, 2 = being held. */
      setHighlight(level) {
        gripMaterial.emissiveIntensity = HIGHLIGHT_GLOW[level];
        rimMaterial.emissiveIntensity = HIGHLIGHT_GLOW[level] * 0.5;
      },
    };
    mirror.setHandleAngle(0);
    mirror.setHighlight(0);
    obstacles.push({ shape: 'cylinder', position: vec(pivot.x, tableTopY + wheel.heightAboveTable / 2, pivot.z), radius: cellRadius, height: wheel.heightAboveTable });
    return mirror;
  }

  const mirror1 = buildSteeringMirror('M1', mirror1Position, facingToRedirect(laserOrigin, mirror1Position, mirror2Position));
  const mirror2 = buildSteeringMirror('M2', mirror2Position, facingToRedirect(mirror1Position, mirror2Position, cubeBeamSpot));
  const mirrors = [mirror1, mirror2];

  // ================================================================ reflective cube
  // physics.js moves it; this is only its appearance and its aligned starting pose.
  const cubeHalfSize = LAB.cubeSize / 2;
  const cubeFacing = facingToRedirect(mirror2Position, cubeBeamSpot, targetPosition);
  const cubeStartRotation = new THREE.Quaternion().setFromAxisAngle(vec(0, 1, 0), Math.atan2(cubeFacing.x, cubeFacing.z));
  const cubeStartPosition = vec(cubeBeamSpot.x, tableTopY + cubeHalfSize, cubeBeamSpot.z).addScaledVector(cubeFacing, -cubeHalfSize);
  const cube = new THREE.Group();
  group.add(cube);
  place(block(LAB.cubeSize, LAB.cubeSize, LAB.cubeSize, 0.0015), mirrorSurface, 0, 0, 0, cube);
  const cubeOutline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(LAB.cubeSize * 1.015, LAB.cubeSize * 1.015, LAB.cubeSize * 1.015)),
    new THREE.LineBasicMaterial({ color: CUBE_EDGE_COLOURS[0] }));
  cube.add(cubeOutline);
  cube.position.copy(cubeStartPosition);
  cube.quaternion.copy(cubeStartRotation);

  // ================================================================ orifice plate
  // A thin plate square to the beam, between cube and target, with a hole not much wider than the beam.
  const beamTowardsCube = vec().subVectors(cubeBeamSpot, targetPosition).normalize();
  const plateHeading = Math.atan2(beamTowardsCube.x, beamTowardsCube.z);
  const plate = {
    position: cubeBeamSpot.clone().lerp(targetPosition, LAB.orifice.distanceAlongBeam),   // centre of the hole
    normal: beamTowardsCube.clone(),
    halfWidth: LAB.orifice.plateWidth / 2,
    below: LAB.beamHeight - 0.035,                                                        // plate extends this far below the hole
    above: LAB.orifice.plateHeight - (LAB.beamHeight - 0.035),
    holeRadius: LAB.beamRadius * LAB.orifice.holeDiameterInBeams,
  };
  {
    const plateGroup = new THREE.Group();
    plateGroup.position.copy(plate.position);
    plateGroup.rotation.y = plateHeading;
    group.add(plateGroup);
    const thickness = 0.004;
    const outline = new THREE.Shape();
    outline.moveTo(-plate.halfWidth, -plate.below);
    outline.lineTo(plate.halfWidth, -plate.below);
    outline.lineTo(plate.halfWidth, plate.above);
    outline.lineTo(-plate.halfWidth, plate.above);
    outline.closePath();
    outline.holes.push(new THREE.Path().absarc(0, 0, plate.holeRadius, 0, Math.PI * 2, true));
    const plateGeometry = new THREE.ExtrudeGeometry(outline, { depth: thickness, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, -thickness / 2);
    place(plateGeometry, materials.metal('#c5c9ce', 0.5, 0.6), 0, 0, 0, plateGroup);
    // Brass insert around the hole, on both faces, so the hole is easy to find.
    const insert = new THREE.RingGeometry(plate.holeRadius, plate.holeRadius + 0.011, 32);
    flat(insert, materials.brass, 0, 0, thickness / 2 + 0.0004, 0, 0, plateGroup);
    flat(insert, materials.brass, 0, 0, -thickness / 2 - 0.0004, 0, Math.PI, plateGroup);
    // Post and base.
    place(rod(0.011, 0.035), materials.steel, 0, -plate.below - 0.0175, 0, plateGroup);
    place(block(0.1, 0.012, 0.05), materials.blackAnodised, 0, -LAB.beamHeight + 0.006, 0, plateGroup);
    obstacles.push({ shape: 'box', position: vec(plate.position.x, tableTopY + LAB.orifice.plateHeight / 2, plate.position.z), halfSize: [plate.halfWidth, LAB.orifice.plateHeight / 2, 0.02], heading: plateHeading });
  }

  // ================================================================ alignment target (the detector)
  const target = { position: targetPosition, normal: beamTowardsCube.clone(), radius: LAB.targetRadius };
  const targetRim = new THREE.MeshBasicMaterial({ color: '#7d8894' });
  let targetHalo;
  {
    const targetGroup = new THREE.Group();
    targetGroup.position.copy(targetPosition);
    targetGroup.rotation.y = plateHeading;
    group.add(targetGroup);
    const radius = LAB.targetRadius;
    place(rod(radius + 0.006, 0.012, 64).rotateX(QUARTER_TURN), materials.blackAnodised, 0, 0, -0.0065, targetGroup);
    const diameterMm = radius * 2 * mmPerUnit;
    const sensorMm = LAB.detector.pixelsAcross * LAB.detector.pixelMm;
    flat(new THREE.CircleGeometry(radius, 64),
      materials.printed(art.targetFaceTexture(sensorMm / diameterMm, LAB.positionToleranceMm / diameterMm), { roughness: 0.9 }), 0, 0, 0, 0, 0, targetGroup);
    place(new THREE.TorusGeometry(radius + 0.003, 0.005, 10, 72), targetRim, 0, 0, 0.001, targetGroup).castShadow = false;
    targetHalo = place(new THREE.TorusGeometry(radius + 0.006, 0.016, 10, 72),
      new THREE.MeshBasicMaterial({ color: '#19e06e', transparent: true, opacity: 0.35, depthWrite: false }), 0, 0, 0.001, targetGroup);
    targetHalo.castShadow = targetHalo.receiveShadow = false;
    const postLength = LAB.beamHeight - radius;
    place(rod(0.011, postLength + 0.02), materials.steel, 0, -radius - postLength / 2 + 0.01, -0.012, targetGroup);
    place(block(0.12, 0.012, 0.06), materials.blackAnodised, 0, -LAB.beamHeight + 0.006, -0.012, targetGroup);
    obstacles.push({ shape: 'box', position: vec(targetPosition.x, tableTopY + 0.11, targetPosition.z), halfSize: [radius, 0.11, 0.03], heading: plateHeading });
  }

  // ================================================================ magnifier
  // The lens stands on the line from a leaned-over eye to the target, so that leaning brings them into line.
  const magnifierSpec = LAB.magnifier;
  const leanedEye = vec(LAB.neutralEye[0] + magnifierSpec.leanRight, LAB.neutralEye[1] + magnifierSpec.leanUp, LAB.neutralEye[2]);
  const shareOfWayToTarget = (leanedEye.z - magnifierSpec.z) / (leanedEye.z - targetPosition.z);
  const lensCentre = leanedEye.clone().lerp(targetPosition, shareOfWayToTarget);
  const lensView = new THREE.WebGLRenderTarget(384, 384, { samples: 4, type: THREE.HalfFloatType });
  const magnifierGroup = new THREE.Group();
  group.add(magnifierGroup);
  {
    const radius = magnifierSpec.radius;
    const postX = lensCentre.x + radius + 0.045;
    const postTop = lensCentre.y + 0.03;
    place(new THREE.TorusGeometry(radius + magnifierSpec.ringThickness, magnifierSpec.ringThickness, 10, 64), materials.blackAnodised, lensCentre.x, lensCentre.y, lensCentre.z, magnifierGroup);
    flat(new THREE.CircleGeometry(radius, 56), new THREE.MeshBasicMaterial({ map: lensView.texture }), lensCentre.x, lensCentre.y, lensCentre.z, 0, 0, magnifierGroup);
    flat(new THREE.CircleGeometry(radius, 56), new THREE.MeshBasicMaterial({ map: art.lensGlintTexture(), transparent: true, depthWrite: false }),
      lensCentre.x, lensCentre.y, lensCentre.z + 0.002, 0, 0, magnifierGroup).receiveShadow = false;
    place(rod(0.009, postTop - tableTopY), materials.steel, postX, (postTop + tableTopY) / 2, lensCentre.z, magnifierGroup);
    place(rod(0.036, 0.014, 32), materials.blackAnodised, postX, tableTopY + 0.007, lensCentre.z, magnifierGroup);
    place(rod(0.004, 0.05).rotateZ(QUARTER_TURN), materials.steel, lensCentre.x + radius + 0.025, lensCentre.y, lensCentre.z, magnifierGroup);
    place(block(0.03, 0.03, 0.03), materials.blackAnodised, postX, lensCentre.y, lensCentre.z, magnifierGroup);
    obstacles.push({ shape: 'cylinder', position: vec(postX, tableTopY + 0.1, lensCentre.z), radius: 0.036, height: 0.2 });
  }

  // ================================================================ the beam
  // Faint along its path, brighter where it meets a mirror, brightest where it lands.
  const PATH_OPACITY = 0.1;
  const MIRROR_SPOT_OPACITY = 0.8;
  const LANDING_SPOT_OPACITY = 1.0;
  const beamSegments = [];
  const beamSpots = [];
  for (let index = 0; index < 9; index++) {
    const segment = place(rod(LAB.beamRadius, 1, 10), new THREE.MeshBasicMaterial({ transparent: true, opacity: PATH_OPACITY, depthWrite: false }), 0, 0, 0);
    const spot = place(new THREE.SphereGeometry(1, 16, 10), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), 0, 0, 0);
    segment.castShadow = segment.receiveShadow = spot.castShadow = spot.receiveShadow = false;
    beamSegments.push(segment);
    beamSpots.push(spot);
  }

  const opticalSetup = {
    mirrors,
    cube: { position: cube.position, quaternion: cube.quaternion, halfSize: cubeHalfSize },
    plate,
    target,
    room,
    beamRadius: LAB.beamRadius,
  };
  const ALONG_CYLINDER = vec(0, 1, 0);
  const FACING_CAMERA = vec(0, 0, 1);
  const targetSideways = sidewaysAxis(target.normal);

  const lab = {
    group, room, mirrors, cube, cubeHalfSize, cubeStartPosition, cubeStartRotation, obstacles, monitor, laserBox,
    /** What the detector measures. Refreshed by update(). */
    alignment: {
      beamOnTarget: false,
      offsetMm: 0,           // sideways distance from the centre; positive = to the right, seen from the front
      offsetUpMm: 0,         // vertical distance from the centre
      angleMrad: 0,          // how far from square-on the beam arrives
      positionOk: false,
      angleOk: false,
      onDetector: false,     // close enough to the centre for the monitor to show it
    },
    aligned: false,          // both tolerances met
    beamStoppedBy: 'nothing',
    beamPassedHole: false,
    startHandleAngles: [0, 0],
    laserColourIndex,

    /**
     * Re-traces the beam for the current mirror and cube positions, redraws it and refreshes the monitor.
     * Call once per frame.
     * @param {number} time  seconds, used only to limit how often the monitor repaints
     */
    update(time = 0) {
      const path = traceBeam(laserOrigin, laserDirection, opticalSetup);
      beamSegments.forEach((segment, index) => {
        const from = path.points[index];
        const to = path.points[index + 1];
        segment.visible = Boolean(to);
        if (!to) return;
        const along = vec().subVectors(to, from);
        const length = along.length();
        segment.position.copy(from).addScaledVector(along, 0.5);
        segment.scale.set(1, length, 1);
        segment.quaternion.setFromUnitVectors(ALONG_CYLINDER, along.divideScalar(length));
      });
      beamSpots.forEach((spot, index) => {
        const hit = path.hits[index];
        spot.visible = Boolean(hit);
        if (!hit) return;
        const isReflection = hit.surface === 'mirror' || hit.surface === 'cube';
        spot.material.opacity = isReflection ? MIRROR_SPOT_OPACITY : LANDING_SPOT_OPACITY;
        // A flattened disc lying on the surface, a little wider than the beam.
        const spotRadius = LAB.beamRadius * (isReflection ? 1.8 : 1.3);
        spot.position.copy(hit.point);
        spot.scale.set(spotRadius, spotRadius, spotRadius * 0.3);
        spot.quaternion.setFromUnitVectors(FACING_CAMERA, hit.normal);
      });

      // What the detector reads: where the beam lands relative to its centre, and how squarely it arrives.
      const reading = lab.alignment;
      reading.beamOnTarget = Boolean(path.targetHit);
      if (path.targetHit) {
        const fromCentre = vec().subVectors(path.targetHit, target.position);
        const lastLeg = vec().subVectors(path.targetHit, path.points[path.points.length - 2]).normalize();
        reading.offsetMm = fromCentre.dot(targetSideways) * mmPerUnit;
        reading.offsetUpMm = fromCentre.y * mmPerUnit;
        reading.angleMrad = Math.atan2(lastLeg.dot(targetSideways), -lastLeg.dot(target.normal)) * 1000;
        const missMm = Math.hypot(reading.offsetMm, reading.offsetUpMm);
        reading.positionOk = missMm <= LAB.positionToleranceMm;
        reading.angleOk = Math.abs(reading.angleMrad) <= LAB.angleToleranceMrad;
        reading.onDetector = missMm <= LAB.positionToleranceMm * LAB.detector.visibleWithinTolerances;
      } else {
        reading.positionOk = reading.angleOk = reading.onDetector = false;
      }
      monitor.show({ inRange: reading.onDetector, offsetMm: reading.offsetMm, offsetUpMm: reading.offsetUpMm, angleMrad: reading.angleMrad }, time);

      lab.beamStoppedBy = path.stoppedBy;
      lab.beamPassedHole = path.passedHole;
      lab.aligned = reading.positionOk && reading.angleOk;
      targetRim.color.set(lab.aligned ? '#12d466' : '#7d8894');
      targetHalo.visible = lab.aligned;
      return path;
    },

    /** Switches the laser to one of LAB.laserColours: the beam changes colour and the labels show its wavelength. */
    setLaserColour(index) {
      lab.laserColourIndex = index % LAB.laserColours.length;
      const { colour, wavelengthNm } = LAB.laserColours[lab.laserColourIndex];
      for (const part of [...beamSegments, ...beamSpots]) part.material.color.set(colour);
      laserLabel.map?.dispose();
      laserLabel.map = art.laserClassLabelTexture(wavelengthNm);
      laserLabel.needsUpdate = true;
      controllerPanel.map?.dispose();
      controllerPanel.map = art.controllerPanelTexture(wavelengthNm);
      controllerPanel.needsUpdate = true;
    },

    /** Puts both mirrors back to their misaligned starting angles. */
    resetMirrors() {
      mirrors.forEach((mirror, index) => mirror.setHandleAngle(lab.startHandleAngles[index]));
    },

    /** 0 = normal, 1 = a hand is over it, 2 = being held. */
    setCubeHighlight(level) {
      cubeOutline.material.color.set(CUBE_EDGE_COLOURS[level]);
    },

    /**
     * Retakes the photograph used for mirror reflections. This draws the lab six more times,
     * so main.js only asks for it occasionally.
     */
    captureReflections(renderer, scene) {
      // The beam passes too close to the camera to photograph well, so it is left out.
      const beamParts = [...beamSegments, ...beamSpots];
      const wasVisible = beamParts.map((part) => part.visible);
      beamParts.forEach((part) => { part.visible = false; });
      cube.visible = false;
      activePhoto = 1 - activePhoto;
      reflectionCameras[activePhoto].position.copy(cube.position);
      reflectionCameras[activePhoto].update(renderer, scene);
      cube.visible = true;
      beamParts.forEach((part, index) => { part.visible = wasVisible[index]; });
      mirrorSurface.uniforms.photo.value = reflectionPhotos[activePhoto].texture;
      mirrorSurface.uniforms.photoTakenFrom.value.copy(cube.position);
    },

    /**
     * Draws what is seen through the magnifier into its glass.
     * It is the same eye looking through a smaller window (the lens divided by the zoom),
     * which is exactly what makes things behind it look bigger.
     */
    renderMagnifier(renderer, scene, eye) {
      const distanceToLens = eye.z - lensCentre.z;
      const near = distanceToLens * 1.01;
      const scaleAtNear = near / distanceToLens;
      const windowHalfSize = magnifierSpec.radius / magnifierSpec.zoom;
      lensCamera.position.copy(eye);
      lensCamera.projectionMatrix.makePerspective(
        (lensCentre.x - windowHalfSize - eye.x) * scaleAtNear, (lensCentre.x + windowHalfSize - eye.x) * scaleAtNear,
        (lensCentre.y + windowHalfSize - eye.y) * scaleAtNear, (lensCentre.y - windowHalfSize - eye.y) * scaleAtNear,
        near, eye.z + LAB.roomDepth + 1);
      lensCamera.projectionMatrixInverse.copy(lensCamera.projectionMatrix).invert();
      lensCamera.updateMatrixWorld();
      magnifierGroup.visible = false;          // the lens must not appear in its own view
      renderer.setRenderTarget(lensView);
      renderer.render(scene, lensCamera);
      renderer.setRenderTarget(null);
      magnifierGroup.visible = true;
    },

    /** Frees GPU memory when the lab is rebuilt for a new screen shape. */
    dispose() {
      reflectionPhotos.forEach((photo) => photo.dispose());
      lensView.dispose();
      monitor.dispose();
      group.traverse((object) => {
        object.geometry?.dispose();
        for (const material of [object.material].flat()) {
          material?.map?.dispose();
          material?.dispose();
        }
      });
    },
  };
  let activePhoto = 0;
  const lensCamera = new THREE.PerspectiveCamera();

  // ================================================================ starting misalignment
  // The near wheel starts a set fraction of a turn anticlockwise of aligned. The far wheel is then set
  // so that the beam still passes through the middle of the orifice. That takes it out of line the
  // other way, which is why neither wheel can finish the job alone.
  {
    const plateSideways = sidewaysAxis(plate.normal);
    const nearWheelStart = LAB.startNearWheelTurns * Math.PI * 2;
    const farWheelLimit = Math.PI / 2;                       // no more than a quarter turn

    /** How far to the side of the hole the beam crosses the plate, for a far-wheel angle. Null if it never gets there. */
    const missAtPlate = (farWheelAngle) => {
      mirror1.setHandleAngle(nearWheelStart);
      mirror2.setHandleAngle(farWheelAngle);
      const path = traceBeam(laserOrigin, laserDirection, opticalSetup, { ignorePlate: true });
      const reachedCube = path.hits.length >= 3 && path.hits[2].surface === 'cube';
      if (!reachedCube) return null;
      const legStart = path.points[3];
      const leg = vec().subVectors(path.points[4], legStart);
      const shareToPlate = vec().subVectors(plate.position, legStart).dot(plate.normal) / leg.dot(plate.normal);
      if (!(shareToPlate > 0)) return null;
      return legStart.clone().addScaledVector(leg, shareToPlate).sub(plate.position).dot(plateSideways);
    };

    // Step across the far wheel's allowed range to find where the miss changes sign, then close in on it.
    const stepSize = farWheelLimit / 90;
    let farWheelStart = 0;
    let previousAngle = -farWheelLimit;
    let previousMiss = missAtPlate(previousAngle);
    for (let angle = -farWheelLimit + stepSize; angle <= farWheelLimit + 1e-9; angle += stepSize) {
      const miss = missAtPlate(angle);
      if (miss !== null && previousMiss !== null && Math.sign(miss) !== Math.sign(previousMiss)) {
        let low = previousAngle, high = angle, lowMiss = previousMiss;
        for (let halving = 0; halving < 40; halving++) {
          const middle = (low + high) / 2;
          const middleMiss = missAtPlate(middle);
          if (Math.sign(middleMiss) === Math.sign(lowMiss)) { low = middle; lowMiss = middleMiss; } else { high = middle; }
        }
        farWheelStart = (low + high) / 2;
        break;
      }
      previousAngle = angle;
      previousMiss = miss;
    }
    lab.startHandleAngles = [nearWheelStart, farWheelStart];
    lab.resetMirrors();
  }

  lab.setLaserColour(laserColourIndex);
  lab.update();
  return lab;
}
