import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Check,
  ChevronDown,
  ChevronUp,
  Mic,
  MicOff,
  Pause,
  Pill,
  Play,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { generateLiveVisitSuggestions, getDemoGeminiKey } from '../lib/ai';
import {
  cleanupTranscript,
  createClinicAudioPipeline,
  getClinicAudioConstraints,
  type ClinicAudioPipeline,
  type ClinicSignalStatus,
} from '../lib/audioFilter';
import { createSpeechRecognizer, isSpeechRecognitionSupported } from '../lib/voice';

interface LiveVisitOverlayProps {
  open: boolean;
  initialTranscript: string;
  onClose: (finalTranscript: string) => void;
  onFinishAndExtract: (finalTranscript: string) => void;
}

const SAMPLE_VISIT_STEPS = [
  'Tab Carbamazepine 200 mg SR 1-0-1 for 30 days by Novartis.',
  'Tab Amoxicillin 500 mg 1-0-1 for 5 days.',
  'Tab Methotrexate 7.5 mg once a week Sunday.',
  'Follow up after 4 weeks. Warning: return if rash or dizziness.',
] as const;

const STEP_INTERVAL_MS = 2200;

/**
 * Refined dark clinical studio overlay for live doctor consultations.
 * - Calm #0b1215 charcoal-slate surface, subtle hairline borders, crisp #14b8a6 live indicator
 * - 1-tap "Play Sample Visit" stepper streams realistic lines every ~2.2s (Pause / Stop / Reset)
 * - Real Web Audio API waveform visualizer + Web Speech API live microphone
 * - Progressive disclosure: top 3 prioritized suggestions + expandable "More questions"
 * - Strictly non-diagnostic & honest against the patient's recorded profile allergies
 */
