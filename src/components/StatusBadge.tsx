import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { AllergyCheckResult, ConfidenceBand, PackResult } from '../lib/schemas';
import { t } from '../lib/i18n';
import type { Language } from '../lib/schemas';

export function PackResultBadge({ result, lang }: { result: PackResult; lang: Language }) {
  const map: Record<PackResult, { cls: string; icon: typeof CheckCircle2; labelKey: Parameters<typeof t>[0] }> = {
    match: { cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', icon: CheckCircle2, labelKey: 'pack_match' },
    check_company: { cls: 'bg-amber-50 text-amber-900 border-amber-300', icon: AlertTriangle, labelKey: 'pack_check_company' },
    do_not_take: { cls: 'bg-rose-50 text-rose-800 border-rose-300', icon: XCircle, labelKey: 'pack_do_not_take' },
    different_medicine: { cls: 'bg-rose-100 text-rose-900 border-rose-400', icon: ShieldAlert, labelKey: 'pack_different_medicine' },
    not_checked: { cls: 'bg-slate-100 text-slate-700 border-slate-300', icon: HelpCircle, labelKey: 'pack_not_checked' },
  };
  const cfg = map[result];
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${cfg.cls}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{t(cfg.labelKey, lang)}</span>
    </span>
  );
}

export function AllergyBadge({ result, lang }: { result: AllergyCheckResult; lang: Language }) {
  if (result === 'conflict') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-800">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
        {t('allergyConflict', lang)}
      </span>
    );
  }
  if (result === 'could_not_check') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
        <HelpCircle className="h-3.5 w-3.5 shrink-0" />
        {t('allergyUnknown', lang)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800">
      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
      {t('allergyNoMatch', lang)}
    </span>
  );
}

export function ConfidenceBadge({
  band,
  confidence,
  lang,
}: {
  band: ConfidenceBand;
  confidence: number;
  lang: Language;
}) {
  const styles: Record<ConfidenceBand, string> = {
    high: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    medium: 'bg-amber-50 text-amber-800 border-amber-200',
    low: 'bg-rose-50 text-rose-700 border-rose-200',
    missing: 'bg-slate-100 text-slate-500 border-slate-200',
  };
  const label =
    band === 'high'
      ? t('confHigh', lang)
      : band === 'medium'
        ? t('confMedium', lang)
        : band === 'low'
          ? t('confLow', lang)
          : t('confMissing', lang);

  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${styles[band]}`}>
      <span>{label}</span>
      {band !== 'missing' && <span className="tabular-nums opacity-80">{confidence}%</span>}
    </span>
  );
}
