// Follows the laser beam through the lab.
// Mirrors and the cube reflect it, the orifice plate lets it through only at the hole,
// and everything else stops it.
import * as THREE from 'three';

const MAX_BOUNCES = 9;
const MAX_BEAM_LENGTH = 6;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/** The horizontal direction lying in an upright surface. Sideways errors are measured along it. */
export function sidewaysAxis(surfaceNormal) {
  return new THREE.Vector3().crossVectors(WORLD_UP, surfaceNormal).normalize();
}

/** Where a ray meets a plane, or null if it runs parallel or the plane is behind it. */
function meetPlane(rayStart, rayDirection, planePoint, planeNormal) {
  const closingSpeed = rayDirection.dot(planeNormal);
  if (Math.abs(closingSpeed) < 1e-7) return null;
  const distance = new THREE.Vector3().subVectors(planePoint, rayStart).dot(planeNormal) / closingSpeed;
  if (distance < 1e-4) return null;
  return {
    distance,
    point: rayStart.clone().addScaledVector(rayDirection, distance),
    fromFront: closingSpeed < 0,
  };
}

/**
 * Traces the beam from the laser.
 *
 * @param {THREE.Vector3} origin     where the beam leaves the laser
 * @param {THREE.Vector3} direction  the way it is travelling
 * @param {object} setup
 *   mirrors: [{ position, normal, radius }]                   round mirrors, reflective on the normal side
 *   cube:    { position, quaternion, halfSize }               reflective on every face
 *   plate:   { position, normal, halfWidth, below, above, holeRadius }   position = centre of the hole
 *   target:  { position, normal, radius }
 *   room:    { backZ, leftWallX, floorY, ceilingY, tableTopY, table: { leftX, rightX, frontZ, backZ } }
 *   beamRadius
 * @param {object} options  ignorePlate: trace as if the orifice plate were not there
 *
 * @returns {object}
 *   points:        corners of the beam path, starting at the laser
 *   hits:          [{ point, normal, surface }] one per surface the beam meets
 *   stoppedBy:     'target' | 'plate' | 'mount' | 'wall' | 'table' | 'nothing'
 *   passedHole:    true if the beam went through the orifice
 *   targetHit:     where it landed on the target, or null
 */
