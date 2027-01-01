import { useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  ChevronDown,
  CloudOff,
  Cpu,
  HeartHandshake,
  Home,
  Languages,
  MessageSquareText,
  Mic,
  Pill,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Stethoscope,
  User,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { generateHomeSmartSuggestions, type AiSuggestion } from '../lib/ai';
import { getHighRiskEntry } from '../lib/safety';
import type { Medicine, TabId } from '../lib/schemas';
import { AiChatDrawer } from './AiChatDrawer';
import { LiveCameraAskModal } from './LiveCameraAskModal';
import { FamilyCheckInModal } from './FamilyCheckInModal';

const NAV_ITEMS: ReadonlyArray<{
  id: TabId;
  icon: typeof Home;
  labelKey: 'navHome' | 'navMeds' | 'navScan' | 'navVisit' | 'navProfile';
}> = [
  { id: 'home', icon: Home, labelKey: 'navHome' },
  { id: 'meds', icon: Pill, labelKey: 'navMeds' },
  { id: 'scan', icon: ScanLine, labelKey: 'navScan' },
  { id: 'visit', icon: Stethoscope, labelKey: 'navVisit' },
  { id: 'profile', icon: User, labelKey: 'navProfile' },
];

type GroupedRailCard =
  | { kind: 'single'; item: AiSuggestion }
  | { kind: 'pack_group'; id: string; meds: Medicine[]; leadItem: AiSuggestion | null };

export function AppShell({ children }: { children: ReactNode }) {
  const {
    activeTab,
    setActiveTab,
    setScanSubTab,
    openPackCheckFor,
    openWhatsAppPrompt,
    lang,
    setLanguage,
    tr,
    online,
    syncing,
    store,
    voiceOpen,
    setVoiceOpen,
    setAiModalOpen,
    setLiveVisitOpen,
    simpleMode,
    setSimpleMode,
    openChatWithPrompt,
    setCameraAskOpen,
    setFamilyModalOpen,
    highlightId,
    toasts,
    triggerSync,
  } = useApp();

  const [packGroupExpanded, setPackGroupExpanded] = useState(false);

  const pendingCount = store.syncQueue.length;

  const smartSuggestions = useMemo(
    () =>
      generateHomeSmartSuggestions({
        profile: store.profile,
        medicines: store.medicines,
        allergies: store.allergies,
        packChecks: store.packChecks,
        prescriptionScans: store.prescriptionScans,
        visits: store.visits,
        reminderEvents: store.reminderEvents,
      }),
    [
      store.profile,
      store.medicines,
      store.allergies,
      store.packChecks,
      store.prescriptionScans,
      store.visits,
      store.reminderEvents,
    ],
  );

  // Derive pending unverified high-risk medicines so grouped pack alerts stay clean and exact
  const pendingHighRiskMeds = useMemo(() => {
    return store.medicines.filter((med) => {
      if (med.status !== 'active') return false;
      if (!getHighRiskEntry(med.genericName)) return false;
      const latestChk = store.packChecks.find((p) => p.medicineId === med.id);
      return !latestChk || latestChk.result !== 'match';
    });
  }, [store.medicines, store.packChecks]);

  // Smart grouping + progressive disclosure: max 2 calm cards visible at once
  const railCards = useMemo<GroupedRailCard[]>(() => {
    const dangers: GroupedRailCard[] = [];
    const infos: GroupedRailCard[] = [];
    let leadPackItem: AiSuggestion | null = null;
    const rawPackItems: AiSuggestion[] = [];

    for (const s of smartSuggestions) {
      if (s.category === 'high_risk' || s.actionType === 'pack_check') {
        if (!leadPackItem) leadPackItem = s;
        rawPackItems.push(s);
        continue;
      }
      if (s.severity === 'danger') {
        dangers.push({ kind: 'single', item: s });
      } else {
        infos.push({ kind: 'single', item: s });
      }
    }

    const combined: GroupedRailCard[] = [...dangers];

    if (pendingHighRiskMeds.length > 1) {
      combined.push({
        kind: 'pack_group',
        id: 'grouped-pack-checks',
        meds: pendingHighRiskMeds,
        leadItem: leadPackItem,
      });
    } else if (rawPackItems.length > 1) {
      const medsFromItems = rawPackItems
        .map((s) => store.medicines.find((m) => m.id === s.medicineId))
        .filter((m): m is Medicine => Boolean(m));
      if (medsFromItems.length > 1) {
        combined.push({
          kind: 'pack_group',
          id: 'grouped-pack-checks',
          meds: medsFromItems,
          leadItem: leadPackItem,
        });
      } else if (leadPackItem) {
        combined.push({ kind: 'single', item: leadPackItem });
      }
    } else if (leadPackItem) {
      combined.push({ kind: 'single', item: leadPackItem });
    }

    combined.push(...infos);
    return combined.slice(0, 2);
  }, [smartSuggestions, pendingHighRiskMeds, store.medicines]);

  function handleSuggestionAction(s: AiSuggestion) {
    if (s.actionType === 'pack_check' && s.medicineId) {
      openPackCheckFor(s.medicineId);
    } else if (s.actionType === 'scan_rx') {
      setScanSubTab('ocr');
      setActiveTab('scan');
    } else if (s.actionType === 'visit') {
      setLiveVisitOpen(true);
    } else if (s.actionType === 'profile') {
      setActiveTab('profile');
    } else if (s.actionType === 'meds') {
      setActiveTab('meds');
    } else if (s.actionType === 'whatsapp') {
      openWhatsAppPrompt({
        reason: s.category === 'allergy_alert' ? 'allergy_conflict' : 'manual_question',
        shortSummary: lang === 'ne' ? s.detailNe : s.detailEn,
      });
    }
  }

  return (
    <div className="min-h-dvh bg-[#f6f7f9] text-[#0f172a] print:bg-white">
      {/* Calm Desktop Sidebar */}
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-slate-200/75 bg-white px-4 py-6 md:flex">
        <button
          type="button"
          onClick={() => setActiveTab('home')}
          className="flex items-center gap-2.5 px-2 text-left"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0f766e]">
            <img src="/icons/icon.svg" alt="" className="h-5.5 w-5.5" />
          </div>
          <span className="text-[17px] font-semibold tracking-tight text-[#0f172a]">{tr('appName')}</span>
        </button>

        <nav className="mt-7 flex-1 space-y-0.5" aria-label="Primary navigation">
          {NAV_ITEMS.map(({ id, icon: Icon, labelKey }) => {
            const active = activeTab === id;
            const hl = highlightId === `nav-${id}`;
            return (
              <button
                key={id}
                type="button"
                id={`nav-${id}-desktop`}
                onClick={() => setActiveTab(id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] transition ${
                  active
                    ? 'bg-teal-50/90 font-semibold text-[#0f766e]'
                    : 'font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                } ${hl ? 'voice-highlight' : ''}`}
              >
                <Icon
                  className={`h-[19px] w-[19px] ${active ? 'text-[#0f766e]' : 'text-slate-400'}`}
                  strokeWidth={active ? 2.2 : 1.75}
                />
                <span>{tr(labelKey)}</span>
              </button>
            );
          })}

          <div className="space-y-1.5 pt-4">
            <button
              id="camera-ask-trigger-desktop"
              type="button"
              onClick={() => setCameraAskOpen(true)}
              className={`flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f766e] px-3.5 py-2.5 text-[13px] font-semibold text-white transition hover:bg-[#0d9488] ${
                highlightId === 'camera-ask-trigger' ? 'voice-highlight' : ''
              }`}
            >
              <Camera className="h-4 w-4" strokeWidth={2} />
              <span>{tr('showAndAskTitle')}</span>
            </button>

            <button
              id="ask-ai-trigger-desktop"
              type="button"
              onClick={() => openChatWithPrompt()}
              className={`flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200/85 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 transition hover:border-teal-300 hover:bg-teal-50/50 hover:text-[#0f766e] ${
                highlightId === 'ask-ai-trigger' ? 'voice-highlight' : ''
              }`}
            >
              <MessageSquareText className="h-4 w-4" strokeWidth={1.85} />
              <span>{tr('askAiTitle')}</span>
            </button>

            {!simpleMode && (
              <button
                id="live-ai-trigger-desktop"
                type="button"
                onClick={() => setLiveVisitOpen(true)}
                className={`flex w-full items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-slate-600 transition hover:bg-slate-50 hover:text-[#0f766e] ${
                  highlightId === 'live-ai-trigger' ? 'voice-highlight' : ''
                }`}
              >
                <Stethoscope className="h-4 w-4" strokeWidth={1.85} />
                <span>{tr('liveVisitAi')}</span>
              </button>
            )}
          </div>
        </nav>

        <div className="space-y-3 border-t border-slate-100 pt-4">
          {store.mode === 'supabase' && pendingCount > 0 && online && (
            <button
              type="button"
              onClick={() => void triggerSync()}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-1.5 text-xs font-medium text-amber-900 transition hover:bg-amber-100/70"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>
                {tr('syncPending')} ({pendingCount})
              </span>
            </button>
          )}

          {/* Calm Simple / Pro segmented toggle */}
          <div
            id="mode-toggle-desktop"
            role="group"
            aria-label={tr('modeToggleLabel')}
            className={`grid grid-cols-2 rounded-xl bg-slate-100 p-0.5 ${
              highlightId === 'mode-toggle' ? 'voice-highlight' : ''
            }`}
          >
            <button
              type="button"
              onClick={() => setSimpleMode(true)}
              aria-pressed={simpleMode}
              className={`rounded-lg py-1 text-[11px] font-semibold transition ${
                simpleMode ? 'bg-white text-[#0f172a] shadow-2xs' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {tr('simpleMode')}
            </button>
            <button
              type="button"
              onClick={() => setSimpleMode(false)}
              aria-pressed={!simpleMode}
              className={`rounded-lg py-1 text-[11px] font-semibold transition ${
                !simpleMode ? 'bg-white text-[#0f172a] shadow-2xs' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {tr('proMode')}
            </button>
          </div>

          {/* Compact bottom utility icon row */}
          <div className="flex items-center justify-between gap-1 px-0.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setVoiceOpen(!voiceOpen)}
                title={tr('navVoice')}
                aria-label={tr('navVoice')}
                className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
                  voiceOpen
                    ? 'border-[#0f172a] bg-[#0f172a] text-white'
                    : 'border-slate-200/75 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Mic className="h-4 w-4" strokeWidth={1.9} />
              </button>

              <button
                id="family-trigger-desktop"
                type="button"
                onClick={() => setFamilyModalOpen(true)}
                title={tr('familyCheckInTitle')}
                aria-label={tr('familyCheckInTitle')}
                className={`flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/75 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-[#0f766e] ${
                  highlightId === 'family-trigger' ? 'voice-highlight' : ''
                }`}
              >
                <HeartHandshake className="h-4 w-4" strokeWidth={1.9} />
              </button>

              {!simpleMode && (
                <button
                  id="ai-card-trigger-desktop"
                  type="button"
                  onClick={() => setAiModalOpen(true)}
                  title={tr('aiCardShort')}
                  aria-label={tr('aiCardShort')}
                  className={`flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/75 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-[#0f766e] ${
                    highlightId === 'ai-card-trigger' ? 'voice-highlight' : ''
                  }`}
                >
                  <Cpu className="h-4 w-4" strokeWidth={1.9} />
                </button>
              )}

              <button
                id="lang-toggle"
                type="button"
                onClick={() => setLanguage(lang === 'ne' ? 'en' : 'ne')}
                title={lang === 'ne' ? 'Switch to English' : 'नेपालीमा बदल्नुस्'}
                aria-label={lang === 'ne' ? 'Switch to English' : 'Switch to Nepali'}
                className={`inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200/75 bg-white px-2.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 ${
                  highlightId === 'lang-toggle' ? 'voice-highlight' : ''
                }`}
              >
                <Languages className="h-3.5 w-3.5 text-slate-400" />
                <span>{lang === 'ne' ? 'EN' : 'ने'}</span>
              </button>
            </div>

            <span
              className="inline-flex h-9 items-center gap-1.5 px-1.5 text-[11px] font-medium text-slate-400"
              title={online ? (store.mode === 'supabase' ? tr('cloudMode') : tr('localMode')) : tr('offline')}
            >
              {online ? (
                <span className={`h-2 w-2 rounded-full ${store.mode === 'supabase' ? 'bg-teal-500' : 'bg-emerald-500'}`} />
              ) : (
                <CloudOff className="h-3.5 w-3.5 text-amber-600" />
              )}
              <span className="sr-only">
                {online ? (store.mode === 'supabase' ? tr('cloudMode') : tr('localMode')) : tr('offline')}
              </span>
            </span>
          </div>
        </div>
      </aside>

      {/* Ultra-clean Mobile Sticky Top Header */}
      <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200/70 bg-white/95 px-4 backdrop-blur-md md:hidden">
        <button
          type="button"
          onClick={() => setActiveTab('home')}
          className="flex items-center gap-2"
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0f766e]">
            <img src="/icons/icon.svg" alt="" className="h-4.5 w-4.5" />
          </div>
          <span className="text-[15px] font-semibold tracking-tight text-[#0f172a]">{tr('appName')}</span>
        </button>

        <div className="flex items-center gap-1.5">
          {!online && (
            <span
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-amber-50 text-amber-700"
              title={tr('offline')}
            >
              <CloudOff className="h-3.5 w-3.5" />
            </span>
          )}
          <button
            id="mode-toggle"
            type="button"
            onClick={() => setSimpleMode(!simpleMode)}
            aria-label={tr('modeToggleLabel')}
            className={`h-8 shrink-0 whitespace-nowrap rounded-full border border-slate-200/80 bg-white px-2.5 text-[11px] font-semibold text-slate-700 transition hover:border-teal-300 ${
              highlightId === 'mode-toggle' ? 'voice-highlight' : ''
            }`}
          >
            {simpleMode ? tr('simpleMode') : tr('proMode')}
          </button>
          {simpleMode ? (
            <button
              type="button"
              onClick={() => setCameraAskOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-teal-200/80 bg-teal-50 text-[#0f766e] transition hover:bg-teal-100/70"
              aria-label={tr('showAndAskTitle')}
            >
              <Camera className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              id="ai-card-trigger"
              type="button"
              onClick={() => setAiModalOpen(true)}
              className={`flex h-8 w-8 items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-600 transition hover:text-[#0f766e] ${
                highlightId === 'ai-card-trigger' ? 'voice-highlight' : ''
              }`}
              aria-label={tr('aiCardShort')}
            >
              <Cpu className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setLanguage(lang === 'ne' ? 'en' : 'ne')}
            className={`h-8 rounded-full border border-slate-200/80 bg-white px-2.5 text-[11px] font-semibold text-slate-700 ${
              highlightId === 'lang-toggle' ? 'voice-highlight' : ''
            }`}
          >
            {lang === 'ne' ? 'EN' : 'ने'}
          </button>
          <button
            type="button"
            onClick={() => setVoiceOpen(!voiceOpen)}
            className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
              voiceOpen ? 'bg-[#0f172a] text-white' : 'bg-teal-50 text-[#0f766e]'
            }`}
            aria-label={tr('navVoice')}
          >
            <Mic className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Center feed + calm Right Rail on xl+ screens */}
      <div className="min-h-dvh w-full md:pl-60 print:min-h-0 print:pl-0">
        <div className="mx-auto flex w-full max-w-5xl items-start gap-8 px-4 pb-28 pt-6 md:px-8 md:pb-16 md:pt-8 print:max-w-none print:p-0">
          <main className="min-w-0 flex-1 scroll-mt-20">
            <div key={activeTab} className="view-enter">
              {children}
            </div>
          </main>

          {/* Calm Right Smart Suggestions Rail (xl+) */}
          <aside className="no-print sticky top-8 hidden w-[292px] shrink-0 space-y-4 xl:block">
            {simpleMode ? (
              <div className="rounded-2xl border border-slate-200/75 bg-white p-5">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-[#0f766e]">
                    <Camera className="h-4 w-4" strokeWidth={1.9} />
                  </div>
                  <span className="text-[13px] font-semibold text-[#0f172a]">{tr('showAndAskTitle')}</span>
                </div>
                <p className="mt-2.5 text-[12px] leading-relaxed text-slate-500">
                  {tr('cameraStripDisclaimer')}
                </p>
                <div className="mt-4 space-y-2">
                  <button
                    type="button"
                    onClick={() => setCameraAskOpen(true)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f766e] px-3.5 py-2.5 text-[12.5px] font-semibold text-white transition hover:bg-[#0d9488]"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    <span>{tr('showAndAskTitle')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openChatWithPrompt()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200/85 bg-white px-3.5 py-2 text-[12.5px] font-medium text-slate-700 transition hover:bg-slate-50 hover:text-[#0f766e]"
                  >
                    <MessageSquareText className="h-3.5 w-3.5" />
                    <span>{tr('askAiTitle')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200/75 bg-white p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-[#0f766e]">
                      <Stethoscope className="h-4 w-4" strokeWidth={1.9} />
                    </div>
                    <span className="text-[13px] font-semibold text-[#0f172a]">{tr('liveVisitCoPilot')}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAiModalOpen(true)}
                    className={`rounded-md px-1 text-[11px] font-medium text-slate-500 transition hover:text-[#0f766e] ${
                      highlightId === 'ai-card-trigger' ? 'voice-highlight' : ''
                    }`}
                  >
                    {tr('aiCardShort')}
                  </button>
                </div>
                <p className="mt-3 text-[12.5px] leading-relaxed text-slate-500">
                  {tr('liveVisitShortDesc')}
                </p>
                <button
                  type="button"
                  onClick={() => setLiveVisitOpen(true)}
                  className={`mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f766e] px-3.5 py-2.5 text-[12.5px] font-semibold text-white transition hover:bg-[#0d9488] ${
                    highlightId === 'live-ai-trigger' ? 'voice-highlight' : ''
                  }`}
                >
                  <Mic className="h-3.5 w-3.5" />
                  <span>{tr('liveVisitAi')}</span>
                </button>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200/75 bg-white p-4">
              <div className="mb-3 flex items-center justify-between px-1">
                <h3 className="text-[12px] font-semibold text-slate-700">{tr('smartSuggestions')}</h3>
                {railCards.length > 0 && (
                  <span className="text-[11px] tabular-nums text-slate-400">{railCards.length}</span>
                )}
              </div>

              {railCards.length === 0 ? (
                <div className="flex items-center gap-2 rounded-xl bg-slate-50/80 px-3 py-3 text-xs text-slate-500">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-teal-600" />
                  <span>{tr('noSuggestionsYet')}</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {railCards.map((card) => {
                    if (card.kind === 'pack_group') {
                      const nextMed = card.meds[0];
                      return (
                        <div
                          key={card.id}
                          className="rounded-xl border border-slate-200/75 bg-slate-50/60 p-3.5 text-xs"
                        >
                          <div className="flex items-start gap-2.5">
                            <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800">
                              <AlertTriangle className="h-3 w-3" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-[#0f172a]">
                                {lang === 'ne'
                                  ? `${card.meds.length} उच्च जोखिम प्याक जाँच्न बाँकी`
                                  : `${card.meds.length} high-risk packs to verify`}
                              </p>
                              <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500">
                                {lang === 'ne'
                                  ? 'शक्ति र कम्पनी पक्का गर्न क्रमशः जाँच गर्नुहोस्।'
                                  : 'Confirm exact strength and company before use.'}
                              </p>

                              <div className="mt-2.5 flex items-center gap-3">
                                {nextMed && (
                                  <button
                                    type="button"
                                    onClick={() => openPackCheckFor(nextMed.id)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0f766e] ring-1 ring-slate-200/90 transition hover:bg-teal-50 hover:ring-teal-200"
                                  >
                                    <span>{tr('checkNext')}</span>
                                    <ArrowRight className="h-3 w-3" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setPackGroupExpanded((v) => !v)}
                                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-500 transition hover:text-slate-800"
                                >
                                  <span>{packGroupExpanded ? tr('showLess') : tr('viewAll')}</span>
                                  <ChevronDown
                                    className={`h-3 w-3 transition-transform duration-200 ${
                                      packGroupExpanded ? 'rotate-180' : ''
                                    }`}
                                  />
                                </button>
                              </div>

                              <div
                                className={`grid transition-[grid-template-rows] duration-200 ease-out ${
                                  packGroupExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                                }`}
                              >
                                <div className="overflow-hidden">
                                  <ul className="mt-2.5 divide-y divide-slate-200/60 border-t border-slate-200/60 pt-1">
                                    {card.meds.map((m) => (
                                      <li key={m.id}>
                                        <button
                                          type="button"
                                          onClick={() => openPackCheckFor(m.id)}
                                          className="flex w-full items-center justify-between gap-2 py-2 text-left text-[11.5px] text-slate-700 transition hover:text-[#0f766e]"
                                        >
                                          <span className="truncate font-medium capitalize">
                                            {m.genericName} <span className="text-slate-400">{m.strength}</span>
                                          </span>
                                          <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                                        </button>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    const s = card.item;
                    const isDanger = s.severity === 'danger';
                    const isWarning = s.severity === 'warning';
                    return (
                      <div
                        key={s.id}
                        className={`rounded-xl border p-3.5 text-xs ${
                          isDanger
                            ? 'border-rose-200/80 bg-rose-50/50'
                            : isWarning
                              ? 'border-slate-200/75 bg-slate-50/60'
                              : 'border-slate-200/75 bg-white'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          {isDanger ? (
                            <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-700">
                              <AlertTriangle className="h-3 w-3" />
                            </div>
                          ) : isWarning ? (
                            <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800">
                              <AlertTriangle className="h-3 w-3" />
                            </div>
                          ) : (
                            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#0d9488]" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-[#0f172a]">{lang === 'ne' ? s.titleNe : s.titleEn}</p>
                            <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500">
                              {lang === 'ne' ? s.detailNe : s.detailEn}
                            </p>
                            {s.actionType && (
                              <button
                                type="button"
                                onClick={() => handleSuggestionAction(s)}
                                className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0f766e] hover:underline"
                              >
                                <span>{lang === 'ne' ? s.actionLabelNe : s.actionLabelEn}</span>
                                <ArrowRight className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <p className="px-2 text-[10.5px] leading-relaxed text-slate-400">
              {tr('prototypeNote')}
            </p>
          </aside>
        </div>
      </div>

      {/* Crisp Mobile 5-Tab Bottom Bar (48px+ touch targets) */}
      <nav
        aria-label="Primary navigation"
        className="no-print fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-slate-200/75 bg-white/95 px-2 pb-[max(0.45rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-md md:hidden"
      >
        {NAV_ITEMS.map(({ id, icon: Icon, labelKey }) => {
          const active = activeTab === id;
          const hl = highlightId === `nav-${id}`;
          return (
            <button
              key={id}
              type="button"
              id={`nav-${id}`}
              onClick={() => setActiveTab(id)}
              className={`flex min-h-12 min-w-14 flex-col items-center justify-center gap-0.5 rounded-xl px-2 transition ${
                active ? 'text-[#0f766e]' : 'text-slate-400 hover:text-slate-600'
              } ${hl ? 'voice-highlight' : ''}`}
            >
              <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.25 : 1.7} />
              <span className={`text-[10.5px] ${active ? 'font-semibold' : 'font-medium'}`}>{tr(labelKey)}</span>
            </button>
          );
        })}
      </nav>

      {/* Toasts */}
      <div className="no-print pointer-events-none fixed inset-x-0 top-16 z-50 flex flex-col items-center gap-2 px-4 md:top-auto md:bottom-6 md:right-6 md:left-auto md:items-end md:px-0">
        {toasts.map((item) => {
          const cls =
            item.tone === 'success'
              ? 'bg-[#0f766e] text-white'
              : item.tone === 'warning'
                ? 'bg-amber-900 text-amber-50'
                : item.tone === 'danger'
                  ? 'bg-rose-800 text-white'
                  : 'bg-[#0f172a] text-white';
          return (
            <div
              key={item.id}
              className={`modal-enter pointer-events-auto inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-xs font-medium shadow-lg transition-all ${cls}`}
            >
              <span>{item.text}</span>
              {item.actionLabel && item.onAction && (
                <button
                  type="button"
                  onClick={() => item.onAction?.()}
                  className="shrink-0 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-white ring-1 ring-white/25 transition hover:bg-white/25"
                >
                  {item.actionLabel}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {/* Grounded RAG Chat, Live Camera Strip Reader & Family Check-In (mounted at viewport root outside .view-enter) */}
      <AiChatDrawer />
      <LiveCameraAskModal />
      <FamilyCheckInModal />
    </div>
  );
}
