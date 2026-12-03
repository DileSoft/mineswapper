const SOUND_KEY = 'minesweeper-undo-sound';

type ToneOptions = {
  type?: OscillatorType;
  gain?: number;
  delay?: number;
  endFreq?: number;
};

export class SoundFX {
  enabled: boolean;

  private ctx: AudioContext | null = null;

  constructor() {
    this.enabled = localStorage.getItem(SOUND_KEY) !== 'off';
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    localStorage.setItem(SOUND_KEY, this.enabled ? 'on' : 'off');
    if (this.enabled) {
      this.click();
    }
    return this.enabled;
  }

  click(): void {
    this.tone(560, 0.06, { type: 'triangle', gain: 0.035 });
  }

  reveal(count: number): void {
    const base = 500 + Math.min(count, 10) * 34;
    this.tone(base, 0.07, { type: 'sine', gain: 0.03, endFreq: base + 90 });
  }

  flag(): void {
    this.tone(820, 0.06, { type: 'triangle', gain: 0.035, endFreq: 980 });
  }

  undo(): void {
    this.tone(300, 0.28, { type: 'sine', gain: 0.05, endFreq: 760 });
    this.tone(620, 0.32, { type: 'triangle', gain: 0.02, delay: 0.04, endFreq: 1240 });
  }

  explode(): void {
    const ctx = this.getCtx();
    if (!ctx) {
      return;
    }

    const duration = 0.5;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * duration), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      const envelope = 1 - i / data.length;
      data[i] = (Math.random() * 2 - 1) * envelope * envelope;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(120, ctx.currentTime + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.42, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start();

    this.tone(130, 0.5, { type: 'sawtooth', gain: 0.16, endFreq: 32 });
  }

  win(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, index) => {
      this.tone(freq, 0.22, { type: 'triangle', gain: 0.045, delay: index * 0.11 });
    });
  }

  lose(): void {
    const notes = [329.63, 261.63, 196];
    notes.forEach((freq, index) => {
      this.tone(freq, 0.3, { type: 'sawtooth', gain: 0.035, delay: index * 0.14 });
    });
  }

  private tone(freq: number, duration: number, options: ToneOptions = {}): void {
    const ctx = this.getCtx();
    if (!ctx) {
      return;
    }

    const start = ctx.currentTime + (options.delay ?? 0);
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();

    oscillator.type = options.type ?? 'sine';
    oscillator.frequency.setValueAtTime(freq, start);
    if (options.endFreq !== undefined) {
      oscillator.frequency.exponentialRampToValueAtTime(
        Math.max(20, options.endFreq),
        start + duration,
      );
    }

    const peak = options.gain ?? 0.04;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.03);
  }

  private getCtx(): AudioContext | null {
    if (!this.enabled) {
      return null;
    }

    try {
      if (this.ctx === null) {
        const AudioCtor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtor) {
          return null;
        }
        this.ctx = new AudioCtor();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }
}
