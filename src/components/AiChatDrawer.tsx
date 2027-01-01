import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { answerRagChatQuery, type RagChatCitation, type RagChatResult } from '../lib/ai';
import { getSuggestedRagQuestions } from '../lib/rag';
import { cleanupTranscript } from '../lib/audioFilter';
import { createSpeechRecognizer, isSpeechRecognitionSupported, speakText, stopSpeaking } from '../lib/voice';

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  result?: RagChatResult;
}

const SOURCE_LABEL: Record<RagChatCitation['sourceType'], { en: string; ne: string; cls: string }> = {
  my_record: {
    en: 'My Card',
    ne: 'मेरो कार्ड',
    cls: 'border-teal-200 bg-teal-50 text-teal-800',
  },
  nepal_catalog: {
    en: 'Nepal Catalog',
    ne: 'नेपाल सूची',
    cls: 'border-slate-200 bg-slate-50 text-slate-700',
  },
  health_guide: {
    en: 'Health Guide',
    ne: 'स्वास्थ्य गाइड',
    cls: 'border-amber-200 bg-amber-50 text-amber-900',
  },
};

/**
 * One-Tap Grounded RAG Chat Drawer (works offline!).
 * Rendered directly inside AppShell (outside .view-enter) so fixed positioning is always viewport-anchored.
 */
