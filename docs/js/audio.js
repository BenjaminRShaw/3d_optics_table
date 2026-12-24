// Sound effects, all synthesised: no audio files to download.
//   click     taking hold of something
//   friction  a continuous rubbing noise while a handwheel turns or the cube slides
//   knock     the cube bumping into something
//   chime     the beam reaching the centre of the target

export class Sound {
  constructor() {
    this.context = null;
    this.frictionGain = null;
    this.lastKnockTime = 0;
  }

  /** Browsers only allow sound after a tap, so this is called from the start buttons. */
  unlock() {
    if (!this.context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      this.context = new AudioContextClass();
      this.noise = this.makeNoise();
      this.startFrictionLoop();
    }
    this.context.resume();
  }

  get isReady() {
    return this.context?.state === 'running';
  }

  /** One second of white noise, reused by every effect. */
  makeNoise() {
    const buffer = this.context.createBuffer(1, this.context.sampleRate, this.context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
    return buffer;
  }

  /**
   * Friction: looping noise through a band-pass filter, silent until setFriction() raises it.
   * A slow wobble on the volume gives it the uneven grain of metal turning on metal.
   */
  startFrictionLoop() {
    const context = this.context;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const bandPass = context.createBiquadFilter();
    bandPass.type = 'bandpass';
    bandPass.frequency.value = 850;
    bandPass.Q.value = 0.9;
    const grain = context.createGain();
    grain.gain.value = 0.7;
    const wobble = context.createOscillator();
    wobble.type = 'sawtooth';
    wobble.frequency.value = 31;
    const wobbleDepth = context.createGain();
    wobbleDepth.gain.value = 0.3;
    wobble.connect(wobbleDepth).connect(grain.gain);
    this.frictionGain = context.createGain();
    this.frictionGain.gain.value = 0;
    source.connect(bandPass).connect(grain).connect(this.frictionGain).connect(context.destination);
    source.start();
    wobble.start();
  }

  /** @param {number} level 0 (silent) to 1 (turning at full speed) */
  setFriction(level) {
    if (!this.isReady) return;
    const volume = Math.min(1, Math.max(0, level)) * 0.22;
    this.frictionGain.gain.setTargetAtTime(volume, this.context.currentTime, 0.04);
  }

  /** A short burst of filtered noise. */
  noiseBurst(filterType, frequency, duration, volume) {
    const context = this.context;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    const filter = context.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    const gain = context.createGain();
    const now = context.currentTime;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    source.connect(filter).connect(gain).connect(context.destination);
    source.start(now, Math.random() * 0.5, duration + 0.02);
  }

  /** A sine tone that fades out. */
  tone(frequency, duration, volume, delay = 0) {
    const context = this.context;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime + delay;
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + duration);
  }

  click() {
    if (!this.isReady) return;
    this.noiseBurst('highpass', 2500, 0.018, 0.5);
    this.tone(1900, 0.03, 0.12);
  }

  /** Softer click for letting go. */
  release() {
    if (!this.isReady) return;
    this.noiseBurst('highpass', 1800, 0.014, 0.22);
  }

  /** @param {number} strength 0..1 */
  knock(strength) {
    if (!this.isReady) return;
    const now = performance.now();
    if (now - this.lastKnockTime < 80) return;       // one knock per impact, not one per physics step
    this.lastKnockTime = now;
    this.noiseBurst('lowpass', 900, 0.05, 0.1 + strength * 0.5);
    this.tone(180, 0.06, 0.05 + strength * 0.2);
  }

  chime() {
    if (!this.isReady) return;
    this.tone(660, 0.16, 0.2);
    this.tone(990, 0.3, 0.2, 0.12);
  }
}
