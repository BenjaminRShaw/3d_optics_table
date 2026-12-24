// Everything that is drawn rather than modelled: labels, signs, dials and surface patterns.
// Each function paints a small canvas once and hands it to three.js as a texture.
import * as THREE from 'three';

const LABEL_FONT = "'IBM Plex Sans', Arial, sans-serif";
const INK = '#14181d';

/** Paints a canvas and wraps it as a colour texture. */
export function canvasTexture(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** Laser hazard symbol: yellow triangle, black starburst with a beam leaving to the right. */
export function drawLaserHazard(ctx, centreX, centreY, width) {
  const height = width * 0.866;
  ctx.save();
  ctx.translate(centreX, centreY + height * 0.1);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -height * 0.6);
  ctx.lineTo(width * 0.46, height * 0.34);
  ctx.lineTo(-width * 0.46, height * 0.34);
  ctx.closePath();
  ctx.lineWidth = width * 0.075;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = '#f7d117';
  ctx.fill();

  // Starburst: long and short rays, then the beam.
  const burstX = -width * 0.09;
  const burstY = height * 0.07;
  ctx.strokeStyle = ctx.fillStyle = INK;
  ctx.lineCap = 'butt';
  const rayCount = 24;
  for (let ray = 0; ray < rayCount; ray++) {
    const angle = (ray / rayCount) * Math.PI * 2;
    const length = width * (ray % 2 ? 0.105 : 0.165);
    ctx.lineWidth = width * (ray % 2 ? 0.009 : 0.013);
    ctx.beginPath();
    ctx.moveTo(burstX, burstY);
    ctx.lineTo(burstX + Math.cos(angle) * length, burstY + Math.sin(angle) * length);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(burstX, burstY, width * 0.04, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = width * 0.028;
  ctx.beginPath();
  ctx.moveTo(burstX, burstY);
  ctx.lineTo(width * 0.3, burstY);
  ctx.stroke();
  ctx.restore();
}

/** Mandatory eye protection symbol: blue disc, white head wearing goggles. */
export function drawEyeProtection(ctx, centreX, centreY, diameter) {
  const blue = '#0f5fb4';
  const unit = diameter / 2;
  ctx.save();
  ctx.translate(centreX, centreY);
  ctx.fillStyle = blue;
  ctx.beginPath();
  ctx.arc(0, 0, unit, 0, Math.PI * 2);
  ctx.fill();

  // Head: broad at the crown, narrowing to the chin, with ears.
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(-unit * 0.5, -unit * 0.18);
  ctx.bezierCurveTo(-unit * 0.52, -unit * 0.82, unit * 0.52, -unit * 0.82, unit * 0.5, -unit * 0.18);
  ctx.bezierCurveTo(unit * 0.5, unit * 0.3, unit * 0.3, unit * 0.74, 0, unit * 0.76);
  ctx.bezierCurveTo(-unit * 0.3, unit * 0.74, -unit * 0.5, unit * 0.3, -unit * 0.5, -unit * 0.18);
  ctx.fill();
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * unit * 0.54, unit * 0.02, unit * 0.09, unit * 0.17, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Goggles: strap, then two lenses with a bridge.
  ctx.fillStyle = blue;
  ctx.fillRect(-unit * 0.62, -unit * 0.17, unit * 1.24, unit * 0.11);
  ctx.strokeStyle = blue;
  ctx.lineWidth = unit * 0.07;
  ctx.lineJoin = 'round';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.roundRect(side * unit * 0.25 - unit * 0.19, -unit * 0.26, unit * 0.38, unit * 0.34, unit * 0.1);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = blue;
  ctx.fillRect(-unit * 0.07, -unit * 0.14, unit * 0.14, unit * 0.07);
  ctx.restore();
}

/** Square wall sign carrying one safety symbol and no wording. `draw` is one of the two functions above. */
export function safetySignTexture(draw) {
  return canvasTexture(512, 512, (ctx, size) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#b9c0c8';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, size - 6, size - 6);
    draw(ctx, size / 2, size / 2, size * 0.8);
  });
}

/** Illuminated "LASER ON" box above the signs. */
export function laserOnTexture() {
  return canvasTexture(512, 128, (ctx, width, height) => {
    ctx.fillStyle = '#c4151c';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 78px ${LABEL_FONT}`;
    ctx.fillText('LASER ON', width / 2, height / 2 + 4);
  });
}

/** Square hazard sticker for the laser housing, next to its aperture. */
export function hazardStickerTexture() {
  return canvasTexture(256, 256, (ctx) => {
    ctx.clearRect(0, 0, 256, 256);
    drawLaserHazard(ctx, 128, 122, 236);
  });
}

/** Classification label on the laser housing. The last line names the wavelength currently selected. */
export function laserClassLabelTexture(wavelengthNm) {
  return canvasTexture(960, 256, (ctx, width, height) => {
    ctx.fillStyle = '#f7d117';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, width - 10, height - 10);
    ctx.fillStyle = INK;
    ctx.textAlign = 'center';
    ctx.font = `600 74px ${LABEL_FONT}`;
    ctx.fillText('LASER RADIATION', width / 2, 86);
    ctx.font = `500 52px ${LABEL_FONT}`;
    ctx.fillText('CLASS 3B LASER PRODUCT', width / 2, 152);
    ctx.font = `600 58px ${LABEL_FONT}`;
    ctx.fillText(`${wavelengthNm} nm   \u2264 5 mW   CW`, width / 2, 224);
  });
}

/** "LASER APERTURE" arrow label that sits on top of the housing, pointing at the output end. */
export function apertureLabelTexture() {
  return canvasTexture(512, 128, (ctx, width, height) => {
    ctx.fillStyle = '#f7d117';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.moveTo(16, height / 2);
    ctx.lineTo(96, 22);
    ctx.lineTo(96, height - 22);
    ctx.closePath();
    ctx.fill();
    ctx.textBaseline = 'middle';
    ctx.font = `600 48px ${LABEL_FONT}`;
    ctx.fillText('LASER APERTURE', 116, height / 2 + 3);
  });
}

/** Small engraved-style part label, white on black, such as "M1". */
export function partLabelTexture(text) {
  return canvasTexture(256, 96, (ctx, width, height) => {
    ctx.fillStyle = '#15181c';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#e9edf1';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 64px ${LABEL_FONT}`;
    ctx.fillText(text, width / 2, height / 2 + 4);
  });
}

/** One tile of the table top: brushed metal with a threaded hole in the middle. */
export function tableHoleTexture() {
  return canvasTexture(64, 64, (ctx) => {
    ctx.fillStyle = '#c9cdd2';
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = '#9aa1a9';
    ctx.beginPath();
    ctx.arc(32, 32, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3b4148';
    ctx.beginPath();
    ctx.arc(32, 32, 5.5, 0, Math.PI * 2);
    ctx.fill();
  });
}

/**
 * Face of the detector: printed rings and cross hairs for rough aiming by eye, a pale square marking
 * the sensor in the middle, and a green circle at the position tolerance.
 * Both sizes are given as a share of the face's diameter.
 */
export function targetFaceTexture(sensorShare, toleranceShare) {
  return canvasTexture(1024, 1024, (ctx, size) => {
    const centre = size / 2;
    const radius = size / 2;
    ctx.fillStyle = '#fbfbf8';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = INK;
    for (let ring = 1; ring <= 5; ring++) {
      ctx.lineWidth = ring === 5 ? 12 : 6;
      ctx.beginPath();
      ctx.arc(centre, centre, (ring / 5) * radius - (ring === 5 ? 6 : 0), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(centre, 0);
    ctx.lineTo(centre, size);
    ctx.moveTo(0, centre);
    ctx.lineTo(size, centre);
    ctx.stroke();
    // Tick marks every 2% of the diameter along both cross hairs.
    ctx.lineWidth = 3;
    for (let tick = -24; tick <= 24; tick++) {
      const along = centre + tick * 0.02 * size;
      const half = tick % 5 === 0 ? 14 : 7;
      ctx.beginPath();
      ctx.moveTo(along, centre - half);
      ctx.lineTo(along, centre + half);
      ctx.moveTo(centre - half, along);
      ctx.lineTo(centre + half, along);
      ctx.stroke();
    }
    // Sensor window.
    const sensor = sensorShare * size;
    ctx.fillStyle = '#dfe4e8';
    ctx.fillRect(centre - sensor / 2, centre - sensor / 2, sensor, sensor);
    ctx.lineWidth = 4;
    ctx.strokeRect(centre - sensor / 2, centre - sensor / 2, sensor, sensor);
    // Position tolerance.
    ctx.strokeStyle = '#12a150';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(centre, centre, toleranceShare * size, 0, Math.PI * 2);
    ctx.stroke();
  });
}

/** Twin wall socket face plate with switches. */
export function socketTexture() {
  return canvasTexture(512, 256, (ctx, width, height) => {
    ctx.fillStyle = '#fbfbfa';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#cfd4d9';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, width - 4, height - 4);
    for (const socketCentre of [128, 384]) {
      ctx.fillStyle = '#23272c';
      ctx.fillRect(socketCentre - 9, 96, 18, 40);              // earth pin
      ctx.fillRect(socketCentre - 60, 168, 38, 18);            // live and neutral
      ctx.fillRect(socketCentre + 22, 168, 38, 18);
      const switchX = socketCentre < 256 ? socketCentre + 66 : socketCentre - 106;
      ctx.fillStyle = '#e4e8eb';
      ctx.fillRect(switchX, 36, 40, 58);
      ctx.fillStyle = '#d2222a';
      ctx.fillRect(switchX, 36, 40, 12);
    }
  });
}

/**
 * Front of a storage box: a plain label, optionally with a line of small print in the corner.
 * `aspect` is the face's width divided by its height, so that the print is not stretched.
 */
export function storageBoxTexture(baseColour, smallPrint, aspect = 1.33) {
  const height = 384;
  return canvasTexture(Math.round(height * aspect), height, (ctx, width) => {
    ctx.fillStyle = baseColour;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(255,255,255,0.86)';
    ctx.fillRect(60, 60, width - 120, 120);
    ctx.strokeStyle = 'rgba(20,24,29,0.25)';
    ctx.lineWidth = 3;
    ctx.strokeRect(60, 60, width - 120, 120);
    if (smallPrint) {
      ctx.fillStyle = 'rgba(20,24,29,0.66)';
      ctx.textAlign = 'right';
      // Shrinks only if the face is too narrow for it, so the print never runs off the box.
      let size = 76;
      ctx.font = `500 ${size}px ${LABEL_FONT}`;
      size = Math.floor(Math.min(size, (size * (width - 56)) / ctx.measureText(smallPrint).width));
      ctx.font = `500 ${size}px ${LABEL_FONT}`;
      ctx.fillText(smallPrint, width - 28, height - 40);
    }
  });
}

/** Front panel of the laser controller on the shelf under the table, showing the selected wavelength. */
export function controllerPanelTexture(wavelengthNm, displayColour = '#58e08a') {
  return canvasTexture(768, 256, (ctx, width, height) => {
    ctx.fillStyle = '#1d2228';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#0b1210';
    ctx.fillRect(40, 48, 330, 130);
    ctx.fillStyle = displayColour;
    ctx.font = `500 52px 'IBM Plex Mono', monospace`;
    ctx.fillText(`${wavelengthNm.toFixed(1)} nm`, 62, 106);
    ctx.fillText('4.20 mW', 62, 162);
    ctx.fillStyle = '#9aa3ad';
    ctx.font = `500 24px ${LABEL_FONT}`;
    ctx.fillText('LASER DIODE CONTROLLER', 40, 224);
    ctx.fillText('EMISSION', 430, 76);
    ctx.fillText('INTERLOCK', 430, 150);
    ctx.fillStyle = '#ff3b30';
    ctx.beginPath();
    ctx.arc(590, 68, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#34c759';
    ctx.beginPath();
    ctx.arc(590, 142, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#9aa3ad';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(684, 108, 40, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(684, 108);
    ctx.lineTo(684, 76);
    ctx.stroke();
  });
}

/** Soft blue vignette and a highlight arc that make the magnifier read as glass. */
export function lensGlintTexture() {
  return canvasTexture(256, 256, (ctx) => {
    const shade = ctx.createRadialGradient(128, 128, 96, 128, 128, 128);
    shade.addColorStop(0, 'rgba(90,150,210,0)');
    shade.addColorStop(1, 'rgba(60,110,170,0.4)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineCap = 'round';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(128, 128, 108, 3.5, 4.3);
    ctx.stroke();
  });
}
