import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  createSpeechRecognizer,
  getQuickVoiceCommands,
  getVoiceTargetLabel,
  isSpeechRecognitionSupported,
  type VoiceTrace,
} from '../lib/voice';

function ChoreographyPill({
  trace,
  lang,
  onDismiss,
}: {
  trace: VoiceTrace;
  lang: 'ne' | 'en';
  onDismiss: () => void;
}) {
  const stepOrder = ['heard', 'matching', 'highlight', 'confirm', 'executed'] as const;
  const idx = trace.step === 'unknown' ? -1 : stepOrder.indexOf(trace.step);

  const heardDone = true;
  const matchDone = trace.step === 'highlight' || trace.step === 'confirm' || trace.step === 'executed';
  const matchActive = trace.step === 'matching';
  const actionDone = trace.step === 'executed';
  const actionPendingConfirm = trace.step === 'confirm';
  const actionActive = trace.step === 'highlight';
  const isUnknown = trace.step === 'unknown';

  const badgeText = isUnknown
    ? lang === 'ne'
      ? 'मेल खाएन'
      : 'Not matched'
    : actionDone
      ? lang === 'ne'
        ? 'पूरा भयो'
        : 'Done'
      : actionPendingConfirm
        ? lang === 'ne'
          ? 'पुष्टि बाँकी'
          : 'Confirm'
        : lang === 'ne'
          ? 'चल्दै...'
          : 'Running';

  const badgeClass = isUnknown
    ? 'bg-amber-50 text-amber-800 border-amber-200/80'
    : actionDone
      ? 'bg-teal-50 text-teal-800 border-teal-200/80'
      : actionPendingConfirm
        ? 'bg-amber-50 text-amber-800 border-amber-200/80'
        : 'bg-slate-100 text-slate-700 border-slate-200/80';

  const targetLabel = getVoiceTargetLabel(trace.targetId, lang);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-auto mb-2 rounded-2xl border border-slate-200/90 bg-white/95 px-3.5 py-2.5 shadow-lg backdrop-blur-md transition-all"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badgeClass}`}>
            {badgeText}
          </span>
          <p className="truncate text-xs font-medium text-slate-700">“{trace.transcript}”</p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          aria-label={lang === 'ne' ? 'बन्द' : 'Dismiss'}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Live 3-step choreography rail: Heard -> Matched -> Action */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
        <StepChip
          label={lang === 'ne' ? 'सुनियो' : 'Heard'}
          state={heardDone ? 'done' : 'idle'}
        />
        <ArrowRight className="h-3 w-3 text-slate-300" />
        <StepChip
          label={lang === 'ne' ? 'मिल्यो' : 'Matched'}
          state={isUnknown ? 'error' : matchDone ? 'done' : matchActive ? 'active' : 'idle'}
        />
        <ArrowRight className="h-3 w-3 text-slate-300" />
        <StepChip
          label={lang === 'ne' ? 'कार्य' : 'Action'}
          state={
            isUnknown
              ? 'idle'
              : actionDone
                ? 'done'
                : actionPendingConfirm
                  ? 'confirm'
                  : actionActive
                    ? 'active'
                    : 'idle'
          }
        />

        {targetLabel && !isUnknown && (
          <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
            <span>→</span>
            <span>{targetLabel}</span>
          </span>
        )}
      </div>

      {trace.matchedLabel && idx !== 0 && (
        <p className={`mt-1.5 text-xs ${isUnknown ? 'text-amber-800' : 'font-medium text-slate-900'}`}>
          {trace.matchedLabel}
        </p>
      )}
    </div>
  );
}

