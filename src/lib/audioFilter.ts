/**
 * Clinic Noise-Cancellation DSP pipeline & deterministic transcript cleanup.
 * Runs 100% in the browser using Web Audio API with zero external dependencies.
 * Gracefully degrades to a safe no-op meter when AudioContext / mic is unavailable.
 */

export type ClinicSignalLabel = 'quiet' | 'clear' | 'noisy_filtered';

export interface ClinicSignalStatus {
  db: number;
  label: ClinicSignalLabel;
  filterActive: boolean;
}

export interface ClinicAudioPipeline {
  getLevels: (barCount?: number) => number[];
  getSignalStatus: () => ClinicSignalStatus;
  setNoiseFilterEnabled: (enabled: boolean) => void;
  isFilterEnabled: () => boolean;
  attachStream: (stream: MediaStream) => void;
  destroy: () => void;
}

export function getClinicAudioConstraints(): MediaStreamConstraints {
  return {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  };
}

type AudioContextCtor = new () => AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function createNoopPipeline(initialEnabled: boolean): ClinicAudioPipeline {
  let enabled = initialEnabled;
  return {
    getLevels: (barCount = 16) => Array.from({ length: barCount }, () => 0),
    getSignalStatus: () => ({ db: -60, label: 'quiet', filterActive: false }),
    setNoiseFilterEnabled: (next: boolean) => {
      enabled = next;
    },
    isFilterEnabled: () => enabled,
    attachStream: () => {
      // no-op when Web Audio API is unavailable
    },
    destroy: () => {
      // no-op
    },
  };
}

/**
 * Builds a real Web Audio clinic speech bandpass + dynamics pipeline:
 *   MediaStreamSource -> HighPass(100Hz) -> LowPass(3400Hz) -> DynamicsCompressor -> AnalyserNode
 * Never connects to AudioContext.destination (prevents clinic speaker feedback loops).
 * Includes a silent side-tap analyser to measure out-of-band noise energy honestly.
 */
