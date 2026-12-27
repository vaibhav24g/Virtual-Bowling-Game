(function (global) {
  "use strict";

  class BowlingAudio {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.rollSource = null;
      this.rollGain = null;
      this.rollFilter = null;
      this.noiseBuffer = null;
    }

    ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      if (!this.noiseBuffer && this.ctx) {
        this.noiseBuffer = this._createNoiseBuffer(this.ctx, 2.0);
      }
      return this.ctx;
    }

    _createNoiseBuffer(ctx, seconds) {
      const length = Math.floor(ctx.sampleRate * seconds);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        // Brownish noise for smooth wood rumble
        lastOut = (lastOut + 0.04 * white) / 1.04;
        data[i] = lastOut * 3.2;
      }
      return buffer;
    }

    setEnabled(val) {
      this.enabled = Boolean(val);
      if (!this.enabled) {
        this.stopRoll();
      }
    }

    startRoll() {
      const ctx = this.ensureContext();
      if (!ctx || !this.noiseBuffer) return;
      this.stopRoll();
      this.playBallDrop();

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 180;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.18, ctx.currentTime + 0.12);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start();

      this.rollSource = src;
      this.rollFilter = filter;
      this.rollGain = gain;
    }

    updateRoll(speedRatio, inGutter) {
      if (!this.ctx || !this.rollGain || !this.rollFilter) return;
      const now = this.ctx.currentTime;
      const clamped = Math.max(0, Math.min(1.2, speedRatio));
      const targetGain = inGutter ? 0.07 * clamped : 0.2 * clamped;
      const targetFreq = inGutter ? 320 : 110 + clamped * 160;
      this.rollGain.gain.setTargetAtTime(targetGain, now, 0.05);
      this.rollFilter.frequency.setTargetAtTime(targetFreq, now, 0.05);
    }

    stopRoll() {
      if (!this.ctx || !this.rollSource || !this.rollGain) return;
      const now = this.ctx.currentTime;
      const src = this.rollSource;
      const gain = this.rollGain;
      this.rollSource = null;
      this.rollGain = null;
      this.rollFilter = null;

      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
        src.stop(now + 0.16);
      } catch (_) {
        // Ignore if already stopped
      }
    }

    playBallDrop() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(115, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);

      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    }

    playPinHit(intensity = 0.7) {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const amp = Math.max(0.18, Math.min(1.0, intensity));

      // Hard maple clack (three resonant partials)
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const osc3 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = "triangle";
      osc2.type = "sine";
      osc3.type = "square";
      const baseFreq = 620 + Math.random() * 260;
      osc1.frequency.setValueAtTime(baseFreq, now);
      osc1.frequency.exponentialRampToValueAtTime(220, now + 0.1);

      osc2.frequency.setValueAtTime(baseFreq * 1.96, now);
      osc2.frequency.exponentialRampToValueAtTime(510, now + 0.08);

      osc3.frequency.setValueAtTime(baseFreq * 3.1, now);
      osc3.frequency.exponentialRampToValueAtTime(920, now + 0.045);

      gain.gain.setValueAtTime(0.22 * amp, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

      osc1.connect(gain);
      osc2.connect(gain);
      osc3.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now);
      osc2.start(now);
      osc3.start(now);
      osc1.stop(now + 0.15);
      osc2.stop(now + 0.15);
      osc3.stop(now + 0.06);
    }

    playGutter() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(145, now);
      osc.frequency.exponentialRampToValueAtTime(58, now + 0.18);

      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.22);
    }

    playSweep() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(95, now);
      osc.frequency.linearRampToValueAtTime(118, now + 0.35);
      osc.frequency.linearRampToValueAtTime(88, now + 0.7);

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 240;

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.12);
      gain.gain.linearRampToValueAtTime(0.001, now + 0.72);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.75);
    }

    playOutcome(outcome) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;

      let notes = [];
      if (outcome === "strike") {
        notes = [523.25, 659.25, 783.99, 1046.5];
      } else if (outcome === "spare") {
        notes = [440, 554.37, 659.25];
      } else if (outcome === "gameover") {
        notes = [392, 523.25, 659.25, 783.99, 1046.5];
      } else {
        return;
      }

      notes.forEach((freq, idx) => {
        const t = now + idx * 0.085;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, t);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.14, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.36);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.38);
      });
    }
  }

  global.BowlingAudio = BowlingAudio;
})(typeof window !== "undefined" ? window : globalThis);
