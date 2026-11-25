import {
  ACOUSTIC_SAMPLE_RATE,
} from "./acousticChannelSim";
import {
  AcousticStreamDecoder,
  type AcousticDecodeSuccess,
  type AcousticRxProgress,
} from "./acousticModem";

const WORKLET_PROCESSOR_SOURCE = `
class PorchAcousticCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._chunk = new Float32Array(2048);
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];
    for (let i = 0; i < channel.length; i += 1) {
      this._chunk[this._offset] = channel[i];
      this._offset += 1;
      if (this._offset >= this._chunk.length) {
        this.port.postMessage(this._chunk);
        this._chunk = new Float32Array(2048);
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("porch-acoustic-capture", PorchAcousticCaptureProcessor);
`;

/**
 * Resamples mono Float32 PCM from `srcRate` to `48,000 Hz` cleanly via linear interpolation.
 */
export function resampleToModemRate(
  samples: Float32Array,
  srcRate: number,
  dstRate: number = ACOUSTIC_SAMPLE_RATE,
): Float32Array {
  if (srcRate === dstRate || samples.length === 0) {
    return samples;
  }
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLen);
  const maxIdx = samples.length - 1;
  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    if (idx >= maxIdx) {
      out[i] = samples[maxIdx];
    } else {
      const frac = srcPos - idx;
      out[i] = samples[idx] * (1 - frac) + samples[idx + 1] * frac;
    }
  }
  return out;
}

export interface AcousticCaptureHandle {
  stop: () => Promise<void>;
}

/**
 * Plays a 48 kHz Float32 PCM packet waveform through the browser speaker/walkie-talkie cable.
 */
export async function playAcousticWaveform(pcm48k: Float32Array): Promise<void> {
  if (typeof AudioContext === "undefined") {
    throw new Error("Web Audio API is unavailable in this environment");
  }
  const ctx = new AudioContext({ sampleRate: ACOUSTIC_SAMPLE_RATE });
  try {
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    const audioBuffer = ctx.createBuffer(1, pcm48k.length, ACOUSTIC_SAMPLE_RATE);
    audioBuffer.copyToChannel(new Float32Array(pcm48k), 0);
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    await new Promise<void>((resolve) => {
      source.onended = () => resolve();
      source.start();
    });
  } finally {
    await ctx.close();
  }
}

/**
 * Starts live microphone capture using `AudioWorkletProcessor` with echo cancellation,
 * noise suppression, and auto gain disabled so walkie-talkie FSK tones pass unclipped.
 */
export async function startAcousticCapture(params: {
  onProgress: (progress: AcousticRxProgress) => void;
  onPacket: (decoded: AcousticDecodeSuccess) => void;
  onError: (message: string) => void;
}): Promise<AcousticCaptureHandle> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia ||
    typeof AudioContext === "undefined"
  ) {
    throw new Error("Live microphone capture is unavailable in this browser");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    video: false,
  });

  const ctx = new AudioContext({ sampleRate: ACOUSTIC_SAMPLE_RATE });
  const source = ctx.createMediaStreamSource(stream);
  const decoder = new AcousticStreamDecoder();
  let stopped = false;
  let workletNode: AudioWorkletNode | null = null;
  let blobUrl: string | null = null;

  const handleChunk = (rawChunk: Float32Array) => {
    if (stopped) return;
    const chunk48k = resampleToModemRate(rawChunk, ctx.sampleRate, ACOUSTIC_SAMPLE_RATE);
    const result = decoder.pushSamples(chunk48k, params.onProgress);
    if (result) {
      if (result.ok) {
        params.onPacket(result);
      } else {
        params.onError(result.reason);
      }
    }
  };

  try {
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    if (typeof ctx.audioWorklet !== "undefined" && typeof Blob !== "undefined") {
      const blob = new Blob([WORKLET_PROCESSOR_SOURCE], { type: "application/javascript" });
      blobUrl = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(blobUrl);
      workletNode = new AudioWorkletNode(ctx, "porch-acoustic-capture");
      workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (event.data instanceof Float32Array) {
          handleChunk(event.data);
        }
      };
      // Connect through a zero-gain sink so AudioWorklet stays scheduled without feedback.
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      source.connect(workletNode);
      workletNode.connect(silentGain);
      silentGain.connect(ctx.destination);
    } else {
      throw new Error("AudioWorklet is not supported in this browser");
    }
  } catch (err) {
    for (const track of stream.getTracks()) track.stop();
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    await ctx.close();
    throw err;
  }

  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      workletNode?.disconnect();
      source.disconnect();
      for (const track of stream.getTracks()) {
        track.stop();
      }
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
      await ctx.close();
    },
  };
}
