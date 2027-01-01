import { useState } from 'react';
import { ExternalLink, MessageCircle, ShieldCheck, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { buildShortWhatsAppMessage, dispatchWhatsAppAlert, formatDoctorDisplayName, generateReferenceCode } from '../lib/whatsapp';
import { isWhatsAppEdgeFnEnabled } from '../lib/supabase';

export function ConsentWhatsAppModal() {
  const { waPrompt, closeWhatsAppPrompt, store, lang, tr, recordWhatsAppAlert, toast, setActiveTab, setProfileSubTab } =
    useApp();
  const [consented, setConsented] = useState(false);
  const [sending, setSending] = useState(false);
  const [refCode] = useState(() => generateReferenceCode());

  if (!waPrompt) return null;

  const doctor = store.profile.doctor;
  const effectiveRef = waPrompt.referenceCode ?? refCode;

  if (!doctor) {
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
        <div className="w-full max-w-md rounded-t-3xl border border-slate-200/80 bg-white p-6 shadow-xl sm:rounded-3xl">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-emerald-200/70 bg-emerald-50 text-emerald-700">
                <MessageCircle className="h-5 w-5" />
              </div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900">{tr('waModalTitle')}</h3>
            </div>
            <button
              type="button"
              onClick={closeWhatsAppPrompt}
              className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              aria-label={tr('close')}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-slate-600">{tr('waNoDoctor')}</p>
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={() => {
                closeWhatsAppPrompt();
                setProfileSubTab('settings');
                setActiveTab('profile');
              }}
              className="flex-1 rounded-2xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-teal-800"
            >
              {tr('stepDoctorTitle')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const previewText = buildShortWhatsAppMessage({
    doctorName: doctor.name,
    doctorPhone: doctor.whatsappPhone,
    reason: waPrompt.reason,
    shortSummary: waPrompt.shortSummary,
    language: lang,
    referenceCode: effectiveRef,
  });

  async function handleSend() {
    if (!consented || !doctor || !waPrompt) return;
    setSending(true);
    try {
      const alert = await dispatchWhatsAppAlert({
        doctorName: doctor.name,
        doctorPhone: doctor.whatsappPhone,
        reason: waPrompt.reason,
        shortSummary: waPrompt.shortSummary,
        language: lang,
        referenceCode: effectiveRef,
      });
      recordWhatsAppAlert(alert);
      waPrompt.onSent?.(alert);
      toast(
        alert.deliveryMethod === 'cloud_api'
          ? lang === 'ne'
            ? 'WhatsApp सन्देश पठाइयो'
            : 'WhatsApp alert sent'
          : lang === 'ne'
            ? 'WhatsApp खुल्यो — Send थिच्नुस्'
            : 'WhatsApp opened — tap Send to finish',
        'success',
      );
      setConsented(false);
      closeWhatsAppPrompt();
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl border border-slate-200/80 bg-white p-6 shadow-2xl sm:rounded-3xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-emerald-200/70 bg-emerald-50 text-emerald-700">
              <MessageCircle className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900">{tr('waModalTitle')}</h3>
              <p className="text-xs text-slate-500">
                {formatDoctorDisplayName(doctor.name, lang)} · {doctor.whatsappPhone}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeWhatsAppPrompt}
            className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label={tr('close')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 rounded-2xl border border-emerald-200/70 bg-emerald-50/50 p-3.5 text-sm leading-relaxed whitespace-pre-wrap text-slate-800">
          {previewText}
        </div>

        {!isWhatsAppEdgeFnEnabled && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-teal-700" />
            {tr('waHonestNotice')}
          </p>
        )}

        <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-2xl border border-slate-200/80 p-3 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={consented}
            onChange={(e) => setConsented(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
          />
          <span>{tr('waModalConsent')}</span>
        </label>

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={closeWhatsAppPrompt}
            className="rounded-2xl border border-slate-200/80 px-4 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            {tr('cancel')}
          </button>
          <button
            type="button"
            disabled={!consented || sending}
            onClick={handleSend}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ExternalLink className="h-4 w-4" />
            {isWhatsAppEdgeFnEnabled ? tr('waSendCloudButton') : tr('waOpenButton')}
          </button>
        </div>
      </div>
    </div>
  );
}
