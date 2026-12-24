// Small maths helpers shared by the other files.

/**
 * One Euro filter: smooths a noisy measurement.
 * It filters heavily while the value is steady (hiding jitter) and lightly while it is
 * changing quickly (avoiding lag). Used on every tracked hand and head coordinate.
 */
export class OneEuroFilter {
  /**
   * @param {number} minCutoff      lower = steadier at rest, but more lag
   * @param {number} speedResponse  higher = less lag during fast movement
   */
  constructor(minCutoff = 1.2, speedResponse = 0.5, derivativeCutoff = 1) {
    this.minCutoff = minCutoff;
    this.speedResponse = speedResponse;
    this.derivativeCutoff = derivativeCutoff;
    this.reset();
  }

  reset() {
    this.value = null;
    this.rateOfChange = 0;
    this.lastTime = 0;
  }

  filter(measurement, time) {
    if (this.value === null) {
      this.value = measurement;
      this.lastTime = time;
      return measurement;
    }
    const elapsed = Math.min(0.25, Math.max(1e-3, time - this.lastTime));
    this.lastTime = time;
    const blendFor = (cutoff) => {
      const r = 2 * Math.PI * cutoff * elapsed;
      return r / (r + 1);
    };
    const measuredRate = (measurement - this.value) / elapsed;
    this.rateOfChange += blendFor(this.derivativeCutoff) * (measuredRate - this.rateOfChange);
    const cutoff = this.minCutoff + this.speedResponse * Math.abs(this.rateOfChange);
    this.value += blendFor(cutoff) * (measurement - this.value);
    return this.value;
  }
}

/** How far to move towards a goal this frame so that smoothing looks the same at any frame rate. */
export const smoothingAmount = (ratePerSecond, frameSeconds) => 1 - Math.exp(-ratePerSecond * frameSeconds);

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** Wraps an angle into the range -180..180 degrees (in radians). */
export const wrapAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Ignores small values and passes larger ones through, without a jump at the threshold. */
export const withDeadZone = (value, zone) => Math.sign(value) * Math.max(0, Math.abs(value) - zone);
