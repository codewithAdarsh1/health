import type { Language, TabId } from './schemas';

/**
 * Deterministic bilingual voice command router (Nepali Devanagari + Romanized Nepali + English).
 * Runs 100% offline with zero LLM dependency.
 * Navigation / read / overlay actions execute live with on-screen target highlighting.
 * Write/state actions (dose log, demo load, allergy add, export, print, recording) ALWAYS require Yes/No confirmation!
 */

export type VoiceActionType =
  | { kind: 'navigate'; tab: TabId; subTab?: 'pack' | 'ocr' | 'data' | 'settings'; highlightId: string }
  | { kind: 'live_ai'; open: boolean; highlightId: string }
  | { kind: 'ai_card'; open: boolean; highlightId: string }
  | { kind: 'ask_ai'; highlightId: string }
  | { kind: 'camera_ask'; highlightId: string }
  | { kind: 'family_update'; highlightId: string }
  | { kind: 'set_simple_mode'; simple: boolean; highlightId: string }
  | { kind: 'switch_language'; language: Language; highlightId: string }
  | { kind: 'read_today'; highlightId: string }
  | { kind: 'log_next_dose'; status: 'taken' | 'skipped'; highlightId: string }
  | { kind: 'undo_dose'; highlightId: string }
  | { kind: 'load_demo_meds'; highlightId: string }
  | { kind: 'load_full_demo'; highlightId: string }
  | { kind: 'add_allergy'; substance: string; highlightId: string }
  | { kind: 'export_json'; highlightId: string }
  | { kind: 'print_card'; highlightId: string }
  | { kind: 'start_visit_recording'; highlightId: string }
  | { kind: 'unknown' };

export interface VoiceCommandMatch {
  action: VoiceActionType;
  labelNe: string;
  labelEn: string;
  requiresConfirmation: boolean;
}

export type VoiceTraceStep = 'heard' | 'matching' | 'highlight' | 'confirm' | 'executed' | 'unknown';

export interface VoiceTrace {
  id: string;
  transcript: string;
  matchedLabel: string;
  step: VoiceTraceStep;
  targetId: string | null;
  requiresConfirmation?: boolean;
  at: string;
}

const ALLERGY_STOPWORDS = new Set([
  'add',
  'new',
  'log',
  'save',
  'record',
  'mark',
  'set',
  'my',
  'the',
  'a',
  'an',
  'to',
  'of',
  'for',
  'from',
  'with',
  'in',
  'on',
  'am',
  'is',
  'have',
  'has',
  'i',
  'im',
  "i'm",
  'allergy',
  'allergies',
  'allergic',
  'show',
  'open',
  'view',
  'check',
  'list',
  'see',
  'profile',
  'settings',
  'setting',
  'please',
  'medicine',
  'drug',
  'tab',
  'no',
  'none',
  'not',
  'known',
  'malai',
  'mero',
  'cha',
  'chha',
  'thap',
  'thapnus',
  'thapnu',
  'rakh',
  'rakhnus',
  'ko',
  'bata',
  'dekha',
  'dekhau',
  'khol',
  'kholnus',
  'एलर्जी',
  'थप',
  'थप्नुस्',
  'थप्नुहोस्',
  'राख',
  'राख्नुस्',
  'राख्नुहोस्',
  'छ',
  'छैन',
  'मलाई',
  'मेरो',
  'बाट',
  'को',
  'मा',
  'हेर्नुस्',
  'देखाउ',
  'खोल्नुस्',
  'सेटिङ',
  'प्रोफाइल',
  'औषधि',
  'कुनै',
  'थाहा',
]);

