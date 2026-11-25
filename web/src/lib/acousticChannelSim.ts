import { Mulberry32 } from "./fountain";

export const ACOUSTIC_SAMPLE_RATE = 48_000;

export interface AcousticChannelOptions {
  /** Target Signal-to-Noise Ratio in dB across active signal region (e.g. 0..25 dB). */
  snrDb?: number;
  /** Enable 4th-order Butterworth 300-2700 Hz voice-band bandpass filter. */
  bandpass?: boolean;
  /** Enable 2-tap room multipath (+0.30 @ +12 ms, +0.15 @ +28 ms). */
  multipath?: boolean;
  /** Sample-rate clock drift fraction (e.g. +0.003 = +0.3%, -0.005 = -0.5%). */
  clockDriftFraction?: number;
  /** Leading silence prepended before signal in milliseconds (default 120 ms). */
  leadingSilenceMs?: number;
  /** Trailing silence appended after signal in milliseconds (default 80 ms). */
  trailingSilenceMs?: number;
  /** Deterministic PRNG seed for reproducible tests/benchmarks. */
  seed?: number;
}

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function makeHighPassBiquad(fs: number, cutoffHz: number, q: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * cutoffHz) / fs;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cosW0) / (2 * a0),
    b1: -(1 + cosW0) / a0,
    b2: (1 + cosW0) / (2 * a0),
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function makeLowPassBiquad(fs: number, cutoffHz: number, q: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * cutoffHz) / fs;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 - cosW0) / (2 * a0),
    b1: (1 - cosW0) / a0,
    b2: (1 - cosW0) / (2 * a0),
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyBiquadInPlace(samples: Float32Array, c: BiquadCoeffs): void {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const x0 = samples[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    samples[i] = y0;
  }
}

/**
 * Applies a 4th-order Butterworth voice-band bandpass filter (300 Hz - 2700 Hz)
 * via two cascaded 2nd-order Butterworth high-pass sections and two low-pass sections.
 */
export function applyVoiceBandpassFilter(
  samples: Float32Array,
  fs: number = ACOUSTIC_SAMPLE_RATE,
): Float32Array {
  const out = new Float32Array(samples);
  // 4th-order Butterworth Q values: 1/(2*cos(pi/8)) = 0.5411961, 1/(2*cos(3pi/8)) = 1.3065630
  const q1 = 0.5411961;
  const q2 = 1.30656296;
  applyBiquadInPlace(out, makeHighPassBiquad(fs, 300, q1));
  applyBiquadInPlace(out, makeHighPassBiquad(fs, 300, q2));
  applyBiquadInPlace(out, makeLowPassBiquad(fs, 2700, q1));
  applyBiquadInPlace(out, makeLowPassBiquad(fs, 2700, q2));
  return out;
}

/**
 * Linear-interpolation resampling simulating sample-rate clock drift (`±0.5%`).
 */
export function applyClockDrift(
  samples: Float32Array,
  driftFraction: number,
): Float32Array {
  if (Math.abs(driftFraction) < 1e-9 || samples.length === 0) {
    return new Float32Array(samples);
  }
  const ratio = 1 + driftFraction; // receiver samples per transmitter sample
  const outLen = Math.max(1, Math.floor(samples.length * ratio));
  const out = new Float32Array(outLen);
  const maxSrcIdx = samples.length - 1;
  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i / ratio;
    const idx = Math.floor(srcPos);
    if (idx >= maxSrcIdx) {
      out[i] = samples[maxSrcIdx];
    } else {
      const frac = srcPos - idx;
      out[i] = samples[idx] * (1 - frac) + samples[idx + 1] * frac;
    }
  }
  return out;
}

/**
 * Pure-math walkie-talkie & room acoustic channel simulator:
 * 1. Random leading/trailing silence offset
 * 2. 2-tap room multipath (+0.30 @ +12 ms, +0.15 @ +28 ms)
 * 3. 4th-order Butterworth voice bandpass (300-2700 Hz)
 * 4. Linear-interpolation clock drift (±0.5%)
 * 5. Calibrated Additive White Gaussian Noise (AWGN) at target SNR (dB)
 */
export function simulateAcousticChannel(
  cleanSignal: Float32Array,
  options?: AcousticChannelOptions,
): Float32Array {
  const snrDb = options?.snrDb ?? 12;
  const useBandpass = options?.bandpass ?? true;
  const useMultipath = options?.multipath ?? true;
  const drift = options?.clockDriftFraction ?? 0;
  const leadSamples = Math.max(
    0,
    Math.round(((options?.leadingSilenceMs ?? 120) * ACOUSTIC_SAMPLE_RATE) / 1000),
  );
  const trailSamples = Math.max(
    0,
    Math.round(((options?.trailingSilenceMs ?? 80) * ACOUSTIC_SAMPLE_RATE) / 1000),
  );
  const rng = new Mulberry32(options?.seed ?? 0x5a17_c0de);

  const padded = new Float32Array(leadSamples + cleanSignal.length + trailSamples);
  padded.set(cleanSignal, leadSamples);

  let processed: Float32Array = padded;

  if (useMultipath) {
    const delay1 = Math.round(0.012 * ACOUSTIC_SAMPLE_RATE); // +12 ms
    const delay2 = Math.round(0.028 * ACOUSTIC_SAMPLE_RATE); // +28 ms
    const echoed = new Float32Array(processed.length);
    for (let i = 0; i < processed.length; i += 1) {
      let val = processed[i];
      if (i >= delay1) val += 0.3 * processed[i - delay1];
      if (i >= delay2) val += 0.15 * processed[i - delay2];
      echoed[i] = val;
    }
    processed = echoed;
  }

  if (useBandpass) {
    processed = applyVoiceBandpassFilter(processed, ACOUSTIC_SAMPLE_RATE);
  }

  if (Math.abs(drift) >= 1e-9) {
    processed = applyClockDrift(processed, drift);
  }

  if (Number.isFinite(snrDb)) {
    const activeStart = Math.min(processed.length, Math.round(leadSamples * (1 + drift)));
    const activeEnd = Math.min(
      processed.length,
      Math.round((leadSamples + cleanSignal.length) * (1 + drift)),
    );
    let powerSum = 0;
    let count = 0;
    for (let i = activeStart; i < activeEnd; i += 1) {
      const s = processed[i];
      if (Math.abs(s) > 1e-5) {
        powerSum += s * s;
        count += 1;
      }
    }
    const signalPower = count > 0 ? powerSum / count : 0.1;
    const noiseStd = Math.sqrt(signalPower / 10 ** (snrDb / 10));

    for (let i = 0; i < processed.length; i += 2) {
      const u1 = Math.max(1e-12, rng.nextFloat());
      const u2 = rng.nextFloat();
      const mag = noiseStd * Math.sqrt(-2 * Math.log(u1));
      const theta = 2 * Math.PI * u2;
      processed[i] += mag * Math.cos(theta);
      if (i + 1 < processed.length) {
        processed[i + 1] += mag * Math.sin(theta);
      }
    }
  }

  return processed;
}
