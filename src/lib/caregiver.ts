import type { CaregiverLink, Language, Medicine, ReminderEvent } from './schemas';
import { getNepalParts } from './time';

/**
 * Pure, deterministic, zero-network Refill Countdown & Consented Family Check-In helpers.
 * Time calculations are Nepal UTC+5:45 aware via `getNepalParts`.
 *
 * Hard privacy invariant:
 * - NEVER contacts family automatically or secretly.
 * - `buildFamilyCheckInMessage()` defaults `includeMedNames` to `false` and omits
 *   ALL generic/brand/strength/purpose strings unless the patient explicitly opts in.
 * - Zero dose math or clinical diagnosis claims.
 */

export type StockStatus = 'critical' | 'low' | 'ok' | 'untracked';

export interface DaysLeftEstimate {
  dosesLeft: number | null;
  daysLeft: number | null;
  status: StockStatus;
}

export interface LowStockItem {
  medicine: Medicine;
  dosesLeft: number;
  daysLeft: number;
  status: 'critical' | 'low';
}

export interface MissedDoseAlert {
  count48h: number;
  needsCheckIn: boolean;
}

export interface FamilyCheckInMessageInput {
  patientName: string;
  caregiver: Pick<CaregiverLink, 'name' | 'relation'> | null;
  medicines: readonly Medicine[];
  reminderEvents: readonly ReminderEvent[];
  lang: Language;
  includeMedNames?: boolean;
  now?: Date;
}

/**
 * Returns scheduled doses per week from `schedule.times` and `schedule.days`.
 */
export function dosesPerWeek(med: Pick<Medicine, 'schedule'>): number {
  const timesPerDay = med.schedule.times.length;
  if (timesPerDay <= 0) return 0;
  if (med.schedule.days === 'daily') return timesPerDay * 7;
  return timesPerDay * med.schedule.days.length;
}

/**
 * Estimates remaining doses and whole calendar days left from `stockCount`.
 * Weekly medicines compute exact days (e.g. 2 weekly doses -> 14 days left).
 */
export function estimateDaysLeft(
  med: Pick<Medicine, 'schedule' | 'stockCount'>,
): DaysLeftEstimate {
  if (med.stockCount === null || med.stockCount === undefined) {
    return { dosesLeft: null, daysLeft: null, status: 'untracked' };
  }
  const dosesLeft = Math.max(0, Math.floor(med.stockCount));
  const weekly = dosesPerWeek(med);
  if (weekly <= 0) {
    return { dosesLeft, daysLeft: null, status: 'untracked' };
  }
  const daysLeft = Math.floor((dosesLeft * 7) / weekly);
  const status: StockStatus = daysLeft <= 2 ? 'critical' : daysLeft <= 5 ? 'low' : 'ok';
  return { dosesLeft, daysLeft, status };
}

/**
 * Returns active medicines running low (daysLeft <= thresholdDays, default 5),
 * sorted ascending by `daysLeft`.
 */
export function getLowStockMedicines(
  medicines: readonly Medicine[],
  thresholdDays = 5,
): LowStockItem[] {
  const items: LowStockItem[] = [];
  for (const med of medicines) {
    if (med.status !== 'active') continue;
    const est = estimateDaysLeft(med);
    if (est.dosesLeft === null || est.daysLeft === null) continue;
    if (est.daysLeft <= thresholdDays) {
      items.push({
        medicine: med,
        dosesLeft: est.dosesLeft,
        daysLeft: est.daysLeft,
        status: est.daysLeft <= 2 ? 'critical' : 'low',
      });
    }
  }
  return items.sort(
    (a, b) => a.daysLeft - b.daysLeft || a.medicine.genericName.localeCompare(b.medicine.genericName),
  );
}

/**
 * Counts skipped doses inside the last 48 hours and flags `needsCheckIn` at >= 2.
 */
export function getMissedDoseAlert(
  reminderEvents: readonly ReminderEvent[],
  now: Date = new Date(),
): MissedDoseAlert {
  const nowMs = now.getTime();
  const cutoffMs = nowMs - 48 * 3_600_000;
  let count48h = 0;

  for (const ev of reminderEvents) {
    if (ev.status !== 'skipped') continue;
    const rawTs = new Date(ev.dueAt).getTime();
    const ts = Number.isFinite(rawTs) ? rawTs : new Date(ev.respondedAt).getTime();
    if (!Number.isFinite(ts)) continue;
    if (ts >= cutoffMs && ts <= nowMs + 60_000) {
      count48h += 1;
    }
  }

  return {
    count48h,
    needsCheckIn: count48h >= 2,
  };
}