function formatSubstance(raw: string): string {
  const trimmed = raw
    .replace(/^[\s:;,\-–—"'“”]+|[\s:;,\-–—"'“”.!?।]+$/g, '')
    .replace(/\s+/g, ' ');
  if (!trimmed) return '';
  // Strip trailing Nepali/Romanized postpositions attached to substance (e.g. "पेनिसिलिनको" -> "पेनिसिलिन")
  const cleaned = trimmed
    .replace(/(को|बाट|मा)$/u, '')
    .replace(/\s+(ko|bata|ma)$/i, '')
    .trim();
  if (!cleaned) return '';
  // Capitalize ASCII-leading names cleanly while preserving Devanagari
  if (/^[a-z]/.test(cleaned)) {
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return cleaned;
}

/**
 * Deterministic allergy substance extractor (English + Romanized Nepali + Devanagari).
 * Returns null for negations ("no allergy", "एलर्जी छैन") or navigation-only phrases ("my allergies").
 */
export function extractAllergySubstance(rawText: string): string | null {
  const text = rawText.trim().replace(/[।.!?]+$/g, '').trim();
  if (!text) return null;

  // Reject negations safely so "no known allergies" never adds an allergy
  if (/(\bno\s+(known\s+)?allerg|\bnot\s+allergic|\bdon'?t\s+have.*allerg|एलर्जी\s*छैन|allergy\s*chh?aina)/i.test(text)) {
    return null;
  }

  // Must mention allergy/allergic intent AND an explicit add/have signal
  const hasAllergyTerm = /(allerg(?:y|ies|ic)|एलर्जी)/i.test(text);
  if (!hasAllergyTerm) return null;

  const hasAddSignal = /(\badd\b|\bnew\b|\blog\b|\bsave\b|\brecord\b|\ballergic\s+to\b|\bhave\b|thap|rakh|\bcha\b|\bchha\b|थप|थप्नु|राख|राख्नु|छ)/i.test(text);
  if (!hasAddSignal) return null;

  const patterns: RegExp[] = [
    // English: "i am allergic to penicillin", "allergic to sulfa drugs"
    /allergic\s+to\s+(.+)$/i,
    // English: "add allergy penicillin", "new allergy to ibuprofen", "save allergy: aspirin"
    /(?:add|new|log|save|record)\s+(?:an?\s+)?(?:allergy|allergies)(?:\s+(?:to|for|of))?\s*[:\-]?\s*(.+)$/i,
    // English: "add penicillin allergy", "log sulfa allergy"
    /(?:add|new|log|save|record)\s+(?:an?\s+)?(.+?)\s+(?:allergy|allergies)\b/i,
    // English: "i have a penicillin allergy" / "allergy to penicillin"
    /have\s+(?:an?\s+)?(.+?)\s+(?:allergy|allergies)\b/i,
    /allergy\s+to\s+(.+)$/i,
    // Romanized Nepali: "penicillin allergy thap", "malai sulfa allergy cha"
    /(?:malai\s+)?(.+?)\s+(?:ko\s+|bata\s+)?allergy\s+(?:thap\w*|rakh\w*|chh?a)\b/i,
    /(?:allergy|allergies)\s+(?:thap\w*|rakh\w*)\s+(.+)$/i,
    // Devanagari: "पेनिसिलिन एलर्जी थप", "मलाई सल्फा एलर्जी छ", "आइबुप्रोफेनबाट एलर्जी थप्नुस्"
    /(?:मलाई\s+)?(.+?)(?:\s*(?:को|बाट|मा))?\s*एलर्जी\s*(?:थप\S*|राख\S*|छ)/u,
    /एलर्जी\s*(?:थप\S*|राख\S*)\s+(.+)$/u,
  ];

  for (const rx of patterns) {
    const m = text.match(rx);
    if (!m?.[1]) continue;
    const candidate = formatSubstance(m[1]);
    if (!candidate || candidate.length < 2 || candidate.length > 60) continue;
    const tokens = candidate
      .toLowerCase()
      .split(/\s+/)
      .filter((tok) => tok && !ALLERGY_STOPWORDS.has(tok));
    if (tokens.length === 0) continue;
    const filtered = candidate
      .split(/\s+/)
      .filter((tok) => tok && !ALLERGY_STOPWORDS.has(tok.toLowerCase()))
      .join(' ');
    const finalSubstance = formatSubstance(filtered);
    if (finalSubstance.length >= 2) return finalSubstance;
  }

  return null;
}

export function routeVoiceCommand(rawText: string): VoiceCommandMatch {
  const text = rawText.trim().toLowerCase();
  if (!text) {
    return {
      action: { kind: 'unknown' },
      labelNe: 'आवाज बुझिएन',
      labelEn: 'Command not recognized',
      requiresConfirmation: false,
    };
  }

  // 1. Live AI Visit Co-Pilot (open / close — read-only overlay toggle, never auto-records)
  if (
    /(close|exit|stop|hide|बन्द).*(live\s*ai|live\s*visit|co[\s-]?pilot|लाइभ)|(live\s*ai|live\s*visit|लाइभ\s*(?:भेट|एआई)?).*(close|exit|stop|hide|बन्द)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'live_ai', open: false, highlightId: 'live-ai-trigger' },
      labelNe: 'लाइभ AI भेट बन्द गर्ने',
      labelEn: 'Close Live AI Visit Co-Pilot',
      requiresConfirmation: false,
    };
  }
  if (
    /(live\s*ai|start\s+live\s+visit|open\s+live\s+visit|live\s+visit|live\s+co[\s-]?pilot|लाइभ\s*भेट|लाइभ\s*एआई|डाक्टरसँग\s*कुरा\s*सुरु|live\s+bhet)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'live_ai', open: true, highlightId: 'live-ai-trigger' },
      labelNe: 'लाइभ AI भेट सह-पाइलट खोल्ने',
      labelEn: 'Open Live AI Visit Co-Pilot',
      requiresConfirmation: false,
    };
  }

  // 2. AI Card / Evaluation Benchmark (open / close)
  if (
    /(close|exit|hide|बन्द).*(ai\s*card|benchmark|accuracy|model\s*card|एआई\s*कार्ड|मूल्यांकन|बेन्चमार्क)|(ai\s*card|benchmark|accuracy|एआई\s*कार्ड|मूल्यांकन|बेन्चमार्क).*(close|exit|hide|बन्द)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'ai_card', open: false, highlightId: 'ai-card-trigger' },
      labelNe: 'AI कार्ड बन्द गर्ने',
      labelEn: 'Close AI Card & Benchmark',
      requiresConfirmation: false,
    };
  }
  if (
    /(ai\s*card|model\s*card|\bbenchmark\b|\baccuracy\b|\beval\b|\bevaluation\b|transparency|एआई\s*कार्ड|मूल्यांकन|बेन्चमार्क)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'ai_card', open: true, highlightId: 'ai-card-trigger' },
      labelNe: 'AI कार्ड र मूल्यांकन खोल्ने',
      labelEn: 'Open AI Card & Benchmark',
      requiresConfirmation: false,
    };
  }

  // 2b. Simple Mode vs Pro Mode switch (UI clutter preference toggle)
  if (/(pro\s+mode|advanced\s+mode|full\s+mode|प्रो\s*मोड|एडभान्स्ड\s*मोड)/i.test(text)) {
    return {
      action: { kind: 'set_simple_mode', simple: false, highlightId: 'mode-toggle' },
      labelNe: 'प्रो मोड खोल्ने',
      labelEn: 'Switch to Pro Mode',
      requiresConfirmation: false,
    };
  }
  if (/(simple\s+mode|easy\s+mode|सरल\s*मोड|सजिलो\s*मोड)/i.test(text)) {
    return {
      action: { kind: 'set_simple_mode', simple: true, highlightId: 'mode-toggle' },
      labelNe: 'सरल मोड खोल्ने',
      labelEn: 'Switch to Simple Mode',
      requiresConfirmation: false,
    };
  }

  // 2c. Grounded AI Chat (one-tap Q&A drawer)
  if (
    /(ask\s+ai|\bchat\b|ai\s+chat|health\s+question|ask\s+question|सोध्नुहोस्|सोध्नुस्|एआई\s*च्याट|च्याट|कुरा\s*गर)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'ask_ai', highlightId: 'ask-ai-trigger' },
      labelNe: 'AI सँग सोध्नुहोस् (च्याट) खोल्ने',
      labelEn: 'Open Ask AI Chat',
      requiresConfirmation: false,
    };
  }

  // 2d. Show & Ask Camera (live medicine strip reader for elderly patients)
  if (
    /(show\s+camera|open\s+camera|\bcamera\b|scan\s+strip|show\s+strip|show\s+medicine|क्यामेरा|फोटो\s*देखाएर|पत्ता\s*देखाउ|पत्ता\s*स्क्यान)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'camera_ask', highlightId: 'camera-ask-trigger' },
      labelNe: 'क्यामेरामा औषधि पत्ता देखाउ खोल्ने',
      labelEn: 'Open Show & Ask Camera',
      requiresConfirmation: false,
    };
  }

  // 2e. Consented Family Check-In & Refill modal
  if (
    /(family\s+update|tell\s+family|\bfamily\b|\brefill\b|परिवारलाई|परिवार|रिफिल)/i.test(text)
  ) {
    return {
      action: { kind: 'family_update', highlightId: 'family-trigger' },
      labelNe: 'परिवारलाई खबर / रिफिल खोल्ने',
      labelEn: 'Open Family Check-In & Refills',
      requiresConfirmation: false,
    };
  }

  // 3. Language switch
  if (/(\benglish\b|अंग्रेजी|अङ्ग्रेजी|\binglish\b)/i.test(text)) {
    return {
      action: { kind: 'switch_language', language: 'en', highlightId: 'lang-toggle' },
      labelNe: 'अंग्रेजी भाषामा बदल्ने',
      labelEn: 'Switch to English',
      requiresConfirmation: false,
    };
  }
  if (/(\bnepali\b|नेपाली)/i.test(text)) {
    return {
      action: { kind: 'switch_language', language: 'ne', highlightId: 'lang-toggle' },
      labelNe: 'नेपाली भाषामा बदल्ने',
      labelEn: 'Switch to Nepali',
      requiresConfirmation: false,
    };
  }

  // 4. Write action: Add allergy (REQUIRES confirmation + clean entity extraction)
  const allergySubstance = extractAllergySubstance(rawText);
  if (allergySubstance) {
    return {
      action: { kind: 'add_allergy', substance: allergySubstance, highlightId: 'nav-profile' },
      labelNe: `एलर्जी थप्ने: ${allergySubstance}`,
      labelEn: `Add allergy: ${allergySubstance}`,
      requiresConfirmation: true,
    };
  }

  // 5a. Write action: Full 14-day Demo Scenario / Demo Mode (REQUIRES confirmation)
  if (
    /(demo\s+mode|full\s+demo|14[\s-]?day\s+demo|full\s+scenario|डेमो\s*मोड|पूरा\s*डेमो|सम्पूणर्\s*डेमो|सम्पूर्ण\s*डेमो)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'load_full_demo', highlightId: 'nav-meds' },
      labelNe: 'पूरा १४-दिनको डेमो मोड लोड गर्ने',
      labelEn: 'Load full 14-day demo scenario',
      requiresConfirmation: true,
    };
  }

  // 5b. Write action: Load demo medicines (REQUIRES confirmation)
  if (
    /(load\s+demo|demo\s+med|sample\s+med|add\s+sample|load\s+sample|sample\s+data|नमुना\s*औषधि|डेमो\s*औषधि|नमुना\s*डेटा|namuna\s+ausadhi|demo\s+ausadhi)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'load_demo_meds', highlightId: 'nav-meds' },
      labelNe: 'नमुना औषधिहरू थप्ने',
      labelEn: 'Load demo Nepal medicines',
      requiresConfirmation: true,
    };
  }

  // 6. Write action: Export JSON backup (REQUIRES confirmation)
  if (
    /(\bexport\b|\bdownload\b.*(?:json|data|backup)|(?:json|data|backup).*\bdownload\b|save\s+backup|डेटा\s*डाउनलोड|ब्याकअप\s*डाउनलोड|जेसन\s*डाउनलोड|data\s+download)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'export_json', highlightId: 'nav-profile' },
      labelNe: 'JSON ब्याकअप डाउनलोड गर्ने',
      labelEn: 'Export JSON backup',
      requiresConfirmation: true,
    };
  }

  // 7. Write action: Open print wallet medicine card (REQUIRES confirmation)
  if (/(\bprint\b|प्रिन्ट|कार्ड\s*प्रिन्ट)/i.test(text)) {
    return {
      action: { kind: 'print_card', highlightId: 'print-card-btn' },
      labelNe: 'औषधि वालेट कार्ड प्रिन्ट गर्ने',
      labelEn: 'Open printable medicine card',
      requiresConfirmation: true,
    };
  }

  // 7b. Write action: Undo last logged dose (REQUIRES confirmation)
  if (/(\bundo\b|फिर्ता|उल्टाउ|\bphirta\b)/i.test(text)) {
    return {
      action: { kind: 'undo_dose', highlightId: 'today-next-dose' },
      labelNe: 'अन्तिम खुराक लग फिर्ता गर्ने',
      labelEn: 'Undo last logged dose',
      requiresConfirmation: true,
    };
  }

  // 8. Write action: Log next dose taken / skipped (REQUIRES confirmation + negation guard!)
  if (/(\bdidn'?t\s+take\b|\bdid\s+not\s+take\b|\bnot\s+taken\b|खाएको\s*छैन|नखाएको|\bkhayena\b)/i.test(text)) {
    return {
      action: { kind: 'unknown' },
      labelNe: 'खुराक नखाएको भन्न "छोडेँ" वा बटन थिच्नुहोस्',
      labelEn: 'Did not log as taken — say "skip dose" to mark skipped',
      requiresConfirmation: false,
    };
  }
  if (/(\btook\b|\btaken\b|mark.*taken|log\s+dose|खाएँ|खाए|औषधि\s*खाए|खुराक\s*खाए|\bkhaye\b|\bkhayen\b)/i.test(text)) {
    return {
      action: { kind: 'log_next_dose', status: 'taken', highlightId: 'today-next-dose' },
      labelNe: 'अर्को खुराक "खाएँ" चिन्ह लगाउने',
      labelEn: 'Mark next dose as Taken',
      requiresConfirmation: true,
    };
  }
  if (/(\bskip\b|\bskipped\b|छोडेँ|छोड्ने|छोडे|\bchode\b|\bchhod)/i.test(text)) {
    return {
      action: { kind: 'log_next_dose', status: 'skipped', highlightId: 'today-next-dose' },
      labelNe: 'अर्को खुराक "छोडेँ" चिन्ह लगाउने',
      labelEn: 'Mark next dose as Skipped',
      requiresConfirmation: true,
    };
  }

  // 9. Write action: Start Doctor Visit recording — REQUIRES confirmation for consent safety
  if (
    /(start\s+visit|record\s+visit|record\s+meeting|start\s+recording|begin\s+visit|भेट\s*सुरु|रेकर्ड\s*सुरु|doctor\s+meeting)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'start_visit_recording', highlightId: 'nav-visit' },
      labelNe: 'डाक्टर भेट रेकर्ड सुरु गर्ने',
      labelEn: 'Open Visit & start recording',
      requiresConfirmation: true,
    };
  }

  // 10. Read today's schedule aloud
  if (/(\bread\b|\bspeak\b|\blisten\b|सुनाउ|पढेर|पढ\s*सुनाउ|\bsunau\b|\bpadhera\b|\bbolera\b)/i.test(text)) {
    return {
      action: { kind: 'read_today', highlightId: 'today-schedule' },
      labelNe: 'आजको औषधि पढेर सुनाउने',
      labelEn: "Read today's medicines aloud",
      requiresConfirmation: false,
    };
  }

  // 11. Navigate: Pack Check (check before OCR so "scan pack" routes to pack check)
  if (
    /(\bpack\b|\bpharmacy\b|\bcompany\b|^\s*check\s*$|प्याक|फार्मेसी|कम्पनी|जाँच|\bjaanch\b)/i.test(text)
  ) {
    return {
      action: { kind: 'navigate', tab: 'scan', subTab: 'pack', highlightId: 'nav-scan' },
      labelNe: '५-चरण प्याक जाँच खोल्ने',
      labelEn: 'Open 5-step Pack Check',
      requiresConfirmation: false,
    };
  }

  // 12. Navigate: OCR / Prescription Scan
  if (/(\bscan\b|prescription|\bphoto\b|handwriting|\bocr\b|\brx\b|पुर्जा|फोटो|स्क्यान|\bpurja\b)/i.test(text)) {
    return {
      action: { kind: 'navigate', tab: 'scan', subTab: 'ocr', highlightId: 'nav-scan' },
      labelNe: 'पुर्जा स्क्यान खोल्ने',
      labelEn: 'Open Prescription Reader',
      requiresConfirmation: false,
    };
  }

  // 13. Navigate: Medicines list
  if (/(\bmed\b|\bmeds\b|medicine|\bpill\b|tablet|औषधि|\bausadhi\b|\bdawai\b|दवाई)/i.test(text)) {
    return {
      action: { kind: 'navigate', tab: 'meds', highlightId: 'nav-meds' },
      labelNe: 'मेरा औषधिहरू खोल्ने',
      labelEn: 'Open My Medicines',
      requiresConfirmation: false,
    };
  }

  // 14. Navigate: Visit tab
  if (/(\bvisit\b|meeting|doctor|भेट|डाक्टर|\bbhet\b)/i.test(text)) {
    return {
      action: { kind: 'navigate', tab: 'visit', highlightId: 'nav-visit' },
      labelNe: 'डाक्टर भेट खोल्ने',
      labelEn: 'Open Doctor Visit',
      requiresConfirmation: false,
    };
  }

  // 15. Navigate: Profile / Data Insights & JSON Data Vault
  if (
    /(\bjson\b|\bdata\b|\bbackup\b|\bvault\b|\binsights?\b|\bstats?\b|\bstatistics\b|\banalytics\b|\badherence\b|\btrend\b|\breport\b|डेटा|ब्याकअप|जेसन|तथ्यांक|तथ्याङ्क|रिपोर्ट)/i.test(
      text,
    )
  ) {
    return {
      action: { kind: 'navigate', tab: 'profile', subTab: 'data', highlightId: 'nav-profile' },
      labelNe: 'डेटा तथ्यांक र JSON भल्ट खोल्ने',
      labelEn: 'Open Data Insights & JSON Vault',
      requiresConfirmation: false,
    };
  }

  // 16. Navigate: Profile / Settings / Allergies view
  if (/(profile|setting|allerg|प्रोफाइल|सेटिङ|एलर्जी)/i.test(text)) {
    return {
      action: { kind: 'navigate', tab: 'profile', subTab: 'settings', highlightId: 'nav-profile' },
      labelNe: 'प्रोफाइल र सेटिङ खोल्ने',
      labelEn: 'Open Profile & Settings',
      requiresConfirmation: false,
    };
  }

  // 17. Navigate: Home
  if (/(\bhome\b|\btoday\b|\bstart\b|गृह|आज|होम)/i.test(text)) {
    return {
      action: { kind: 'navigate', tab: 'home', highlightId: 'nav-home' },
      labelNe: 'गृह पृष्ठमा जाने',
      labelEn: 'Go to Home',
      requiresConfirmation: false,
    };
  }

  return {
    action: { kind: 'unknown' },
    labelNe: 'आदेश मेल खाएन — सरल शब्द बोल्नुस् वा बटन थिच्नुस्',
    labelEn: 'No matching action — try "open meds", "pack check", "live ai", or "ai card"',
    requiresConfirmation: false,
  };
}

