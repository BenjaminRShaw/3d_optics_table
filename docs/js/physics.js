// Rapier moves the cube: it rests on the table, slides, can be carried, pushed with a fingertip,
// and bumps into the other equipment.
import RAPIER from 'rapier';
import * as THREE from 'three';
import { LAB, INTERACTION } from './config.js';

const STEP_SECONDS = 1 / 120;              // physics runs at a fixed rate, whatever the screen's frame rate
const GRAVITY = 9;
const CUBE_DENSITY = 3;
const RETURN_AFTER_SECONDS = 1.5;          // a cube that has fallen off the table is put back after this long
const FOLLOW_STRENGTH = 24;                // how firmly a carried cube chases the hand (per second)
const TURN_STRENGTH = 18;
const MAX_CARRY_SPEED = 8;
const MAX_CARRY_SPIN = 14;

export class Physics {
  /** Rapier is WebAssembly and has to be loaded once before use. */
  static async load() {
    await RAPIER.init();
  }

  constructor(lab) {
    const { room } = lab;
    const { table, tableTopY, floorY, ceilingY, backZ, leftWallX } = room;
    this.lab = lab;
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.timestep = STEP_SECONDS;
    this.world.integrationParameters.lengthUnit = 0.2;     // tells the solver roughly how big things are

    this.unspentTime = 0;
    this.carryGoal = null;                 // { position, rotation } while the cube is being carried
    this.secondsOffTable = 0;
    this.onKnock = null;                   // callback(strength 0..1) when the cube hits something
    /** Finger tip positions (THREE.Vector3) that may push the cube this frame. Set by main.js. */
    this.fingertips = [];
    this.slideSpeed = 0;                   // how fast the cube is sliding on the table, for sound

    const addFixed = (shape, x, y, z, rotation) => {
      shape.setTranslation(x, y, z).setFriction(1).setRestitution(0.05);
      if (rotation) shape.setRotation(rotation);
      this.world.createCollider(shape);
    };
    const shapes = RAPIER.ColliderDesc;
    const slab = 0.5;                      // thickness of the invisible slabs behind walls and floor

    // Table top, floor, walls and ceiling.
    addFixed(shapes.cuboid((table.rightX - table.leftX) / 2, LAB.table.thickness / 2, (table.frontZ - table.backZ) / 2),
      (table.leftX + table.rightX) / 2, tableTopY - LAB.table.thickness / 2, (table.frontZ + table.backZ) / 2);
    addFixed(shapes.cuboid(6, slab, 6), 0, floorY - slab, 0);
    addFixed(shapes.cuboid(6, slab, 6), 0, ceilingY + slab, 0);
    addFixed(shapes.cuboid(6, 6, slab), 0, 0, backZ - slab);
    addFixed(shapes.cuboid(slab, 6, 6), leftWallX - slab, 0, 0);

    // Equipment on the table, as simple boxes and cylinders.
    for (const obstacle of lab.obstacles) {
      const { x, y, z } = obstacle.position;
      if (obstacle.shape === 'cylinder') {
        addFixed(shapes.cylinder(obstacle.height / 2, obstacle.radius), x, y, z);
      } else {
        const turned = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), obstacle.heading);
        addFixed(shapes.cuboid(...obstacle.halfSize), x, y, z, turned);
      }
    }

    // The cube itself.
    const half = lab.cubeHalfSize;
    this.cubeMass = CUBE_DENSITY * (half * 2) ** 3;
    this.body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setAngularDamping(3).setLinearDamping(0.3));
    // "Min" makes the cube's own (lower) friction apply against whatever it touches, so it slides rather than tips.
    this.world.createCollider(
      shapes.cuboid(half, half, half).setDensity(CUBE_DENSITY).setRestitution(0.05)
        .setFriction(INTERACTION.cubeFriction).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min),
      this.body);

    /** Current cube position and rotation, refreshed after every step. */
    this.position = new THREE.Vector3();
    this.rotation = new THREE.Quaternion();
    this.reset();
  }

  /** Puts the cube down somewhere, at rest. */
  place(position, rotation) {
    this.body.setTranslation(position, true);
    this.body.setRotation(rotation, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.readBody();
  }

  /** Returns the cube to its aligned starting place. */
  reset() {
    this.carryGoal = null;
    this.secondsOffTable = 0;
    this.body.setGravityScale(1, true);
    this.place(this.lab.cubeStartPosition, this.lab.cubeStartRotation);
  }

  /** True when the cube is sitting flat on the table. */
  get isRestingOnTable() {
    return Math.abs(this.position.y - this.lab.cubeStartPosition.y) < 0.012;
  }

  /**
   * Starts carrying. While carried the cube floats, and is steered towards carryGoal by velocity
   * rather than being teleported, so it still collides with the table and equipment.
   */
  startCarrying() {
    this.carryGoal = { position: this.position.clone(), rotation: this.rotation.clone() };
    this.body.setGravityScale(0, true);
  }

  stopCarrying() {
    if (!this.carryGoal) return;
    this.carryGoal = null;
    this.body.setGravityScale(1, true);
    // A gentle release drops straight down; only a deliberate throw keeps its sideways speed.
    const velocity = new THREE.Vector3().copy(this.body.linvel());
    if (Math.hypot(velocity.x, velocity.z) < 0.6) velocity.x = velocity.z = 0;
    this.body.setLinvel(velocity.clampLength(0, 2.5), true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  readBody() {
    this.position.copy(this.body.translation());
    this.rotation.copy(this.body.rotation());
  }

  /** Steers a carried cube towards where the hand wants it. */
  steerTowardsCarryGoal() {
    const velocity = new THREE.Vector3().copy(this.carryGoal.position).sub(this.position).multiplyScalar(FOLLOW_STRENGTH);
    this.body.setLinvel(velocity.clampLength(0, MAX_CARRY_SPEED), true);

    // Rotation still needed to reach the goal, expressed as an axis scaled by an angle.
    const remaining = this.rotation.clone().invert().premultiply(this.carryGoal.rotation);
    if (remaining.w < 0) remaining.set(-remaining.x, -remaining.y, -remaining.z, -remaining.w);
    const sine = Math.hypot(remaining.x, remaining.y, remaining.z);
    const angle = 2 * Math.atan2(sine, remaining.w);
    const spin = new THREE.Vector3(remaining.x, remaining.y, remaining.z).multiplyScalar(sine > 1e-6 ? (angle / sine) * TURN_STRENGTH : 0);
    this.body.setAngvel(spin.clampLength(0, MAX_CARRY_SPIN), true);
  }

  /**
   * Lets pointing fingertips push the cube.
   * Each fingertip is a small ball. Where it overlaps a side of the cube, a spring pushes the cube
   * away through that side. Pushing off-centre therefore turns the cube as well as moving it.
   */
  applyFingertipPushes() {
    const half = this.lab.cubeHalfSize;
    const reach = half + INTERACTION.fingertipRadius;
    const intoCubeFrame = this.rotation.clone().invert();
    const linearVelocity = new THREE.Vector3().copy(this.body.linvel());
    const angularVelocity = new THREE.Vector3().copy(this.body.angvel());

    for (const fingertip of this.fingertips) {
      const local = fingertip.clone().sub(this.position).applyQuaternion(intoCubeFrame);
      const besideCube = Math.abs(local.y) < half;
      if (!besideCube || Math.abs(local.x) >= reach || Math.abs(local.z) >= reach) continue;

      // The side being pressed is the one the fingertip has sunk into least.
      const overlapX = reach - Math.abs(local.x);
      const overlapZ = reach - Math.abs(local.z);
      const pressedAxis = overlapX < overlapZ ? 'x' : 'z';
      const overlap = Math.min(overlapX, overlapZ, 0.02);
      const fingerSide = Math.sign(local[pressedAxis]) || 1;

      const pushDirection = new THREE.Vector3();
      pushDirection[pressedAxis] = -fingerSide;
      pushDirection.applyQuaternion(this.rotation).setY(0).normalize();

      // Contact point on that face, low down so the push slides the cube rather than tipping it.
      const contact = local.clone();
      contact[pressedAxis] = fingerSide * half;
      contact.y = -half * 0.6;
      contact.applyQuaternion(this.rotation).add(this.position);

      // How fast the cube is already moving away at the contact point.
      const leverArm = contact.clone().sub(this.position);
      const contactVelocity = angularVelocity.clone().cross(leverArm).add(linearVelocity);
      const speedAway = contactVelocity.dot(pushDirection);
      if (speedAway > INTERACTION.nudgeMaxSpeed) continue;

      const acceleration = Math.min(60, INTERACTION.nudgeStiffness * overlap - INTERACTION.nudgeDamping * speedAway);
      if (acceleration <= 0) continue;
      const impulse = pushDirection.multiplyScalar(this.cubeMass * acceleration * STEP_SECONDS);
      this.body.applyImpulseAtPoint(impulse, contact, true);
    }
  }

  /** Advances the simulation by one screen frame. */
  update(frameSeconds) {
    this.unspentTime = Math.min(this.unspentTime + frameSeconds, 0.1);
    while (this.unspentTime >= STEP_SECONDS) {
      this.unspentTime -= STEP_SECONDS;
      this.readBody();
      if (this.carryGoal) this.steerTowardsCarryGoal();
      else if (this.fingertips.length) this.applyFingertipPushes();

      const velocityBefore = new THREE.Vector3().copy(this.body.linvel());
      this.world.step();
      // A sudden change of velocity means the cube has hit something.
      const jolt = new THREE.Vector3().copy(this.body.linvel()).sub(velocityBefore).length();
      if (!this.carryGoal && jolt > 0.4) this.onKnock?.(Math.min(1, jolt / 4));
    }
    this.readBody();

    const velocity = this.body.linvel();
    this.slideSpeed = !this.carryGoal && this.isRestingOnTable ? Math.hypot(velocity.x, velocity.z) : 0;

    // Fallen off the table (or lost entirely): put it back after a moment.
    const isBelowTable = !this.carryGoal && this.position.y < this.lab.room.tableTopY;
    this.secondsOffTable = isBelowTable ? this.secondsOffTable + frameSeconds : 0;
    if (this.secondsOffTable > RETURN_AFTER_SECONDS || !Number.isFinite(this.position.x)) this.reset();
  }

  /** Frees the WebAssembly memory when the lab is rebuilt. */
  dispose() {
    this.world.free();
  }
}
