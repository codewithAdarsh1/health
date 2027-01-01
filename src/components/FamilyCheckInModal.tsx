import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  ExternalLink,
  HeartHandshake,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  buildFamilyCheckInMessage,
  getLowStockMedicines,
  getMissedDoseAlert,
} from '../lib/caregiver';
import type { CaregiverLink, CaregiverRelation } from '../lib/schemas';
import { makeId } from '../lib/store';
import { getNepalParts } from '../lib/time';
import { speakText, stopSpeaking } from '../lib/voice';
import { buildWaMeUrl, cleanWhatsAppPhone, generateReferenceCode } from '../lib/whatsapp';

const RELATION_OPTIONS: { value: CaregiverRelation; en: string; ne: string }[] = [
  { value: 'son', en: 'Son', ne: 'छोरा' },
  { value: 'daughter', en: 'Daughter', ne: 'छोरी' },
  { value: 'spouse', en: 'Spouse', ne: 'जीवनसाथी' },
  { value: 'sibling', en: 'Sibling', ne: 'दाजु/भाइ/दिदी/बहिनी' },
  { value: 'other', en: 'Other', ne: 'अन्य' },
];

/**
 * Consented Family WhatsApp Check-In Modal ("Parents Alone in Nepal, Kids in Kathmandu / Abroad").
 * Privacy invariants:
 *  - NEVER contacts family automatically or secretly — requires explicit patient checkbox consent.
 *  - `includeMedNames` defaults to FALSE (shares only factual summary counts unless user opts in).
 *  - Uses honest `wa.me` handoff so the user reviews & taps Send inside WhatsApp.
 * Rendered directly inside AppShell (outside .view-enter) so fixed positioning stays viewport-centered.
 */
