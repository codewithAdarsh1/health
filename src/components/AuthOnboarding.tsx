import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cloud,
  Globe,
  HardDrive,
  MessageCircle,
  Plus,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { ConsentType, DoctorLink, Language } from '../lib/schemas';
import { makeId } from '../lib/store';

export function AuthScreen() {
  const {
    lang,
    setLanguage,
    tr,
    supabaseReady,
    signInWithSupabase,
    signUpWithSupabase,
    startLocalSession,
  } = useApp();

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || password.length < 6) {
      setError(
        lang === 'ne'
          ? 'मान्य इमेल र कम्तिमा ६ अक्षरको पासवर्ड राख्नुस्'
          : 'Enter a valid email and 6+ character password',
      );
      return;
    }
    setBusy(true);
    setError(null);
    const err =
      mode === 'signin'
        ? await signInWithSupabase(email.trim(), password)
        : await signUpWithSupabase(email.trim(), password);
    setBusy(false);
    if (err) setError(err);
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#f6f7f9] px-5 py-10">
      <div className="w-full max-w-sm">
        {/* Language segmented pill */}
        <div className="mb-10 flex justify-end">
          <div className="inline-flex rounded-xl border border-slate-200/80 bg-white p-0.5">
            {(['ne', 'en'] as Language[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLanguage(l)}
                className={`rounded-lg px-3 py-1 text-[11.5px] font-semibold transition ${
                  lang === l ? 'bg-[#0f766e] text-white' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {l === 'ne' ? 'नेपाली' : 'EN'}
              </button>
            ))}
          </div>
        </div>

        {/* Calm Brand Mark */}
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0f766e]">
            <img src="/icons/icon.svg" alt="SwasthyaSathi" className="h-9 w-9" />
          </div>
          <h1 className="mt-5 text-[24px] font-semibold tracking-tight text-[#0f172a]">{tr('appName')}</h1>
          <p className="mt-1.5 text-[13.5px] text-slate-500">{tr('authSubtitle')}</p>
        </div>

        {/* Clean hairline auth card */}
        <div className="mt-8 rounded-2xl border border-slate-200/80 bg-white p-6">
          {supabaseReady ? (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setMode('signin')}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                    mode === 'signin' ? 'bg-white text-[#0f172a] shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  {tr('signIn')}
                </button>
                <button
                  type="button"
                  onClick={() => setMode('signup')}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                    mode === 'signup' ? 'bg-white text-[#0f172a] shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  {tr('signUp')}
                </button>
              </div>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={tr('emailLabel')}
                required
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={tr('passwordLabel')}
                required
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
              />
              {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#0f766e] py-2.5 text-sm font-semibold text-white transition hover:bg-[#0d9488] disabled:opacity-50"
              >
                {busy ? '...' : mode === 'signin' ? tr('signIn') : tr('signUp')}
              </button>
              <div className="relative py-1.5 text-center">
                <div className="border-t border-slate-100" />
                <span className="relative -top-2.5 bg-white px-2 text-[11px] text-slate-400">
                  {lang === 'ne' ? 'वा' : 'or'}
                </span>
              </div>
            </form>
          ) : null}

          <button
            type="button"
            onClick={startLocalSession}
            className={`inline-flex w-full items-center justify-center gap-2 rounded-xl py-3 text-[13.5px] font-semibold transition ${
              supabaseReady
                ? 'border border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                : 'bg-[#0f766e] text-white hover:bg-[#0d9488]'
            }`}
          >
            <span>{tr('continueLocal')}</span>
            <ArrowRight className="h-4 w-4" />
          </button>

          {/* Calm plain-language storage note (zero jargon) */}
          <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-slate-50/90 p-3 text-[11.5px] leading-relaxed text-slate-500">
            {supabaseReady ? (
              <Cloud className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0f766e]" />
            ) : (
              <HardDrive className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            <span>{supabaseReady ? tr('cloudSyncHint') : tr('localVsCloudNote')}</span>
          </div>
        </div>

        <p className="mt-6 text-center text-[11px] text-slate-400">{tr('prototypeNote')}</p>
      </div>
    </div>
  );
}

const COMMON_ALLERGIES = ['Penicillin', 'Sulfa', 'Ibuprofen', 'Aspirin', 'Paracetamol'];

export function OnboardingWizard() {
  const { store, lang, setLanguage, tr, completeOnboarding } = useApp();

  const [step, setStep] = useState(0);
  const [fullName, setFullName] = useState(store.profile.fullName);
  const [phone, setPhone] = useState(store.profile.phone);
  const [birthYear, setBirthYear] = useState(store.profile.birthYear ? String(store.profile.birthYear) : '');
  const [allergies, setAllergies] = useState<string[]>([]);
  const [allergyDraft, setAllergyDraft] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [doctorPhone, setDoctorPhone] = useState('');
  const [clinicName, setClinicName] = useState('');
  const [consents, setConsents] = useState<Record<ConsentType, boolean>>({
    voice: true,
    recording: false,
    whatsapp: false,
    pharmacy_share: true,
  });

  const totalSteps = 5;

  function addAllergyItem(raw: string) {
    const clean = raw.trim();
    if (!clean) return;
    if (!allergies.some((a) => a.toLowerCase() === clean.toLowerCase())) {
      setAllergies((prev) => [...prev, clean]);
    }
    setAllergyDraft('');
  }

  function handleFinish() {
    const cleanDocPhone = doctorPhone.trim();
    const cleanDocName = doctorName.trim();
    const doctor: DoctorLink | null =
      cleanDocName && cleanDocPhone
        ? {
            id: makeId(),
            name: cleanDocName,
            whatsappPhone: cleanDocPhone,
            clinicName: clinicName.trim() || null,
            verificationCode: String(Math.floor(100000 + Math.random() * 900000)),
            verificationSentAt: null,
            verifiedAt: null,
            status: 'unverified',
          }
        : null;

    const yearNum = birthYear.trim() ? Number(birthYear.trim()) : null;
    completeOnboarding({
      language: lang,
      fullName: fullName.trim(),
      phone: phone.trim(),
      birthYear: yearNum && yearNum >= 1900 && yearNum <= 2027 ? yearNum : null,
      allergies,
      doctor,
      consents,
    });
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[#f6f7f9] px-5 py-8">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
        {/* Top bar */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-200/60 disabled:opacity-0"
            aria-label={tr('back')}
          >
            <ArrowLeft className="h-4.5 w-4.5" />
          </button>

          {/* Crisp segmented step indicator */}
          <div className="flex items-center gap-1.5" aria-label={`${tr('onboardingStepOf')} ${step + 1} / ${totalSteps}`}>
            {Array.from({ length: totalSteps }).map((_, idx) => (
              <span
                key={idx}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  idx === step
                    ? 'w-6 bg-[#0f766e]'
                    : idx < step
                      ? 'w-2 bg-teal-400'
                      : 'w-2 bg-slate-200'
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={handleFinish}
            className="rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-800"
          >
            {tr('skip')}
          </button>
        </div>

        <p className="mt-4 text-center text-[11.5px] font-medium text-slate-400">
          {tr('onboardingStepOf')} {step + 1} / {totalSteps}
        </p>

        {/* Generous Step Card */}
        <div className="mt-4 flex-1">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 sm:p-7">
            {step === 0 && (
              <div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-[#0f766e]">
                  <Globe className="h-5 w-5" strokeWidth={1.8} />
                </div>
                <h2 className="mt-5 text-[20px] font-semibold tracking-tight text-[#0f172a]">
                  {tr('stepLangTitle')}
                </h2>
                <div className="mt-5 space-y-2.5">
                  {[
                    { id: 'ne' as Language, title: 'नेपाली', sub: 'Nepali (Default)' },
                    { id: 'en' as Language, title: 'English', sub: 'अंग्रेजी' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLanguage(opt.id)}
                      className={`flex w-full items-center justify-between rounded-xl border p-4 text-left transition ${
                        lang === opt.id
                          ? 'border-[#0f766e] bg-teal-50/50'
                          : 'border-slate-200/85 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div>
                        <p className="text-[15px] font-semibold text-[#0f172a]">{opt.title}</p>
                        <p className="text-xs text-slate-500">{opt.sub}</p>
                      </div>
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full border transition ${
                          lang === opt.id
                            ? 'border-[#0f766e] bg-[#0f766e] text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {lang === opt.id && <Check className="h-3 w-3" strokeWidth={2.8} />}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {step === 1 && (
              <div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-[#0f766e]">
                  <User className="h-5 w-5" strokeWidth={1.8} />
                </div>
                <h2 className="mt-5 text-[20px] font-semibold tracking-tight text-[#0f172a]">
                  {tr('stepInfoTitle')}
                </h2>
                <div className="mt-5 space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-600">{tr('fullName')}</label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={lang === 'ne' ? 'जस्तै: सिता शर्मा' : 'e.g. Sita Sharma'}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-600">{tr('phone')}</label>
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="98XXXXXXXX"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-600">{tr('birthYear')}</label>
                      <input
                        type="number"
                        min={1900}
                        max={2027}
                        value={birthYear}
                        onChange={(e) => setBirthYear(e.target.value)}
                        placeholder="1995"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {step === 2 && (
              <div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                  <ShieldCheck className="h-5 w-5" strokeWidth={1.8} />
                </div>
                <h2 className="mt-5 text-[20px] font-semibold tracking-tight text-[#0f172a]">
                  {tr('stepAllergyTitle')}
                </h2>
                <div className="mt-4 flex flex-wrap gap-2">
                  {COMMON_ALLERGIES.map((item) => {
                    const active = allergies.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() =>
                          setAllergies((prev) =>
                            active ? prev.filter((x) => x !== item) : [...prev, item],
                          )
                        }
                        className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                          active
                            ? 'border-amber-300 bg-amber-50 text-amber-900'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        {item}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-4 flex gap-2">
                  <input
                    type="text"
                    value={allergyDraft}
                    onChange={(e) => setAllergyDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addAllergyItem(allergyDraft);
                      }
                    }}
                    placeholder={tr('allergyPlaceholder')}
                    className="flex-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => addAllergyItem(allergyDraft)}
                    className="flex h-10.5 w-10.5 items-center justify-center rounded-xl bg-[#0f172a] text-white transition hover:bg-slate-700"
                    aria-label={tr('add')}
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                {allergies.length > 0 ? (
                  <div className="mt-3.5 flex flex-wrap gap-1.5">
                    {allergies.map((a) => (
                      <span
                        key={a}
                        className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-800"
                      >
                        {a}
                        <button
                          type="button"
                          onClick={() => setAllergies((prev) => prev.filter((x) => x !== a))}
                          aria-label={tr('delete')}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3.5 text-xs text-slate-400">{tr('noAllergies')}</p>
                )}
              </div>
            )}

            {step === 3 && (
              <div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-[#0f766e]">
                  <MessageCircle className="h-5 w-5" strokeWidth={1.8} />
                </div>
                <h2 className="mt-5 text-[20px] font-semibold tracking-tight text-[#0f172a]">
                  {tr('stepDoctorTitle')}
                </h2>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-500">{tr('stepDoctorHint')}</p>
                <div className="mt-5 space-y-3.5">
                  <input
                    type="text"
                    value={doctorName}
                    onChange={(e) => setDoctorName(e.target.value)}
                    placeholder={tr('doctorName')}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                  />
                  <input
                    type="tel"
                    value={doctorPhone}
                    onChange={(e) => setDoctorPhone(e.target.value)}
                    placeholder={`${tr('doctorPhone')} (98XXXXXXXX)`}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                  />
                  <input
                    type="text"
                    value={clinicName}
                    onChange={(e) => setClinicName(e.target.value)}
                    placeholder={tr('clinicName')}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-[#0f766e] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>
            )}

            {step === 4 && (
              <div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-[#0f766e]">
                  <ShieldCheck className="h-5 w-5" strokeWidth={1.8} />
                </div>
                <h2 className="mt-5 text-[20px] font-semibold tracking-tight text-[#0f172a]">
                  {tr('stepConsentTitle')}
                </h2>
                <div className="mt-5 divide-y divide-slate-100 rounded-xl border border-slate-200/80">
                  {(
                    [
                      ['voice', 'consentVoice', 'consentVoiceDesc'],
                      ['recording', 'consentRecording', 'consentRecordingDesc'],
                      ['whatsapp', 'consentWhatsapp', 'consentWhatsappDesc'],
                      ['pharmacy_share', 'consentPharmacy', 'consentPharmacyDesc'],
                    ] as const
                  ).map(([key, titleKey, descKey]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5 transition hover:bg-slate-50/60"
                    >
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-[#0f172a]">{tr(titleKey)}</p>
                        <p className="mt-0.5 text-[11.5px] text-slate-500">{tr(descKey)}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={consents[key]}
                        onChange={(e) => setConsents((prev) => ({ ...prev, [key]: e.target.checked }))}
                        className="h-4.5 w-4.5 shrink-0 rounded border-slate-300 text-[#0f766e] accent-[#0f766e]"
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky bottom CTA */}
        <div className="mt-6">
          <button
            type="button"
            onClick={() => (step < totalSteps - 1 ? setStep((s) => s + 1) : handleFinish())}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f766e] px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-[#0d9488]"
          >
            <span>{step < totalSteps - 1 ? tr('next') : tr('finishOnboarding')}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
