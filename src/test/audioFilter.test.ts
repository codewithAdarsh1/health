import { describe, expect, it } from 'vitest';
import {
  cleanupTranscript,
  createClinicAudioPipeline,
  getClinicAudioConstraints,
} from '../lib/audioFilter';

describe('Clinic noise-cancellation DSP helper & transcript cleanup', () => {
  it('returns mono speech-optimized audio constraints with suppression enabled', () => {
    const constraints = getClinicAudioConstraints();
    expect(constraints.audio).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    });
  });

  it('gracefully degrades when Web Audio API is unavailable (SSR / Node / older browser)', () => {
    const pipeline = createClinicAudioPipeline({ noiseFilterEnabled: true });
    expect(pipeline.isFilterEnabled()).toBe(true);
    expect(pipeline.getLevels(8)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(pipeline.getSignalStatus()).toEqual({
      db: -60,
      label: 'quiet',
      filterActive: false,
    });
    pipeline.setNoiseFilterEnabled(false);
    expect(pipeline.isFilterEnabled()).toBe(false);
    expect(() => pipeline.destroy()).not.toThrow();
  });

  it('strips consecutive repeated stammers in English and Nepali without mangling numbers', () => {
    expect(cleanupTranscript('tab tab paracetamol the the morning')).toBe(
      'tab paracetamol the morning',
    );
    expect(cleanupTranscript('म म औषधि खान्छु यो यो')).toBe('म औषधि खान्छु यो');
    expect(cleanupTranscript('dose 1 1 1 for 3 days')).toBe('dose 1 1 1 for 3 days');
  });

  it('normalizes spoken dosage numbers and units accurately', () => {
    expect(cleanupTranscript('Take five hundred milligrams twice daily')).toBe(
      'Take 500 mg twice daily',
    );
    expect(cleanupTranscript('levothyroxine fifty micrograms before breakfast')).toBe(
      'levothyroxine 50 mcg before breakfast',
    );
    expect(cleanupTranscript('syrup ten milliliters after meal')).toBe('syrup 10 ml after meal');
    expect(cleanupTranscript('methotrexate seven point five milligrams weekly')).toBe(
      'methotrexate 7.5 mg weekly',
    );
    expect(cleanupTranscript('carbamazepine 200mgs SR 1-0-1')).toBe('carbamazepine 200 mg SR 1-0-1');
  });

  it('cleans Nepali spacing and stray punctuation while keeping decimals intact', () => {
    expect(cleanupTranscript('हप्ता मा एक पटक मात्र ..')).toBe('हप्तामा एक पटक मात्र.');
    expect(cleanupTranscript('  Tab Cetamol 500 mg , 1-0-1 ।।  ')).toBe(
      'Tab Cetamol 500 mg, 1-0-1।',
    );
    expect(cleanupTranscript('')).toBe('');
    expect(cleanupTranscript('   ')).toBe('');
  });
});