export function createClinicAudioPipeline(options?: {
  stream?: MediaStream;
  noiseFilterEnabled?: boolean;
}): ClinicAudioPipeline {
  let filterEnabled = options?.noiseFilterEnabled ?? true;
  const Ctor = getAudioContextCtor();
  if (!Ctor) return createNoopPipeline(filterEnabled);

  let ctx: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let highPass: BiquadFilterNode | null = null;
  let lowPass: BiquadFilterNode | null = null;
  let compressor: DynamicsCompressorNode | null = null;
  let analyser: AnalyserNode | null = null;
  let rawAnalyser: AnalyserNode | null = null;
  let destroyed = false;

  let freqBuf: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(0));
  let timeBuf: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(0));
  let rawFreqBuf: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(0));

  function ensureContext(): AudioContext | null {
    if (destroyed) return null;
    if (ctx) return ctx;
    try {
      ctx = new Ctor!();
      highPass = ctx.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = 100;
      highPass.Q.value = 0.707;

      lowPass = ctx.createBiquadFilter();
      lowPass.type = 'lowpass';
      lowPass.frequency.value = 3400;
      lowPass.Q.value = 0.707;

      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -24;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.12;

      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;

      rawAnalyser = ctx.createAnalyser();
      rawAnalyser.fftSize = 256;
      rawAnalyser.smoothingTimeConstant = 0.6;

      freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      timeBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      rawFreqBuf = new Uint8Array(new ArrayBuffer(rawAnalyser.frequencyBinCount));
      return ctx;
    } catch {
      ctx = null;
      return null;
    }
  }

  function wireGraph() {
    if (!source || !analyser || !rawAnalyser || !highPass || !lowPass || !compressor) return;
    try {
      source.disconnect();
      highPass.disconnect();
      lowPass.disconnect();
      compressor.disconnect();
    } catch {
      // ignore disconnect errors on fresh nodes
    }
    try {
      // Side-tap raw signal purely for measuring pre-filter ambient rumble/hiss ratio
      source.connect(rawAnalyser);
      if (filterEnabled) {
        source.connect(highPass);
        highPass.connect(lowPass);
        lowPass.connect(compressor);
        compressor.connect(analyser);
      } else {
        source.connect(analyser);
      }
    } catch {
      // ignore graph errors
    }
  }

  function attachStream(stream: MediaStream) {
    const activeCtx = ensureContext();
    if (!activeCtx || destroyed) return;
    try {
      if (activeCtx.state === 'suspended') {
        void activeCtx.resume().catch(() => {});
      }
      if (source) {
        try {
          source.disconnect();
        } catch {
          // ignore
        }
      }
      source = activeCtx.createMediaStreamSource(stream);
      wireGraph();
    } catch {
      source = null;
    }
  }

  if (options?.stream) {
    attachStream(options.stream);
  }

  function getLevels(barCount = 16): number[] {
    if (destroyed || !analyser || !source || barCount <= 0) {
      return Array.from({ length: Math.max(0, barCount) }, () => 0);
    }
    try {
      analyser.getByteFrequencyData(freqBuf);
      // Sample primarily across lower ~60% bins where human speech formants live
      const usableBins = Math.max(barCount, Math.floor(freqBuf.length * 0.6));
      const step = Math.max(1, Math.floor(usableBins / barCount));
      const out: number[] = [];
      for (let i = 0; i < barCount; i++) {
        let sum = 0;
        let count = 0;
        const start = i * step;
        const end = Math.min(freqBuf.length, start + step);
        for (let j = start; j < end; j++) {
          sum += freqBuf[j] ?? 0;
          count++;
        }
        const avg = count > 0 ? sum / count : 0;
        out.push(Math.min(1, Math.max(0, Number((avg / 220).toFixed(3)))));
      }
      return out;
    } catch {
      return Array.from({ length: barCount }, () => 0);
    }
  }

  function getSignalStatus(): ClinicSignalStatus {
    if (destroyed || !analyser || !rawAnalyser || !source || !ctx) {
      return { db: -60, label: 'quiet', filterActive: false };
    }
    try {
      analyser.getByteTimeDomainData(timeBuf);
      let sumSq = 0;
      for (let i = 0; i < timeBuf.length; i++) {
        const sample = ((timeBuf[i] ?? 128) - 128) / 128;
        sumSq += sample * sample;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, timeBuf.length));
      const db = Math.max(-60, Math.min(0, Math.round(20 * Math.log10(Math.max(rms, 1e-3)))));

      if (db <= -42) {
        return { db, label: 'quiet', filterActive: filterEnabled };
      }

      rawAnalyser.getByteFrequencyData(rawFreqBuf);
      const binHz = ctx.sampleRate / rawAnalyser.fftSize;
      let totalEnergy = 0;
      let outOfBandEnergy = 0;
      for (let i = 0; i < rawFreqBuf.length; i++) {
        const energy = rawFreqBuf[i] ?? 0;
        totalEnergy += energy;
        const hz = i * binHz;
        if (hz < 110 || hz > 3500) {
          outOfBandEnergy += energy;
        }
      }
      const outOfBandRatio = totalEnergy > 0 ? outOfBandEnergy / totalEnergy : 0;
      const noisyFiltered = filterEnabled && (outOfBandRatio > 0.34 || db >= -15);
      return {
        db,
        label: noisyFiltered ? 'noisy_filtered' : 'clear',
        filterActive: filterEnabled,
      };
    } catch {
      return { db: -60, label: 'quiet', filterActive: filterEnabled };
    }
  }

  function setNoiseFilterEnabled(enabled: boolean) {
    filterEnabled = enabled;
    if (!destroyed && source) {
      wireGraph();
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    try {
      source?.disconnect();
      highPass?.disconnect();
      lowPass?.disconnect();
      compressor?.disconnect();
      analyser?.disconnect();
      rawAnalyser?.disconnect();
    } catch {
      // ignore
    }
    if (ctx) {
      void ctx.close().catch(() => {});
    }
    source = null;
    highPass = null;
    lowPass = null;
    compressor = null;
    analyser = null;
    rawAnalyser = null;
    ctx = null;
  }

  return {
    getLevels,
    getSignalStatus,
    setNoiseFilterEnabled,
    isFilterEnabled: () => filterEnabled,
    attachStream,
    destroy,
  };
}

