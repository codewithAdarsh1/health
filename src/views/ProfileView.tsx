import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Lock,
  LogOut,
  MessageCircle,
  Plus,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { ConsentType, DoctorLink } from '../lib/schemas';
import {
  detectDuplicateIngredients,
  evaluateAllergies,
  getHighRiskEntry,
} from '../lib/safety';
import { exportStoreAsJson, makeId } from '../lib/store';
import { formatShortDateTime, getDayPeriod, getNepalParts } from '../lib/time';

type AccordionKey = 'basic' | 'doctor' | 'allergies' | 'consents';

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y = 2027, m = 1, d = 1] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function ProfileView() {
  const {
    store,
    lang,
    tr,
    online,
    syncing,
    profileSubTab,
    setProfileSubTab,
    updateProfile,
    setConsent,
    addAllergy,
    removeAllergy,
    openWhatsAppPrompt,
    loadFullDemoScenario,
    exportJson,
    importJson,
    triggerSync,
    signOutAndWipe,
    toast,
  } = useApp();

  const [nameDraft, setNameDraft] = useState(store.profile.fullName);
  const [phoneDraft, setPhoneDraft] = useState(store.profile.phone);
  const [allergyInput, setAllergyInput] = useState('');
  const [docName, setDocName] = useState(store.profile.doctor?.name ?? '');
  const [docPhone, setDocPhone] = useState(store.profile.doctor?.whatsappPhone ?? '');
  const [docClinic, setDocClinic] = useState(store.profile.doctor?.clinicName ?? '');
  const [showRawJson, setShowRawJson] = useState(false);
  const [showActivityLog, setShowActivityLog] = useState(false);
  const [openSections, setOpenSections] = useState<Set<AccordionKey>>(
    () => new Set([store.profile.doctor ? 'allergies' : 'doctor']),
  );

  const doctor = store.profile.doctor;
  const activeMeds = useMemo(
    () => store.medicines.filter((m) => m.status === 'active'),
    [store.medicines],
  );

  // --- LIVE DATA INTERPRETATION METRICS (100% computed from store — zero fake numbers!) ---
  const insights = useMemo(() => {
    const todayKey = getNepalParts(new Date()).dateKey;
    const dayKeys = Array.from({ length: 14 }, (_, i) => shiftDateKey(todayKey, i - 13));
    const daySet = new Set(dayKeys);

    const perDay = new Map<string, { taken: number; skipped: number; missed: number }>();
    for (const k of dayKeys) perDay.set(k, { taken: 0, skipped: 0, missed: 0 });

    const periodStats = {
      morning: { taken: 0, total: 0 },
      afternoon: { taken: 0, total: 0 },
      evening: { taken: 0, total: 0 },
    };

    let taken14 = 0;
    let total14 = 0;

    for (const ev of store.reminderEvents) {
      const [slotDate = '', slotTime = '08:00'] = ev.slotKey.split('|');
      const key = /^\d{4}-\d{2}-\d{2}$/.test(slotDate) ? slotDate : getNepalParts(ev.dueAt).dateKey;
      if (!daySet.has(key)) continue;

      const bucket = perDay.get(key);
      if (bucket) {
        if (ev.status === 'taken') bucket.taken += 1;
        else if (ev.status === 'skipped') bucket.skipped += 1;
        else bucket.missed += 1;
      }

      const period = getDayPeriod(slotTime);
      periodStats[period].total += 1;
      if (ev.status === 'taken') {
        periodStats[period].taken += 1;
        taken14 += 1;
      }
      total14 += 1;
    }

    const trend = dayKeys.map((dateKey) => {
      const d = perDay.get(dateKey) ?? { taken: 0, skipped: 0, missed: 0 };
      const logged = d.taken + d.skipped + d.missed;
      return {
        dateKey,
        shortLabel: dateKey.slice(5),
        taken: d.taken,
        skipped: d.skipped,
        missed: d.missed,
        logged,
        pct: logged > 0 ? Math.round((d.taken / logged) * 100) : null,
      };
    });

    // Streak: consecutive calendar days ending today (or yesterday if today has no logs yet)
    // with >= 1 taken dose and 0 skipped/missed doses.
    let streak = 0;
    let cursor = trend.length - 1;
    if (cursor >= 0 && (trend[cursor]?.logged ?? 0) === 0) {
      cursor -= 1;
    }
    while (cursor >= 0) {
      const day = trend[cursor]!;
      if (day.taken > 0 && day.skipped === 0 && day.missed === 0) {
        streak += 1;
        cursor -= 1;
      } else {
        break;
      }
    }

    const highRiskMeds = activeMeds.filter((m) => getHighRiskEntry(m.genericName) !== null);
    const verifiedHighRiskCount = highRiskMeds.filter((m) => {
      const latest = store.packChecks.find((p) => p.medicineId === m.id);
      return latest?.result === 'match';
    }).length;

    const duplicateWarnings = detectDuplicateIngredients(activeMeds);

    const allergyMatrix = activeMeds.map((med) => ({
      med,
      cells: store.allergies.map((allergy) => ({
        allergy,
        evalResult: evaluateAllergies(med.genericName, med.ingredients, [allergy], med.brand),
      })),
    }));

    return {
      trend,
      taken14,
      total14,
      adherencePct14: total14 > 0 ? Math.round((taken14 / total14) * 100) : null,
      streak,
      periodStats,
      highRiskTotal: highRiskMeds.length,
      verifiedHighRiskCount,
      duplicateWarnings,
      allergyMatrix,
    };
  }, [store.reminderEvents, store.packChecks, store.allergies, activeMeds]);

  function toggleSection(key: AccordionKey) {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function handleSaveDoctor(e: React.FormEvent) {
    e.preventDefault();
    if (!docName.trim() || !docPhone.trim()) return;
    const updated: DoctorLink = {
      id: doctor?.id ?? makeId(),
      name: docName.trim(),
      whatsappPhone: docPhone.trim(),
      clinicName: docClinic.trim() || null,
      verificationCode: doctor?.verificationCode ?? String(Math.floor(100000 + Math.random() * 900000)),
      verificationSentAt: doctor?.verificationSentAt ?? null,
      verifiedAt: doctor?.verifiedAt ?? null,
      status: doctor?.whatsappPhone === docPhone.trim() ? doctor.status : 'unverified',
    };
    updateProfile({ doctor: updated });
    toast(lang === 'ne' ? 'डाक्टरको विवरण सुरक्षित भयो' : 'Doctor WhatsApp saved', 'success');
  }

  function handleImportFile(file: File | null) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = importJson(String(reader.result ?? ''));
      if (!res.ok) toast(res.error ?? 'Invalid JSON', 'danger');
    };
    reader.readAsText(file);
  }

  const grantedConsents = store.consents.filter((c) => c.granted).length;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-slate-200/80 bg-slate-100/80 p-1">
          <button
            type="button"
            onClick={() => setProfileSubTab('settings')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              profileSubTab === 'settings' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {tr('tabSettings')}
          </button>
          <button
            type="button"
            onClick={() => setProfileSubTab('data')}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              profileSubTab === 'data' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            {lang === 'ne' ? 'तथ्यांक र JSON' : 'Insights & JSON'}
          </button>
        </div>
      </div>

      {/* --- TAB 1: TIDY SETTINGS ACCORDIONS --- */}
      {profileSubTab === 'settings' && (
        <div className="space-y-3">
          {/* 1. Basic Info */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/75 bg-white">
            <button
              type="button"
              onClick={() => toggleSection('basic')}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
                  <User className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900">{tr('stepInfoTitle')}</h2>
                  <p className="truncate text-xs text-slate-500">
                    {store.profile.fullName || (lang === 'ne' ? 'नाम राखिएको छैन' : 'Not set')}
                    {store.profile.phone ? ` · ${store.profile.phone}` : ''}
                  </p>
                </div>
              </div>
              {openSections.has('basic') ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
              )}
            </button>
            {openSections.has('basic') && (
              <div className="space-y-3 border-t border-slate-100 px-5 py-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    placeholder={tr('fullName')}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                  <input
                    value={phoneDraft}
                    onChange={(e) => setPhoneDraft(e.target.value)}
                    placeholder={tr('phone')}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    updateProfile({ fullName: nameDraft.trim(), phone: phoneDraft.trim() });
                    toast(tr('synced'), 'success');
                  }}
                  className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
                >
                  {tr('save')}
                </button>
              </div>
            )}
          </section>

          {/* 2. Doctor WhatsApp Link */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/75 bg-white">
            <button
              type="button"
              onClick={() => toggleSection('doctor')}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <MessageCircle className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900">{tr('stepDoctorTitle')}</h2>
                  <p className="truncate text-xs text-slate-500">
                    {doctor ? `${doctor.name} · ${doctor.whatsappPhone}` : lang === 'ne' ? 'जोडिएको छैन' : 'Not linked yet'}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {doctor && (
                  <span
                    className={`hidden items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold sm:inline-flex ${
                      doctor.status === 'verified'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    {doctor.status === 'verified' ? tr('doctorVerified') : tr('doctorUnverified')}
                  </span>
                )}
                {openSections.has('doctor') ? (
                  <ChevronUp className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                )}
              </div>
            </button>
            {openSections.has('doctor') && (
              <form onSubmit={handleSaveDoctor} className="space-y-2.5 border-t border-slate-100 px-5 py-4">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    value={docName}
                    onChange={(e) => setDocName(e.target.value)}
                    placeholder={tr('doctorName')}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                  <input
                    value={docPhone}
                    onChange={(e) => setDocPhone(e.target.value)}
                    placeholder={tr('doctorPhone')}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <input
                  value={docClinic}
                  onChange={(e) => setDocClinic(e.target.value)}
                  placeholder={tr('clinicName')}
                  className="w-full rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:bg-white focus:outline-none"
                />
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="submit"
                    className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    {tr('save')}
                  </button>
                  {doctor && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          openWhatsAppPrompt({
                            reason: 'verify_doctor',
                            referenceCode: doctor.verificationCode,
                            shortSummary:
                              lang === 'ne'
                                ? `बिरामी फोन प्रमाणिकरण कोड: ${doctor.verificationCode}`
                                : `Patient phone link verification code: ${doctor.verificationCode}`,
                            onSent: () => {
                              updateProfile({
                                doctor: {
                                  ...doctor,
                                  status: doctor.status === 'verified' ? 'verified' : 'pending_whatsapp',
                                  verificationSentAt: new Date().toISOString(),
                                },
                              });
                            },
                          })
                        }
                        className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-800"
                      >
                        {tr('verifyDoctorPhone')}
                      </button>
                      {doctor.status !== 'verified' && (
                        <button
                          type="button"
                          onClick={() =>
                            updateProfile({
                              doctor: {
                                ...doctor,
                                status: 'verified',
                                verifiedAt: new Date().toISOString(),
                              },
                            })
                          }
                          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          {tr('markDoctorVerified')}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </form>
            )}
          </section>

          {/* 3. Allergies */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/75 bg-white">
            <button
              type="button"
              onClick={() => toggleSection('allergies')}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
                  <ShieldAlert className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900">{tr('stepAllergyTitle')}</h2>
                  <p className="truncate text-xs text-slate-500">
                    {store.allergies.length > 0
                      ? store.allergies.map((a) => a.substance).join(', ')
                      : tr('noAllergies')}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-slate-600">
                  {store.allergies.length}
                </span>
                {openSections.has('allergies') ? (
                  <ChevronUp className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                )}
              </div>
            </button>
            {openSections.has('allergies') && (
              <div className="space-y-3 border-t border-slate-100 px-5 py-4">
                <div className="flex gap-2">
                  <input
                    value={allergyInput}
                    onChange={(e) => setAllergyInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addAllergy(allergyInput);
                        setAllergyInput('');
                      }
                    }}
                    placeholder={tr('allergyPlaceholder')}
                    className="flex-1 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      addAllergy(allergyInput);
                      setAllergyInput('');
                    }}
                    className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white transition hover:bg-teal-800"
                    aria-label={tr('add')}
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {store.allergies.length === 0 ? (
                    <p className="text-xs text-slate-400">{tr('noAllergies')}</p>
                  ) : (
                    store.allergies.map((a) => (
                      <span
                        key={a.id}
                        className="inline-flex items-center gap-1 rounded-full border border-rose-200/80 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-800"
                      >
                        {a.substance}
                        <button type="button" onClick={() => removeAllergy(a.id)} aria-label={`Remove ${a.substance}`}>
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    ))
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 4. Privacy Consents */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/75 bg-white">
            <button
              type="button"
              onClick={() => toggleSection('consents')}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900">{tr('stepConsentTitle')}</h2>
                  <p className="text-xs text-slate-500">
                    {grantedConsents}/{store.consents.length} {lang === 'ne' ? 'सक्रिय' : 'enabled'}
                  </p>
                </div>
              </div>
              {openSections.has('consents') ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
              )}
            </button>
            {openSections.has('consents') && (
              <div className="divide-y divide-slate-100 border-t border-slate-100 px-5 py-2">
                {(
                  [
                    ['voice', 'consentVoice', 'consentVoiceDesc'],
                    ['recording', 'consentRecording', 'consentRecordingDesc'],
                    ['whatsapp', 'consentWhatsapp', 'consentWhatsappDesc'],
                    ['pharmacy_share', 'consentPharmacy', 'consentPharmacyDesc'],
                  ] as const
                ).map(([type, titleKey, descKey]) => {
                  const checked = store.consents.find((c) => c.type === (type as ConsentType))?.granted ?? false;
                  return (
                    <label key={type} className="flex cursor-pointer items-center justify-between gap-3 py-3">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">{tr(titleKey)}</p>
                        <p className="text-[11px] text-slate-500">{tr(descKey)}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => setConsent(type, e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-700"
                      />
                    </label>
                  );
                })}
              </div>
            )}
          </section>

          <button
            type="button"
            onClick={() => void signOutAndWipe()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-rose-200/80 bg-white py-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
          >
            <LogOut className="h-4 w-4" />
            {tr('wipeLocal')}
          </button>
        </div>
      )}

      {/* --- TAB 2: DATA INTERPRETATION DASHBOARD & JSON VAULT --- */}
      {profileSubTab === 'data' && (
        <div className="space-y-4">
          {/* 1-tap labeled demo loader */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-teal-200/75 bg-teal-50/40 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-teal-950">
                {lang === 'ne' ? 'तथ्यांक विश्लेषण (वास्तविक JSON डेटाबाट गणना)' : 'Live Health Data Interpretation'}
              </p>
              <p className="text-[11px] text-teal-900/70">
                {lang === 'ne'
                  ? 'सबै ग्राफ र जोखिम तालिका तपाईंको सुरक्षित डेटाबाट प्रत्यक्ष बन्छन् — नक्कली संख्या छैन।'
                  : 'All charts & matrices compute live from your stored JSON. Sample demo data is clearly labeled & clearable.'}
              </p>
            </div>
            <button
              type="button"
              onClick={loadFullDemoScenario}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-teal-800 active:scale-[0.985]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{lang === 'ne' ? '१४-दिने नमुना डेटा लोड' : 'Load 14-Day Demo History'}</span>
            </button>
          </div>

          {/* Real KPI strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-slate-200/75 bg-white p-4 text-center">
              <p className="text-2xl font-bold tabular-nums text-slate-900">
                {insights.adherencePct14 !== null ? `${insights.adherencePct14}%` : '—'}
              </p>
              <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                {lang === 'ne' ? '१४-दिने पूरा' : '14-Day Taken'}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200/75 bg-white p-4 text-center">
              <p className="text-2xl font-bold tabular-nums text-teal-800">
                {insights.taken14}/{insights.total14}
              </p>
              <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                {lang === 'ne' ? 'दर्ता खुराक' : 'Logged Doses'}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200/75 bg-white p-4 text-center">
              <p className="text-2xl font-bold tabular-nums text-slate-900">
                {insights.streak}
                <span className="ml-0.5 text-sm font-medium text-slate-400">d</span>
              </p>
              <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                {lang === 'ne' ? 'लगातार स्ट्रिक' : 'Clean Streak'}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200/75 bg-white p-4 text-center">
              <p className="text-2xl font-bold tabular-nums text-slate-900">
                {insights.verifiedHighRiskCount}/{insights.highRiskTotal}
              </p>
              <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                {lang === 'ne' ? 'उच्च जोखिम मिल्यो' : 'High-Risk Checked'}
              </p>
            </div>
          </div>

          {/* 14-Day Adherence Trend SVG Chart */}
          <section className="space-y-3 rounded-2xl border border-slate-200/75 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-teal-700" />
                <h2 className="text-xs font-semibold text-slate-900">
                  {lang === 'ne' ? '१४-दिने खुराक प्रवृत्ति (नेपाल समय)' : '14-Day Adherence Trend (Nepal Time)'}
                </h2>
              </div>
              <span className="text-[10px] text-slate-400">UTC+5:45</span>
            </div>

            {insights.total14 === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400">
                {lang === 'ne'
                  ? 'अहिलेसम्म १४-दिने लग छैन — खुराक दर्ता गर्नुहोस् वा "१४-दिने नमुना डेटा लोड" थिच्नुहोस्।'
                  : 'No dose events logged in the past 14 days yet. Mark doses on Home or tap Load 14-Day Demo History.'}
              </p>
            ) : (
              <div className="space-y-2">
                <svg
                  viewBox="0 0 420 118"
                  className="h-32 w-full overflow-visible"
                  role="img"
                  aria-label="14-day adherence bar chart"
                >
                  {/* Baseline & 50%/100% hairlines */}
                  <line x1="0" y1="12" x2="420" y2="12" stroke="#f1f5f9" strokeWidth="1" />
                  <line x1="0" y1="54" x2="420" y2="54" stroke="#f1f5f9" strokeWidth="1" strokeDasharray="3 3" />
                  <line x1="0" y1="96" x2="420" y2="96" stroke="#e2e8f0" strokeWidth="1" />

                  {insights.trend.map((d, idx) => {
                    const barW = 20;
                    const step = 420 / 14;
                    const x = idx * step + (step - barW) / 2;
                    const maxH = 82;
                    const barH = d.pct !== null ? Math.max(4, Math.round((d.pct / 100) * maxH)) : 4;
                    const y = 96 - barH;
                    const fill =
                      d.pct === null
                        ? '#e2e8f0'
                        : d.pct === 100
                          ? '#0f766e'
                          : d.pct >= 50
                            ? '#14b8a6'
                            : '#f59e0b';
                    return (
                      <g key={d.dateKey}>
                        <rect x={x} y={y} width={barW} height={barH} rx="4" fill={fill}>
                          <title>
                            {d.dateKey}: {d.taken}/{d.logged} taken
                            {d.skipped > 0 ? `, ${d.skipped} skipped` : ''}
                          </title>
                        </rect>
                        {(idx === 0 || idx === 6 || idx === 13) && (
                          <text
                            x={x + barW / 2}
                            y="112"
                            textAnchor="middle"
                            fontSize="9"
                            fill="#64748b"
                          >
                            {d.shortLabel}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
                <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-[#0f766e]" /> 100% taken
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-[#14b8a6]" /> 50–99%
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-[#f59e0b]" /> &lt;50%
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-slate-200" /> No log
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* Time-of-Day Pattern */}
          <section className="space-y-3 rounded-2xl border border-slate-200/75 bg-white p-5">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-teal-700" />
              <h2 className="text-xs font-semibold text-slate-900">
                {lang === 'ne' ? 'समय अनुसार पूरा भएको (बिहान / दिउँसो / बेलुका)' : 'Time-of-Day Completion Pattern'}
              </h2>
            </div>
            <div className="space-y-2.5">
              {(
                [
                  ['morning', tr('periodMorning'), '< 12:00'],
                  ['afternoon', tr('periodAfternoon'), '12:00–16:59'],
                  ['evening', tr('periodEvening'), '≥ 17:00'],
                ] as const
              ).map(([period, label, range]) => {
                const st = insights.periodStats[period];
                const pct = st.total > 0 ? Math.round((st.taken / st.total) * 100) : 0;
                return (
                  <div key={period} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800">
                        {label} <span className="text-[10px] font-normal text-slate-400">{range}</span>
                      </span>
                      <span className="tabular-nums text-[11px] font-semibold text-slate-600">
                        {st.total > 0 ? `${st.taken}/${st.total} (${pct}%)` : '—'}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-teal-700 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Safety Coverage: Duplicate Ingredients + Allergy Cross-Check Matrix */}
          <section className="space-y-4 rounded-2xl border border-slate-200/75 bg-white p-5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-teal-700" />
              <h2 className="text-xs font-semibold text-slate-900">
                {lang === 'ne' ? 'सुरक्षा सारांश र एलर्जी म्याट्रिक्स' : 'Safety Coverage & Allergy Matrix'}
              </h2>
            </div>

            {/* Duplicate active ingredient overlap */}
            {insights.duplicateWarnings.length > 0 ? (
              <div className="space-y-2">
                {insights.duplicateWarnings.map((dup) => (
                  <div
                    key={dup.ingredient}
                    className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/70 p-3 text-xs text-amber-950"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div>
                      <p className="font-semibold capitalize">
                        {lang === 'ne'
                          ? `समान तत्व दोहोरियो: ${dup.ingredient}`
                          : `Shared ingredient: ${dup.ingredient}`}
                      </p>
                      <p className="mt-0.5 text-[11px] text-amber-900/85">
                        {dup.medicineNames.join(' + ')} —{' '}
                        {lang === 'ne'
                          ? 'दुवैमा एउटै तत्व छ। सँगै खानुअघि डाक्टर वा फार्मासिस्टलाई सोध्नुस्।'
                          : 'Found in multiple active medicines. Ask your doctor or pharmacist before taking together.'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="flex items-center gap-1.5 rounded-xl border border-emerald-200/70 bg-emerald-50/50 px-3 py-2 text-xs text-emerald-900">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                {activeMeds.length === 0
                  ? lang === 'ne'
                    ? 'जाँच्नको लागि सक्रिय औषधि छैन।'
                    : 'No active medicines to check for shared ingredients.'
                  : lang === 'ne'
                    ? 'सक्रिय औषधिहरूमा समान तत्व दोहोरिएको भेटिएन।'
                    : 'No shared active ingredients detected across active medicines.'}
              </p>
            )}

            {/* Allergy Matrix Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-slate-700">
                  {lang === 'ne' ? 'सक्रिय औषधि × रेकर्ड एलर्जी' : 'Active Medicines × Recorded Allergies'}
                </p>
                <span className="text-[10px] text-slate-400">{tr('allergyNote')}</span>
              </div>

              {activeMeds.length === 0 || store.allergies.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">
                  {lang === 'ne'
                    ? 'म्याट्रिक्स हेर्न कम्तिमा १ सक्रिय औषधि र १ एलर्जी थप्नुस् (वा नमुना डेटा लोड गर्नुस्)।'
                    : 'Add active medicines and recorded allergies (or load demo data) to inspect cross-check status.'}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200/75">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Medicine</th>
                        {store.allergies.map((a) => (
                          <th key={a.id} className="px-3 py-2 capitalize">
                            {a.substance}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {insights.allergyMatrix.map(({ med, cells }) => (
                        <tr key={med.id}>
                          <td className="px-3 py-2 font-medium text-slate-900">
                            <span className="capitalize">{med.brand ?? med.genericName}</span>{' '}
                            <span className="text-[10px] text-slate-400">{med.strength}</span>
                          </td>
                          {cells.map(({ allergy, evalResult }) => (
                            <td key={allergy.id} className="px-3 py-2">
                              {evalResult.result === 'conflict' ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-800">
                                  <ShieldAlert className="h-3 w-3" />
                                  {tr('allergyConflict')}
                                </span>
                              ) : evalResult.result === 'could_not_check' ? (
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">
                                  {tr('allergyUnknown')}
                                </span>
                              ) : (
                                <span className="rounded-full border border-slate-200/80 bg-slate-50 px-2 py-0.5 text-[10px] text-slate-600">
                                  {tr('allergyNoMatch')}
                                </span>
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* JSON Vault Actions */}
          <section className="space-y-4 rounded-2xl border border-slate-200/75 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-teal-700" />
                <span className="text-sm font-semibold text-slate-900">
                  JSON Schema v{store.schemaVersion}
                </span>
              </div>
              <span className="rounded-full border border-teal-200/70 bg-teal-50/70 px-2.5 py-0.5 text-[11px] font-medium text-teal-800">
                AES-GCM · {store.mode === 'supabase' ? tr('cloudMode') : tr('localMode')}
              </span>
            </div>

            <p className="text-[11px] text-slate-500">
              {activeMeds.length} {lang === 'ne' ? 'सक्रिय औषधि' : 'active meds'} · {store.visits.length}{' '}
              {lang === 'ne' ? 'भेट' : 'visits'} · {store.prescriptionScans.length}{' '}
              {lang === 'ne' ? 'पुर्जा स्क्यान' : 'OCR scans'} · {store.packChecks.length}{' '}
              {lang === 'ne' ? 'प्याक जाँच' : 'pack checks'}
            </p>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                onClick={exportJson}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-teal-800"
              >
                <Download className="h-4 w-4" />
                {tr('exportJson')}
              </button>
              <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50">
                <Upload className="h-4 w-4" />
                {tr('importJson')}
                <input
                  type="file"
                  accept="application/json"
                  className="hidden"
                  onChange={(e) => handleImportFile(e.target.files?.[0] ?? null)}
                />
              </label>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
              >
                <Printer className="h-4 w-4" />
                {tr('printSummary')}
              </button>
            </div>

            {store.mode === 'supabase' && (
              <button
                type="button"
                disabled={!online || syncing}
                onClick={() => void triggerSync()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-teal-200/80 bg-teal-50/70 py-2 text-xs font-semibold text-teal-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {tr('syncNow')} ({store.syncQueue.length} pending)
              </button>
            )}

            <div className="border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setShowRawJson((v) => !v)}
                className="flex w-full items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <span>
                  {showRawJson
                    ? lang === 'ne'
                      ? 'JSON लुकाउनुस्'
                      : 'Hide raw JSON'
                    : lang === 'ne'
                      ? 'स्थानीय JSON संरचना हेर्नुस्'
                      : 'Inspect local JSON'}
                </span>
                {showRawJson ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
              {showRawJson && (
                <pre className="mt-2.5 max-h-72 overflow-auto rounded-xl bg-[#0b1215] p-4 text-[11px] leading-relaxed text-teal-200">
                  {exportStoreAsJson(store)}
                </pre>
              )}
            </div>
          </section>

          {/* Collapsible activity log */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/75 bg-white">
            <button
              type="button"
              onClick={() => setShowActivityLog((v) => !v)}
              className="flex w-full items-center justify-between px-5 py-3.5 text-left"
            >
              <span className="text-xs font-semibold text-slate-800">{tr('auditTrail')}</span>
              <span className="inline-flex items-center gap-2 text-[11px] tabular-nums text-slate-400">
                {store.auditLogs.length}
                {showActivityLog ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </span>
            </button>
            {showActivityLog && (
              <div className="border-t border-slate-100 px-5 py-3">
                {store.auditLogs.length === 0 ? (
                  <p className="text-xs text-slate-400">{tr('noAuditLogs')}</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {store.auditLogs.slice(0, 12).map((log) => (
                      <div key={log.id} className="flex items-center justify-between py-2 text-[11px]">
                        <span className="font-mono text-slate-700">{log.action}</span>
                        <span className="text-slate-400">{formatShortDateTime(log.createdAt, lang)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
