// Camera and MediaPipe.
// This file only opens cameras and reports raw landmarks; main.js turns them into 3D positions.
import { FilesetResolver, HandLandmarker, FaceLandmarker } from 'mediapipe';

/** If hand + face tracking together take longer than this per picture, they take turns instead. */
const ALTERNATE_ABOVE_MILLISECONDS = 26;

export class Tracker {
  /**
   * @param {object} callbacks
   *   onHands(imageLandmarks[], worldLandmarks[], pictureWidth, pictureHeight, timeSeconds)
   *   onFace(faceLandmarks | undefined, pictureWidth, pictureHeight, timeSeconds)
   */
  constructor({ onHands, onFace }) {
    this.onHands = onHands;
    this.onFace = onFace;
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;

    this.cameras = [];                     // every camera the phone reports
    this.cameraIndex = 0;                  // the one in use
    this.handsEnabled = true;
    this.hand = null;                      // MediaPipe hand tracker, once loaded
    this.face = null;                      // MediaPipe face tracker, once loaded
    this.runsOn = {};                      // 'GPU' or 'CPU' for each tracker, shown in Settings

    // Running averages for the Settings readout and for deciding when to alternate.
    this.handMilliseconds = 0;
    this.faceMilliseconds = 0;
    this.picturesPerSecond = 0;
    this.lastTimestamp = -1;
    this.isHandTurn = false;
  }

  stopCamera() {
    this.video.srcObject?.getTracks().forEach((track) => track.stop());
    this.video.srcObject = null;
  }

  async openCamera(which) {
    this.stopCamera();                     // phones can only run one camera at a time
    this.video.srcObject = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { ...which, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
    await this.video.play();
  }

  /**
   * Opens a camera for the first time, always asking for the selfie camera.
   * If the device cannot offer one (a PC webcam, for example) it takes whatever camera there is.
   * Browsers hide the list of cameras until permission has been given, so the list is read afterwards
   * and the camera that opened is looked up in it. "Switch camera" then steps on from there.
   */
  async start() {
    try {
      await this.openCamera({ facingMode: { ideal: 'user' } });
    } catch (error) {
      if (error.name === 'NotAllowedError') throw error;      // permission refused: nothing else will open either
      await this.openCamera({});
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    this.cameras = devices.filter((device) => device.kind === 'videoinput' && device.deviceId);
    const openDeviceId = this.video.srcObject?.getVideoTracks()[0]?.getSettings().deviceId;
    this.cameraIndex = Math.max(0, this.cameras.findIndex((camera) => camera.deviceId === openDeviceId));
  }

  nextCamera() {
    return this.useCamera((this.cameraIndex + 1) % this.cameras.length, 1);
  }

  /**
   * Opens a camera by its number. If the phone refuses that one, tries the next in the given
   * direction until one opens.
   */
  async useCamera(index, searchDirection) {
    const count = this.cameras.length;
    let lastError;
    for (let attempt = 0; attempt < count; attempt++) {
      const candidate = (((index + attempt * searchDirection) % count) + count) % count;
      try {
        const deviceId = this.cameras[candidate].deviceId;
        const alreadyOpen = this.video.srcObject?.getVideoTracks()[0]?.getSettings().deviceId === deviceId;
        if (!alreadyOpen) await this.openCamera({ deviceId: { exact: deviceId } });
        this.cameraIndex = candidate;
        return;
      } catch (error) {
        lastError = error;
        console.warn(`Camera ${candidate + 1} would not open`, error);
      }
    }
    throw lastError;
  }

  /** For the Settings panel, e.g. "Camera 4 of 4, front". */
  get cameraName() {
    const label = this.cameras[this.cameraIndex]?.label ?? '';
    const side = /front|user/i.test(label) ? ', front' : /back|rear|environment/i.test(label) ? ', back' : '';
    return `Camera ${this.cameraIndex + 1} of ${Math.max(1, this.cameras.length)}${side}`;
  }

  /** Loads the hand and face trackers. Each tries the graphics chip first, then the processor. */
  async loadModels() {
    const siteRoot = new URL('../', import.meta.url).href;    // works from any folder, so also on GitHub Pages
    const files = await FilesetResolver.forVisionTasks(`${siteRoot}lib/wasm`);
    const forced = new URLSearchParams(location.search).get('delegate')?.toUpperCase();
    const create = async (TrackerClass, name, modelFile, options) => {
      for (const delegate of forced ? [forced] : ['GPU', 'CPU']) {
        try {
          const tracker = await TrackerClass.createFromOptions(files, {
            baseOptions: { modelAssetPath: `${siteRoot}models/${modelFile}`, delegate },
            runningMode: 'VIDEO',
            ...options,
          });
          this.runsOn[name] = delegate;
          return tracker;
        } catch (error) {
          console.warn(`${name} tracking on ${delegate} failed`, error);
        }
      }
      throw new Error(`could not load the ${name} model`);
    };
    this.hand ??= await create(HandLandmarker, 'hand', 'hand_landmarker.task',
      { numHands: 1, minHandDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
    this.face ??= await create(FaceLandmarker, 'face', 'face_landmarker.task', { numFaces: 1 });
  }

  setTwoHands(enabled) {
    return this.hand?.setOptions({ numHands: enabled ? 2 : 1 });
  }

  /** Starts processing: every new camera picture goes through the trackers. */
  run() {
    const video = this.video;
    const waitForNextPicture = () =>
      (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(processPicture) : requestAnimationFrame(processPicture));

    const processPicture = () => {
      waitForNextPicture();
      if (document.hidden || video.readyState < 2 || !video.videoWidth) return;
      // Older browsers call this every screen frame, so skip pictures already seen.
      if (!video.requestVideoFrameCallback && video.currentTime === this.lastVideoTime) return;
      this.lastVideoTime = video.currentTime;

      // MediaPipe needs timestamps that always increase.
      const timestamp = Math.max(performance.now(), this.lastTimestamp + 1);
      if (this.lastTimestamp > 0) this.picturesPerSecond += 0.1 * (1000 / (timestamp - this.lastTimestamp) - this.picturesPerSecond);
      this.lastTimestamp = timestamp;
      const width = video.videoWidth;
      const height = video.videoHeight;
      const seconds = timestamp / 1000;

      // On slower phones, track the hand on one picture and the head on the next.
      const alternate = this.handsEnabled && this.handMilliseconds + this.faceMilliseconds > ALTERNATE_ABOVE_MILLISECONDS;
      this.isHandTurn = !this.isHandTurn;

      if (this.handsEnabled && (!alternate || this.isHandTurn)) {
        const began = performance.now();
        const result = this.hand.detectForVideo(video, timestamp);
        this.handMilliseconds += 0.15 * (performance.now() - began - this.handMilliseconds);
        this.onHands(result.landmarks, result.worldLandmarks, width, height, seconds);
      }
      if (!alternate || !this.isHandTurn) {
        const began = performance.now();
        const result = this.face.detectForVideo(video, timestamp);
        this.faceMilliseconds += 0.15 * (performance.now() - began - this.faceMilliseconds);
        this.onFace(result.faceLandmarks[0], width, height, seconds);
      }
    };
    waitForNextPicture();
  }
}
