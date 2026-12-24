// The beam monitor on the lab wall.
// Its picture is painted on a canvas and shown as a texture. It stays black, apart from its titles,
// until the beam lands on the detector; then it shows the beam, its profile and the two readings.
import * as THREE from 'three';
import { LAB } from './config.js';

// Canvas size and the layout drawn on it. All positions are in canvas pixels.
const WIDTH = 960;
const HEIGHT = Math.round(WIDTH / LAB.monitor.aspect);
const MARGIN = 26;
const GRID_SIZE = 300;                                   // the beam picture is square
const BARS = { top: MARGIN + GRID_SIZE + 26, bottom: HEIGHT - MARGIN };
const COLUMN_GAP = 26;
const COLUMNS_LEFT = MARGIN + GRID_SIZE + 38;
const COLUMN_WIDTH = (WIDTH - MARGIN - COLUMNS_LEFT - COLUMN_GAP) / 2;
const ROWS = {                                           // baselines of each line of text, and the gauge between
  title: 56,
  gaugeTop: 76,
  gaugeBottom: 262,
  value: 366,
  units: 410,
  percent: 512,
};
const GAUGE_WIDTH = 120;
const GAUGE_FULL_SCALE = 500;                            // percent of tolerance at the top of a gauge
const LARGEST_NUMBER_PX = 100;
const MINIMUM_REDRAW_SECONDS = 1 / 15;

const WHITE = '#f2f2f2';
const DIM = '#8b8f94';
const OUT_OF_TOLERANCE = '#ff3b30';
const IN_TOLERANCE = '#35d07f';
const PROFILE_BLUE = '#4b4bff';
const CROSSHAIR_RED = '#ff2a2a';
const MONO = "'IBM Plex Mono', monospace";
const SANS = "'IBM Plex Sans', Arial, sans-serif";
const MINUS = '\u2212';

/** A number with an explicit sign. A value that rounds to zero is shown as +0, never as a negative zero. */
function signed(value, decimals) {
  const digits = Math.abs(value).toFixed(decimals);
  return (value < 0 && Number(digits) !== 0 ? MINUS : '+') + digits;
}
const colourFor = (value, tolerance) => (Math.abs(value) <= tolerance ? IN_TOLERANCE : OUT_OF_TOLERANCE);

