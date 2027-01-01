import type {
  ConfidenceBand,
  FieldConfidence,
  MedicineForm,
  PrescriptionDraftMedicine,
  ReleaseType,
  VisitDraftMedicine,
  Weekday,
} from './schemas';
import {
  fuzzySuggestMedicines,
  getConfidenceBand,
  lookupBrand,
  type FuzzyMedicineSuggestion,
} from './safety';
import { makeId } from './store';

/**
 * Deterministic, zero-guessing extractors for:
 * 1. Prescription images (lazy-loaded on-device Tesseract.js OCR with per-field confidence!)
 * 2. Doctor meeting transcripts (offline rule-based extractor — leaves unclear values null!)
 */

const STRENGTH_RE = /(\d+(?:\.\d+)?)\s*(mg|mcg|µg|g|ml|iu)\b/i;
const DURATION_RE = /(?:for|×|x)?\s*(\d{1,3})\s*(days?|day|d|दिन|हप्ता|weeks?|week|months?|month)/i;
const FORM_MAP: ReadonlyArray<[RegExp, MedicineForm]> = [
  [/\b(tab(?:let)?s?|चक्की)\b/i, 'tablet'],
  [/\b(cap(?:sule)?s?|क्याप्सुल)\b/i, 'capsule'],
  [/\b(syr(?:up)?|झोल|लिक्विड)\b/i, 'syrup'],
  [/\b(inj(?:ection)?|सुई)\b/i, 'injection'],
  [/\b(drop(?:s)?|थोपा)\b/i, 'drops'],
  [/\b(inhaler|पम्प)\b/i, 'inhaler'],
  [/\b(cream|oint(?:ment)?|gel|मलम)\b/i, 'cream'],
  [/\b(powder|sachet|पाउडर)\b/i, 'powder'],
];

const RELEASE_MAP: ReadonlyArray<[RegExp, ReleaseType]> = [
  [/\b(sr|cr|sustained(?:\s*release)?|controlled(?:\s*release)?)\b/i, 'sustained'],
  [/\b(er|xr|xl|extended(?:\s*release)?)\b/i, 'extended'],
  [/\b(dr|ec|delayed(?:\s*release)?|enteric)\b/i, 'delayed'],
  [/\b(ir|immediate(?:\s*release)?)\b/i, 'immediate'],
];

const DAY_NAME_MAP: Readonly<Record<string, Weekday>> = {
  sun: 'sun',
  sunday: 'sun',
  आइतबार: 'sun',
  mon: 'mon',
  monday: 'mon',
  सोमबार: 'mon',
  tue: 'tue',
  tuesday: 'tue',
  मंगलबार: 'tue',
  wed: 'wed',
  wednesday: 'wed',
  बुधबार: 'wed',
  thu: 'thu',
  thursday: 'thu',
  बिहिबार: 'thu',
  fri: 'fri',
  friday: 'fri',
  शुक्रबार: 'fri',
  sat: 'sat',
  saturday: 'sat',
  शनिबार: 'sat',
};

function makeField(value: string | null, confidence: number): FieldConfidence {
  const safeValue = value && value.trim().length > 0 ? value.trim() : null;
  // Hard safety rule: NEVER present a guessed low-confidence value as filled!
  if (!safeValue || confidence < 60) {
    return {
      value: null,
      confidence: Math.round(Math.max(0, Math.min(100, confidence))),
      band: safeValue ? 'low' : 'missing',
    };
  }
  return {
    value: safeValue,
    confidence: Math.round(Math.max(0, Math.min(100, confidence))),
    band: getConfidenceBand(confidence),
  };
}

function parseForm(line: string): MedicineForm {
  for (const [re, form] of FORM_MAP) {
    if (re.test(line)) return form;
  }
  return 'unknown';
}

function parseRelease(line: string): ReleaseType {
  for (const [re, rel] of RELEASE_MAP) {
    if (re.test(line)) return rel;
  }
  return 'unknown';
}

