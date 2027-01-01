import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  MessageSquareText,
  PackagePlus,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  ScanLine,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { detectDuplicateIngredients, evaluateAllergies, getHighRiskEntry, hasWeeklySafeguardWarning } from '../lib/safety';
import { estimateDaysLeft } from '../lib/caregiver';
import type { Medicine, MedicineForm, ReleaseType, Weekday } from '../lib/schemas';
import { makeId } from '../lib/store';
import { getNepalParts } from '../lib/time';
import { formatDoctorDisplayName } from '../lib/whatsapp';
import { AllergyBadge } from '../components/StatusBadge';

const WEEKDAYS: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function WalletCardContent({
  lang,
  tr,
  patientName,
  birthYear,
  phone,
  allergies,
  activeMeds,
  weeklyWarningMeds,
  doctorName,
  doctorPhone,
  doctorClinic,
  doctorVerified,
  dateKey,
}: {
  lang: 'ne' | 'en';
  tr: (k: Parameters<ReturnType<typeof useApp>['tr']>[0]) => string;
  patientName: string;
  birthYear: number | null;
  phone: string;
  allergies: ReadonlyArray<{ id: string; substance: string }>;
  activeMeds: readonly Medicine[];
  weeklyWarningMeds: readonly Medicine[];
  doctorName: string | null;
  doctorPhone: string | null;
  doctorClinic: string | null;
  doctorVerified: boolean;
  dateKey: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 text-[#0f172a]">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0f766e]">
            <img src="/icons/icon.svg" alt="" className="h-5.5 w-5.5" />
          </div>
          <div>
            <h2 className="text-base font-bold tracking-tight text-[#0f172a]">{tr('walletCardTitle')}</h2>
            <p className="text-xs text-slate-500">
              {tr('appName')} · {tr('walletCardSubtitle')}
            </p>
          </div>
        </div>
        <div className="text-right text-[11px] text-slate-500">
          <p>{tr('walletGenerated')}</p>
          <p className="font-semibold tabular-nums text-slate-700">{dateKey} NPT</p>
        </div>
      </div>

      {/* Patient / Allergies / Doctor grid */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
            {tr('walletPatient')}
          </p>
          <p className="mt-1 text-sm font-semibold text-[#0f172a]">{patientName}</p>
          {(birthYear || phone) && (
            <p className="mt-0.5 text-[11.5px] text-slate-500">
              {[birthYear ? String(birthYear) : '', phone].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>

        <div
          className={`rounded-xl border p-3 ${
            allergies.length > 0
              ? 'border-rose-200 bg-rose-50/60'
              : 'border-slate-200/80 bg-slate-50/70'
          }`}
        >
          <p
            className={`text-[10.5px] font-semibold uppercase tracking-wide ${
              allergies.length > 0 ? 'text-rose-700' : 'text-slate-400'
            }`}
          >
            {tr('walletAllergies')}
          </p>
          {allergies.length > 0 ? (
            <p className="mt-1 text-sm font-semibold text-rose-900">
              {allergies.map((a) => a.substance).join(', ')}
            </p>
          ) : (
            <p className="mt-1 text-xs font-medium text-slate-500">{tr('noAllergies')}</p>
          )}
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
            {tr('walletDoctor')}
          </p>
          {doctorName ? (
            <>
              <p className="mt-1 text-sm font-semibold text-[#0f172a]">
                {doctorName}
                {doctorVerified && (
                  <span className="ml-1.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-800">
                    {tr('doctorVerified')}
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-[11.5px] text-slate-500">
                {[doctorPhone, doctorClinic].filter(Boolean).join(' · ')}
              </p>
            </>
          ) : (
            <p className="mt-1 text-xs font-medium text-slate-500">{tr('doctorNotLinked')}</p>
          )}
        </div>
      </div>

      {/* Weekly warnings callout if applicable */}
      {weeklyWarningMeds.length > 0 && (
        <div className="wallet-print-row mt-4 rounded-xl border border-amber-300 bg-amber-50/75 px-3.5 py-2.5">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-950">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
            {tr('walletWeeklyWarnings')}
          </p>
          <p className="mt-0.5 text-[11.5px] text-amber-900">
            {weeklyWarningMeds
              .map((m) =>
                hasWeeklySafeguardWarning(m)
                  ? `${m.genericName} ${m.strength} — ${tr('weeklyGuardBadge')}`
                  : `${m.genericName} ${m.strength} — ${
                      lang === 'ne' ? 'हप्तामा एकदिन मात्र (दिनहुँ होइन)' : 'Once weekly only — NOT daily'
                    }`,
              )
              .join(' · ')}
          </p>
        </div>
      )}

      {/* Active Medicines Table */}
      <div className="mt-4">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          {tr('walletActiveMeds')} ({activeMeds.length})
        </p>

        {activeMeds.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">
            {tr('walletNoMeds')}
          </p>
        ) : (
          <div className="divide-y divide-slate-200/80 rounded-xl border border-slate-200/80">
            {activeMeds.map((med) => {
              const hr = getHighRiskEntry(med.genericName);
              const weeklyWarn = hasWeeklySafeguardWarning(med);
              const scheduleLabel =
                med.schedule.days === 'daily'
                  ? lang === 'ne'
                    ? 'दैनिक'
                    : 'Daily'
                  : med.schedule.days.map((d) => d.toUpperCase()).join(', ');
              return (
                <div
                  key={med.id}
                  className="wallet-print-row flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold capitalize text-[#0f172a]">{med.genericName}</span>
                      <span className="font-medium text-slate-600">{med.strength}</span>
                      <span className="text-[11px] capitalize text-slate-400">
                        ({med.releaseType} · {med.form})
                      </span>
                      {hr && (
                        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-900">
                          {tr('highRiskShort')}
                        </span>
                      )}
                      {weeklyWarn && (
                        <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[9.5px] font-semibold text-rose-800">
                          {tr('weeklyShort')}
                        </span>
                      )}
                    </div>
                    {(med.brand || med.company) && (
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {[med.brand ? `${tr('brandLabel')}: ${med.brand}` : '', med.company ? `${tr('companyLabel')}: ${med.company}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-semibold text-[#0f172a]">{med.dose}</p>
                    <p className="text-[11px] tabular-nums text-slate-500">
                      {scheduleLabel} · {med.schedule.times.join(', ')}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer note */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-[10.5px] text-slate-400">
        <span>{tr('allergyNote')}</span>
        <span>{tr('prototypeNote')}</span>
      </div>
    </div>
  );
}

export function MedsView() {
  const {
    store,
    lang,
    tr,
    upsertMedicine,
    setMedicineStatus,
    deleteMedicine,
    openPackCheckFor,
    readAloud,
    speakingId,
    loadDemoMedicines,
    highlightId,
    openChatWithPrompt,
    setMedicineStock,
    refillMedicine,
  } = useApp();

  const [filter, setFilter] = useState<'active' | 'stopped'>('active');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [stockDrafts, setStockDrafts] = useState<Record<string, string>>({});
  const [showAdd, setShowAdd] = useState(false);
  const [showPrintPreview, setShowPrintPreview] = useState(false);

  // Add Medicine form state
  const [genericName, setGenericName] = useState('');
  const [strength, setStrength] = useState('');
  const [releaseType, setReleaseType] = useState<ReleaseType>('immediate');
  const [form, setForm] = useState<MedicineForm>('tablet');
  const [brand, setBrand] = useState('');
  const [company, setCompany] = useState('');
  const [dose, setDose] = useState('1 tablet');
  const [timeInput, setTimeInput] = useState('08:00');
  const [isWeekly, setIsWeekly] = useState(false);
  const [weeklyDay, setWeeklyDay] = useState<Weekday>('sun');
  const [durationDays, setDurationDays] = useState('');
  const [purpose, setPurpose] = useState('');

  const filtered = store.medicines.filter((m) => m.status === filter);
  const activeMeds = useMemo(() => store.medicines.filter((m) => m.status === 'active'), [store.medicines]);
  const duplicateWarnings = useMemo(() => detectDuplicateIngredients(activeMeds), [activeMeds]);
  const weeklyWarningMeds = useMemo(
    () =>
      activeMeds.filter(
        (m) => Boolean(getHighRiskEntry(m.genericName)?.weeklyOnlyWarning) || hasWeeklySafeguardWarning(m),
      ),
    [activeMeds],
  );

  const rawName = store.profile.fullName.trim();
  const walletPatientName =
    rawName && rawName !== 'My Profile' && rawName !== 'मेरो खाता'
      ? rawName
      : lang === 'ne'
        ? 'बिरामी'
        : '—';
  const doctor = store.profile.doctor;
  const formattedDoctorName = doctor ? formatDoctorDisplayName(doctor.name, lang) : null;
  const dateKey = getNepalParts().dateKey;

  function resetForm() {
    setGenericName('');
    setStrength('');
    setReleaseType('immediate');
    setForm('tablet');
    setBrand('');
    setCompany('');
    setDose('1 tablet');
    setTimeInput('08:00');
    setIsWeekly(false);
    setWeeklyDay('sun');
    setDurationDays('');
    setPurpose('');
  }

  function handleSaveNew(e: React.FormEvent) {
    e.preventDefault();
    if (!genericName.trim() || !strength.trim() || !dose.trim()) return;
    const times = timeInput
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^\d{2}:\d{2}$/.test(s));
    const now = new Date().toISOString();
    const med: Medicine = {
      id: makeId(),
      visitId: null,
      genericName: genericName.trim().toLowerCase(),
      strength: strength.trim(),
      releaseType,
      form,
      brand: brand.trim() || null,
      company: company.trim() || null,
      purpose: purpose.trim() || null,
      dose: dose.trim(),
      schedule: {
        times: times.length > 0 ? times : ['08:00'],
        days: isWeekly ? [weeklyDay] : 'daily',
      },
      durationDays: durationDays ? Number(durationDays) : null,
      sideEffects: [],
      ingredients: [genericName.trim().toLowerCase()],
      source: 'manual_entry',
      needsDoctorCheck: false,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    upsertMedicine(med);
    resetForm();
    setShowAdd(false);
    setFilter('active');
    setExpandedId(med.id);
  }

  const walletProps = {
    lang,
    tr,
    patientName: walletPatientName,
    birthYear: store.profile.birthYear,
    phone: store.profile.phone,
    allergies: store.allergies,
    activeMeds,
    weeklyWarningMeds,
    doctorName: formattedDoctorName,
    doctorPhone: doctor?.whatsappPhone ?? null,
    doctorClinic: doctor?.clinicName ?? null,
    doctorVerified: doctor?.status === 'verified',
    dateKey,
  };

  return (
    <div className="space-y-5 pt-1">
      {/* Interactive screen UI (hidden during print) */}
      <div className="no-print space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[26px] font-semibold tracking-tight text-[#0f172a]">{tr('myMedicines')}</h1>
          <div className="flex items-center gap-2">
            <button
              id="print-card-btn"
              type="button"
              onClick={() => setShowPrintPreview(true)}
              className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-200/85 bg-white px-3.5 py-2 text-[12.5px] font-medium text-slate-700 transition hover:border-teal-300 hover:text-[#0f766e] ${
                highlightId === 'print-card-btn' ? 'voice-highlight' : ''
              }`}
            >
              <Printer className="h-4 w-4" strokeWidth={1.8} />
              <span>{tr('printCard')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0f766e] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#0d9488]"
            >
              <Plus className="h-4 w-4" strokeWidth={2.2} />
              <span>{tr('addMedicine')}</span>
            </button>
          </div>
        </header>

        {/* Segmented filter pills */}
        <div className="flex items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-slate-200/60 p-1">
            {(['active', 'stopped'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setFilter(tab);
                  setExpandedId(null);
                }}
                className={`rounded-lg px-3.5 py-1.5 text-[12px] font-semibold transition ${
                  filter === tab ? 'bg-white text-[#0f172a] shadow-2xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {tr(tab)} ({store.medicines.filter((m) => m.status === tab).length})
              </button>
            ))}
          </div>
          <p className="hidden text-[11.5px] text-slate-400 sm:block">{tr('allergyNote')}</p>
        </div>

        {/* Duplicate active ingredient safety banner */}
        {filter === 'active' && duplicateWarnings.length > 0 && (
          <section
            role="alert"
            className="rounded-2xl border border-amber-200/90 bg-amber-50/75 px-4 py-3.5 text-amber-950"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="min-w-0 text-xs leading-relaxed">
                <p className="font-semibold">{tr('duplicateIngredientTitle')}</p>
                <ul className="mt-1 space-y-0.5 text-[11.5px] text-amber-900">
                  {duplicateWarnings.map((w) => (
                    <li key={w.ingredient}>
                      <span className="font-semibold capitalize">{w.ingredient}</span>
                      {' — '}
                      <span>{tr('sharedInLabel')}: </span>
                      <span className="capitalize">{w.medicineNames.join(' + ')}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-[11px] text-amber-800/90">
                  {tr('duplicateIngredientDesc')} · {tr('duplicateOverlapNote')}
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Calm scannable medicine list with progressive disclosure */}
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <p className="text-[13.5px] text-slate-500">{tr('emptyMeds')}</p>
            {filter === 'active' && (
              <button
                type="button"
                onClick={loadDemoMedicines}
                className="mt-4 rounded-xl bg-teal-50 px-4 py-2 text-[12.5px] font-semibold text-[#0f766e] transition hover:bg-teal-100"
              >
                {tr('addSampleData')}
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/75 bg-white">
            {filtered.map((med) => {
              const highRisk = getHighRiskEntry(med.genericName);
              const weeklyWarn = hasWeeklySafeguardWarning(med);
              const allergy = evaluateAllergies(med.genericName, med.ingredients, store.allergies, med.brand);
              const stockEst = estimateDaysLeft(med);
              const isOpen = expandedId === med.id;
              const stockDraft = stockDrafts[med.id] ?? (med.stockCount !== null && med.stockCount !== undefined ? String(med.stockCount) : '');
              const timingLabel = `${
                med.schedule.days === 'daily'
                  ? lang === 'ne'
                    ? 'दैनिक'
                    : 'Daily'
                  : med.schedule.days.map((d) => d.toUpperCase()).join(', ')
              } · ${med.schedule.times.join(', ')}`;
              const speechText = `${med.genericName} ${med.strength}, ${med.releaseType}. ${med.dose}. ${
                med.company ? `${tr('companyLabel')}: ${med.company}.` : ''
              } ${med.purpose ?? ''}`;

              return (
                <article key={med.id} className="transition-colors hover:bg-slate-50/45">
                  {/* Scannable collapsed summary row */}
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setExpandedId(isOpen ? null : med.id)}
                    className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[15px] font-semibold capitalize text-[#0f172a]">
                          {med.genericName}
                        </h2>
                        <span className="text-[13px] font-medium text-slate-500">{med.strength}</span>
                        {allergy.result === 'conflict' && (
                          <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 ring-1 ring-rose-200/80">
                            {tr('allergyShort')}
                          </span>
                        )}
                        {weeklyWarn && (
                          <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10.5px] font-semibold text-white">
                            {tr('weeklyShort')}
                          </span>
                        )}
                        {highRisk && !weeklyWarn && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 ring-1 ring-amber-200/80">
                            {tr('highRiskShort')}
                          </span>
                        )}
                        {med.needsDoctorCheck && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600">
                            {tr('verifyShort')}
                          </span>
                        )}
                        {stockEst.status !== 'untracked' && stockEst.daysLeft !== null && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium tabular-nums ring-1 ${
                              stockEst.status === 'critical'
                                ? 'bg-rose-50 text-rose-700 ring-rose-200/80'
                                : stockEst.status === 'low'
                                  ? 'bg-amber-50 text-amber-800 ring-amber-200/80'
                                  : 'bg-slate-50 text-slate-600 ring-slate-200/70'
                            }`}
                          >
                            {stockEst.daysLeft}
                            {lang === 'ne' ? ` ${tr('daysLeftShort')}` : tr('daysLeftShort')}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[12.5px] text-slate-500">
                        {med.dose} · {timingLabel}
                      </p>
                    </div>

                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${
                        isOpen ? 'rotate-180 text-[#0f766e]' : ''
                      }`}
                    />
                  </button>

                  {/* Smooth progressive disclosure drawer */}
                  <div
                    className={`grid transition-[grid-template-rows] duration-200 ease-out ${
                      isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                    }`}
                  >
                    <div className={isOpen ? 'min-h-0 overflow-visible' : 'min-h-0 overflow-hidden'}>
                      <div className="space-y-4 border-t border-slate-100 bg-slate-50/45 px-5 pt-4 pb-5">
                        {/* Key facts grid */}
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12.5px] sm:grid-cols-3">
                          <div>
                            <dt className="text-[11px] font-medium text-slate-400">{tr('companyLabel')}</dt>
                            <dd className="mt-0.5 font-medium text-[#0f172a]">{med.company ?? '—'}</dd>
                          </div>
                          <div>
                            <dt className="text-[11px] font-medium text-slate-400">{tr('brandLabel')}</dt>
                            <dd className="mt-0.5 font-medium text-[#0f172a]">{med.brand ?? '—'}</dd>
                          </div>
                          <div>
                            <dt className="text-[11px] font-medium text-slate-400">{tr('releaseLabel')}</dt>
                            <dd className="mt-0.5 font-medium capitalize text-[#0f172a]">
                              {med.releaseType} · {med.form}
                            </dd>
                          </div>
                          {med.durationDays && (
                            <div>
                              <dt className="text-[11px] font-medium text-slate-400">{tr('durationLabel')}</dt>
                              <dd className="mt-0.5 font-medium tabular-nums text-[#0f172a]">
                                {med.durationDays}
                              </dd>
                            </div>
                          )}
                          {med.purpose && (
                            <div className="col-span-2">
                              <dt className="text-[11px] font-medium text-slate-400">{tr('purposeLabel')}</dt>
                              <dd className="mt-0.5 font-medium text-slate-700">{med.purpose}</dd>
                            </div>
                          )}
                        </dl>

                        {/* Safety detail badges */}
                        <div className="flex flex-wrap items-center gap-2">
                          <AllergyBadge result={allergy.result} lang={lang} />
                          {highRisk && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50/80 px-2.5 py-0.5 text-[11.5px] font-medium text-amber-900">
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              {lang === 'ne' ? highRisk.riskNoteNe : highRisk.riskNoteEn}
                            </span>
                          )}
                          {weeklyWarn && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11.5px] font-semibold text-white">
                              {tr('weeklyGuardBadge')}
                            </span>
                          )}
                          {med.needsDoctorCheck && (
                            <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11.5px] font-medium text-slate-700">
                              {tr('needsVerification')}
                            </span>
                          )}
                        </div>

                        {/* Refill countdown & stock control */}
                        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/70 bg-white px-3.5 py-2.5 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-slate-500">{tr('stockLabel')}:</span>
                            <span className="font-semibold tabular-nums text-[#0f172a]">
                              {stockEst.dosesLeft !== null
                                ? `${stockEst.dosesLeft} ${tr('dosesLeftLabel')}`
                                : '—'}
                            </span>
                            {stockEst.daysLeft !== null && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium tabular-nums ${
                                  stockEst.status === 'critical'
                                    ? 'bg-rose-50 text-rose-700'
                                    : stockEst.status === 'low'
                                      ? 'bg-amber-50 text-amber-800'
                                      : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {stockEst.daysLeft}
                                {lang === 'ne' ? ` ${tr('daysLeftShort')}` : tr('daysLeftShort')}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              max={1000}
                              value={stockDraft}
                              onChange={(e) =>
                                setStockDrafts((prev) => ({ ...prev, [med.id]: e.target.value }))
                              }
                              placeholder={tr('stockPlaceholder')}
                              aria-label={tr('stockLabel')}
                              className="w-18 rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1 text-xs tabular-nums focus:border-[#0f766e] focus:bg-white focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const trimmed = stockDraft.trim();
                                if (trimmed === '') {
                                  setMedicineStock(med.id, null);
                                } else {
                                  const num = Number(trimmed);
                                  if (Number.isFinite(num)) setMedicineStock(med.id, Math.round(num));
                                }
                              }}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50"
                            >
                              {tr('stockSaveBtn')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                refillMedicine(med.id, 10);
                                setStockDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[med.id];
                                  return next;
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-[#0f766e] transition hover:bg-teal-100"
                            >
                              <PackagePlus className="h-3.5 w-3.5" />
                              <span>{tr('refillPlus10')}</span>
                            </button>
                          </div>
                        </div>

                        {/* Actions row */}
                        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/60 pt-3">
                          <button
                            type="button"
                            onClick={() => openPackCheckFor(med.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0f766e] px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-[#0d9488]"
                          >
                            <ScanLine className="h-3.5 w-3.5" />
                            {tr('checkThisPack')}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              openChatWithPrompt(
                                lang === 'ne'
                                  ? `${med.genericName} ${med.strength} केको लागि हो र के ध्यान दिनुपर्छ?`
                                  : `What should I know about ${med.genericName} ${med.strength}?`,
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-1.5 text-[12px] font-medium text-[#0f766e] transition hover:bg-teal-100/70"
                          >
                            <MessageSquareText className="h-3.5 w-3.5" />
                            {tr('medsSimpleAskBtn')}
                          </button>

                          <button
                            type="button"
                            onClick={() => readAloud(med.id, speechText)}
                            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12px] font-medium transition ${
                              speakingId === med.id
                                ? 'border-[#0f766e] bg-teal-50 text-[#0f766e]'
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                            {speakingId === med.id ? tr('stop') : tr('listen')}
                          </button>

                          <button
                            type="button"
                            onClick={() => setMedicineStatus(med.id, med.status === 'active' ? 'stopped' : 'active')}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-600 transition hover:bg-slate-50"
                          >
                            {med.status === 'active' ? (
                              <>
                                <PauseCircle className="h-3.5 w-3.5" />
                                {tr('stopMedicine')}
                              </>
                            ) : (
                              <>
                                <PlayCircle className="h-3.5 w-3.5" />
                                {tr('resumeMedicine')}
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              deleteMedicine(med.id);
                              setExpandedId(null);
                            }}
                            className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-xl text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                            aria-label={tr('delete')}
                            title={tr('delete')}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Authoritative Printable Wallet Medicine Card (always printed when on Meds view) */}
      <section className="wallet-print-card hidden print:block" aria-label={tr('walletCardTitle')}>
        <WalletCardContent {...walletProps} />
      </section>

      {/* Wallet Card Preview Modal (interactive) */}
      {showPrintPreview && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={tr('walletCardTitle')}
            className="modal-enter flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-[#f6f7f9] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-[#0f172a]">{tr('walletCardTitle')}</h2>
                <p className="text-[11.5px] text-slate-500">{tr('walletCardSubtitle')}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0f766e] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#0d9488]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{tr('walletPrintPdf')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintPreview(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                  aria-label={tr('close')}
                >
                  <X className="h-4.5 w-4.5" />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto p-5">
              <WalletCardContent {...walletProps} />
            </div>
          </div>
        </div>
      )}

      {/* Add Medicine Modal */}
      {showAdd && (
        <div className="no-print fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 backdrop-blur-xs sm:items-center sm:p-4">
          <form
            onSubmit={handleSaveNew}
            className="modal-enter max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-6 shadow-2xl sm:rounded-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#0f172a]">{tr('addMedicine')}</h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="flex h-8 w-8 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100"
                aria-label={tr('close')}
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                required
                value={genericName}
                onChange={(e) => setGenericName(e.target.value)}
                placeholder={lang === 'ne' ? 'जेनेरिक नाम (जस्तै: carbamazepine)' : 'Generic name (e.g. carbamazepine)'}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  required
                  value={strength}
                  onChange={(e) => setStrength(e.target.value)}
                  placeholder={lang === 'ne' ? 'शक्ति (200 mg)' : 'Strength (200 mg)'}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                />
                <select
                  value={releaseType}
                  onChange={(e) => setReleaseType(e.target.value as ReleaseType)}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                >
                  <option value="immediate">Immediate</option>
                  <option value="sustained">Sustained (SR/CR)</option>
                  <option value="extended">Extended (ER/XR)</option>
                  <option value="delayed">Delayed (DR/EC)</option>
                  <option value="unknown">Unknown</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder={tr('brandLabel')}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                />
                <input
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder={tr('companyLabel')}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  required
                  value={dose}
                  onChange={(e) => setDose(e.target.value)}
                  placeholder={tr('doseLabel')}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                />
                <select
                  value={form}
                  onChange={(e) => setForm(e.target.value as MedicineForm)}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                >
                  {['tablet', 'capsule', 'syrup', 'injection', 'drops', 'inhaler', 'cream', 'powder', 'other'].map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  value={timeInput}
                  onChange={(e) => setTimeInput(e.target.value)}
                  placeholder="08:00, 20:00"
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                />
                <input
                  type="number"
                  min={1}
                  value={durationDays}
                  onChange={(e) => setDurationDays(e.target.value)}
                  placeholder={tr('durationLabel')}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={isWeekly}
                  onChange={(e) => setIsWeekly(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#0f766e]"
                />
                {lang === 'ne' ? 'साप्ताहिक औषधि (हप्तामा एकदिन मात्र)' : 'Weekly medicine (once a week)'}
              </label>
              {isWeekly && (
                <select
                  value={weeklyDay}
                  onChange={(e) => setWeeklyDay(e.target.value as Weekday)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm"
                >
                  {WEEKDAYS.map((d) => (
                    <option key={d} value={d}>
                      {d.toUpperCase()}
                    </option>
                  ))}
                </select>
              )}
              <input
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder={`${tr('purposeLabel')} (${tr('optionalLabel')})`}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="mt-5 w-full rounded-xl bg-[#0f766e] py-3 text-sm font-semibold text-white transition hover:bg-[#0d9488]"
            >
              {tr('save')}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