/** Curated top-5 bilingual quick chips shown in VoiceBar (zero clutter). */
export function getQuickVoiceCommands(language: Language): ReadonlyArray<string> {
  return language === 'ne'
    ? ['मेरो औषधि', 'प्याक जाँच', 'लाइभ भेट', 'एआई कार्ड', 'नमुना औषधि']
    : ['Open meds', 'Pack check', 'Live AI', 'AI Card', 'Load demo'];
}

export function getVoiceTargetLabel(targetId: string | null, language: Language): string {
  if (!targetId) return '';
  const labels: Record<string, { ne: string; en: string }> = {
    'nav-home': { ne: 'गृह', en: 'Home' },
    'nav-meds': { ne: 'औषधि', en: 'Meds' },
    'nav-scan': { ne: 'जाँच', en: 'Check' },
    'nav-visit': { ne: 'भेट', en: 'Visit' },
    'nav-profile': { ne: 'प्रोफाइल', en: 'Profile' },
    'today-next-dose': { ne: 'अर्को खुराक', en: 'Next Dose' },
    'today-schedule': { ne: 'आजको तालिका', en: "Today's Schedule" },
    'lang-toggle': { ne: 'भाषा', en: 'Language' },
    'live-ai-trigger': { ne: 'लाइभ AI', en: 'Live AI' },
    'ai-card-trigger': { ne: 'AI कार्ड', en: 'AI Card' },
    'ask-ai-trigger': { ne: 'AI च्याट', en: 'Ask AI' },
    'camera-ask-trigger': { ne: 'क्यामेरा', en: 'Camera' },
    'family-trigger': { ne: 'परिवार', en: 'Family' },
    'mode-toggle': { ne: 'सरल/प्रो मोड', en: 'Mode' },
    'print-card-btn': { ne: 'प्रिन्ट कार्ड', en: 'Print Card' },
  };
  return labels[targetId]?.[language] ?? targetId;
}