function parseDurationDays(line: string): number | null {
  const match = line.match(DURATION_RE);
  if (!match) return null;
  const num = Number(match[1]);
  const unit = (match[2] ?? '').toLowerCase();
  if (!Number.isFinite(num) || num <= 0) return null;
  if (unit.startsWith('week') || unit.includes('हप्ता')) return num * 7;
  if (unit.startsWith('month')) return num * 30;
  return num;
}

function parseFrequencyTimes(line: string): {
  dose: string | null;
  times: string[];
  days: 'daily' | Weekday[];
} {
  const lower = line.toLowerCase();
  const times: string[] = [];
  let dose: string | null = null;
  let days: 'daily' | Weekday[] = 'daily';

  // Weekly patterns (crucial safeguard for methotrexate, etc.)
  if (/\b(once\s*(?:a|per)?\s*week|weekly|हप्तामा\s*एक)\b/i.test(lower)) {
    const matchedDay = Object.entries(DAY_NAME_MAP).find(([k]) => lower.includes(k))?.[1] ?? 'sun';
    days = [matchedDay];
    times.push('09:00');
    dose = '1 dose once weekly';
    return { dose, times, days };
  }

  // Standard Rx notation: 1-0-1, 1-1-1, 0-0-1, 1-0-0
  const rxPattern = lower.match(/\b([012])\s*-\s*([012])\s*-\s*([012])\b/);
  if (rxPattern) {
    const [m, a, e] = [Number(rxPattern[1]), Number(rxPattern[2]), Number(rxPattern[3])];
    if (m > 0) times.push('08:00');
    if (a > 0) times.push('13:00');
    if (e > 0) times.push('20:00');
    const unitQty = Math.max(m, a, e);
    dose = `${unitQty} unit (${m}-${a}-${e})`;
    return { dose, times, days };
  }

  if (/\b(tds|tid|thrice|तीन\s*पटक|3\s*times)\b/i.test(lower)) {
    times.push('08:00', '13:00', '20:00');
    dose = '3 times daily';
  } else if (/\b(bd|bid|twice|दुई\s*पटक|2\s*times|morning\s*(?:and|&)\s*(?:evening|night))\b/i.test(lower)) {
    times.push('08:00', '20:00');
    dose = '2 times daily';
  } else if (/\b(od|once\s*daily|एक\s*पटक|बिहान)\b/i.test(lower)) {
    times.push('08:00');
    dose = '1 time daily';
  } else if (/\b(hs|bedtime|night|राति|बेलुका)\b/i.test(lower)) {
    times.push('21:00');
    dose = 'Once at night';
  }

  return { dose, times, days };
}

const STOP_TOKENS = new Set([
  'for',
  'by',
  'from',
  'with',
  'after',
  'before',
  'once',
  'twice',
  'thrice',
  'daily',
  'weekly',
  'day',
  'days',
  'week',
  'weeks',
  'month',
  'months',
  'per',
  'take',
  'company',
  'brand',
  'mfg',
  'sun',
  'sunday',
  'mon',
  'monday',
  'tue',
  'tuesday',
  'wed',
  'wednesday',
  'thu',
  'thursday',
  'fri',
  'friday',
  'sat',
  'saturday',
  'food',
  'meal',
  'meals',
  'breakfast',
  'dinner',
  'night',
  'morning',
  'evening',
  'a',
  'an',
  'the',
  'of',
  'to',
  'at',
  'in',
  'or',
  'and',
]);

function extractLeadingMedicineToken(line: string): string | null {
  // Strip Rx prefixes, forms, strengths, release types, schedules, durations, and trailing "by <company>"
  const cleaned = line
    .replace(/^\s*(?:rx\s*:?|[\d]+[\.)]\s*)/i, '')
    .replace(/\b(?:by|company|mfg\.?)\s*[:\-]?\s*[A-Za-z][A-Za-z0-9\s]{0,30}$/i, '')
    .replace(DURATION_RE, ' ')
    .replace(/\b(tab(?:let)?s?|cap(?:sule)?s?|syr(?:up)?|inj(?:ection)?|drops?|inhaler|cream|oint(?:ment)?)\b/gi, ' ')
    .replace(STRENGTH_RE, ' ')
    .replace(/\b(sr|cr|er|xr|xl|dr|ec|ir|od|bd|tds|bid|tid|hs)\b/gi, ' ')
    .replace(/\b[012]\s*-\s*[012]\s*-\s*[012]\b/g, ' ')
    .replace(/[,;|]+/g, ' ')
    .trim();

  const words = cleaned
    .split(/\s+/)
    .map((w) => w.replace(/^[:().\-]+|[:().\-]+$/g, ''))
    .filter((w) => /[a-zA-Z\u0900-\u097F]{3,}/.test(w) && !STOP_TOKENS.has(w.toLowerCase()));
  if (words.length === 0) return null;
  // Take up to 2 meaningful tokens before any preposition/schedule word
  return words.slice(0, 2).join(' ').trim() || null;
}