function StepChip({
  label,
  state,
}: {
  label: string;
  state: 'idle' | 'active' | 'done' | 'confirm' | 'error';
}) {
  const cls =
    state === 'done'
      ? 'bg-teal-50 text-teal-800 border-teal-200/80'
      : state === 'active'
        ? 'bg-slate-900 text-white border-slate-900'
        : state === 'confirm'
          ? 'bg-amber-50 text-amber-800 border-amber-200/80'
          : state === 'error'
            ? 'bg-rose-50 text-rose-700 border-rose-200/80'
            : 'bg-slate-50 text-slate-400 border-slate-200/70';

  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium transition-colors ${cls}`}>
      {state === 'done' && <CheckCircle2 className="h-3 w-3 text-teal-600" />}
      {state === 'active' && <Loader2 className="h-3 w-3 animate-spin" />}
      {state === 'confirm' && <ShieldCheck className="h-3 w-3 text-amber-600" />}
      {state === 'error' && <AlertCircle className="h-3 w-3 text-rose-600" />}
      <span>{label}</span>
    </span>
  );
}

export function VoiceBar() {
  const {
    voiceOpen,
    setVoiceOpen,
    setLiveVisitOpen,
    liveVisitOpen,
    aiModalOpen,
    lang,
    tr,
    online,
    handleVoiceTranscript,
    pendingVoiceAction,
    confirmPendingVoiceAction,
    cancelPendingVoiceAction,
    voiceTrace,
    clearVoiceTrace,
    voiceMuted,
    setVoiceMuted,
  } = useApp();

  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [manualText, setManualText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const recRef = useRef<ReturnType<typeof createSpeechRecognizer>>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const supported = isSpeechRecognitionSupported();

  // Abort active mic safely on unmount
  useEffect(() => {
    return () => {
      try {
        recRef.current?.abort();
      } catch {
        // ignore
      }
    };
  }, []);

  // Keyboard shortcuts: Ctrl+K / Cmd+K or Alt+V toggles VoiceBar; Escape closes when active
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (((e.ctrlKey || e.metaKey) && key === 'k') || (e.altKey && key === 'v')) {
        e.preventDefault();
        setVoiceOpen(!voiceOpen);
        return;
      }
      if (e.key === 'Escape' && !liveVisitOpen && !aiModalOpen) {
        if (pendingVoiceAction) {
          e.preventDefault();
          cancelPendingVoiceAction();
        } else if (voiceOpen) {
          e.preventDefault();
          try {
            recRef.current?.stop();
          } catch {
            // ignore
          }
          recRef.current = null;
          setListening(false);
          setVoiceOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [aiModalOpen, cancelPendingVoiceAction, liveVisitOpen, pendingVoiceAction, setVoiceOpen, voiceOpen]);

  // Autofocus command box when drawer opens for fast keyboard/demo control
  useEffect(() => {
    if (voiceOpen) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(timer);
    }
  }, [voiceOpen]);

  function stopMic() {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
    setListening(false);
  }

  function startMic() {
    setErrorMsg(null);
    if (!supported) {
      setErrorMsg(tr('voiceUnsupported'));
      return;
    }
    const rec = createSpeechRecognizer({
      language: lang,
      continuous: false,
      onTranscript: (text, isFinal) => {
        setInterim(text);
        if (isFinal) {
          handleVoiceTranscript(text, { fromMic: true });
          setInterim('');
        }
      },
      onError: (code) => {
        setListening(false);
        if (code === 'not-allowed') {
          setErrorMsg(lang === 'ne' ? 'माइक्रोफोन अनुमति दिनुस्' : 'Microphone permission denied');
        } else if (code === 'network') {
          setErrorMsg(
            lang === 'ne'
              ? 'ब्राउजर आवाज सेवामा इन्टरनेट छैन — तल लेख्नुस् वा ट्याप गर्नुस्'
              : 'Browser speech service offline — type command below or tap',
          );
        } else if (code !== 'no-speech' && code !== 'aborted') {
          setErrorMsg(code);
        }
      },
      onEnd: () => {
        setListening(false);
      },
    });
    if (!rec) return;
    recRef.current = rec;
    try {
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  }

  function submitTyped(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = manualText.trim();
    if (!cleaned) return;
    handleVoiceTranscript(cleaned, { fromMic: false });
    setManualText('');
  }

  if (!voiceOpen && !pendingVoiceAction && !voiceTrace) return null;

  const quickChips = getQuickVoiceCommands(lang);
  const extractedAllergy =
    pendingVoiceAction?.match.action.kind === 'add_allergy'
      ? pendingVoiceAction.match.action.substance
      : null;

  return (
    <div className="no-print pointer-events-none fixed inset-x-0 bottom-20 z-40 px-3 md:bottom-5 md:left-60 md:right-0">
      <div className="mx-auto w-full max-w-xl">
        {/* Live floating action choreography pill (persists briefly even after navigation closes the drawer) */}
        {voiceTrace && !pendingVoiceAction && (
          <ChoreographyPill trace={voiceTrace} lang={lang} onDismiss={clearVoiceTrace} />
        )}

        {/* Confirmation sheet for every write/state-changing voice command */}
        {pendingVoiceAction && (
          <div className="pointer-events-auto mb-2.5 rounded-3xl border border-teal-200/90 bg-white/98 p-4 shadow-xl backdrop-blur-md">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-700">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[11px] font-medium text-slate-500">
                    {lang === 'ne' ? 'डेटा बदल्नु अघि पुष्टि गर्नुहोस्' : 'Confirmation required before changing data'}
                  </p>
                  <p className="text-xs font-medium text-teal-700">“{pendingVoiceAction.transcript}”</p>
                </div>
              </div>
              <button
                type="button"
                onClick={cancelPendingVoiceAction}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label={tr('cancel')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2.5 text-sm font-semibold text-slate-900">
              {tr('voiceConfirmPrompt')}{' '}
              <span className="text-teal-700">
                {lang === 'ne' ? pendingVoiceAction.match.labelNe : pendingVoiceAction.match.labelEn}
              </span>
            </p>
            {extractedAllergy && (
              <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                {lang === 'ne' ? 'पहिचान गरिएको पदार्थ:' : 'Extracted substance:'}{' '}
                <strong className="text-slate-900">{extractedAllergy}</strong>
              </p>
            )}
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={confirmPendingVoiceAction}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800"
              >
                <Check className="h-4 w-4" />
                {tr('yes')}
              </button>
              <button
                type="button"
                onClick={cancelPendingVoiceAction}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
                {tr('no')}
              </button>
            </div>
          </div>
        )}

        {/* Voice Command Drawer */}
        {voiceOpen && (
          <div className="pointer-events-auto rounded-3xl border border-slate-200/90 bg-white/95 p-4 shadow-2xl backdrop-blur-md">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={listening ? stopMic : startMic}
                  className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition ${
                    listening ? 'mic-pulse bg-rose-600 hover:bg-rose-700' : 'bg-teal-700 hover:bg-teal-800'
                  }`}
                  aria-label={listening ? tr('stop') : tr('navVoice')}
                >
                  {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                </button>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="whitespace-nowrap text-sm font-semibold text-slate-900">
                      {listening ? tr('voiceListening') : tr('navVoice')}
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                      {!online && <WifiOff className="h-3 w-3" />}
                      {tr('voiceOfflineBadge')}
                    </span>
                  </div>
                  <p className="truncate text-xs text-slate-500">
                    {interim
                      ? `“${interim}”`
                      : lang === 'ne'
                        ? 'नेपाली वा English आदेश बोल्नुस्'
                        : 'Speak or type Nepali / English'}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setVoiceMuted(!voiceMuted)}
                  className="shrink-0 rounded-full p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                  aria-label={voiceMuted ? 'Unmute voice feedback' : 'Mute voice feedback'}
                  title={voiceMuted ? (lang === 'ne' ? 'आवाज चालु' : 'Unmute feedback') : lang === 'ne' ? 'मौन' : 'Mute feedback'}
                >
                  {voiceMuted ? <VolumeX className="h-4 w-4 text-slate-400" /> : <Volume2 className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopMic();
                    setVoiceOpen(false);
                    setLiveVisitOpen(true);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-teal-200/80 bg-teal-50 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 transition hover:bg-teal-100"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>Live AI</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopMic();
                    setVoiceOpen(false);
                  }}
                  className="shrink-0 rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                  aria-label={tr('close')}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {errorMsg && (
              <p className="mt-2 rounded-xl border border-amber-200/70 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
                {errorMsg}
              </p>
            )}

            {/* Strictly 5 highest-value bilingual quick command chips */}
            <div className="no-scrollbar mt-3 flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 pr-2">
              {quickChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => handleVoiceTranscript(chip, { fromMic: false })}
                  className="shrink-0 whitespace-nowrap rounded-full border border-slate-200/90 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition hover:border-teal-300 hover:bg-teal-50 hover:text-teal-800 sm:px-3 sm:text-xs"
                >
                  {chip}
                </button>
              ))}
            </div>

            <form onSubmit={submitTyped} className="mt-2.5 flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  ref={inputRef}
                  type="text"
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                  placeholder={tr('voiceHint')}
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 py-2 pl-3.5 pr-14 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none"
                />
                <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 items-center rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-400 sm:inline-flex">
                  Ctrl+K
                </kbd>
              </div>
              <button
                type="submit"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white transition hover:bg-slate-700"
                aria-label="Send command"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