export function LiveVisitOverlay({
  open,
  initialTranscript,
  onClose,
  onFinishAndExtract,
}: LiveVisitOverlayProps) {
  const { store, lang, tr, toast, online } = useApp();
  const [transcript, setTranscript] = useState(initialTranscript);
  const [interim, setInterim] = useState('');
  const [listening, setListening] = useState(false);
  const [typedLine, setTypedLine] = useState('');
  const [askedIds, setAskedIds] = useState<Set<string>>(() => new Set());
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);
  const [levels, setLevels] = useState<number[]>(() => Array(20).fill(18));
  const [noiseFilterEnabled, setNoiseFilterEnabled] = useState(true);
  const [signalStatus, setSignalStatus] = useState<ClinicSignalStatus>({
    db: -60,
    label: 'quiet',
    filterActive: true,
  });

  // Sample Visit auto-stepper state
  const [samplePlaying, setSamplePlaying] = useState(false);
  const [sampleIndex, setSampleIndex] = useState(0);

  const recRef = useRef<ReturnType<typeof createSpeechRecognizer>>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const pipelineRef = useRef<ClinicAudioPipeline | null>(null);
  const lastStatusTickRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const supported = isSpeechRecognitionSupported();
  const hasLiveKey = Boolean(getDemoGeminiKey()) && online;

  function clearSampleTimer() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function stopAudioVisualizer() {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    pipelineRef.current?.destroy();
    pipelineRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setLevels(Array(20).fill(18));
    setSignalStatus((prev) => ({ db: -60, label: 'quiet', filterActive: prev.filterActive }));
  }

  async function startAudioVisualizer() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia(getClinicAudioConstraints());
      streamRef.current = stream;
      const pipeline = createClinicAudioPipeline({
        stream,
        noiseFilterEnabled,
      });
      pipelineRef.current = pipeline;

      const tick = (ts: number) => {
        const bars = pipeline.getLevels(20).map((v) => Math.max(14, Math.min(100, Math.round(v * 100))));
        setLevels(bars);
        // Throttle numeric dB badge updates (~8 Hz) for calm, crisp readability
        if (ts - lastStatusTickRef.current >= 120) {
          lastStatusTickRef.current = ts;
          setSignalStatus(pipeline.getSignalStatus());
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // Graceful fallback when mic analyser unavailable
    }
  }

  function handleToggleNoiseFilter() {
    setNoiseFilterEnabled((prev) => {
      const next = !prev;
      pipelineRef.current?.setNoiseFilterEnabled(next);
      setSignalStatus((curr) => ({ ...curr, filterActive: next }));
      return next;
    });
  }

  function stopMic() {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
    setListening(false);
    stopAudioVisualizer();
  }

  function startMic() {
    if (!supported) {
      toast(tr('voiceUnsupported'), 'warning');
      return;
    }
    // Pause sample auto-play so live mic and sample don't interleave
    clearSampleTimer();
    setSamplePlaying(false);

    const rec = createSpeechRecognizer({
      language: lang,
      continuous: true,
      onTranscript: (text, isFinal) => {
        if (isFinal) {
          const polished = cleanupTranscript(text);
          if (polished) setTranscript((prev) => `${prev}${prev ? ' ' : ''}${polished}`);
          setInterim('');
        } else {
          setInterim(text);
        }
      },
      onError: (code) => {
        if (code === 'not-allowed') {
          toast(lang === 'ne' ? 'माइक्रोफोन अनुमति चाहियो' : 'Microphone permission required', 'warning');
        }
        stopMic();
      },
      onEnd: () => {
        setListening(false);
        stopAudioVisualizer();
      },
    });
    if (!rec) return;
    recRef.current = rec;
    try {
      setListening(true);
      rec.start();
      void startAudioVisualizer();
    } catch {
      setListening(false);
    }
  }

  useEffect(() => {
    if (open) {
      setTranscript(initialTranscript);
      setInterim('');
      setAskedIds(new Set());
      setShowAllSuggestions(false);
      setSamplePlaying(false);
      setSampleIndex(0);
      clearSampleTimer();
    } else {
      stopMic();
      clearSampleTimer();
      setSamplePlaying(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTranscript]);

  // Escape key closes cleanly
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopMic();
        clearSampleTimer();
        setSamplePlaying(false);
        onClose(`${transcript}${interim ? ' ' + interim : ''}`.trim());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, transcript, interim]);

  // Sample visit auto-stepper loop
  useEffect(() => {
    if (!open || !samplePlaying) {
      clearSampleTimer();
      return;
    }
    if (sampleIndex >= SAMPLE_VISIT_STEPS.length) {
      setSamplePlaying(false);
      return;
    }

    const delay = sampleIndex === 0 ? 150 : STEP_INTERVAL_MS;
    timerRef.current = window.setTimeout(() => {
      const nextLine = SAMPLE_VISIT_STEPS[sampleIndex];
      if (nextLine) {
        setTranscript((prev) => `${prev}${prev ? '\n' : ''}${nextLine}`);
      }
      setSampleIndex((idx) => idx + 1);
    }, delay);

    return () => clearSampleTimer();
  }, [open, samplePlaying, sampleIndex]);

  useEffect(() => {
    return () => {
      stopMic();
      clearSampleTimer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const combinedText = `${transcript}${interim ? ' ' + interim : ''}`.trim();
  const live = useMemo(
    () => generateLiveVisitSuggestions(combinedText, store.allergies, lang),
    [combinedText, store.allergies, lang],
  );

  // Subtle auto-scroll transcript when lines stream in
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [transcript, interim]);

  if (!open) return null;

  const hasPenicillinAllergy = store.allergies.some((a) =>
    a.substance.toLowerCase().includes('penicillin') || a.substance.toLowerCase().includes('amox'),
  );
  const mentionsAmox = /amoxicillin/i.test(combinedText);

  function appendLine(text: string) {
    const clean = cleanupTranscript(text);
    if (!clean) return;
    setTranscript((prev) => `${prev}${prev ? '\n' : ''}${clean}`);
    setTypedLine('');
  }

  function handleToggleSamplePlay() {
    if (samplePlaying) {
      setSamplePlaying(false);
      return;
    }
    stopMic();
    if (sampleIndex >= SAMPLE_VISIT_STEPS.length) {
      setTranscript('');
      setSampleIndex(0);
    }
    setSamplePlaying(true);
  }

  function handleResetSample() {
    clearSampleTimer();
    setSamplePlaying(false);
    setSampleIndex(0);
    setTranscript('');
    setInterim('');
    setAskedIds(new Set());
  }

  function toggleAsked(id: string) {
    setAskedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const dangerCount = live.suggestions.filter((s) => s.severity === 'danger').length;
  const visibleLimit = Math.max(3, dangerCount);
  const visibleSuggestions = showAllSuggestions
    ? live.suggestions
    : live.suggestions.slice(0, visibleLimit);
  const hiddenCount = Math.max(0, live.suggestions.length - visibleSuggestions.length);
  const sampleDone = sampleIndex >= SAMPLE_VISIT_STEPS.length && !samplePlaying;
  const activeStatus = listening
    ? lang === 'ne'
      ? 'लाइभ माइक्रोफोन'
      : 'Mic Live'
    : samplePlaying
      ? lang === 'ne'
        ? `नमुना ${Math.min(sampleIndex + 1, SAMPLE_VISIT_STEPS.length)}/${SAMPLE_VISIT_STEPS.length}`
        : `Playing ${Math.min(sampleIndex + 1, SAMPLE_VISIT_STEPS.length)}/${SAMPLE_VISIT_STEPS.length}`
      : lang === 'ne'
        ? 'तयार'
        : 'Ready';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#0b1215] text-slate-100"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'ne' ? 'Live AI भेट सह-पाइलट' : 'Live AI Visit Co-Pilot'}
    >
      {/* Top Studio Header */}
      <header className="flex items-center justify-between border-b border-white/[0.08] bg-[#0e171b] px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              listening
                ? 'animate-pulse bg-rose-400'
                : samplePlaying
                  ? 'animate-pulse bg-[#14b8a6]'
                  : 'bg-[#14b8a6]'
            }`}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-sm font-semibold tracking-tight text-white">
                {lang === 'ne' ? 'Live AI भेट सह-पाइलट' : 'Live AI Visit Co-Pilot'}
              </h1>
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-teal-300">
                {activeStatus}
              </span>
              <span className="hidden rounded-full border border-white/[0.08] px-2 py-0.5 text-[10px] text-slate-400 sm:inline-block">
                {hasLiveKey ? 'Gemini + Rules' : lang === 'ne' ? 'अफलाइन नियम AI' : 'Offline Rules AI'}
              </span>
            </div>
            <p className="truncate text-[11px] text-slate-400">
              {lang === 'ne'
                ? 'निदान गर्दैन · मात्र सुरक्षा जाँच र स्मार्ट प्रश्न'
                : 'Non-diagnostic · live alerts & doctor questions'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            stopMic();
            clearSampleTimer();
            setSamplePlaying(false);
            onClose(combinedText);
          }}
          className="rounded-full border border-white/10 p-2 text-slate-300 transition hover:bg-white/[0.06] hover:text-white"
          aria-label={tr('close')}
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      {/* Main Split Studio */}
      <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 sm:p-6 lg:grid-cols-12">
        {/* LEFT: Controls + Transcript */}
        <section className="flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-[#111c21] p-4 sm:p-5 lg:col-span-7">
          {/* Live Allergy Banner */}
          {live.allergyAlerts.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-100">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              <div className="min-w-0">
                <p className="font-semibold">
                  {lang === 'ne' ? 'डाक्टरलाई तुरुन्त एलर्जीबारे बताउनुहोस्' : 'Tell your doctor about this allergy now'}
                </p>
                <p className="mt-0.5 text-rose-200/85">{live.allergyAlerts.join(' · ')}</p>
              </div>
            </div>
          )}

          {/* Compact Audio + Sample Visit Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0b1215]/70 px-4 py-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={listening ? stopMic : startMic}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition ${
                  listening
                    ? 'mic-pulse-rec bg-rose-500 text-white hover:bg-rose-600'
                    : 'bg-[#14b8a6] text-[#071316] hover:bg-teal-300'
                }`}
                aria-label={listening ? tr('stop') : tr('visitStart')}
              >
                {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>

              {/* Calm Waveform */}
              <div className="flex h-8 items-center gap-1" aria-hidden="true">
                {levels.map((pct, i) => (
                  <div
                    key={i}
                    className={`w-1 rounded-full transition-all duration-150 ${
                      listening
                        ? 'bg-[#14b8a6]'
                        : samplePlaying
                          ? 'bg-teal-400/70'
                          : 'bg-slate-600/50'
                    }`}
                    style={{
                      height: listening
                        ? `${pct}%`
                        : samplePlaying
                          ? `${26 + Math.abs(Math.sin((i + sampleIndex) * 0.9)) * 62}%`
                          : `${18 + Math.abs(Math.sin(i * 0.65)) * 22}%`,
                    }}
                  />
                ))}
              </div>
            </div>

            {/* 1-tap Play Sample Visit Stepper + Noise Filter Control */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleNoiseFilter}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition ${
                  noiseFilterEnabled
                    ? 'border-teal-400/35 bg-teal-400/10 text-teal-200 hover:bg-teal-400/15'
                    : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200'
                }`}
                title="HighPass 100Hz + LowPass 3400Hz + DynamicsCompressor"
              >
                <AudioLines className="h-3.5 w-3.5" />
                <span>
                  {lang === 'ne'
                    ? noiseFilterEnabled
                      ? 'शोर फिल्टर ON'
                      : 'शोर फिल्टर OFF'
                    : noiseFilterEnabled
                      ? 'Noise Filter ON'
                      : 'Filter OFF'}
                </span>
              </button>

              {listening && (
                <span
                  className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold tabular-nums ${
                    signalStatus.label === 'noisy_filtered'
                      ? 'border-amber-400/35 bg-amber-400/10 text-amber-200'
                      : signalStatus.label === 'clear'
                        ? 'border-emerald-400/35 bg-emerald-400/10 text-emerald-200'
                        : 'border-white/10 bg-white/[0.04] text-slate-300'
                  }`}
                >
                  {signalStatus.label === 'noisy_filtered'
                    ? 'Noisy · Filtered'
                    : signalStatus.label === 'clear'
                      ? 'Clear'
                      : 'Quiet'}{' '}
                  · {Math.round(signalStatus.db)} dB
                </span>
              )}

              <button
                type="button"
                onClick={handleToggleSamplePlay}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                  samplePlaying
                    ? 'border-teal-400/40 bg-teal-400/15 text-teal-200 hover:bg-teal-400/20'
                    : 'border-white/15 bg-white/[0.04] text-slate-100 hover:bg-white/[0.09]'
                }`}
              >
                {samplePlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>
                  {samplePlaying
                    ? lang === 'ne'
                      ? 'रोक्नुस्'
                      : 'Pause'
                    : sampleIndex > 0 && !sampleDone
                      ? lang === 'ne'
                        ? 'जारी राख्नुस्'
                        : 'Resume'
                      : sampleDone
                        ? lang === 'ne'
                          ? 'फेरि चलाउनुस्'
                          : 'Replay Sample'
                        : lang === 'ne'
                          ? 'नमुना भेट चलाउनुस्'
                          : 'Play Sample Visit'}
                </span>
              </button>

              {(sampleIndex > 0 || transcript) && (
                <button
                  type="button"
                  onClick={handleResetSample}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
                  aria-label="Reset transcript"
                  title="Reset"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Minimal Step Progress Indicator when sample is active/done */}
          {(samplePlaying || sampleIndex > 0) && (
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <div className="flex flex-1 gap-1.5">
                {SAMPLE_VISIT_STEPS.map((_, idx) => (
                  <div
                    key={idx}
                    className={`h-1 flex-1 rounded-full transition-colors ${
                      idx < sampleIndex
                        ? 'bg-[#14b8a6]'
                        : idx === sampleIndex && samplePlaying
                          ? 'animate-pulse bg-teal-400/50'
                          : 'bg-white/10'
                    }`}
                  />
                ))}
              </div>
              <span className="shrink-0 tabular-nums text-teal-300">
                {sampleDone
                  ? lang === 'ne'
                    ? '4/4 पूरा'
                    : '4/4 done'
                  : `${sampleIndex}/${SAMPLE_VISIT_STEPS.length}`}
              </span>
            </div>
          )}

          {/* Live Transcript Stream */}
          <div className="min-h-44 flex-1 overflow-y-auto rounded-xl border border-white/[0.06] bg-[#0b1215]/80 p-4">
            {combinedText ? (
              <div className="space-y-2">
                {transcript
                  .split('\n')
                  .filter(Boolean)
                  .map((line, i) => (
                    <p key={i} className="text-sm leading-relaxed text-slate-100">
                      {line}
                    </p>
                  ))}
                {interim && <p className="text-sm italic text-teal-300/90">{interim}</p>}
                <div ref={transcriptEndRef} />
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-slate-500">
                {lang === 'ne'
                  ? 'माइक थिच्नुहोस्, "नमुना भेट चलाउनुस्" दबाउनुहोस्, वा तल लाइन टाइप गर्नुहोस्।'
                  : 'Tap the mic, press Play Sample Visit to watch live extraction, or type a line below.'}
              </p>
            )}
          </div>

          {/* Honest note if Amoxicillin appears without a recorded Penicillin allergy */}
          {mentionsAmox && !hasPenicillinAllergy && (
            <p className="text-[11px] text-slate-400">
              {lang === 'ne'
                ? 'नोट: प्रोफाइलमा Penicillin एलर्जी राखिएको छैन — लाइभ एलर्जी चेतावनी जाँच्न Profile मा Penicillin थप्नुहोस्।'
                : 'Note: No Penicillin allergy is recorded in Profile — add one to trigger the live allergy conflict alert.'}
            </p>
          )}

          {/* Detected Medicine Pills */}
          {live.detectedMeds.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {live.detectedMeds.map((m) => (
                <span
                  key={m.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-teal-400/25 bg-teal-400/10 px-2.5 py-1 text-xs font-medium text-teal-200"
                >
                  <Pill className="h-3 w-3 text-[#14b8a6]" />
                  <span className="capitalize">{m.genericName ?? '—'}</span>
                  {m.strength && <span className="text-teal-300">{m.strength}</span>}
                  {m.company && <span className="text-slate-400">· {m.company}</span>}
                </span>
              ))}
            </div>
          )}

          {/* Manual Note Line Box */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              appendLine(typedLine);
            }}
            className="flex gap-2"
          >
            <input
              value={typedLine}
              onChange={(e) => setTypedLine(e.target.value)}
              placeholder={
                lang === 'ne'
                  ? 'कुराकानीको लाइन टाइप गर्नुहोस्...'
                  : 'Type a consultation line (updates alerts live)...'
              }
              className="flex-1 rounded-xl border border-white/10 bg-[#0b1215] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#14b8a6] focus:outline-none"
            />
            <button
              type="submit"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#14b8a6] text-[#071316] transition hover:bg-teal-300"
              aria-label="Add line"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </section>

        {/* RIGHT: Prioritized Live AI Suggestions (Top 3 + Expandable) */}
        <aside className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#111c21] p-4 sm:p-5 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <div>
              <h2 className="text-sm font-semibold text-white">
                {lang === 'ne' ? 'लाइभ AI सुझावहरू' : 'Live AI Suggestions'}
              </h2>
              <p className="text-[11px] text-slate-400">
                {lang === 'ne' ? 'सोधिसकेपछि टिक लगाउनुहोस्' : 'Tap to mark asked during visit'}
              </p>
            </div>
            <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-[11px] tabular-nums text-slate-300">
              {askedIds.size}/{live.suggestions.length}
            </span>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
            {visibleSuggestions.map((s) => {
              const asked = askedIds.has(s.id);
              const tone =
                s.severity === 'danger'
                  ? 'border-rose-400/35 bg-rose-500/10'
                  : s.severity === 'warning'
                    ? 'border-amber-400/30 bg-amber-500/[0.08]'
                    : 'border-white/[0.08] bg-white/[0.02]';
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleAsked(s.id)}
                  className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition hover:bg-white/[0.06] ${tone} ${
                    asked ? 'opacity-45' : ''
                  }`}
                >
                  <div
                    className={`mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border ${
                      asked
                        ? 'border-[#14b8a6] bg-[#14b8a6] text-[#071316]'
                        : s.severity === 'danger'
                          ? 'border-rose-300/70 text-rose-300'
                          : s.severity === 'warning'
                            ? 'border-amber-300/70 text-amber-300'
                            : 'border-white/25 text-transparent'
                    }`}
                  >
                    {asked ? (
                      <Check className="h-3 w-3" />
                    ) : s.severity !== 'info' ? (
                      <AlertTriangle className="h-2.5 w-2.5" />
                    ) : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={`text-xs font-semibold text-white ${asked ? 'line-through' : ''}`}>
                      {lang === 'ne' ? s.titleNe : s.titleEn}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                      {lang === 'ne' ? s.detailNe : s.detailEn}
                    </p>
                  </div>
                </button>
              );
            })}

            {live.suggestions.length > visibleLimit && (
              <button
                type="button"
                onClick={() => setShowAllSuggestions((v) => !v)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] py-2 text-xs font-medium text-teal-300 transition hover:bg-white/[0.04]"
              >
                {showAllSuggestions ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    <span>{lang === 'ne' ? 'कम देखाउनुस्' : 'Show fewer'}</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    <span>
                      {lang === 'ne'
                        ? `थप प्रश्नहरू (${hiddenCount})`
                        : `More questions (${hiddenCount})`}
                    </span>
                  </>
                )}
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={!combinedText}
            onClick={() => {
              stopMic();
              clearSampleTimer();
              setSamplePlaying(false);
              onFinishAndExtract(combinedText);
            }}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#14b8a6] py-3 text-sm font-semibold text-[#071316] transition hover:bg-teal-300 disabled:opacity-35"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            <span>{tr('visitStopExtract')}</span>
          </button>
        </aside>
      </div>
    </div>
  );
}