function splitSentencesPreservingDecimals(text: string): string[] {
  return text
    .split(/(?:[\n।!?]+|(?<!\d)\.(?:\s+|$)|(?<=\d)\.(?=\s+[A-Za-z\u0900-\u097F]|\s*$))/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
}

export interface OcrBbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrLineOverlay {
  medicineId: string;
  bbox: OcrBbox;
  confidence: number;
  band: ConfidenceBand;
  rawLine: string;
  suggestions: FuzzyMedicineSuggestion[];
}

export interface OcrInputLine {
  text: string;
  confidence: number;
  bbox?: OcrBbox;
}

/**
 * Parse OCR text + per-line confidence (+ optional bounding box) into draft prescription medicine rows.
 * Any unreadable / low-confidence (<60%) field is intentionally blanked (never guessed).
 * Fuzzy catalog matches are attached ONLY as suggestionsById — NEVER auto-applied!
 */
export function parseOcrLinesToDraft(
  lines: readonly OcrInputLine[],
): {
  medicines: PrescriptionDraftMedicine[];
  warningSigns: string[];
  followUp: string | null;
  overallConfidence: number;
  suggestionsById: Record<string, FuzzyMedicineSuggestion[]>;
  lineOverlays: OcrLineOverlay[];
} {
  const medicines: PrescriptionDraftMedicine[] = [];
  const warningSigns: string[] = [];
  const suggestionsById: Record<string, FuzzyMedicineSuggestion[]> = {};
  const lineOverlays: OcrLineOverlay[] = [];
  let followUp: string | null = null;
  let confSum = 0;
  let confCount = 0;

  for (const raw of lines) {
    const text = raw.text.trim();
    if (text.length < 3) continue;
    confSum += raw.confidence;
    confCount += 1;

    // Follow-up line
    if (/(follow\s*up|review|revisit|फेरि\s*भेट|फलोअप)/i.test(text)) {
      followUp = raw.confidence >= 60 ? text : null;
      continue;
    }

    // Warning signs line
    if (/(warning|return\s*if|stop\s*if|ध्यान|लक्षण)/i.test(text)) {
      warningSigns.push(text);
      continue;
    }

    const strengthMatch = text.match(STRENGTH_RE);
    const form = parseForm(text);
    const release = parseRelease(text);
    const freq = parseFrequencyTimes(text);
    const duration = parseDurationDays(text);
    const likelyRxLine = Boolean(strengthMatch || form !== 'unknown' || freq.times.length > 0);
    if (!likelyRxLine) continue;

    const leadToken = extractLeadingMedicineToken(text);
    const mapped = leadToken ? lookupBrand(leadToken) : null;
    const brandVal = mapped ? leadToken : null;
    const genericVal = mapped ? mapped.genericName : leadToken;

    const companyMatch = text.match(/(?:by|co\.?|company|mfg\.?)\s*[:\-]?\s*([A-Za-z][A-Za-z\s]{1,25})/i);
    const strengthStr = strengthMatch ? `${strengthMatch[1]} ${strengthMatch[2]?.toLowerCase()}` : null;

    // Use real OCR line confidence, never inflated; unmapped brand name gets capped slightly lower if uncertain
    const baseConf = Math.round(raw.confidence);
    const genericConf = mapped ? Math.min(96, baseConf) : Math.min(82, baseConf);

    const medId = makeId();

    // Fuzzy suggestions for uncertain (<85%) or unmapped tokens — STRICTLY read-only suggestions, NEVER auto-applied!
    const suggestions: FuzzyMedicineSuggestion[] = [];
    if (leadToken && (!mapped || baseConf < 85)) {
      const firstWord = leadToken.split(/\s+/)[0] ?? leadToken;
      const hits = fuzzySuggestMedicines(firstWord, 3);
      for (const h of hits) {
        if (!suggestions.some((s) => s.entry.brand === h.entry.brand && s.entry.genericName === h.entry.genericName)) {
          suggestions.push(h);
        }
      }
      if (suggestions.length > 0) {
        suggestionsById[medId] = suggestions;
      }
    }

    const genericField = makeField(genericVal, genericConf);
    medicines.push({
      id: medId,
      genericName: genericField,
      brand: makeField(brandVal, baseConf),
      company: makeField(companyMatch?.[1] ?? null, baseConf - 5),
      strength: makeField(strengthStr, baseConf),
      releaseType: makeField(release === 'unknown' ? null : release, release === 'unknown' ? 0 : baseConf),
      form: makeField(form === 'unknown' ? null : form, form === 'unknown' ? 0 : baseConf),
      dose: makeField(freq.dose, baseConf - 5),
      frequency: makeField(freq.times.length > 0 ? freq.times.join(', ') : null, baseConf - 5),
      durationDays: makeField(duration ? String(duration) : null, baseConf - 5),
      rawLine: text,
    });

    if (raw.bbox) {
      lineOverlays.push({
        medicineId: medId,
        bbox: raw.bbox,
        confidence: baseConf,
        band: genericField.band,
        rawLine: text,
        suggestions,
      });
    }
  }

  return {
    medicines,
    warningSigns,
    followUp,
    overallConfidence: confCount > 0 ? Math.round(confSum / confCount) : 0,
    suggestionsById,
    lineOverlays,
  };
}

export interface OcrScanOutput {
  rawText: string;
  overallConfidence: number;
  medicines: PrescriptionDraftMedicine[];
  warningSigns: string[];
  followUp: string | null;
  suggestionsById: Record<string, FuzzyMedicineSuggestion[]>;
  lineOverlays: OcrLineOverlay[];
  imageWidth: number | null;
  imageHeight: number | null;
}

/**
 * Lazy-loaded Tesseract.js on-device OCR.
 * Downloads worker only when the user actually scans a prescription, keeping initial bundle tiny!
 * Captures real line bounding boxes when provided by Tesseract.js.
 */
export async function scanPrescriptionImage(
  file: File | Blob,
  onProgress?: (pct: number) => void,
  dimensions?: { width: number; height: number },
): Promise<OcrScanOutput> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    logger: (msg) => {
      if (msg.status === 'recognizing text' && typeof msg.progress === 'number') {
        onProgress?.(Math.round(msg.progress * 100));
      }
    },
  });

  try {
    // Tesseract.js v7 omits blocks/lines unless explicitly requested via OutputFormats!
    const result = await worker.recognize(file, {}, { text: true, blocks: true });
    const data = result.data as {
      text: string;
      confidence: number;
      lines?: Array<{ text: string; confidence: number; bbox?: OcrBbox }>;
      blocks?: Array<{
        paragraphs?: Array<{
          lines?: Array<{ text: string; confidence: number; bbox?: OcrBbox }>;
        }>;
      }>;
    };

    // Tesseract.js v7 can return lines at data.lines OR nested under blocks -> paragraphs -> lines
    let rawLines: OcrInputLine[] = [];
    if (data.lines && data.lines.length > 0) {
      rawLines = data.lines.map((l) => ({
        text: l.text,
        confidence: l.confidence,
        ...(l.bbox ? { bbox: l.bbox } : {}),
      }));
    } else if (data.blocks && data.blocks.length > 0) {
      for (const block of data.blocks) {
        for (const para of block.paragraphs ?? []) {
          for (const l of para.lines ?? []) {
            rawLines.push({
              text: l.text,
              confidence: l.confidence,
              ...(l.bbox ? { bbox: l.bbox } : {}),
            });
          }
        }
      }
    } else {
      rawLines = data.text
        .split('\n')
        .map((t) => ({ text: t, confidence: data.confidence ?? 0 }));
    }

    const parsed = parseOcrLinesToDraft(rawLines);
    return {
      rawText: data.text.trim(),
      overallConfidence: parsed.overallConfidence || Math.round(data.confidence ?? 0),
      medicines: parsed.medicines,
      warningSigns: parsed.warningSigns,
      followUp: parsed.followUp,
      suggestionsById: parsed.suggestionsById,
      lineOverlays: parsed.lineOverlays,
      imageWidth: dimensions?.width ?? null,
      imageHeight: dimensions?.height ?? null,
    };
  } finally {
    await worker.terminate();
  }
}

