import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Database,
  KeyRound,
  Loader2,
  Lock,
  Play,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  AI_DISCLOSURE,
  getDemoGeminiKey,
  runAiVisitAssistant,
  setDemoGeminiKey,
  type AiAssistResult,
} from '../lib/ai';
import {
  runFullEvaluation,
  type EvalSuiteId,
  type FullEvaluationReport,
} from '../lib/evaluator';
import { getCatalogStats, searchNepalCatalog } from '../lib/safety';

type ModalTab = 'disclosure' | 'live_test' | 'benchmark';

/**
 * Horizon Fest 2027 Mandatory AI Integration Scorecard & Live Evidence Modal.
 * 3 calm tabs:
 *  1. Disclosure — Approach A (OCR + Gemini API) & Approach B/C (Nepal Dataset + Rules v2.0), catalog search, limits, privacy
 *  2. Live Test  — Session-only Gemini key, live call, engine badge, latency ms, Zod-validated JSON
 *  3. Benchmark  — Executes runFullEvaluation() live against evalBenchmark.json (zero hardcoded metrics!)
 */
export function AiTransparencyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { store, lang, toast } = useApp();
  const [tab, setTab] = useState<ModalTab>('disclosure');

  // Disclosure tab: live Nepal catalog lookup
  const catalogStats = useMemo(() => getCatalogStats(), []);
  const [catalogQuery, setCatalogQuery] = useState('');
  const catalogHits = useMemo(
    () => (catalogQuery.trim() ? searchNepalCatalog(catalogQuery, 6) : []),
    [catalogQuery],
  );

  // Live Test tab
  const [apiKeyDraft, setApiKeyDraft] = useState(() => getDemoGeminiKey());
  const [sampleInput, setSampleInput] = useState(
    'Tab Carbamazepine 200 mg SR 1-0-1 for 30 days by Novartis. Tab Methotrexate 7.5 mg once a week Sunday. Warning: return if rash. Follow up after 4 weeks.',
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AiAssistResult | null>(null);
  const [showRawOutput, setShowRawOutput] = useState(false);

  // Benchmark tab (ZERO hardcoded scores — populated strictly by runFullEvaluation())
  const [report, setReport] = useState<FullEvaluationReport | null>(null);
  const [benchBusy, setBenchBusy] = useState(false);
  const [expandedSuite, setExpandedSuite] = useState<EvalSuiteId | 'all_failures' | null>(null);
  const [showRawReport, setShowRawReport] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  async function handleRunTest() {
    setBusy(true);
    try {
      const res = await runAiVisitAssistant({
        transcript: sampleInput,
        allergies: store.allergies,
        language: lang,
      });
      setResult(res);
    } finally {
      setBusy(false);
    }
  }

  function handleSaveKey() {
    setDemoGeminiKey(apiKeyDraft);
    toast(
      apiKeyDraft.trim()
        ? lang === 'ne'
          ? 'Gemini demo key सत्रमा सुरक्षित भयो (git/localStorage मा होइन)'
          : 'Gemini demo key saved in sessionStorage only'
        : lang === 'ne'
          ? 'Demo key हटाइयो — अफलाइन नियम इन्जिन सक्रिय'
          : 'Demo key cleared — using offline rules engine',
      'success',
    );
  }

  function handleRunBenchmark() {
    setBenchBusy(true);
    // Allow brief paint so button feedback feels crisp before synchronous benchmark execution
    window.setTimeout(() => {
      try {
        const next = runFullEvaluation();
        setReport(next);
        setExpandedSuite(next.failures.length > 0 ? 'all_failures' : null);
      } finally {
        setBenchBusy(false);
      }
    }, 40);
  }

  const tabs: { id: ModalTab; labelEn: string; labelNe: string; icon: typeof Cpu }[] = [
    { id: 'disclosure', labelEn: 'Disclosure', labelNe: 'पारदर्शिता', icon: ShieldCheck },
    { id: 'live_test', labelEn: 'Live Test', labelNe: 'लाइभ जाँच', icon: Sparkles },
    { id: 'benchmark', labelEn: 'Benchmark', labelNe: 'मूल्यांकन', icon: Activity },
  ];

  const filteredFailures =
    !report || !expandedSuite
      ? []
      : expandedSuite === 'all_failures'
        ? report.failures
        : report.failures.filter((f) => f.suite === expandedSuite);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'ne' ? 'AI पारदर्शिता र मूल्यांकन कार्ड' : 'AI Disclosure & Evaluation Scorecard'}
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-slate-200/80 bg-white shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-teal-200/70 bg-teal-50 text-teal-700">
              <Cpu className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold tracking-tight text-slate-900 sm:text-base">
                {lang === 'ne' ? 'AI पारदर्शिता र मूल्यांकन कार्ड' : 'AI Disclosure & Evidence Scorecard'}
              </h2>
              <p className="truncate text-[11px] font-medium text-teal-700">
                {lang === 'ne' ? AI_DISCLOSURE.approachLabelNe : AI_DISCLOSURE.approachLabelEn}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label={lang === 'ne' ? 'बन्द' : 'Close'}
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* 3 Calm Tabs */}
        <div className="border-b border-slate-100 px-5 py-2.5 sm:px-6">
          <div className="inline-flex rounded-full border border-slate-200/80 bg-slate-100/80 p-1">
            {tabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    active ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{lang === 'ne' ? item.labelNe : item.labelEn}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 sm:p-6">
          {/* --- TAB 1: DISCLOSURE --- */}
          {tab === 'disclosure' && (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {AI_DISCLOSURE.models.map((m) => (
                  <div
                    key={m.name}
                    className="rounded-2xl border border-slate-200/75 bg-slate-50/50 p-3.5"
                  >
                    <p className="text-xs font-semibold text-slate-900">{m.name}</p>
                    <p className="mt-0.5 text-[10px] font-semibold text-teal-700">{m.kind}</p>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">{m.purpose}</p>
                  </div>
                ))}
              </div>

              {/* Live Nepal Catalog Snapshot + Quick Lookup */}
              <div className="space-y-3 rounded-2xl border border-slate-200/75 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <Database className="h-4 w-4 text-teal-700" />
                    <span>
                      {lang === 'ne' ? 'नेपाल औषधि डेटासेट' : 'Custom Nepal Medicine Dataset'}{' '}
                      <span className="font-normal text-slate-400">v{catalogStats.version}</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold text-slate-600">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 tabular-nums">
                      {catalogStats.totalEntries} entries
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 tabular-nums">
                      {catalogStats.uniqueGenerics} generics
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 tabular-nums">
                      {catalogStats.uniqueCompanies} companies
                    </span>
                  </div>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    value={catalogQuery}
                    onChange={(e) => setCatalogQuery(e.target.value)}
                    placeholder={
                      lang === 'ne'
                        ? 'खोज्नुस्: Cetamol, Tegrital, Folitrax, Novartis...'
                        : 'Search live catalog: Cetamol, Tegrital, Folitrax, Novartis...'
                    }
                    className="w-full rounded-xl border border-slate-200/80 bg-slate-50/70 py-2 pl-9 pr-3 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>

                {catalogQuery.trim() && (
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-100">
                    {catalogHits.length === 0 ? (
                      <p className="px-3 py-2 text-[11px] text-slate-400">
                        {lang === 'ne' ? 'मिल्दो औषधि भेटिएन।' : 'No matching catalog entry.'}
                      </p>
                    ) : (
                      catalogHits.map((entry) => (
                        <div
                          key={`${entry.brand}-${entry.genericName}-${entry.company}`}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]"
                        >
                          <div>
                            <span className="font-semibold text-slate-900">{entry.brand}</span>{' '}
                            <span className="text-slate-500">→ {entry.genericName}</span>
                            <span className="text-slate-400"> · {entry.company}</span>
                          </div>
                          {entry.isHighRisk && (
                            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              {entry.weeklyOnlyWarning ? 'Weekly guard' : 'High-risk'}
                            </span>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                <p className="text-[11px] leading-relaxed text-slate-500">{catalogStats.disclaimer}</p>
              </div>

              {/* Limitations & Privacy */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-amber-200/75 bg-amber-50/50 p-3.5 text-[11px] text-amber-950">
                  <p className="mb-1.5 flex items-center gap-1.5 font-semibold">
                    <ShieldCheck className="h-3.5 w-3.5 text-amber-600" />
                    {lang === 'ne' ? 'ज्ञात सीमाहरू' : 'Known Limitations'}
                  </p>
                  <ul className="list-disc space-y-1 pl-4 leading-relaxed">
                    {AI_DISCLOSURE.limitationsEn.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-2xl border border-slate-200/75 bg-slate-50/60 p-3.5 text-[11px] text-slate-700">
                  <p className="mb-1.5 flex items-center gap-1.5 font-semibold">
                    <Lock className="h-3.5 w-3.5 text-teal-700" />
                    {lang === 'ne' ? 'गोपनीयता र सुरक्षा' : 'Privacy Safeguards'}
                  </p>
                  <ul className="list-disc space-y-1 pl-4 leading-relaxed">
                    {AI_DISCLOSURE.privacyEn.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          )}

          {/* --- TAB 2: LIVE TEST --- */}
          {tab === 'live_test' && (
            <div className="space-y-4">
              {/* Optional session-only Gemini key */}
              <div className="rounded-2xl border border-teal-200/75 bg-teal-50/40 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-teal-950">
                  <KeyRound className="h-4 w-4 text-teal-700" />
                  <span>Optional: Gemini Flash Free Tier API Key (sessionStorage only)</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-teal-900/75">
                  Leave blank to run the built-in deterministic offline fallback. Keys entered here stay strictly inside this tab session — never committed to git or written to localStorage.
                </p>
                <div className="mt-2.5 flex gap-2">
                  <input
                    type="password"
                    value={apiKeyDraft}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                    placeholder="AIza... (optional for live cloud LLM call)"
                    className="flex-1 rounded-xl border border-teal-200 bg-white px-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveKey}
                    className="rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-teal-800"
                  >
                    {lang === 'ne' ? 'सेभ' : 'Save'}
                  </button>
                </div>
              </div>

              {/* Editable input + Run button */}
              <div className="space-y-3 rounded-2xl border border-slate-200/75 bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Sparkles className="h-3.5 w-3.5 text-teal-700" />
                    {lang === 'ne' ? 'लाइभ इनपुट → प्रमाणित आउटपुट' : 'Live Input → Validated JSON Output'}
                  </span>
                  <span className="text-[11px] text-slate-400">Zod schema enforced</span>
                </div>
                <textarea
                  rows={3}
                  value={sampleInput}
                  onChange={(e) => setSampleInput(e.target.value)}
                  className="w-full rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-xs leading-relaxed focus:border-teal-600 focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busy || !sampleInput.trim()}
                  onClick={() => void handleRunTest()}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  <span>{lang === 'ne' ? 'AI चलाउनुस्' : 'Run AI Assistant'}</span>
                </button>

                {result && (
                  <div className="space-y-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-700 px-2.5 py-0.5 text-[10px] font-semibold text-white">
                        <CheckCircle2 className="h-3 w-3" />
                        {result.engine}
                      </span>
                      <span className="text-[11px] font-medium tabular-nums text-slate-600">
                        {result.latencyMs} ms · Zod valid: {String(result.validatedOk)}
                      </span>
                    </div>
                    {result.fallbackReason && (
                      <p className="text-[11px] text-amber-800">{result.fallbackReason}</p>
                    )}
                    <p className="font-semibold text-slate-900">{result.plainSummary}</p>
                    <ul className="list-disc space-y-0.5 pl-4 text-slate-700">
                      {result.questionsToAskDoctor.map((q, idx) => (
                        <li key={idx}>{q}</li>
                      ))}
                    </ul>
                    <p className="text-[10px] text-slate-500">{result.safetyNote}</p>

                    <div className="border-t border-emerald-200/60 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowRawOutput((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 hover:underline"
                      >
                        {showRawOutput ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        {showRawOutput ? 'Hide validated JSON' : 'Inspect validated JSON'}
                      </button>
                      {showRawOutput && (
                        <pre className="mt-2 max-h-44 overflow-auto rounded-lg bg-[#0b1215] p-3 text-[10px] text-teal-200">
                          {result.rawOutput}
                        </pre>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* --- TAB 3: LIVE EVALUATION BENCHMARK --- */}
          {tab === 'benchmark' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/75 bg-slate-50/50 p-4">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900">
                    {lang === 'ne' ? 'लाइभ नियम र डेटासेट मूल्यांकन' : 'Live Code Evaluation Suite'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {lang === 'ne'
                      ? 'स्थिर नम्बर होइन — हरेक क्लिकमा असली नियम, एक्स्ट्र्याक्टर र आवाज राउटर चल्छ।'
                      : 'Zero hardcoded scores — executes real safety rules, extractor & voice router live in your browser.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={benchBusy}
                  onClick={handleRunBenchmark}
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-teal-800 disabled:opacity-60"
                >
                  {benchBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                  <span>
                    {report
                      ? lang === 'ne'
                        ? 'फेरि चलाउनुस्'
                        : 'Re-run Benchmark'
                      : lang === 'ne'
                        ? 'मूल्यांकन चलाउनुस्'
                        : 'Run Benchmark'}
                  </span>
                </button>
              </div>

              {!report ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center">
                  <Activity className="mx-auto h-7 w-7 text-slate-300" />
                  <p className="mt-2.5 text-xs font-medium text-slate-600">
                    {lang === 'ne'
                      ? 'मूल्यांकन परिणाम हेर्न "मूल्यांकन चलाउनुस्" थिच्नुहोस्।'
                      : 'Click Run Benchmark to execute the labeled test suites live and compute real metrics.'}
                  </p>
                </div>
              ) : (
                <>
                  {/* Real computed summary strip */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-2xl border border-slate-200/75 bg-white p-3.5 text-center">
                      <p className="text-xl font-bold tabular-nums text-slate-900">
                        {report.passed}/{report.total}
                      </p>
                      <p className="mt-0.5 text-[10px] font-medium text-slate-500">
                        {lang === 'ne' ? 'पास भएका केस' : 'Cases Passed'}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200/75 bg-white p-3.5 text-center">
                      <p className="text-xl font-bold tabular-nums text-teal-800">
                        {report.accuracyPct}%
                      </p>
                      <p className="mt-0.5 text-[10px] font-medium text-slate-500">
                        {lang === 'ne' ? 'गणित शुद्धता' : 'Computed Accuracy'}
                      </p>
                    </div>
                    <div
                      className={`rounded-2xl border p-3.5 text-center ${
                        report.criticalMisses === 0
                          ? 'border-emerald-200/80 bg-emerald-50/60'
                          : 'border-rose-200 bg-rose-50/70'
                      }`}
                    >
                      <p
                        className={`text-xl font-bold tabular-nums ${
                          report.criticalMisses === 0 ? 'text-emerald-800' : 'text-rose-800'
                        }`}
                      >
                        {report.criticalMisses}
                      </p>
                      <p className="mt-0.5 text-[10px] font-medium text-slate-600">
                        {lang === 'ne' ? 'गम्भीर चुक' : 'Critical Misses'}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200/75 bg-white p-3.5 text-center">
                      <p className="text-xl font-bold tabular-nums text-slate-900">
                        {report.datasetCount}
                      </p>
                      <p className="mt-0.5 text-[10px] font-medium text-slate-500">
                        {lang === 'ne' ? 'डेटासेट औषधि' : 'Catalog Entries'}
                      </p>
                    </div>
                  </div>

                  {/* Per-suite breakdown */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {report.suiteResults.map((suite) => {
                      const hasFailures = suite.failures.length > 0;
                      return (
                        <div
                          key={suite.id}
                          className="space-y-2 rounded-2xl border border-slate-200/75 bg-white p-3.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-900">
                              {lang === 'ne' ? suite.labelNe : suite.labelEn}
                            </p>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                                suite.criticalMisses > 0
                                  ? 'bg-rose-50 text-rose-700'
                                  : hasFailures
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {suite.passed}/{suite.total} · {suite.accuracyPct}%
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${
                                suite.criticalMisses > 0
                                  ? 'bg-rose-600'
                                  : hasFailures
                                    ? 'bg-amber-500'
                                    : 'bg-teal-700'
                              }`}
                              style={{ width: `${suite.accuracyPct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-slate-500">
                            <span>Critical misses: {suite.criticalMisses}</span>
                            {hasFailures ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSuite(expandedSuite === suite.id ? null : suite.id)
                                }
                                className="font-semibold text-rose-700 hover:underline"
                              >
                                Inspect {suite.failures.length} failure(s)
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" />
                                All passed
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Expandable Failure / Case Inspector */}
                  {report.failures.length > 0 ? (
                    <div className="rounded-2xl border border-rose-200/80 bg-rose-50/40 p-4">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSuite(expandedSuite === 'all_failures' ? null : 'all_failures')
                        }
                        className="flex w-full items-center justify-between text-xs font-semibold text-rose-900"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <AlertTriangle className="h-4 w-4 text-rose-600" />
                          Failure Inspector ({report.failures.length})
                        </span>
                        {expandedSuite ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </button>

                      {filteredFailures.length > 0 && (
                        <div className="mt-3 space-y-2">
                          {filteredFailures.map((f) => (
                            <div
                              key={`${f.suite}-${f.caseId}`}
                              className="rounded-xl border border-rose-200/70 bg-white p-3 text-[11px]"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-mono font-semibold text-slate-900">
                                  {f.suite} / {f.caseId}
                                </span>
                                {f.critical && (
                                  <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                                    Critical
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-slate-600">{f.description}</p>
                              <p className="mt-1 text-slate-500">
                                Expected: <strong className="text-slate-800">{f.expected}</strong> · Actual:{' '}
                                <strong className="text-rose-700">{f.actual}</strong>
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-2xl border border-emerald-200/70 bg-emerald-50/50 px-4 py-3 text-xs text-emerald-900">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                      <span>
                        {lang === 'ne'
                          ? `सबै ${report.total} केसहरू पास भए · ० गम्भीर चुक · ${report.durationMs} ms`
                          : `0 failures across all ${report.total} labeled cases · 0 critical misses · executed live in ${report.durationMs} ms`}
                      </span>
                    </div>
                  )}

                  {/* Collapsible raw benchmark JSON + run metadata */}
                  <div className="space-y-2 rounded-2xl border border-slate-200/75 bg-slate-50/50 p-3.5 text-[11px] text-slate-500">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Benchmark v{report.benchmarkVersion} · Catalog v{report.catalogVersion} ·{' '}
                        {new Date(report.ranAt).toLocaleTimeString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowRawReport((v) => !v)}
                        className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:underline"
                      >
                        {showRawReport ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        {showRawReport ? 'Hide JSON' : 'Inspect JSON'}
                      </button>
                    </div>
                    {showRawReport && (
                      <pre className="max-h-48 overflow-auto rounded-xl bg-[#0b1215] p-3 text-[10px] text-teal-200">
                        {JSON.stringify(report, null, 2)}
                      </pre>
                    )}
                    <p className="border-t border-slate-200/70 pt-2 leading-relaxed">{report.disclaimer}</p>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