export function AiChatDrawer() {
  const {
    store,
    lang,
    tr,
    aiChatOpen,
    setAiChatOpen,
    aiChatSeed,
    setCameraAskOpen,
    openWhatsAppPrompt,
    toast,
  } = useApp();

  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [openCitationKey, setOpenCitationKey] = useState<string | null>(null);

  const recRef = useRef<ReturnType<typeof createSpeechRecognizer>>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const lastSeedRef = useRef('');
  const supported = isSpeechRecognitionSupported();

  const suggestions = useMemo(
    () => getSuggestedRagQuestions(store.medicines, store.allergies, lang),
    [store.medicines, store.allergies, lang],
  );

  function stopMic() {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
    setListening(false);
  }

  async function askQuestion(rawQuery: string) {
    const clean = cleanupTranscript(rawQuery);
    if (!clean || busy) return;
    setInput('');
    const userTurn: ChatTurn = { id: `u-${Date.now()}`, role: 'user', text: clean };
    setMessages((prev) => [...prev, userTurn]);
    setBusy(true);
    try {
      const res = await answerRagChatQuery({
        query: clean,
        store: {
          medicines: store.medicines,
          allergies: store.allergies,
          visits: store.visits,
          packChecks: store.packChecks,
        },
        lang,
      });
      const aiTurn: ChatTurn = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: res.answer,
        result: res,
      };
      setMessages((prev) => [...prev, aiTurn]);
    } finally {
      setBusy(false);
    }
  }

  // Trigger seeded prompt automatically if opened via openChatWithPrompt(q)
  useEffect(() => {
    if (aiChatOpen && aiChatSeed && aiChatSeed !== lastSeedRef.current) {
      lastSeedRef.current = aiChatSeed;
      void askQuestion(aiChatSeed);
    }
    if (!aiChatOpen) {
      lastSeedRef.current = '';
      stopMic();
      stopSpeaking();
      setSpeakingId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiChatOpen, aiChatSeed]);

  useEffect(() => {
    if (!aiChatOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopMic();
        stopSpeaking();
        setAiChatOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [aiChatOpen, setAiChatOpen]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  useEffect(() => {
    return () => {
      stopMic();
      stopSpeaking();
    };
  }, []);

  if (!aiChatOpen) return null;

  function toggleVoiceInput() {
    if (listening) {
      stopMic();
      return;
    }
    if (!supported) {
      toast(tr('voiceUnsupported'), 'warning');
      return;
    }
    const rec = createSpeechRecognizer({
      language: lang,
      continuous: false,
      onTranscript: (text, isFinal) => {
        setInput(cleanupTranscript(text));
        if (isFinal) {
          stopMic();
          const cleaned = cleanupTranscript(text);
          if (cleaned) void askQuestion(cleaned);
        }
      },
      onError: () => stopMic(),
      onEnd: () => setListening(false),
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

  function handleListen(turn: ChatTurn) {
    if (speakingId === turn.id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    stopSpeaking();
    setSpeakingId(turn.id);
    speakText(turn.text, lang);
    // Clear indicator after approximate reading time (never blocks)
    const estMs = Math.min(18000, Math.max(2500, turn.text.length * 65));
    window.setTimeout(() => {
      setSpeakingId((curr) => (curr === turn.id ? null : curr));
    }, estMs);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end bg-slate-950/45 backdrop-blur-[2px] sm:items-stretch"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'ne' ? 'AI स्वास्थ्य सहायक च्याट' : 'Ask SwasthyaSathi AI Chat'}
    >
      <div className="modal-enter flex h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-slate-200/80 bg-white shadow-2xl sm:h-full sm:max-w-md sm:rounded-none sm:border-l">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white">
              <Sparkles className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-slate-900">
                {lang === 'ne' ? 'औषधिबारे सोध्नुहोस्' : 'Ask About Your Medicines'}
              </h2>
              <p className="truncate text-[11px] text-slate-500">
                {lang === 'ne'
                  ? 'तपाईंको कार्ड + नेपाल गाइडबाट मात्र उत्तर · अफलाइन चल्छ'
                  : 'Cited from your card & Nepal guide · works offline'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopMic();
              stopSpeaking();
              setAiChatOpen(false);
            }}
            className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label={tr('close')}
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* One-tap Camera shortcut */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
            <ShieldCheck className="h-3.5 w-3.5 text-teal-700" />
            {lang === 'ne' ? 'निदान वा डोज परिवर्तन गर्दैन' : 'Non-diagnostic · cited sources only'}
          </span>
          <button
            type="button"
            onClick={() => {
              stopMic();
              stopSpeaking();
              setAiChatOpen(false);
              setCameraAskOpen(true);
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-teal-200 bg-white px-3 py-1 text-[11px] font-semibold text-teal-800 transition hover:bg-teal-50"
          >
            <Camera className="h-3 w-3" />
            <span>{lang === 'ne' ? 'पत्ता देखाएर' : 'Show strip'}</span>
          </button>
        </div>

        {/* Conversation */}
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {messages.length === 0 ? (
            <div className="space-y-3 py-2">
              <p className="text-xs leading-relaxed text-slate-500">
                {lang === 'ne'
                  ? 'तलको कुनै प्रश्न थिच्नुहोस् वा नेपाली/अंग्रेजीमा सोध्नुहोस्:'
                  : 'Tap a quick question or ask in Nepali or English:'}
              </p>
              <div className="flex flex-col gap-2">
                {suggestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void askQuestion(q)}
                    className="rounded-2xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-left text-xs font-medium text-slate-800 transition hover:border-teal-300 hover:bg-teal-50/40"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((turn) => (
              <div
                key={turn.id}
                className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                    turn.role === 'user'
                      ? 'bg-teal-700 text-white'
                      : turn.result?.abstained
                        ? 'border border-amber-200 bg-amber-50/70 text-amber-950'
                        : 'border border-slate-200/80 bg-slate-50/80 text-slate-800'
                  }`}
                >
                  <p>{turn.text}</p>

                  {turn.role === 'assistant' && turn.result && (
                    <div className="mt-2.5 space-y-2 border-t border-slate-200/60 pt-2">
                      {/* Clickable source citations */}
                      {turn.result.citations.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap gap-1.5">
                            {turn.result.citations.map((cit) => {
                              const key = `${turn.id}-${cit.id}`;
                              const isOpen = openCitationKey === key;
                              const meta = SOURCE_LABEL[cit.sourceType];
                              return (
                                <button
                                  key={key}
                                  type="button"
                                  onClick={() => setOpenCitationKey(isOpen ? null : key)}
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${meta.cls}`}
                                >
                                  <span>{lang === 'ne' ? meta.ne : meta.en}</span>
                                  <span className="max-w-28 truncate font-normal opacity-85">
                                    · {cit.title}
                                  </span>
                                  {isOpen ? (
                                    <ChevronUp className="h-2.5 w-2.5" />
                                  ) : (
                                    <ChevronDown className="h-2.5 w-2.5" />
                                  )}
                                </button>
                              );
                            })}
                          </div>

                          {turn.result.citations.map((cit) => {
                            const key = `${turn.id}-${cit.id}`;
                            if (openCitationKey !== key) return null;
                            return (
                              <div
                                key={`${key}-snippet`}
                                className="rounded-xl border border-slate-200/80 bg-white p-2.5 text-[11px] text-slate-600"
                              >
                                <p className="font-semibold text-slate-900">
                                  {cit.title}{' '}
                                  <span className="font-normal text-slate-400">
                                    (BM25 {cit.score})
                                  </span>
                                </p>
                                <p className="mt-1 leading-relaxed">{cit.snippet}</p>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Listen aloud + Ask Doctor WhatsApp row */}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => handleListen(turn)}
                          className="inline-flex items-center gap-1 rounded-full border border-slate-200/80 bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          {speakingId === turn.id ? (
                            <>
                              <VolumeX className="h-3 w-3 text-rose-600" />
                              <span>{tr('stop')}</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="h-3 w-3 text-teal-700" />
                              <span>{tr('listen')}</span>
                            </>
                          )}
                        </button>

                        {turn.result.shouldSuggestDoctor && (
                          <button
                            type="button"
                            onClick={() =>
                              openWhatsAppPrompt({
                                reason: 'manual_question',
                                shortSummary: turn.text.slice(0, 160),
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-700 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-emerald-800"
                          >
                            <MessageCircle className="h-3 w-3" />
                            <span>{lang === 'ne' ? 'डाक्टरलाई सोध्नुस्' : 'Ask doctor'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}

          {busy && (
            <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
              <span>{lang === 'ne' ? 'तपाईंको कार्ड र गाइड खोज्दै...' : 'Checking your card & Nepal guide...'}</span>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Input bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askQuestion(input);
          }}
          className="flex items-center gap-2 border-t border-slate-100 bg-white px-4 py-3"
        >
          <button
            type="button"
            onClick={toggleVoiceInput}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition ${
              listening
                ? 'mic-pulse-rec bg-rose-600 text-white'
                : 'border border-slate-200/80 bg-slate-50 text-teal-700 hover:bg-teal-50'
            }`}
            aria-label={listening ? tr('stop') : tr('navVoice')}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              lang === 'ne' ? 'नेपाली वा अंग्रेजीमा सोध्नुस्...' : 'Ask in Nepali or English...'
            }
            className="flex-1 rounded-full border border-slate-200/80 bg-slate-50/70 px-4 py-2.5 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={!input.trim() || busy}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-700 text-white transition hover:bg-teal-800 disabled:opacity-40"
            aria-label="Send"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
