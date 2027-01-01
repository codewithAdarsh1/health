import { useMemo } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  HeartHandshake,
  MessageCircle,
  MessageSquareText,
  Moon,
  Plus,
  ScanLine,
  ShieldAlert,
  Stethoscope,
  Sun,
  Sunrise,
  Volume2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { buildTodaySlots, formatShortDateTime, formatTimeDisplay, getNepalParts, type DayPeriod } from '../lib/time';
import { detectDuplicateIngredients, evaluateAllergies, getHighRiskEntry, hasWeeklySafeguardWarning } from '../lib/safety';
import { getLowStockMedicines, getMissedDoseAlert } from '../lib/caregiver';
import { PackResultBadge } from '../components/StatusBadge';
import { formatDoctorDisplayName } from '../lib/whatsapp';

export function HomeView() {
  const {
    store,
    lang,
    tr,
    setActiveTab,
    setScanSubTab,
    setProfileSubTab,
    logDose,
    loadDemoMedicines,
    readAloud,
    speakingId,
    openPackCheckFor,
    openWhatsAppPrompt,
    highlightId,
    setLiveVisitOpen,
    simpleMode,
    openChatWithPrompt,
    setCameraAskOpen,
    setFamilyModalOpen,
  } = useApp();

  const nepalNow = getNepalParts();
  const greetingKey =
    nepalNow.hour < 12 ? 'greetingMorning' : nepalNow.hour < 17 ? 'greetingAfternoon' : 'greetingEvening';
  const rawName = store.profile.fullName.trim();
  const displayName =
    rawName && rawName !== 'My Profile' && rawName !== 'मेरो खाता'
      ? rawName
      : lang === 'ne'
        ? 'नमस्ते'
        : 'Namaste';

  const slots = buildTodaySlots(store.medicines, store.reminderEvents);
  const completedCount = slots.filter((s) => s.event?.status === 'taken').length;
  const pct = slots.length > 0 ? Math.round((completedCount / slots.length) * 100) : 0;
  const nextPendingSlot = slots.find((s) => !s.event) ?? null;
  const doctor = store.profile.doctor;
  const latestCheck = store.packChecks[0] ?? null;

  // Real 7-day factual adherence counts from reminderEvents (zero fake stats)
  const weekBars = useMemo(() => {
    const out: { label: string; dateKey: string; taken: number; skipped: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000);
      const parts = getNepalParts(d);
      const eventsForDay = store.reminderEvents.filter((e) => e.slotKey.startsWith(`${parts.dateKey}|`));
      out.push({
        label: parts.weekday.slice(0, 1).toUpperCase() + parts.weekday.slice(1, 2),
        dateKey: parts.dateKey,
        taken: eventsForDay.filter((e) => e.status === 'taken').length,
        skipped: eventsForDay.filter((e) => e.status === 'skipped').length,
      });
    }
    return out;
  }, [store.reminderEvents]);

  const maxBar = Math.max(1, ...weekBars.map((b) => b.taken + b.skipped));

  const duplicateWarnings = useMemo(
    () => detectDuplicateIngredients(store.medicines),
    [store.medicines],
  );

  const lowStock = useMemo(() => getLowStockMedicines(store.medicines), [store.medicines]);
  const missedAlert = useMemo(() => getMissedDoseAlert(store.reminderEvents), [store.reminderEvents]);
  const showFamilyCard = lowStock.length > 0 || missedAlert.needsCheckIn;
  const minDaysLeft = lowStock.length > 0 ? lowStock[0]!.daysLeft : null;

  const allergyConflicts = useMemo(() => {
    const out: { id: string; genericName: string; strength: string; matched: string[] }[] = [];
    for (const med of store.medicines) {
      if (med.status !== 'active') continue;
      const ev = evaluateAllergies(med.genericName, med.ingredients, store.allergies, med.brand);
      if (ev.result === 'conflict') {
        out.push({
          id: med.id,
          genericName: med.genericName,
          strength: med.strength,
          matched: ev.matchedAllergies,
        });
      }
    }
    return out;
  }, [store.medicines, store.allergies]);

  // Real factual 7-day adherence % and current streak (zero fake numbers)
  const { weekTotal, weekAdherencePct, streakDays } = useMemo(() => {
    const taken = weekBars.reduce((sum, b) => sum + b.taken, 0);
    const skipped = weekBars.reduce((sum, b) => sum + b.skipped, 0);
    const total = taken + skipped;
    const adherence = total > 0 ? Math.round((taken / total) * 100) : null;

    // Align clean-day streak rule identically with ProfileView 14-day Insights
    const byDate = new Map<string, { taken: number; skipped: number; missed: number; logged: number }>();
    for (const ev of store.reminderEvents) {
      const datePart = ev.slotKey.split('|')[0];
      if (!datePart) continue;
      const bucket = byDate.get(datePart) ?? { taken: 0, skipped: 0, missed: 0, logged: 0 };
      bucket.logged += 1;
      if (ev.status === 'taken') bucket.taken += 1;
      else if (ev.status === 'skipped') bucket.skipped += 1;
      else if (ev.status === 'missed') bucket.missed += 1;
      byDate.set(datePart, bucket);
    }

    const todayKey = getNepalParts(new Date()).dateKey;
    const todayBucket = byDate.get(todayKey);
    let streak = 0;
    const startOffset = (todayBucket?.logged ?? 0) === 0 ? 1 : 0;
    for (let i = startOffset; i < 14; i++) {
      const key = getNepalParts(new Date(Date.now() - i * 86_400_000)).dateKey;
      const day = byDate.get(key);
      if (day && day.taken > 0 && day.skipped === 0 && day.missed === 0) {
        streak += 1;
      } else {
        break;
      }
    }

    return { weekTotal: total, weekAdherencePct: adherence, streakDays: streak };
  }, [weekBars, store.reminderEvents]);

  const periodGroups: ReadonlyArray<{
    id: DayPeriod;
    icon: typeof Sun;
    key: 'periodMorning' | 'periodAfternoon' | 'periodEvening';
  }> = [
    { id: 'morning', icon: Sunrise, key: 'periodMorning' },
    { id: 'afternoon', icon: Sun, key: 'periodAfternoon' },
    { id: 'evening', icon: Moon, key: 'periodEvening' },
  ];

  const todaySummaryText =
    slots.length === 0
      ? tr('noDosesToday')
      : slots
          .map(
            (s) =>
              `${s.medicine.genericName} ${s.medicine.strength}, ${s.medicine.dose} (${formatTimeDisplay(s.timeHHMM, lang)})`,
          )
          .join('. ');

  // Crisp single-color radial progress math for Today quick action ring
  const ringRadius = 21;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc * (1 - pct / 100);

  return (
    <div className="space-y-6 pt-1">
      {/* Crisp greeting header with generous breathing room */}
      <header className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12.5px] font-medium text-slate-500">
            {tr(greetingKey)} · {nepalNow.dateKey}
          </p>
          <h1 className="mt-1 truncate text-[28px] font-semibold leading-tight tracking-tight text-[#0f172a]">
            {displayName}
          </h1>
          {simpleMode && (
            <p className="mt-1 max-w-md text-[13px] leading-relaxed text-slate-500">
              {tr('realWorldThesis')}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => readAloud('home-today', todaySummaryText)}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition ${
            speakingId === 'home-today'
              ? 'border-[#0f766e] bg-[#0f766e] text-white'
              : 'border-slate-200/80 bg-white text-slate-600 hover:border-teal-300 hover:text-[#0f766e]'
          }`}
          aria-label={speakingId === 'home-today' ? tr('stop') : tr('listen')}
          title={speakingId === 'home-today' ? tr('stop') : tr('listen')}
        >
          <Volume2 className="h-[18px] w-[18px]" strokeWidth={1.8} />
        </button>
      </header>

      {/* Simple Mode: 2 calm big one-tap action cards (elderly-friendly) */}
      {simpleMode ? (
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            id="camera-ask-trigger"
            type="button"
            onClick={() => setCameraAskOpen(true)}
            className={`group flex min-h-[88px] items-center gap-4 rounded-2xl border border-teal-200/85 bg-teal-50/55 p-4 text-left transition hover:border-teal-300 hover:bg-teal-50 ${
              highlightId === 'camera-ask-trigger' ? 'voice-highlight' : ''
            }`}
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#0f766e] text-white transition group-hover:bg-[#0d9488]">
              <Camera className="h-6 w-6" strokeWidth={1.85} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[16px] font-semibold leading-snug text-[#0f172a]">
                {tr('showAndAskTitle')}
              </p>
              <p className="mt-0.5 text-[12.5px] leading-snug text-slate-600">
                {tr('showAndAskSub')}
              </p>
            </div>
            <ChevronRight className="h-5 w-5 shrink-0 text-teal-600/70" />
          </button>

          <button
            id="ask-ai-trigger"
            type="button"
            onClick={() => openChatWithPrompt()}
            className={`group flex min-h-[88px] items-center gap-4 rounded-2xl border border-slate-200/85 bg-white p-4 text-left transition hover:border-teal-300 hover:bg-slate-50/60 ${
              highlightId === 'ask-ai-trigger' ? 'voice-highlight' : ''
            }`}
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-[#0f766e] transition group-hover:bg-teal-50">
              <MessageSquareText className="h-6 w-6" strokeWidth={1.85} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[16px] font-semibold leading-snug text-[#0f172a]">
                {tr('askAiTitle')}
              </p>
              <p className="mt-0.5 text-[12.5px] leading-snug text-slate-500">
                {tr('askAiSub')}
              </p>
            </div>
            <ChevronRight className="h-5 w-5 shrink-0 text-slate-300" />
          </button>
        </section>
      ) : (
        /* Pro Mode: Calm 5-item quick-action row (restrained hairline rings) */
        <div className="no-scrollbar -mx-1 flex items-start justify-between gap-2 overflow-x-auto px-1 pb-0.5 sm:justify-start sm:gap-5">
          {/* 1. Today adherence hairline ring */}
          <button
            type="button"
            onClick={() => setActiveTab('meds')}
            className="flex w-[64px] shrink-0 flex-col items-center gap-1.5 text-center"
          >
            <div className="relative flex h-13 w-13 items-center justify-center rounded-full bg-white ring-1 ring-slate-200/75">
              <svg className="h-12 w-12 -rotate-90" viewBox="0 0 48 48" aria-hidden="true">
                <circle cx="24" cy="24" r={ringRadius} fill="none" stroke="#e2e8f0" strokeWidth="2.5" />
                <circle
                  cx="24"
                  cy="24"
                  r={ringRadius}
                  fill="none"
                  stroke="#0d9488"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={ringCirc}
                  strokeDashoffset={ringOffset}
                  className="transition-all duration-300"
                />
              </svg>
              <span className="absolute text-[11px] font-semibold tabular-nums text-[#0f172a]">{pct}%</span>
            </div>
            <span className="text-[11px] font-medium text-slate-600">{tr('storyDoses')}</span>
          </button>

          {/* 2. Live Visit AI */}
          <button
            id="live-ai-trigger"
            type="button"
            onClick={() => setLiveVisitOpen(true)}
            className={`flex w-[64px] shrink-0 flex-col items-center gap-1.5 rounded-xl py-0.5 text-center ${
              highlightId === 'live-ai-trigger' ? 'voice-highlight' : ''
            }`}
          >
            <div className="flex h-13 w-13 items-center justify-center rounded-full bg-teal-50 text-[#0f766e] ring-1 ring-teal-200/80 transition hover:bg-teal-100/70">
              <Stethoscope className="h-5 w-5" strokeWidth={1.8} />
            </div>
            <span className="text-[11px] font-medium text-slate-600">{lang === 'ne' ? 'लाइभ AI' : 'Live AI'}</span>
          </button>

          {/* 3. Pack Check */}
          <button
            type="button"
            onClick={() => {
              setScanSubTab('pack');
              setActiveTab('scan');
            }}
            className="flex w-[64px] shrink-0 flex-col items-center gap-1.5 text-center"
          >
            <div className="flex h-13 w-13 items-center justify-center rounded-full bg-white text-slate-700 ring-1 ring-slate-200/85 transition hover:ring-teal-300 hover:text-[#0f766e]">
              <CheckCircle2 className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <span className="text-[11px] font-medium text-slate-600">{tr('storyPackCheck')}</span>
          </button>

          {/* 4. Scan Rx */}
          <button
            type="button"
            onClick={() => {
              setScanSubTab('ocr');
              setActiveTab('scan');
            }}
            className="flex w-[64px] shrink-0 flex-col items-center gap-1.5 text-center"
          >
            <div className="flex h-13 w-13 items-center justify-center rounded-full bg-white text-slate-700 ring-1 ring-slate-200/85 transition hover:ring-teal-300 hover:text-[#0f766e]">
              <ScanLine className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <span className="text-[11px] font-medium text-slate-600">{tr('storyScanRx')}</span>
          </button>

          {/* 5. Ask Doctor */}
          <button
            type="button"
            onClick={() =>
              openWhatsAppPrompt({
                reason: 'manual_question',
                shortSummary: lang === 'ne' ? 'मेरो औषधिको बारेमा सानो सोधपुछ छ।' : 'Quick question about my medicine card.',
              })
            }
            className="flex w-[64px] shrink-0 flex-col items-center gap-1.5 text-center"
          >
            <div className="flex h-13 w-13 items-center justify-center rounded-full bg-white text-slate-700 ring-1 ring-slate-200/85 transition hover:ring-teal-300 hover:text-[#0f766e]">
              <MessageCircle className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <span className="text-[11px] font-medium text-slate-600">{tr('storyDoctor')}</span>
          </button>
        </div>
      )}

      {/* High-craft Next Dose hero card (single deep clinical teal anchor) */}
      {nextPendingSlot ? (
        <section
          id="today-next-dose"
          className={`rounded-2xl bg-[#0f766e] p-5 sm:p-6 text-white ${
            highlightId === 'today-next-dose' ? 'voice-highlight' : ''
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12px] font-medium text-teal-100/85">
                {tr('nextDoseLabel')} · {formatTimeDisplay(nextPendingSlot.timeHHMM, lang)}
              </p>
              <h2 className="mt-1.5 text-[22px] font-semibold capitalize leading-snug tracking-tight">
                {nextPendingSlot.medicine.genericName}{' '}
                <span className="font-normal text-teal-100/90">{nextPendingSlot.medicine.strength}</span>
              </h2>
              <p className="mt-1 text-[13px] text-teal-50/80">
                {nextPendingSlot.medicine.dose}
                {nextPendingSlot.medicine.company ? ` · ${nextPendingSlot.medicine.company}` : ''}
              </p>
            </div>
            {getHighRiskEntry(nextPendingSlot.medicine.genericName) && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-medium text-teal-50 ring-1 ring-white/20">
                <AlertTriangle className="h-3 w-3 text-amber-200" />
                {tr('highRiskShort')}
              </span>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                logDose(nextPendingSlot.medicine.id, nextPendingSlot.slotKey, nextPendingSlot.dueAtUtc, 'taken')
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2.5 text-[13px] font-semibold text-[#0f766e] transition hover:bg-teal-50"
            >
              <Check className="h-4 w-4" strokeWidth={2.4} />
              {tr('taken')}
            </button>
            <button
              type="button"
              onClick={() => openPackCheckFor(nextPendingSlot.medicine.id)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/12 px-3.5 py-2.5 text-[13px] font-medium text-white ring-1 ring-white/20 transition hover:bg-white/20"
            >
              <ScanLine className="h-3.5 w-3.5" />
              {tr('checkThisPack')}
            </button>
            <button
              type="button"
              onClick={() =>
                logDose(nextPendingSlot.medicine.id, nextPendingSlot.slotKey, nextPendingSlot.dueAtUtc, 'skipped')
              }
              className="inline-flex items-center gap-1 rounded-xl px-3 py-2.5 text-[13px] font-medium text-teal-100/90 transition hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
              {tr('skipped')}
            </button>
          </div>
        </section>
      ) : store.medicines.length > 0 && slots.length > 0 ? (
        <section className="flex items-center gap-3.5 rounded-2xl border border-emerald-200/80 bg-emerald-50/55 p-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0f766e] text-white">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div>
            <p className="text-[14px] font-semibold text-[#0f172a]">{tr('allDoneTitle')}</p>
            <p className="text-[12.5px] text-slate-600">
              {completedCount}/{slots.length} {tr('taken')} · {tr('allDoneSub')}
            </p>
          </div>
        </section>
      ) : store.medicines.length === 0 ? (
        <section className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-dashed border-slate-300 bg-white p-5 sm:flex-row sm:items-center">
          <p className="text-[13.5px] font-medium text-slate-700">{tr('loadSampleHint')}</p>
          <button
            type="button"
            onClick={loadDemoMedicines}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#0f766e] px-4 py-2.5 text-[12.5px] font-semibold text-white transition hover:bg-[#0d9488]"
          >
            <Plus className="h-4 w-4" />
            {tr('addSampleData')}
          </button>
        </section>
      ) : null}

      {/* Active Allergy Conflict banner (ONLY shown if triggered) */}
      {allergyConflicts.length > 0 && (
        <section
          role="alert"
          className="rounded-2xl border border-rose-200/90 bg-rose-50/75 px-4 py-3.5 text-rose-950"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
              <div className="min-w-0 text-xs leading-relaxed">
                <p className="font-semibold">{tr('allergyBannerTitle')}</p>
                <ul className="mt-1 space-y-0.5 text-[11.5px] text-rose-900">
                  {allergyConflicts.map((c) => (
                    <li key={c.id}>
                      <span className="font-semibold capitalize">{c.genericName}</span>{' '}
                      <span className="text-rose-700">{c.strength}</span>
                      {' ↔ '}
                      <span>{c.matched.join(', ')}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-[11px] text-rose-800/90">{tr('allergyBannerDesc')}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                openWhatsAppPrompt({
                  reason: 'allergy_conflict',
                  shortSummary: allergyConflicts
                    .map((c) => `${c.genericName} ↔ ${c.matched.join(', ')}`)
                    .join('; '),
                })
              }
              className="shrink-0 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 ring-1 ring-rose-200 transition hover:bg-rose-100/70"
            >
              {tr('storyDoctor')} →
            </button>
          </div>
        </section>
      )}

      {/* Duplicate active ingredient safety banner (overlap flag only, zero dose math) */}
      {duplicateWarnings.length > 0 && (
        <section
          role="alert"
          className="rounded-2xl border border-amber-200/90 bg-amber-50/75 px-4 py-3.5 text-amber-950"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="min-w-0 text-xs leading-relaxed">
                <p className="font-semibold">{tr('duplicateIngredientTitle')}</p>
                <ul className="mt-1 space-y-0.5 text-[11.5px] text-amber-900">
                  {duplicateWarnings.map((w) => (
                    <li key={w.ingredient}>
                      <span className="font-semibold capitalize">{w.ingredient}</span>
                      {' — '}
                      <span className="capitalize">{w.medicineNames.join(' + ')}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-[11px] text-amber-800/90">{tr('duplicateIngredientDesc')}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('meds')}
              className="shrink-0 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-200 transition hover:bg-amber-100/70"
            >
              {tr('navMeds')} →
            </button>
          </div>
        </section>
      )}

      {/* Calm Refill & Family Check-In card (ONLY shown when low stock or 48h missed doses) */}
      {showFamilyCard && (
        <section
          className={`rounded-2xl border px-4 py-3.5 ${
            minDaysLeft !== null && minDaysLeft <= 2
              ? 'border-rose-200/85 bg-rose-50/55 text-rose-950'
              : 'border-teal-200/80 bg-teal-50/50 text-[#0f172a]'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  minDaysLeft !== null && minDaysLeft <= 2
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-teal-100/80 text-[#0f766e]'
                }`}
              >
                <HeartHandshake className="h-4.5 w-4.5" strokeWidth={1.85} />
              </div>
              <div className="min-w-0 text-xs leading-snug">
                <p className="font-semibold">
                  {lowStock.length > 0
                    ? lang === 'ne'
                      ? `${lowStock.length} औषधि सकिन लाग्यो (≤${minDaysLeft} दिन)`
                      : `${lowStock.length} ${lowStock.length === 1 ? 'medicine' : 'medicines'} running low (≤${minDaysLeft}d left)`
                    : tr('missedCheckInTitle')}
                </p>
                <p className="mt-0.5 text-[11.5px] text-slate-600">
                  {lowStock.length > 0 && missedAlert.needsCheckIn
                    ? lang === 'ne'
                      ? `पछिल्लो ४८ घण्टामा ${missedAlert.count48h} खुराक छुटेको छ।`
                      : `${missedAlert.count48h} doses skipped in 48h.`
                    : missedAlert.needsCheckIn
                      ? lang === 'ne'
                        ? `पछिल्लो ४८ घण्टामा ${missedAlert.count48h} खुराक छुटेको छ — परिवारलाई खबर गर्ने?`
                        : `${missedAlert.count48h} doses skipped in 48h — check in with family?`
                      : lang === 'ne'
                        ? 'रिफिलको लागि परिवारलाई छोटो WhatsApp पठाउनुहोस्।'
                        : 'Send a short, consented WhatsApp update to family.'}
                </p>
              </div>
            </div>
            <button
              id="family-trigger"
              type="button"
              onClick={() => setFamilyModalOpen(true)}
              className={`shrink-0 whitespace-nowrap rounded-xl bg-white px-3 py-2 text-[11.5px] font-semibold text-[#0f766e] ring-1 ring-teal-200/90 transition hover:bg-teal-50 ${
                highlightId === 'family-trigger' ? 'voice-highlight' : ''
              }`}
            >
              {tr('updateFamilyBtn')}
            </button>
          </div>
        </section>
      )}

      {/* Today's Schedule — clean hairline-divided list (no nested boxes!) */}
      <section
        id="today-schedule"
        className={`rounded-2xl border border-slate-200/75 bg-white ${
          highlightId === 'today-schedule' ? 'voice-highlight' : ''
        }`}
      >
        <div className="flex items-center justify-between px-5 pt-5 pb-3">
          <h2 className="text-[14px] font-semibold text-[#0f172a]">{tr('todaySchedule')}</h2>
          <span className="text-[12px] font-medium tabular-nums text-slate-500">
            {completedCount}/{slots.length} {tr('taken')}
          </span>
        </div>

        {/* Hairline progress bar */}
        <div className="mx-5 h-1 overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-[#0d9488] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>

        {slots.length === 0 ? (
          <p className="px-5 py-8 text-center text-[13px] text-slate-400">{tr('noDosesToday')}</p>
        ) : (
          <div className="mt-2 divide-y divide-slate-100">
            {periodGroups.map(({ id: period, icon: PIcon, key }) => {
              const items = slots.filter((s) => s.period === period);
              if (items.length === 0) return null;
              return (
                <div key={period} className="px-5 py-3.5">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    <PIcon className="h-3.5 w-3.5" />
                    <span>{tr(key)}</span>
                  </div>

                  <div className="divide-y divide-slate-100/90">
                    {items.map((slot) => {
                      const highRisk = getHighRiskEntry(slot.medicine.genericName);
                      const weeklyWarn = hasWeeklySafeguardWarning(slot.medicine);
                      const status = slot.event?.status;

                      return (
                        <div
                          key={`${slot.medicine.id}-${slot.slotKey}`}
                          className={`flex items-center justify-between gap-3 py-3 transition ${
                            status === 'skipped' ? 'opacity-55' : ''
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`text-[14px] font-medium capitalize ${
                                  status === 'taken' ? 'text-slate-500 line-through decoration-slate-300' : 'text-[#0f172a]'
                                }`}
                              >
                                {slot.medicine.genericName}
                              </span>
                              <span className="text-[12.5px] font-normal text-slate-500">
                                {slot.medicine.strength}
                              </span>
                              {highRisk && !status && (
                                <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-amber-200/70">
                                  {tr('highRiskShort')}
                                </span>
                              )}
                              {weeklyWarn && (
                                <span className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200/70">
                                  {tr('weeklyShort')}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 truncate text-[12px] text-slate-500">
                              {slot.medicine.dose} · {formatTimeDisplay(slot.timeHHMM, lang)}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openPackCheckFor(slot.medicine.id)}
                              className="flex h-9 w-9 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-50 hover:text-[#0f766e]"
                              title={tr('checkThisPack')}
                              aria-label={tr('checkThisPack')}
                            >
                              <ScanLine className="h-4 w-4" strokeWidth={1.8} />
                            </button>
                            <button
                              type="button"
                              onClick={() => logDose(slot.medicine.id, slot.slotKey, slot.dueAtUtc, 'taken')}
                              className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                                status === 'taken'
                                  ? 'border-[#0f766e] bg-[#0f766e] text-white'
                                  : 'border-slate-200 bg-white text-slate-500 hover:border-teal-400 hover:text-[#0f766e]'
                              }`}
                              aria-label={tr('taken')}
                            >
                              <Check className="h-4 w-4" strokeWidth={2.2} />
                            </button>
                            <button
                              type="button"
                              onClick={() => logDose(slot.medicine.id, slot.slotKey, slot.dueAtUtc, 'skipped')}
                              className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                                status === 'skipped'
                                  ? 'border-slate-600 bg-slate-600 text-white'
                                  : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300 hover:text-slate-700'
                              }`}
                              aria-label={tr('skipped')}
                            >
                              <X className="h-4 w-4" strokeWidth={2} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Pro Mode only: 7-day insights strip & summary footer */}
      {!simpleMode && (
        <>
          {/* Compact 7-day logged doses bar strip */}
          <section className="rounded-2xl border border-slate-200/75 bg-white px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[12.5px] font-semibold text-slate-700">{tr('weekLoggedTitle')}</h3>
                {weekTotal > 0 && weekAdherencePct !== null && (
                  <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#0f766e]">
                    {weekAdherencePct}% {tr('adherencePctLabel')}
                  </span>
                )}
                {streakDays > 0 && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-slate-600">
                    {streakDays}
                    {tr('dayStreakLabel')}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setProfileSubTab('data');
                  setActiveTab('profile');
                }}
                className="text-[11.5px] font-medium text-[#0f766e] hover:underline"
              >
                {tr('view14DayInsights')} →
              </button>
            </div>

            <div className="mt-3.5 grid grid-cols-7 items-end gap-2">
              {weekBars.map((b) => {
                const total = b.taken + b.skipped;
                const barHeightPct = total > 0 ? Math.max(18, Math.round((total / maxBar) * 100)) : 8;
                return (
                  <div key={b.dateKey} className="flex flex-col items-center gap-1">
                    <span className="h-3.5 text-[10px] font-medium tabular-nums text-slate-500">
                      {total > 0 ? b.taken : ''}
                    </span>
                    <div className="flex h-11 w-full items-end justify-center rounded-lg bg-slate-50 px-1 pb-1">
                      <div
                        className={`w-full max-w-6 rounded-sm transition-all ${
                          b.taken > 0
                            ? 'bg-[#0d9488]'
                            : b.skipped > 0
                              ? 'bg-slate-300'
                              : 'bg-slate-200/70'
                        }`}
                        style={{ height: `${barHeightPct}%` }}
                      />
                    </div>
                    <span className="text-[10.5px] font-medium text-slate-400">{b.label}</span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Minimal collapsed Doctor & Recent Check summary footer row */}
          <footer className="divide-y divide-slate-100 rounded-2xl border border-slate-200/75 bg-white sm:grid sm:grid-cols-2 sm:divide-x sm:divide-y-0">
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className="flex items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-slate-50/70 sm:rounded-l-2xl"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-400">{tr('doctorConnected')}</p>
                <p className="mt-0.5 truncate text-[13px] font-semibold text-[#0f172a]">
                  {doctor ? formatDoctorDisplayName(doctor.name, lang) : tr('doctorNotLinked')}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {doctor && (
                  <span
                    className={`h-2 w-2 rounded-full ${
                      doctor.status === 'verified' ? 'bg-emerald-500' : 'bg-amber-400'
                    }`}
                  />
                )}
                <ChevronRight className="h-4 w-4 text-slate-300" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setScanSubTab('pack');
                setActiveTab('scan');
              }}
              className="flex items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-slate-50/70 sm:rounded-r-2xl"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-400">{tr('recentChecks')}</p>
                {latestCheck ? (
                  <div className="mt-0.5 flex items-center gap-2">
                    <span className="truncate text-[13px] font-semibold capitalize text-[#0f172a]">
                      {latestCheck.medicineName}
                    </span>
                    <span className="hidden shrink-0 text-[11px] text-slate-400 sm:inline">
                      {formatShortDateTime(latestCheck.createdAt, lang)}
                    </span>
                  </div>
                ) : (
                  <p className="mt-0.5 text-[13px] font-medium text-slate-500">{tr('noChecksYet')}</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {latestCheck && <PackResultBadge result={latestCheck.result} lang={lang} />}
                <ChevronRight className="h-4 w-4 text-slate-300" />
              </div>
            </button>
          </footer>
        </>
      )}

      {!showFamilyCard && (
        <div className="flex justify-center">
          <button
            id="family-trigger"
            type="button"
            onClick={() => setFamilyModalOpen(true)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium text-slate-500 transition hover:bg-white hover:text-[#0f766e] ${
              highlightId === 'family-trigger' ? 'voice-highlight' : ''
            }`}
          >
            <HeartHandshake className="h-3.5 w-3.5" />
            <span>{tr('sendFamilyQuietLink')}</span>
          </button>
        </div>
      )}

      <p className="text-center text-[11px] text-slate-400 xl:hidden">{tr('prototypeNote')}</p>
    </div>
  );
}
