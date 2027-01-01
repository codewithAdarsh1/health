import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Maximize2,
  MessageCircle,
  Mic,
  MicOff,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { extractVisitFromTranscript } from '../lib/extractor';
import { runAiVisitAssistant, type AiAssistResult } from '../lib/ai';
import { createSpeechRecognizer, isSpeechRecognitionSupported } from '../lib/voice';
import type { Medicine, VisitDraftMedicine, VisitRecord } from '../lib/schemas';
import { makeId } from '../lib/store';
import { ConfidenceBadge } from '../components/StatusBadge';
import { formatShortDateTime } from '../lib/time';
import { formatDoctorDisplayName } from '../lib/whatsapp';

export function VisitView() {
  const {
    store,
    lang,
    tr,
    saveVisit,
    setConsent,
    openWhatsAppPrompt,
    setLiveVisitOpen,
    setAiModalOpen,
    toast,
    autoStartVisitToken,
  } = useApp();

  const recordingConsent = store.consents.find((c) => c.type === 'recording')?.granted ?? false;
  const [consentGiven, setConsentGiven] = useState(recordingConsent);
  const [recording, setRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interim, setInterim] = useState('');
  const [plainSummary, setPlainSummary] = useState<string | null>(null);
  const [warningSigns, setWarningSigns] = useState<string[]>([]);
  const [followUp, setFollowUp] = useState<string | null>(null);
  const [draftMeds, setDraftMeds] = useState<VisitDraftMedicine[]>([]);
  const [hasExtracted, setHasExtracted] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<AiAssistResult | null>(null);
  const [expandedVisitId, setExpandedVisitId] = useState<string | null>(null);

  const recRef = useRef<ReturnType<typeof createSpeechRecognizer>>(null);
  const supported = isSpeechRecognitionSupported();
  const lastTokenRef = useRef(0);

  async function runExtraction(textToUse: string) {
    const out = extractVisitFromTranscript(textToUse);
    setPlainSummary(out.plainSummary);
    setWarningSigns(out.warningSigns);
    setFollowUp(out.followUp);
    setDraftMeds(out.medicines);
    setHasExtracted(true);
    setAiBusy(true);
    try {
      const res = await runAiVisitAssistant({
        transcript: textToUse,
        allergies: store.allergies,
        language: lang,
      });
      setAiResult(res);
      if (!out.plainSummary && res.plainSummary) {
        setPlainSummary(res.plainSummary);
      }
    } finally {
      setAiBusy(false);
    }
  }

  const extractRef = useRef(runExtraction);
  extractRef.current = runExtraction;

  useEffect(() => {
    return () => {
      try {
        recRef.current?.abort();
      } catch {
        // ignore
      }
    };
  }, []);

  // Hydrate transcript sent from full-screen Live AI Visit Co-Pilot
  useEffect(() => {
    function applyPending(text: string) {
      const clean = text.trim();
      if (!clean) return;
      setTranscript(clean);
      void extractRef.current(clean);
      try {
        sessionStorage.removeItem('swasthyasathi_pending_visit_transcript');
      } catch {
        // ignore
      }
    }

    try {
      const stored = sessionStorage.getItem('swasthyasathi_pending_visit_transcript');
      if (stored) applyPending(stored);
    } catch {
      // ignore
    }

    const onEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<string>).detail;
      if (typeof detail === 'string' && detail.trim()) applyPending(detail);
    };
    window.addEventListener('swasthyasathi:visit-transcript', onEvent);
    return () => window.removeEventListener('swasthyasathi:visit-transcript', onEvent);
  }, []);

  function startRecording() {
    if (!consentGiven) {
      toast(lang === 'ne' ? 'पहिले सहमति टिक लगाउनुस्' : 'Confirm consent toggle first', 'warning');
      return;
    }
    setConsent('recording', true);
    if (!supported) {
      toast(tr('voiceUnsupported'), 'warning');
      return;
    }
    const rec = createSpeechRecognizer({
      language: lang,
      continuous: true,
      onTranscript: (text, isFinal) => {
        if (isFinal) {
          setTranscript((prev) => `${prev}${prev ? ' ' : ''}${text}`);
          setInterim('');
        } else {
          setInterim(text);
        }
      },
      onError: (code) => {
        setRecording(false);
        if (code === 'not-allowed') {
          toast(lang === 'ne' ? 'माइक्रोफोन अनुमति चाहियो' : 'Microphone permission required', 'warning');
        }
      },
      onEnd: () => {
        setRecording(false);
      },
    });
    if (!rec) return;
    recRef.current = rec;
    try {
      setRecording(true);
      rec.start();
    } catch {
      setRecording(false);
    }
  }

  useEffect(() => {
    if (autoStartVisitToken > 0 && autoStartVisitToken !== lastTokenRef.current) {
      lastTokenRef.current = autoStartVisitToken;
      if (consentGiven && !recording) startRecording();
    }
  });

  function stopAndExtract() {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
    setRecording(false);
    const combined = `${transcript}${interim ? ' ' + interim : ''}`.trim();
    if (interim) {
      setTranscript(combined);
      setInterim('');
    }
    void runExtraction(combined);
  }

  function updateDraftMed(id: string, patch: Partial<VisitDraftMedicine>) {
    setDraftMeds((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }

  function handleSaveVisit() {
    const now = new Date().toISOString();
    const visitId = makeId();
    const confirmedMeds: Medicine[] = draftMeds
      .filter((d) => d.genericName && d.strength)
      .map((d) => ({
        id: makeId(),
        visitId,
        genericName: d.genericName!.toLowerCase(),
        strength: d.strength!,
        releaseType: d.releaseType,
        form: d.form,
        brand: d.brand,
        company: d.company,
        purpose: d.purpose,
        dose: d.dose ?? 'Confirm dose',
        schedule: {
          times: d.times.length > 0 ? d.times : ['08:00'],
          days: d.days,
        },
        durationDays: d.durationDays,
        sideEffects: [],
        ingredients: [d.genericName!.toLowerCase()],
        source: 'visit_confirmed',
        needsDoctorCheck: d.band !== 'high',
        status: 'active',
        createdAt: now,
        updatedAt: now,
      }));

    const visit: VisitRecord = {
      id: visitId,
      doctorName: store.profile.doctor?.name ?? null,
      consentGiven,
      transcript: transcript.trim(),
      plainSummary,
      warningSigns,
      followUp,
      extractedMedicines: draftMeds,
      extractionMode: 'offline_rules',
      status: 'saved',
      createdAt: now,
      savedAt: now,
    };

    saveVisit(visit, confirmedMeds);
    toast(
      lang === 'ne'
        ? `भेट सुरक्षित भयो (${confirmedMeds.length} औषधि थपियो)`
        : `Visit saved (${confirmedMeds.length} meds added)`,
      'success',
    );
    setTranscript('');
    setPlainSummary(null);
    setWarningSigns([]);
    setFollowUp(null);
    setDraftMeds([]);
    setHasExtracted(false);
    setAiResult(null);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">{tr('visitTitle')}</h1>
          <p className="mt-1 text-xs text-slate-500">{tr('visitSubtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => setLiveVisitOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#0b1215] px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
        >
          <Maximize2 className="h-3.5 w-3.5 text-[#14b8a6]" />
          <span>{lang === 'ne' ? 'Live Visit AI' : 'Live Visit AI'}</span>
        </button>
      </div>

      {/* Minimal single-screen recorder card */}
      <section className="space-y-4 rounded-2xl border border-slate-200/75 bg-white p-5">
        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200/75 bg-slate-50/70 px-3.5 py-2.5 text-xs font-medium text-slate-700">
          <input
            type="checkbox"
            checked={consentGiven}
            onChange={(e) => {
              setConsentGiven(e.target.checked);
              setConsent('recording', e.target.checked);
            }}
            className="h-4 w-4 rounded border-slate-300 text-teal-700"
          />
          <span>{tr('visitConsentLabel')}</span>
        </label>

        {/* Clean centered record trigger */}
        <div className="flex flex-col items-center py-3">
          <button
            type="button"
            onClick={recording ? stopAndExtract : startRecording}
            disabled={!consentGiven}
            className={`relative flex h-18 w-18 items-center justify-center rounded-full text-white transition disabled:opacity-35 ${
              recording
                ? 'mic-pulse-rec bg-rose-600 hover:bg-rose-700'
                : 'bg-teal-700 hover:bg-teal-800'
            }`}
            aria-label={recording ? tr('visitStopExtract') : tr('visitStart')}
          >
            {recording ? <MicOff className="h-7 w-7" /> : <Mic className="h-7 w-7" />}
          </button>
          <p className="mt-3 text-xs font-semibold text-slate-800">
            {recording ? tr('visitStopExtract') : tr('visitStart')}
          </p>
          {interim && <p className="mt-1 text-xs italic text-teal-700">“{interim}”</p>}
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="text-xs font-medium text-slate-600">{tr('visitTranscript')}</label>
            <button
              type="button"
              onClick={() =>
                setTranscript(
                  'Tab Carbamazepine 200 mg SR 1-0-1 for 30 days by Novartis. Tab Methotrexate 7.5 mg once a week Sunday. Warning: return if rash or dizziness. Follow up after 4 weeks.',
                )
              }
              className="text-[11px] font-semibold text-teal-700 hover:underline"
            >
              {lang === 'ne' ? 'नमुना कुराकानी राख्नुस्' : 'Insert sample'}
            </button>
          </div>
          <textarea
            rows={4}
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder={
              lang === 'ne'
                ? 'यहाँ कुराकानी लेखिनेछ — वा आफैं टाइप/पेस्ट गर्नुस्।'
                : 'Live transcript appears here — or type/paste consultation notes.'
            }
            className="w-full rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 text-sm leading-relaxed focus:border-teal-600 focus:bg-white focus:outline-none"
          />
        </div>

        <button
          type="button"
          disabled={!transcript.trim() || aiBusy}
          onClick={() => void runExtraction(transcript)}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
        >
          {aiBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          <span>{tr('visitExtractNow')}</span>
        </button>
      </section>

      {/* AI Assistant summary & suggested follow-up questions */}
      {aiResult && (
        <section className="space-y-2.5 rounded-2xl border border-teal-200/80 bg-teal-50/40 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-teal-950">
              <Sparkles className="h-3.5 w-3.5 text-teal-700" />
              {lang === 'ne' ? 'AI सारांश र प्रश्नहरू' : 'AI Summary & Suggested Questions'}
            </span>
            <button
              type="button"
              onClick={() => setAiModalOpen(true)}
              className="rounded-full border border-teal-200/80 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-teal-800 transition hover:bg-teal-50"
            >
              {aiResult.engine} · {aiResult.latencyMs}ms
            </button>
          </div>
          {aiResult.fallbackReason && (
            <p className="text-[11px] text-amber-800">{aiResult.fallbackReason}</p>
          )}
          <ul className="list-disc space-y-1 pl-4 text-slate-700">
            {aiResult.questionsToAskDoctor.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
          <p className="text-[10px] text-slate-500">{aiResult.safetyNote}</p>
        </section>
      )}

      {/* Extracted structured draft */}
      {hasExtracted && (
        <section className="space-y-4 rounded-2xl border border-teal-200/80 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-teal-800">{tr('visitNoGuessNote')}</p>
            <button
              type="button"
              onClick={() =>
                openWhatsAppPrompt({
                  reason: 'visit_clarification',
                  shortSummary:
                    lang === 'ne'
                      ? 'भेट नोटको औषधि विवरण स्पष्ट गर्न अनुरोध छ।'
                      : 'Please confirm extracted medicines from today’s consultation note.',
                })
              }
              className="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              {tr('askDoctorWa')}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">{tr('visitSummary')}</label>
              <input
                value={plainSummary ?? ''}
                onChange={(e) => setPlainSummary(e.target.value || null)}
                placeholder="—"
                className="w-full rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">{tr('visitFollowUp')}</label>
              <input
                value={followUp ?? ''}
                onChange={(e) => setFollowUp(e.target.value || null)}
                placeholder="—"
                className="w-full rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {warningSigns.length > 0 && (
            <div className="rounded-xl border border-amber-200/75 bg-amber-50/70 p-3 text-xs text-amber-900">
              <p className="font-semibold">{tr('visitWarningSigns')}:</p>
              <ul className="mt-1 list-disc pl-4">
                {warningSigns.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {draftMeds.length > 0 && (
            <div className="space-y-3">
              {draftMeds.map((d) => (
                <div key={d.id} className="space-y-2.5 rounded-xl border border-slate-200/75 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <ConfidenceBadge band={d.band} confidence={d.confidence} lang={lang} />
                    <button
                      type="button"
                      onClick={() => setDraftMeds((prev) => prev.filter((x) => x.id !== d.id))}
                      className="rounded-full p-1 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      value={d.genericName ?? ''}
                      onChange={(e) => updateDraftMed(d.id, { genericName: e.target.value || null })}
                      placeholder="Generic name"
                      className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                    />
                    <input
                      value={d.strength ?? ''}
                      onChange={(e) => updateDraftMed(d.id, { strength: e.target.value || null })}
                      placeholder="Strength"
                      className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                    />
                    <input
                      value={d.company ?? ''}
                      onChange={(e) => updateDraftMed(d.id, { company: e.target.value || null })}
                      placeholder={tr('companyLabel')}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                    />
                    <input
                      value={d.dose ?? ''}
                      onChange={(e) => updateDraftMed(d.id, { dose: e.target.value || null })}
                      placeholder={tr('doseLabel')}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {Array.isArray(d.days) ? `Weekly (${d.days.join(', ').toUpperCase()})` : 'Daily'} ·{' '}
                    {d.times.join(', ') || '—'} · {d.durationDays ? `${d.durationDays}d` : '—'} · {d.releaseType}
                  </p>
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={handleSaveVisit}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 py-3 text-sm font-semibold text-white transition hover:bg-teal-800"
          >
            <CheckCircle2 className="h-4 w-4" />
            {tr('visitSaveAll')}
          </button>
        </section>
      )}

      {/* Collapsible past visits */}
      {store.visits.length > 0 && (
        <section className="rounded-2xl border border-slate-200/75 bg-white">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
            <h2 className="text-xs font-semibold text-slate-700">{tr('visitHistory')}</h2>
            <span className="text-[11px] tabular-nums text-slate-400">{store.visits.length}</span>
          </div>
          <div className="divide-y divide-slate-100">
            {store.visits.map((v) => {
              const isOpen = expandedVisitId === v.id;
              return (
                <div key={v.id} className="px-5 py-3">
                  <button
                    type="button"
                    onClick={() => setExpandedVisitId(isOpen ? null : v.id)}
                    className="flex w-full items-center justify-between gap-3 text-left"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-900">
                        {v.doctorName ? formatDoctorDisplayName(v.doctorName, lang) : tr('navVisit')}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {formatShortDateTime(v.createdAt, lang)} · {v.extractedMedicines.length}{' '}
                        {lang === 'ne' ? 'औषधि' : 'meds'}
                      </p>
                    </div>
                    {isOpen ? (
                      <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                    )}
                  </button>

                  {isOpen && (
                    <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
                      {v.plainSummary && (
                        <p>
                          <strong className="font-medium text-slate-800">{tr('visitSummary')}:</strong>{' '}
                          {v.plainSummary}
                        </p>
                      )}
                      {v.followUp && (
                        <p>
                          <strong className="font-medium text-slate-800">{tr('visitFollowUp')}:</strong>{' '}
                          {v.followUp}
                        </p>
                      )}
                      {v.warningSigns.length > 0 && (
                        <p className="text-amber-800">
                          <strong className="font-medium">{tr('visitWarningSigns')}:</strong>{' '}
                          {v.warningSigns.join(' · ')}
                        </p>
                      )}
                      {v.extractedMedicines.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {v.extractedMedicines.map((m) => (
                            <span
                              key={m.id}
                              className="rounded-full border border-slate-200/80 bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-700"
                            >
                              {m.genericName ?? '—'} {m.strength ?? ''}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