function getLast7NepalDateKeys(now: Date): Set<string> {
  const keys = new Set<string>();
  const baseMs = now.getTime();
  for (let i = 0; i < 7; i += 1) {
    keys.add(getNepalParts(new Date(baseMs - i * 86_400_000)).dateKey);
  }
  return keys;
}

/**
 * Builds a concise bilingual WhatsApp check-in summary for a chosen family member.
 * PRIVACY DEFAULT: `includeMedNames` defaults to `false`, emitting ZERO medicine names,
 * strengths, brands, or purposes.
 */
export function buildFamilyCheckInMessage({
  patientName,
  caregiver,
  medicines,
  reminderEvents,
  lang,
  includeMedNames = false,
  now = new Date(),
}: FamilyCheckInMessageInput): string {
  const weekKeys = getLast7NepalDateKeys(now);
  let taken7d = 0;
  let logged7d = 0;
  for (const ev of reminderEvents) {
    const dayKey = ev.slotKey.split('|')[0] ?? getNepalParts(ev.dueAt).dateKey;
    if (!weekKeys.has(dayKey)) continue;
    if (ev.status === 'taken') {
      taken7d += 1;
      logged7d += 1;
    } else if (ev.status === 'skipped') {
      logged7d += 1;
    }
  }

  const lowStock = getLowStockMedicines(medicines, 5);
  const missed = getMissedDoseAlert(reminderEvents, now);
  const safeRecipient = caregiver?.name.trim() || (lang === 'ne' ? 'परिवार' : 'Family');
  const safeSender = patientName.trim() || (lang === 'ne' ? 'तपाईंको आफन्त' : 'Your family member');

  if (lang === 'ne') {
    const lines = [
      `नमस्ते ${safeRecipient}, ${safeSender} बाट स्वास्थ्य साथी (SwasthyaSathi) मार्फत छोटो अपडेट:`,
      `• पछिल्लो ७ दिनमा ${logged7d} मध्ये ${taken7d} खुराक "खाएँ" चिन्ह लगाइयो।`,
      lowStock.length > 0
        ? `• ${lowStock.length} वटा औषधि सकिन लागेको छ (≤५ दिन बाँकी)।`
        : '• अहिले तत्काल सकिन लागेको औषधि रेकर्डमा छैन।',
    ];
    if (missed.needsCheckIn) {
      lines.push(`• पछिल्लो ४८ घण्टामा ${missed.count48h} खुराक छुट्यो — कृपया एक पटक सन्चो-बिसन्चो सोध्नुहोस्।`);
    }
    if (includeMedNames && lowStock.length > 0) {
      lines.push('सकिन लागेका औषधिहरू:');
      for (const item of lowStock) {
        const label = item.medicine.brand?.trim() || item.medicine.genericName;
        lines.push(`- ${label}: करिब ${item.daysLeft} दिन बाँकी (${item.dosesLeft} चक्की/खुराक)`);
      }
    }
    lines.push('(मैले आफैं सहमति गरेर पठाएको सन्देश।)');
    return lines.join('\n');
  }

  const lines = [
    `Hi ${safeRecipient}, a quick check-in from ${safeSender} via SwasthyaSathi:`,
    `• ${taken7d} of ${logged7d} doses logged as taken this week.`,
    lowStock.length > 0
      ? `• ${lowStock.length} medicine(s) running low (<=5 days left).`
      : '• No medicines currently flagged as running low.',
  ];
  if (missed.needsCheckIn) {
    lines.push(`• ${missed.count48h} doses skipped in the last 48 hours — a quick call would be nice.`);
  }
  if (includeMedNames && lowStock.length > 0) {
    lines.push('Low-stock medicines:');
    for (const item of lowStock) {
      const label = item.medicine.brand?.trim() || item.medicine.genericName;
      lines.push(`- ${label}: ~${item.daysLeft} day(s) left (${item.dosesLeft} left)`);
    }
  }
  lines.push('(Shared manually with consent — nothing is sent automatically.)');
  return lines.join('\n');
}