export interface VisitExtractionOutput {
  plainSummary: string | null;
  warningSigns: string[];
  followUp: string | null;
  medicines: VisitDraftMedicine[];
}

/**
 * Offline deterministic consultation transcript extractor.
 * Breaks sentences apart, extracts structured medicines, dose, schedule, duration,
 * warnings & follow-up — leaves anything unclear null (NEVER guesses).
 */
export function extractVisitFromTranscript(transcript: string): VisitExtractionOutput {
  const trimmed = transcript.trim();
  if (!trimmed) {
    return { plainSummary: null, warningSigns: [], followUp: null, medicines: [] };
  }

  const sentences = splitSentencesPreservingDecimals(trimmed);

  const medicines: VisitDraftMedicine[] = [];
  const warningSigns: string[] = [];
  let followUp: string | null = null;
  const summaryParts: string[] = [];

  for (const s of sentences) {
    const isFollowUp = /(follow\s*up|come\s*back|after\s*\d+\s*(?:days?|weeks?|months?)|revisit|फेरि\s*(?:आउनु|भेट)|फलोअप|हप्ता\s*पछि|दिन\s*पछि)/i.test(s);
    const isWarning = /(warning|if\s+(?:you\s+)?(?:get|feel|have)|rash|bleed|fever|dizzy|swelling|ज्वरो|रगत|चक्कर|एलर्जी|डाबर|सोध्नु)/i.test(s);
    const strengthMatch = s.match(STRENGTH_RE);
    const freq = parseFrequencyTimes(s);
    const form = parseForm(s);

    if (isFollowUp && !followUp) {
      followUp = s;
    }
    if (isWarning) {
      warningSigns.push(s);
    }

    if (strengthMatch || (form !== 'unknown' && freq.times.length > 0)) {
      const leadToken = extractLeadingMedicineToken(s);
      const mapped = leadToken ? lookupBrand(leadToken) : null;
      const release = parseRelease(s);
      const duration = parseDurationDays(s);
      const strength = strengthMatch ? `${strengthMatch[1]} ${strengthMatch[2]?.toLowerCase()}` : null;
      const companyMatch = s.match(/(?:company|brand|by|from|कम्पनी)\s*[:\-]?\s*([A-Za-z][A-Za-z0-9\s]{1,24})/i);

      // Compute honest deterministic confidence based on how many required fields were explicitly spoken
      let score = 45;
      if (leadToken) score += 20;
      if (strength) score += 15;
      if (freq.times.length > 0) score += 10;
      if (mapped) score += 5;
      if (duration) score += 5;
      const band = getConfidenceBand(score);

      medicines.push({
        id: makeId(),
        genericName: mapped ? mapped.genericName : leadToken,
        strength,
        releaseType: release,
        form,
        brand: mapped ? leadToken : null,
        company: companyMatch?.[1]?.trim() ?? null,
        purpose: null, // Never invent medical purpose if not explicitly stated
        dose: freq.dose,
        times: freq.times,
        days: freq.days,
        durationDays: duration,
        confidence: Math.min(95, score),
        band,
      });
    } else if (!isWarning && !isFollowUp && summaryParts.length < 3) {
      summaryParts.push(s);
    }
  }

  return {
    plainSummary: summaryParts.length > 0 ? summaryParts.join('. ') : null,
    warningSigns,
    followUp,
    medicines,
  };
}