const SPOKEN_NUMBER_UNITS: ReadonlyArray<[RegExp, string]> = [
  [/\bone\s+thousand\b/gi, '1000'],
  [/\bsix\s+hundred\s+fifty\b/gi, '650'],
  [/\bfive\s+hundred\b/gi, '500'],
  [/\bfour\s+hundred\b/gi, '400'],
  [/\bthree\s+hundred\b/gi, '300'],
  [/\btwo\s+hundred\s+fifty\b/gi, '250'],
  [/\btwo\s+hundred\b/gi, '200'],
  [/\bone\s+hundred\b/gi, '100'],
  [/\bseventy[\s-]+five\b/gi, '75'],
  [/\btwenty[\s-]+five\b/gi, '25'],
  [/\bseven\s+point\s+five\b/gi, '7.5'],
  [/\btwo\s+point\s+five\b/gi, '2.5'],
  [/\bfive\s+point\s+zero\b/gi, '5'],
  [/\b(?:eighty)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '80'],
  [/\b(?:sixty)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '60'],
  [/\b(?:fifty)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '50'],
  [/\b(?:forty)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '40'],
  [/\b(?:thirty)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '30'],
  [/\b(?:twenty)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '20'],
  [/\b(?:fifteen)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '15'],
  [/\b(?:ten)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '10'],
  [/\b(?:five)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '5'],
  [/\b(?:three)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '3'],
  [/\b(?:two)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '2'],
  [/\b(?:one)\b(?=\s*(?:mg|milligrams?|mcg|micrograms?|ml|millilit(?:er|re)s?)\b)/gi, '1'],
];

/**
 * Deterministic clinic transcript cleanup (pure, offline, zero LLM):
 * - Strips consecutive repeated word stammers ("tab tab" -> "tab", "the the" -> "the")
 * - Normalizes spoken dosage numbers & units ("five hundred milligrams" -> "500 mg")
 * - Normalizes Nepali weekly phrasing spacing ("हप्ता मा एक" -> "हप्तामा एक")
 * - Cleans stray whitespace and duplicated punctuation without altering numbers/schedules (e.g. 1-0-1, 7.5 mg)
 */
export function cleanupTranscript(raw: string): string {
  if (!raw) return '';
  let text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return '';

  // 1. Strip consecutive duplicate non-numeric stammers (EN & Devanagari)
  const words = text.split(' ');
  const deduped: string[] = [];
  for (const word of words) {
    const prev = deduped[deduped.length - 1];
    const cleanCurr = word.replace(/^[.,!?;:।]+|[.,!?;:।]+$/g, '').toLowerCase();
    const cleanPrev = prev ? prev.replace(/^[.,!?;:।]+|[.,!?;:।]+$/g, '').toLowerCase() : '';
    const isNumericOrSchedule = /^[\d./-]+$/.test(cleanCurr);
    if (prev && cleanCurr && cleanCurr === cleanPrev && !isNumericOrSchedule) {
      // Preserve trailing punctuation if the duplicate carried it
      if (/[.,!?;:।]$/.test(word) && !/[.,!?;:।]$/.test(prev)) {
        deduped[deduped.length - 1] = prev + word.slice(-1);
      }
      continue;
    }
    deduped.push(word);
  }
  text = deduped.join(' ');

  // 2. Spoken English numbers before dosage units
  for (const [rx, replacement] of SPOKEN_NUMBER_UNITS) {
    text = text.replace(rx, replacement);
  }

  // 3. Unit normalization (milligrams -> mg, micrograms -> mcg, milliliters -> ml)
  text = text
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:milligrams?|mgs?|m\.g\.?)\b/gi, '$1 mg')
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:micrograms?|mcgs?|ug|μg)\b/gi, '$1 mcg')
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:millilit(?:er|re)s?|mls?)\b/gi, '$1 ml')
    .replace(/\bmilligrams?\b/gi, 'mg')
    .replace(/\bmicrograms?\b/gi, 'mcg')
    .replace(/\bmillilit(?:er|re)s?\b/gi, 'ml');

  // 4. Nepali spacing & common ASR artifacts
  text = text
    .replace(/हप्ता\s+मा\s+एक/gu, 'हप्तामा एक')
    .replace(/हप्तामा\s{2,}एक/gu, 'हप्तामा एक')
    .replace(/दैनिक\s{2,}/gu, 'दैनिक ');

  // 5. Punctuation cleanup
  text = text
    .replace(/\s+([.,!?;:।])/g, '$1')
    .replace(/\.{2,}/g, '.')
    .replace(/,{2,}/g, ',')
    .replace(/।{2,}/g, '।')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return text;
}