export function traceBeam(origin, direction, setup, { ignorePlate = false } = {}) {
  const { mirrors, cube, plate, target, room, beamRadius } = setup;
  const points = [origin.clone()];
  const hits = [];
  let rayStart = origin.clone();
  const rayDirection = direction.clone().normalize();
  let stoppedBy = 'nothing';
  let passedHole = false;
  let targetHit = null;

  for (let bounce = 0; bounce < MAX_BOUNCES; bounce++) {
    // The nearest surface along the ray wins.
    let nearest = { distance: MAX_BEAM_LENGTH, surface: 'nothing', normal: null, point: null };
    let holeCrossedAt = Infinity;
    const offer = (meeting, surface, normal) => {
      if (meeting.distance >= nearest.distance) return;
      // Normals are stored facing back towards the incoming beam.
      nearest = { distance: meeting.distance, surface, normal: normal.clone().multiplyScalar(meeting.fromFront ? 1 : -1), point: meeting.point };
    };

    // Round mirrors: the front reflects, the back is a black mount.
    for (const mirror of mirrors) {
      const meeting = meetPlane(rayStart, rayDirection, mirror.position, mirror.normal);
      if (meeting && meeting.point.distanceTo(mirror.position) < mirror.radius) {
        offer(meeting, meeting.fromFront ? 'mirror' : 'mount', mirror.normal);
      }
    }

    // Target disc: only the printed front counts.
    {
      const meeting = meetPlane(rayStart, rayDirection, target.position, target.normal);
      if (meeting && meeting.point.distanceTo(target.position) < target.radius) {
        offer(meeting, meeting.fromFront ? 'target' : 'mount', target.normal);
      }
    }

    // Orifice plate: a rectangle with a hole. The whole beam must clear the edge of the hole.
    if (plate && !ignorePlate) {
      const meeting = meetPlane(rayStart, rayDirection, plate.position, plate.normal);
      if (meeting) {
        const fromHole = meeting.point.clone().sub(plate.position);
        const across = fromHole.dot(sidewaysAxis(plate.normal));
        const up = fromHole.y;
        const onPlate = Math.abs(across) < plate.halfWidth && up > -plate.below && up < plate.above;
        const throughHole = Math.hypot(across, up) <= plate.holeRadius - beamRadius;
        if (onPlate && throughHole) holeCrossedAt = meeting.distance;
        else if (onPlate) offer(meeting, 'plate', plate.normal);
      }
    }

    // Room surfaces and the table top.
    const wall = (point, normal, surface, isInside) => {
      const meeting = meetPlane(rayStart, rayDirection, point, normal);
      if (meeting && (!isInside || isInside(meeting.point))) offer(meeting, surface, normal);
    };
    wall(new THREE.Vector3(0, 0, room.backZ), new THREE.Vector3(0, 0, 1), 'wall');
    wall(new THREE.Vector3(room.leftWallX, 0, 0), new THREE.Vector3(1, 0, 0), 'wall');
    wall(new THREE.Vector3(0, room.floorY, 0), WORLD_UP, 'wall');
    wall(new THREE.Vector3(0, room.ceilingY, 0), WORLD_UP, 'wall');
    wall(new THREE.Vector3(0, room.tableTopY, 0), WORLD_UP, 'table', (p) =>
      p.x > room.table.leftX && p.x < room.table.rightX && p.z < room.table.frontZ && p.z > room.table.backZ);

    // The reflective cube, in whatever position and rotation it has been left.
    // Work in the cube's own frame, where it is a simple box, and find where the ray enters.
    {
      const intoCubeFrame = cube.quaternion.clone().invert();
      const localStart = rayStart.clone().sub(cube.position).applyQuaternion(intoCubeFrame);
      const localDirection = rayDirection.clone().applyQuaternion(intoCubeFrame);
      let entryDistance = -Infinity;
      let exitDistance = Infinity;
      let entryAxis = 'x';
      for (const axis of ['x', 'y', 'z']) {
        if (Math.abs(localDirection[axis]) < 1e-9) {
          if (Math.abs(localStart[axis]) > cube.halfSize) entryDistance = Infinity; // parallel and outside: a miss
          continue;
        }
        const nearFace = (-cube.halfSize - localStart[axis]) / localDirection[axis];
        const farFace = (cube.halfSize - localStart[axis]) / localDirection[axis];
        if (Math.min(nearFace, farFace) > entryDistance) {
          entryDistance = Math.min(nearFace, farFace);
          entryAxis = axis;
        }
        exitDistance = Math.min(exitDistance, Math.max(nearFace, farFace));
      }
      if (entryDistance > 1e-4 && entryDistance < exitDistance && entryDistance < nearest.distance) {
        const faceNormal = new THREE.Vector3();
        faceNormal[entryAxis] = -Math.sign(localDirection[entryAxis]);
        nearest = {
          distance: entryDistance,
          surface: 'cube',
          normal: faceNormal.applyQuaternion(cube.quaternion),
          point: rayStart.clone().addScaledVector(rayDirection, entryDistance),
        };
      }
    }

    const endPoint = nearest.point ?? rayStart.clone().addScaledVector(rayDirection, nearest.distance);
    if (holeCrossedAt < nearest.distance) passedHole = true;
    points.push(endPoint);
    if (nearest.normal) hits.push({ point: endPoint, normal: nearest.normal, surface: nearest.surface });

    const reflects = nearest.surface === 'mirror' || nearest.surface === 'cube';
    if (!reflects) {
      stoppedBy = nearest.surface;
      if (nearest.surface === 'target') targetHit = endPoint;
      break;
    }
    rayDirection.reflect(nearest.normal);
    rayStart = endPoint;
  }

  return {
    points,
    hits,
    stoppedBy,
    passedHole,
    targetHit,
  };
}