export class BeamMonitor {
  /**
   * @param {number} screenPixelsAcross  how many pixels of the phone screen the monitor covers, so that
   *                                     line widths can be set in phone pixels
   */
  constructor(screenPixelsAcross) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.context = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.crosshairWidth = (LAB.monitor.crosshairPixelsOnPhone * WIDTH) / Math.max(1, screenPixelsAcross);
    this.shownKey = null;        // what is on the screen now, to avoid repainting an unchanged picture
    this.lastDrawTime = -Infinity;
    this.show({ inRange: false }, 0);
  }

  /**
   * Updates the screen. Call every frame; it repaints only when the picture would change.
   * @param {object} reading  { inRange, offsetMm, offsetUpMm, angleMrad }
   * @param {number} time     seconds
   */
  show(reading, time) {
    const key = reading.inRange
      ? `${reading.offsetMm.toFixed(2)}|${reading.offsetUpMm.toFixed(2)}|${reading.angleMrad.toFixed(1)}`
      : 'idle';
    if (key === this.shownKey || time - this.lastDrawTime < MINIMUM_REDRAW_SECONDS) return;
    this.shownKey = key;
    this.lastDrawTime = time;

    const ctx = this.context;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const offsetColumn = COLUMNS_LEFT;
    const angleColumn = COLUMNS_LEFT + COLUMN_WIDTH + COLUMN_GAP;
    const positionTolerance = LAB.positionToleranceMm;
    const angleTolerance = LAB.angleToleranceMrad;

    if (!reading.inRange) {
      // Idle: titles, tolerances and a notice. Nothing else is lit.
      this.fitText('OUT OF RANGE', MARGIN + GRID_SIZE / 2, HEIGHT / 2 + 16, GRID_SIZE, 56, '600', SANS, DIM);
      this.drawTitles(offsetColumn, angleColumn);
      this.fitText(`tol \u00b1${positionTolerance.toFixed(2)} mm`, offsetColumn + COLUMN_WIDTH / 2, ROWS.units, COLUMN_WIDTH, 36, '500', MONO, DIM);
      this.fitText(`tol \u00b1${angleTolerance.toFixed(1)} mrad`, angleColumn + COLUMN_WIDTH / 2, ROWS.units, COLUMN_WIDTH, 36, '500', MONO, DIM);
      this.texture.needsUpdate = true;
      return;
    }

    const pixels = this.beamPixels(reading);
    this.drawBeamPicture(pixels);
    this.drawProfile(pixels);
    this.drawTitles(offsetColumn, angleColumn);

    // The four large numbers share one size: the largest at which every one of them fits its column.
    const offsetPercent = Math.min(999, Math.round((Math.abs(reading.offsetMm) / positionTolerance) * 100));
    const anglePercent = Math.min(999, Math.round((Math.abs(reading.angleMrad) / angleTolerance) * 100));
    const offsetText = signed(reading.offsetMm, 2);
    const angleText = signed(reading.angleMrad, Math.abs(reading.angleMrad) >= 99.95 ? 0 : 1);
    const numbers = [offsetText, angleText, `${offsetPercent}%`, `${anglePercent}%`];
    ctx.font = `500 100px ${MONO}`;
    const widest = Math.max(...numbers.map((text) => ctx.measureText(text).width));
    const numberSize = Math.floor(Math.min(LARGEST_NUMBER_PX, (100 * COLUMN_WIDTH) / widest));

    const column = (left, value, tolerance, valueText, percentValue, unitsText) => {
      const centre = left + COLUMN_WIDTH / 2;
      const colour = colourFor(value, tolerance);
      // Gauge: fills towards a dashed line at 100% of tolerance.
      const gaugeLeft = centre - GAUGE_WIDTH / 2;
      const gaugeHeight = ROWS.gaugeBottom - ROWS.gaugeTop;
      const filled = (Math.min(GAUGE_FULL_SCALE, (Math.abs(value) / tolerance) * 100) / GAUGE_FULL_SCALE) * gaugeHeight;
      ctx.fillStyle = '#1b1d20';
      ctx.fillRect(gaugeLeft, ROWS.gaugeTop, GAUGE_WIDTH, gaugeHeight);
      ctx.fillStyle = colour;
      ctx.fillRect(gaugeLeft, ROWS.gaugeBottom - filled, GAUGE_WIDTH, filled);
      const limitY = ROWS.gaugeBottom - (100 / GAUGE_FULL_SCALE) * gaugeHeight;
      ctx.strokeStyle = WHITE;
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 7]);
      ctx.beginPath();
      ctx.moveTo(gaugeLeft - 16, limitY);
      ctx.lineTo(gaugeLeft + GAUGE_WIDTH + 16, limitY);
      ctx.stroke();
      ctx.setLineDash([]);
      // Reading, its units and tolerance on the row below, then the share of tolerance used.
      this.text(valueText, centre, ROWS.value, `500 ${numberSize}px ${MONO}`, WHITE);
      this.fitText(unitsText, centre, ROWS.units, COLUMN_WIDTH, 36, '500', MONO, DIM);
      this.text(`${percentValue}%`, centre, ROWS.percent, `500 ${numberSize}px ${MONO}`, colour);
    };
    column(offsetColumn, reading.offsetMm, positionTolerance, offsetText, offsetPercent, `mm  tol \u00b1${positionTolerance.toFixed(2)}`);
    column(angleColumn, reading.angleMrad, angleTolerance, angleText, anglePercent, `mrad  tol \u00b1${angleTolerance.toFixed(1)}`);
    this.texture.needsUpdate = true;
  }

  drawTitles(offsetColumn, angleColumn) {
    this.fitText('OFFSET', offsetColumn + COLUMN_WIDTH / 2, ROWS.title, COLUMN_WIDTH, 40, '600', SANS, DIM);
    this.fitText('ANGLE', angleColumn + COLUMN_WIDTH / 2, ROWS.title, COLUMN_WIDTH, 40, '600', SANS, DIM);
  }

  /** Brightness (0..1) of every detector pixel for a beam centred at the reading's offset. */
  beamPixels(reading) {
    const { pixelsAcross, pixelMm, beamSigmaPixels } = LAB.detector;
    const middle = (pixelsAcross - 1) / 2;
    const beamColumn = middle + reading.offsetMm / pixelMm;
    const beamRow = middle - reading.offsetUpMm / pixelMm;
    const rows = [];
    for (let row = 0; row < pixelsAcross; row++) {
      rows.push([]);
      for (let column = 0; column < pixelsAcross; column++) {
        const distanceSquared = (column - beamColumn) ** 2 + (row - beamRow) ** 2;
        rows[row].push(Math.exp(-distanceSquared / (2 * beamSigmaPixels ** 2)));
      }
    }
    return rows;
  }

  /** The detector picture: grey pixels, faint grid, red centre lines and a green tolerance circle. */
  drawBeamPicture(pixels) {
    const ctx = this.context;
    const count = pixels.length;
    const cell = GRID_SIZE / count;
    const left = MARGIN;
    const top = MARGIN;
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        const level = Math.round(255 * pixels[row][column] ** 0.8);
        ctx.fillStyle = `rgb(${level},${level},${level})`;
        ctx.fillRect(left + column * cell, top + row * cell, cell + 0.5, cell + 0.5);
      }
    }
    ctx.strokeStyle = '#2c2c2c';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let line = 0; line <= count; line++) {
      ctx.moveTo(left + line * cell, top);
      ctx.lineTo(left + line * cell, top + GRID_SIZE);
      ctx.moveTo(left, top + line * cell);
      ctx.lineTo(left + GRID_SIZE, top + line * cell);
    }
    ctx.stroke();
    ctx.strokeStyle = CROSSHAIR_RED;
    ctx.lineWidth = this.crosshairWidth;
    ctx.beginPath();
    ctx.moveTo(left + GRID_SIZE / 2, top);
    ctx.lineTo(left + GRID_SIZE / 2, top + GRID_SIZE);
    ctx.moveTo(left, top + GRID_SIZE / 2);
    ctx.lineTo(left + GRID_SIZE, top + GRID_SIZE / 2);
    ctx.stroke();
    ctx.strokeStyle = IN_TOLERANCE;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(left + GRID_SIZE / 2, top + GRID_SIZE / 2, (LAB.positionToleranceMm / LAB.detector.pixelMm) * cell, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** Bar graph under the picture: total brightness of each detector column. */
  drawProfile(pixels) {
    const ctx = this.context;
    const count = pixels.length;
    const cell = GRID_SIZE / count;
    const height = BARS.bottom - BARS.top;
    const tallestPossible = Math.sqrt(2 * Math.PI) * LAB.detector.beamSigmaPixels;   // a column through the beam's centre
    ctx.fillStyle = PROFILE_BLUE;
    for (let column = 0; column < count; column++) {
      let total = 0;
      for (let row = 0; row < count; row++) total += pixels[row][column];
      const barHeight = Math.min(1, total / tallestPossible) * height;
      ctx.fillRect(MARGIN + column * cell + cell * 0.1, BARS.bottom - barHeight, cell * 0.8, barHeight);
    }
    ctx.strokeStyle = '#3a3a3a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(MARGIN, BARS.bottom);
    ctx.lineTo(MARGIN + GRID_SIZE, BARS.bottom);
    ctx.stroke();
  }

  text(string, centreX, baseline, font, colour) {
    const ctx = this.context;
    ctx.font = font;
    ctx.fillStyle = colour;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(string, centreX, baseline);
  }

  /** Draws text at up to `largest` pixels, shrinking it if needed so that it stays inside `maxWidth`. */
  fitText(string, centreX, baseline, maxWidth, largest, weight, family, colour) {
    const ctx = this.context;
    ctx.font = `${weight} ${largest}px ${family}`;
    const size = Math.floor(Math.min(largest, (largest * maxWidth) / ctx.measureText(string).width));
    this.text(string, centreX, baseline, `${weight} ${size}px ${family}`, colour);
  }

  dispose() {
    this.texture.dispose();
  }
}