export function FamilyCheckInModal() {
  const {
    store,
    lang,
    tr,
    familyModalOpen,
    setFamilyModalOpen,
    updateProfile,
    recordWhatsAppAlert,
    toast,
  } = useApp();

  const savedCaregiver = store.profile.caregiver ?? null;

  const [editing, setEditing] = useState(!savedCaregiver);
  const [nameDraft, setNameDraft] = useState(savedCaregiver?.name ?? '');
  const [relationDraft, setRelationDraft] = useState<CaregiverRelation>(
    savedCaregiver?.relation ?? 'daughter',
  );
  const [phoneDraft, setPhoneDraft] = useState(savedCaregiver?.whatsappPhone ?? '');
  const [includeMedNames, setIncludeMedNames] = useState(false); // Privacy default: OFF!
  const [consented, setConsented] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const speakTimerRef = useRef<number | null>(null);

  function clearSpeakTimer() {
    if (speakTimerRef.current !== null) {
      window.clearTimeout(speakTimerRef.current);
      speakTimerRef.current = null;
    }
  }

  useEffect(() => {
    if (familyModalOpen) {
      const current = store.profile.caregiver ?? null;
      setEditing(!current);
      setNameDraft(current?.name ?? '');
      setRelationDraft(current?.relation ?? 'daughter');
      setPhoneDraft(current?.whatsappPhone ?? '');
      setIncludeMedNames(false);
      setConsented(false);
    } else {
      clearSpeakTimer();
      stopSpeaking();
      setSpeaking(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [familyModalOpen]);

  useEffect(() => {
    if (!familyModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearSpeakTimer();
        stopSpeaking();
        setSpeaking(false);
        setFamilyModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [familyModalOpen, setFamilyModalOpen]);

  useEffect(() => {
    return () => {
      clearSpeakTimer();
      stopSpeaking();
    };
  }, []);

  const lowStock = useMemo(() => getLowStockMedicines(store.medicines, 5), [store.medicines]);
  const missedAlert = useMemo(() => getMissedDoseAlert(store.reminderEvents), [store.reminderEvents]);

  const weeklyStats = useMemo(() => {
    const todayKey = getNepalParts(new Date()).dateKey;
    const [y = 2027, m = 1, d = 1] = todayKey.split('-').map(Number);
    const cutoffDt = new Date(Date.UTC(y, m - 1, d - 6));
    const cutoffKey = `${cutoffDt.getUTCFullYear()}-${String(cutoffDt.getUTCMonth() + 1).padStart(2, '0')}-${String(cutoffDt.getUTCDate()).padStart(2, '0')}`;

    let taken = 0;
    let total = 0;
    for (const ev of store.reminderEvents) {
      const [slotDate = ''] = ev.slotKey.split('|');
      const key = /^\d{4}-\d{2}-\d{2}$/.test(slotDate) ? slotDate : getNepalParts(ev.dueAt).dateKey;
      if (key >= cutoffKey && key <= todayKey) {
        total += 1;
        if (ev.status === 'taken') taken += 1;
      }
    }
    return { taken, total };
  }, [store.reminderEvents]);

  const activeCaregiver: Pick<CaregiverLink, 'name' | 'relation'> | null = savedCaregiver
    ? { name: savedCaregiver.name, relation: savedCaregiver.relation }
    : nameDraft.trim()
      ? { name: nameDraft.trim(), relation: relationDraft }
      : null;

  const previewMessage = useMemo(
    () =>
      buildFamilyCheckInMessage({
        patientName: store.profile.fullName || '',
        caregiver: activeCaregiver,
        medicines: store.medicines,
        reminderEvents: store.reminderEvents,
        lang,
        includeMedNames,
      }),
    [store.profile.fullName, activeCaregiver, store.medicines, store.reminderEvents, lang, includeMedNames],
  );

  if (!familyModalOpen) return null;

  function handleSaveCaregiver(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = nameDraft.trim();
    const cleanPhone = phoneDraft.trim();
    if (!cleanName || cleanPhone.replace(/[^\d]/g, '').length < 7) {
      toast(
        lang === 'ne' ? 'कृपया नाम र सही WhatsApp नम्बर राख्नुहोस्' : 'Enter a valid name and WhatsApp number',
        'warning',
      );
      return;
    }
    const updated: CaregiverLink = {
      id: savedCaregiver?.id ?? makeId(),
      name: cleanName,
      relation: relationDraft,
      whatsappPhone: cleanPhone,
      enabled: true,
      consentedAt: savedCaregiver?.consentedAt ?? new Date().toISOString(),
    };
    updateProfile({ caregiver: updated });
    setEditing(false);
    toast(
      lang === 'ne' ? `${cleanName} सुरक्षित भयो` : `Saved ${cleanName} for family check-ins`,
      'success',
    );
  }

  function handleListen() {
    clearSpeakTimer();
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    stopSpeaking();
    setSpeaking(true);
    speakText(previewMessage, lang);
    const estMs = Math.min(20000, Math.max(3000, previewMessage.length * 65));
    speakTimerRef.current = window.setTimeout(() => {
      speakTimerRef.current = null;
      setSpeaking(false);
    }, estMs);
  }

  function handleOpenWhatsApp() {
    if (!consented || !savedCaregiver) return;
    const url = buildWaMeUrl(savedCaregiver.whatsappPhone, previewMessage);
    if (typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    // Log strictly without sensitive medicine dump when includeMedNames is false
    recordWhatsAppAlert({
      id: makeId(),
      doctorPhone: cleanWhatsAppPhone(savedCaregiver.whatsappPhone),
      doctorName: `${savedCaregiver.name} (${savedCaregiver.relation})`,
      reason: 'manual_question',
      shortSummary: includeMedNames
        ? previewMessage.slice(0, 380)
        : `Family check-in summary (${weeklyStats.taken}/${weeklyStats.total} doses logged, ${lowStock.length} low-stock).`,
      referenceCode: generateReferenceCode(),
      deliveryMethod: 'wa_me_handoff',
      status: 'opened_whatsapp',
      consentConfirmed: true,
      createdAt: new Date().toISOString(),
    });
    toast(
      lang === 'ne' ? 'WhatsApp खुल्यो — आफैं Send थिच्नुहोस्' : 'WhatsApp opened — tap Send to finish',
      'success',
    );
    setConsented(false);
    setFamilyModalOpen(false);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'ne' ? 'परिवार WhatsApp अपडेट' : 'Family WhatsApp Check-In'}
    >
      <div className="modal-enter flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-slate-200/80 bg-white shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-teal-700 text-white">
              <HeartHandshake className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-tight text-slate-900">
                {lang === 'ne' ? 'परिवार WhatsApp अपडेट' : 'Family Check-In'}
              </h2>
              <p className="text-[11px] text-slate-500">
                {lang === 'ne'
                  ? 'तपाईंको सहमति बिना कसैलाई पनि सन्देश जाँदैन।'
                  : 'Never sends automatically or secretly — you preview & tap Send.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              clearSpeakTimer();
              stopSpeaking();
              setSpeaking(false);
              setFamilyModalOpen(false);
            }}
            className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label={tr('close')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* 1. Family Member Setup / Summary */}
          {editing ? (
            <form
              onSubmit={handleSaveCaregiver}
              className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4"
            >
              <p className="text-xs font-semibold text-slate-900">
                {lang === 'ne' ? 'परिवार सदस्यको विवरण' : 'Trusted family member'}
              </p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  placeholder={lang === 'ne' ? 'नाम (जस्तै: सीता)' : 'Name (e.g. Sita)'}
                  className="rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
                <input
                  value={phoneDraft}
                  onChange={(e) => setPhoneDraft(e.target.value)}
                  placeholder={lang === 'ne' ? 'WhatsApp नम्बर (98...)' : 'WhatsApp (+977 / 98...)'}
                  className="rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {RELATION_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setRelationDraft(opt.value)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                      relationDraft === opt.value
                        ? 'border-teal-700 bg-teal-700 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300'
                    }`}
                  >
                    {lang === 'ne' ? opt.ne : opt.en}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  {tr('save')}
                </button>
                {savedCaregiver && (
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    {tr('cancel')}
                  </button>
                )}
              </div>
            </form>
          ) : savedCaregiver ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/75 bg-slate-50/60 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900">
                  {savedCaregiver.name}{' '}
                  <span className="text-xs font-normal capitalize text-slate-500">
                    · {lang === 'ne' ? RELATION_OPTIONS.find((r) => r.value === savedCaregiver.relation)?.ne : savedCaregiver.relation}
                  </span>
                </p>
                <p className="truncate text-xs text-slate-500">{savedCaregiver.whatsappPhone}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Edit3 className="h-3 w-3" />
                {tr('edit')}
              </button>
            </div>
          ) : null}

          {/* 2. Live Summary Card (Low Stock + 7-day Count + 48h Missed Note) */}
          <div className="space-y-2.5 rounded-2xl border border-slate-200/75 bg-white p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">
                {lang === 'ne' ? '७-दिने सारांश' : '7-day summary'}
              </span>
              <span className="rounded-full bg-teal-50 px-2.5 py-0.5 font-semibold tabular-nums text-teal-800">
                {weeklyStats.taken}/{weeklyStats.total} {lang === 'ne' ? 'दर्ता' : 'doses logged'}
              </span>
            </div>

            {lowStock.length > 0 ? (
              <div className="space-y-1.5 rounded-xl border border-amber-200/80 bg-amber-50/70 p-3 text-xs text-amber-950">
                <p className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                  {lang === 'ne'
                    ? `${lowStock.length} औषधि सकिन लागेको छ (≤५ दिन)`
                    : `${lowStock.length} medicine(s) running low (≤5 days left)`}
                </p>
                <ul className="space-y-0.5 pl-5 text-[11px] list-disc">
                  {lowStock.map((item) => (
                    <li key={item.medicine.id}>
                      <span className="capitalize font-medium">
                        {item.medicine.brand ?? item.medicine.genericName}
                      </span>{' '}
                      — {item.dosesLeft} {lang === 'ne' ? 'खुराक बाँकी' : 'left'} ({item.daysLeft}d)
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="flex items-center gap-1.5 text-xs text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                {lang === 'ne'
                  ? 'अहिले सकिन लागेको औषधि छैन।'
                  : 'No tracked medicines running low right now.'}
              </p>
            )}

            {missedAlert.needsCheckIn && (
              <p className="rounded-xl border border-rose-200/80 bg-rose-50/70 px-3 py-2 text-xs font-medium text-rose-900">
                {lang === 'ne'
                  ? `पछिल्लो ४८ घण्टामा ${missedAlert.count48h} खुराक छोडिएको छ — परिवारसँग सल्लाह गर्न सक्नुहुन्छ।`
                  : `${missedAlert.count48h} doses skipped in the last 48h — consider sending a quick check-in.`}
              </p>
            )}
          </div>

          {/* 3. Privacy Toggle (OFF by default!) + Message Preview */}
          <div className="space-y-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5">
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  {lang === 'ne' ? 'औषधिको नाम पनि पठाउने?' : 'Include medicine names'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {lang === 'ne'
                    ? 'बन्द हुँदा मात्र संख्या जान्छ (कुनै औषधिको नाम जाँदैन)।'
                    : 'Off by default — sends summary counts only, zero medicine names.'}
                </p>
              </div>
              <input
                type="checkbox"
                checked={includeMedNames}
                onChange={(e) => setIncludeMedNames(e.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-slate-300 text-teal-700"
              />
            </label>

            <div className="rounded-2xl border border-emerald-200/70 bg-emerald-50/50 p-3.5 text-xs leading-relaxed whitespace-pre-wrap text-slate-800">
              {previewMessage}
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleListen}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {speaking ? <VolumeX className="h-3.5 w-3.5 text-rose-600" /> : <Volume2 className="h-3.5 w-3.5 text-teal-700" />}
                <span>{speaking ? tr('stop') : lang === 'ne' ? 'सन्देश सुन्नुहोस्' : 'Listen aloud'}</span>
              </button>
              <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
                <ShieldCheck className="h-3 w-3 text-teal-700" />
                {lang === 'ne' ? 'WhatsApp मा आफैं Send थिच्नुस्' : 'Opens pre-filled WhatsApp'}
              </span>
            </div>
          </div>

          {/* 4. Explicit Consent Checkbox */}
          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-slate-200/80 p-3 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={consented}
              onChange={(e) => setConsented(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-teal-700"
            />
            <span>
              {lang === 'ne'
                ? `म यो सन्देश ${savedCaregiver?.name ?? 'मेरो परिवार सदस्य'}लाई WhatsApp मा खोल्न सहमत छु। स्वचालित वा गोप्य रूपमा केही जाँदैन।`
                : `I choose to share this summary with ${savedCaregiver?.name ?? 'my family member'} on WhatsApp. Nothing is sent automatically or secretly.`}
            </span>
          </label>
        </div>

        {/* Footer CTA */}
        <div className="flex gap-2.5 border-t border-slate-100 px-5 py-4">
          <button
            type="button"
            onClick={() => {
              clearSpeakTimer();
              stopSpeaking();
              setSpeaking(false);
              setFamilyModalOpen(false);
            }}
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {tr('cancel')}
          </button>
          <button
            type="button"
            disabled={!savedCaregiver || !consented}
            onClick={handleOpenWhatsApp}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ExternalLink className="h-4 w-4" />
            <span>{tr('waOpenButton')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