// --- Browser SpeechRecognition & SpeechSynthesis wrappers ---

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechCtor = new () => BrowserSpeechRecognition;

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechCtor() !== null;
}

export function createSpeechRecognizer(options: {
  language: Language;
  continuous?: boolean;
  onTranscript: (text: string, isFinal: boolean) => void;
  onError: (code: string) => void;
  onEnd: () => void;
}): BrowserSpeechRecognition | null {
  const Ctor = getSpeechCtor();
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = options.language === 'ne' ? 'ne-NP' : 'en-US';
  rec.interimResults = true;
  rec.continuous = options.continuous ?? false;
  rec.maxAlternatives = 1;

  rec.onresult = (event) => {
    let interim = '';
    let finalText = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      if (!res) continue;
      const chunk = res[0]?.transcript ?? '';
      if (res.isFinal) {
        finalText += chunk + ' ';
      } else {
        interim += chunk;
      }
    }
    if (finalText.trim()) {
      options.onTranscript(finalText.trim(), true);
    } else if (interim.trim()) {
      options.onTranscript(interim.trim(), false);
    }
  };

  rec.onerror = (ev) => options.onError(ev.error);
  rec.onend = () => options.onEnd();
  return rec;
}

function pickBestVoice(language: Language): SpeechSynthesisVoice | null {
  try {
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return null;
    const prefs =
      language === 'ne'
        ? ['ne-np', 'ne', 'hi-in', 'hi', 'en-in', 'en-us', 'en']
        : ['en-us', 'en-gb', 'en-in', 'en'];
    for (const pref of prefs) {
      const hit = voices.find((v) => v.lang.toLowerCase().replace('_', '-').startsWith(pref));
      if (hit) return hit;
    }
    return voices[0] ?? null;
  } catch {
    return null;
  }
}

let speakTimer: number | null = null;

export function speakText(text: string, language: Language, onEnd?: () => void): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  const cleaned = text.trim();
  if (!cleaned) return false;
  try {
    if (speakTimer !== null) {
      window.clearTimeout(speakTimer);
      speakTimer = null;
    }
    const synth = window.speechSynthesis;
    synth.cancel();
    synth.resume();
    const utter = new SpeechSynthesisUtterance(cleaned);
    const voice = pickBestVoice(language);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    } else {
      utter.lang = language === 'ne' ? 'hi-IN' : 'en-US';
    }
    utter.rate = 0.94;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      onEnd?.();
    };
    utter.onend = finish;
    utter.onerror = finish;
    // Short defer avoids Chromium dropping speak() immediately after cancel()
    speakTimer = window.setTimeout(() => {
      speakTimer = null;
      try {
        synth.resume();
        synth.speak(utter);
      } catch {
        finish();
      }
    }, 60);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  if (typeof window === 'undefined') return;
  if (speakTimer !== null) {
    window.clearTimeout(speakTimer);
    speakTimer = null;
  }
  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}
