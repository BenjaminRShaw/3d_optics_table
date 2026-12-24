// Every number that shapes the lab and how it responds to your hands.
// Change a value, save, and reload the page on the phone.
//
// Lengths are in "screen widths": 1 = the short edge of the phone screen.
// The glass of the screen is the plane z = 0 and the lab extends back into negative z.

export const LAB = {
  // ---- Real-world scale -----------------------------------------------------------------------
  // Used only to label measurements. One hole pitch (0.05) is 12.5 mm, as on a miniature breadboard.
  millimetresPerUnit: 250,

  // ---- Room ---------------------------------------------------------------------------------
  roomDepth: 1.5,                  // glass to back wall
  wallToTableGap: 0.1,             // left wall to the table's left edge
  tableTopHeightOnScreen: 0.40,    // table surface, as a fraction of screen height up from the bottom edge
  trunkingHeightOnScreen: 0.50,    // centre line of the cable trunking, same measure
  floorBelowScreen: 0.40,          // the floor lies this fraction of screen height below the bottom edge
  ceilingAboveScreen: 0.45,        // the ceiling lies this fraction of screen height above the top edge
  floorCoveRadius: 0.06,           // radius where the floor curves up into the walls
  floorUpstandHeight: 0.2,         // how far the flooring continues up the wall

  // ---- Optical table ------------------------------------------------------------------------
  table: {
    width: 1.8,                    // only the left half is in front of a phone screen
    depth: 1.34,
    thickness: 0.05,
    frontZ: -0.1,                  // front edge, measured from the glass
    holePitch: 0.05,               // spacing of the threaded mounting holes
  },

  // ---- Optics -------------------------------------------------------------------------------
  // Positions are [across, back]: distance from the table's left edge, and back from its front edge.
  beamHeight: 0.11,                // height of the beam above the table
  beamRadius: 0.005,
  laserAperture: [0.78, 0.17],     // the beam leaves here, travelling left
  mirror1: [0.20, 0.17],
  mirror2: [0.26, 1.12],
  cubeBeamSpot: [0.47, 0.44],      // where the beam meets the cube's rear face when everything is aligned
  target: [0.77, 1.26],
  mirrorRadius: 0.07,
  cubeSize: 0.15,
  targetRadius: 0.1,

  orifice: {
    holeDiameterInBeams: 1.8,      // hole diameter = 1.8 x beam diameter
    distanceAlongBeam: 0.36,       // position between cube (0) and target (1)
    plateWidth: 0.18,
    plateHeight: 0.2,
  },

  // ---- Mirror handwheels --------------------------------------------------------------------
  handwheel: {
    radius: 0.23,
    heightAboveTable: 0.25,        // the wheel sits above the beam so nothing on the table fouls it
    gripCount: 3,
    gripRadius: 0.018,
    gripHeight: 0.055,
    turnsPerMirrorTurn: 30,        // reduction drive: the wheel turns 30 degrees for 1 degree of mirror
  },
  mirrorMaxRpm: 1 / 8,             // fastest a mirror may rotate
  mirrorTravelDegrees: 5,          // how far a mirror can turn either side of aligned

  // ---- The alignment task -------------------------------------------------------------------
  // At the start the near wheel (M1) is this far anticlockwise of aligned, seen from above, so the
  // fix is the same amount clockwise. The far wheel (M2) is then set so that the beam still passes
  // through the middle of the orifice; with equal gearing that comes to just under a quarter turn.
  startNearWheelTurns: 1 / 8,
  positionToleranceMm: 0.5,        // the beam must land this close to the centre of the detector...
  angleToleranceMrad: 5,           // ...and arrive this close to square-on

  // ---- Detector and wall monitor ------------------------------------------------------------
  detector: {
    pixelMm: 0.5,                  // size of one detector pixel
    pixelsAcross: 11,              // the detector is 11 x 11 pixels
    visibleWithinTolerances: 5,    // the monitor shows the beam once it is within 5 x the position tolerance
    beamSigmaPixels: 1.25,         // width of the beam as it appears on the detector
  },
  monitor: {
    width: 0.6,                    // width of the display itself
    aspect: 1.6,                   // width / height
    crosshairPixelsOnPhone: 2,     // thickness of the red centre lines, in pixels of the phone screen
  },

  // ---- Laser ----------------------------------------------------------------------------------
  // Tapping the laser steps through these.
  laserColours: [
    { name: 'red', wavelengthNm: 635, colour: '#ff1420' },
    { name: 'green', wavelengthNm: 532, colour: '#17e84a' },
    { name: 'blue', wavelengthNm: 450, colour: '#2f6bff' },
  ],
  tableShadowStrength: 0.667,      // how much of the light a shadow on the table top loses on top of normal shading.
                                   // 0.667 leaves shadows a third as bright as they would otherwise be.

  // ---- Magnifier ----------------------------------------------------------------------------
  magnifier: {
    radius: 0.08,
    ringThickness: 0.0023,         // radius of the rim's cross-section
    zoom: 2,
    z: -0.15,                      // distance behind the glass
    leanRight: 0.5,                // how far the eye moves from neutral before lens and target line up
    leanUp: 0.3,
  },

  // Where your eye is assumed to be when it is straight in front of the selfie camera.
  neutralEye: [0, 1.5, 5],
};

export const INTERACTION = {
  // ---- Camera model -------------------------------------------------------------------------
  cameraFocalLength: 0.77,         // focal length / long side of the picture (about 66 degrees, a typical selfie camera)
  eyeSpanCm: 8.9,                  // distance between the outer corners of an adult's eyes

  // ---- Hands --------------------------------------------------------------------------------
  gloveScale: 0.16,                // drawn glove compared with a real hand, on a 6.5 cm wide phone
  // MediaPipe assumes an average hand. A bigger hand looks closer than it is, so its distance is scaled up.
  handSizeFactors: { small: 0.88, medium: 1.0, large: 1.14 },
  reachAtGlass: 0.95,              // hand distance / head distance that puts the glove at the glass
  reachAtBackWall: 0.42,           // ...and at the back of the lab

  // ---- Pinching and pointing ----------------------------------------------------------------
  pinchCloseCm: 3.1,               // finger tips closer than this: pinch starts
  pinchOpenCm: 4.6,                // further apart than this: pinch ends
  pointMinThumbGapCm: 5.0,         // a pointing finger must be at least this far from the thumb
  grabHoverRadius: { cube: 0.13, grip: 0.075 }, // how close (on screen) the pinch must be to take hold
  pinchOpeningSpeedCm: 12,         // finger tips separating faster than this (cm per second) means "letting go"
  releaseRollbackSeconds: 0.05,    // letting go rewinds this far, to just before the fingers began to open

  // ---- Handwheels ---------------------------------------------------------------------------
  fineControlFactor: 0.18,         // slow hand movements turn the wheel this much less, for precise aiming
  fineControlBelowSpeed: 0.35,     // hand speed (screen widths per second) below which fine control fades in

  // ---- Cube ---------------------------------------------------------------------------------
  cubeTwistDeadZone: 0.05,         // radians of hand rotation ignored, so carrying does not turn the cube
  fingertipRadius: 0.014,          // size of the pointing fingertip when it pushes the cube
  cubeFriction: 0.45,              // sliding friction between cube and table
  nudgeStiffness: 3000,            // how hard a fingertip pushes per unit of overlap
  nudgeDamping: 60,
  nudgeMaxSpeed: 0.45,             // the cube is never pushed faster than this
};
