import healthKnowledgeJson from '../data/healthKnowledge.json';
import {
  getHighRiskEntry,
  lookupBrand,
  NEPAL_CATALOG_VERSION,
  NEPAL_MEDICINE_CATALOG,
  normalizeText,
} from './safety';
import type { Allergy, Language, Medicine, PackCheckRecord, VisitRecord } from './schemas';

/**
 * Pure client-side BM25 hybrid retriever (zero network, instant, browser-safe).
 * Dynamically indexes 3 grounded sources:
 *  1. `my_record`     — user's own medicines, allergies, saved visits, and pack checks (boosted!)
 *  2. `nepal_catalog` — 78-entry draft Nepal medicine catalog
 *  3. `health_guide`  — 22-article curated bilingual (NE + EN) educational reference
 *
 * Strict anti-hallucination invariant: returns `confidence: 'none'` and `chunks: []`
 * when no real domain match clears the relevance threshold so callers honestly abstain.
 */

export type RagSourceType = 'my_record' | 'nepal_catalog' | 'health_guide';

export interface RagChunk {
  id: string;
  sourceType: RagSourceType;
  title: string;
  snippet: string;
  score: number;
  tags: string[];
  meta?: {
    genericName?: string;
    brand?: string | null;
    company?: string | null;
    isHighRisk?: boolean;
    weeklyOnlyWarning?: boolean;
    sourceLabel?: string;
    articleId?: string;
  };
}

export interface RagContextInput {
  medicines: readonly Medicine[];
  allergies: readonly Allergy[];
  visits: readonly VisitRecord[];
  packChecks: readonly PackCheckRecord[];
  lang: Language;
}

export interface RagRetrievalResult {
  chunks: RagChunk[];
  confidence: 'high' | 'medium' | 'none';
  topScore: number;
  retrievedFrom: string[];
}

interface HealthKnowledgeArticle {
  id: string;
  topic: string;
  tags: string[];
  titleEn: string;
  titleNe: string;
  summaryEn: string;
  summaryNe: string;
  bulletsEn: string[];
  bulletsNe: string[];
  sourceLabel: string;
}

interface IndexedDoc {
  id: string;
  sourceType: RagSourceType;
  sourceLabel: string;
  title: string;
  snippet: string;
  tags: string[];
  tokens: string[];
  titleTokens: Set<string>;
  tf: Map<string, number>;
  meta?: RagChunk['meta'];
}

export const HEALTH_KNOWLEDGE_VERSION: string = healthKnowledgeJson.version;
export const HEALTH_KNOWLEDGE_DISCLAIMER: string = healthKnowledgeJson.disclaimer;
export const HEALTH_KNOWLEDGE_ARTICLES: readonly HealthKnowledgeArticle[] =
  healthKnowledgeJson.articles as readonly HealthKnowledgeArticle[];

const STOPWORDS = new Set<string>([
  'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'a', 'an', 'of', 'to', 'in', 'on', 'at', 'for', 'from', 'by', 'with', 'about', 'as', 'into',
  'and', 'or', 'not', 'but', 'if', 'so', 'than', 'then', 'that', 'this', 'these', 'those',
  'i', 'me', 'my', 'mine', 'you', 'your', 'we', 'our', 'it', 'its', 'they', 'their',
  'what', 'why', 'how', 'when', 'where', 'which', 'who', 'whom', 'whose',
  'can', 'could', 'should', 'would', 'will', 'do', 'does', 'did', 'have', 'has', 'had',
  'am', 'tell', 'show', 'give', 'explain', 'say', 'take', 'taken', 'use', 'used', 'make',
  'please', 'help', 'know', 'need', 'want', 'does', 'also',
  // Nepali stopwords
  'म', 'मेरो', 'मेरा', 'मेरी', 'तपाईं', 'हाम्रो', 'यो', 'त्यो', 'यी', 'ती',
  'र', 'वा', 'कि', 'तर', 'पनि', 'भने', 'लाई', 'बाट', 'सँग', 'मा', 'ले', 'को', 'का', 'की',
  'छ', 'छन्', 'हो', 'हुन्', 'हुन्छ', 'गर्छ', 'गर्ने', 'गर्न', 'के', 'किन', 'कसरी', 'कहिले', 'कहाँ', 'कुन', 'कति', 'भए', 'भनेर',
]);

// Lightweight deterministic bilingual synonym expansion (English + Devanagari + Romanized Nepali)
const CONCEPT_SYNONYMS: ReadonlyArray<[readonly string[], readonly string[]]> = [
  [['hypertension', 'blood', 'pressure', 'bp', 'रक्तचाप', 'प्रेसर'], ['hypertension', 'blood', 'pressure', 'bp']],
  [['diabetes', 'sugar', 'मधुमेह', 'चिनी', 'सुगर'], ['diabetes', 'sugar', 'metformin', 'insulin']],
  [['thyroid', 'hypothyroidism', 'थाइरोइड', 'लेभोथाइरोक्सिन'], ['hypothyroidism', 'levothyroxine', 'thyronorm', 'thyroid']],
  [['epilepsy', 'seizure', 'fits', 'छारेरोग', 'फिट'], ['epilepsy', 'seizure', 'carbamazepine', 'phenytoin']],
  [['asthma', 'wheezing', 'inhaler', 'copd', 'दम', 'सास', 'पम्प'], ['asthma', 'inhaler', 'salbutamol']],
  [['gerd', 'acidity', 'gastritis', 'acid', 'ulcer', 'ग्यास्ट्रिक', 'अम्लपित्त', 'एसिडिटी'], ['gerd', 'gastritis', 'acidity', 'pantoprazole', 'omeprazole']],
  [['fever', 'viral', 'ज्वरो'], ['fever', 'paracetamol', 'viral']],
  [['paracetamol', 'cetamol', 'सिटामोल', 'पारासिटामोल'], ['paracetamol', 'cetamol', 'duplicate']],
  [['painkiller', 'nsaid', 'ibuprofen', 'diclofenac', 'दुखाइ'], ['nsaid', 'painkiller', 'ibuprofen']],
  [['antibiotic', 'antibiotics', 'infection', 'course', 'एन्टिबायोटिक', 'संक्रमण', 'कोर्स'], ['antibiotic', 'amoxicillin', 'course']],
  [['penicillin', 'पेनिसिलिन'], ['penicillin', 'amoxicillin', 'allergy']],
  [['allergy', 'allergies', 'allergic', 'rash', 'एलर्जी', 'डाबर'], ['allergy', 'penicillin', 'sulfa', 'nsaid']],
  [['company', 'brand', 'swap', 'switch', 'substitution', 'कम्पनी', 'ब्रान्ड', 'फेरियो', 'फेरिँदा'], ['company', 'brand', 'swap']],
  [['methotrexate', 'weekly', 'मेथोट्रेक्सेट', 'हप्ता', 'हप्तामा'], ['methotrexate', 'weekly']],
  [['warfarin', 'thinner', 'inr', 'वार्फारिन'], ['warfarin', 'inr', 'anticoagulant']],
  [['ors', 'hydration', 'diarrhea', 'dehydration', 'जीवनजल', 'पखाला'], ['ors', 'hydration', 'jeevan']],
  [['strip', 'expiry', 'label', 'pack', 'पत्ता', 'म्याद', 'प्याक'], ['strip', 'expiry', 'label']],
  [['storage', 'heat', 'humidity', 'monsoon', 'भण्डारण', 'गर्मी', 'ओस', 'वर्षा'], ['storage', 'heat', 'humidity']],
  [['missed', 'forgot', 'skip', 'छुट्यो', 'छुटे', 'बिर्सिएँ'], ['missed', 'dose']],
  [['crush', 'split', 'chew', 'फोर्ने', 'चपाउने', 'चक्की'], ['crush', 'sustained', 'extended']],
  [['eye', 'ear', 'drops', 'आँखा', 'कान', 'थोपा'], ['eye', 'ear', 'drops']],
  [['elderly', 'parents', 'family', 'senior', 'वृद्ध', 'आमाबुबा', 'परिवार'], ['elderly', 'family', 'parents']],
  [['whatsapp', 'ह्वाट्सएप'], ['whatsapp', 'doctor']],
  [['clinic', 'noisy', 'hospital', 'visit', 'हल्ला', 'अस्पताल', 'क्लिनिक', 'भेट'], ['clinic', 'noisy', 'visit']],
];

const NEPALI_SUFFIXES = ['लाई', 'बाट', 'सँग', 'हरू', 'को', 'का', 'की', 'मा', 'ले'];

function stemNepali(token: string): string {
  if (!/[\u0900-\u097F]/.test(token)) return token;
  for (const suffix of NEPALI_SUFFIXES) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 2) {
      return token.slice(0, -suffix.length);
    }
  }
  return token;
}

function tokenizeBase(raw: string): string[] {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\u0900-\u097F\s+-]/gu, ' ')
    .replace(/[+,/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];

  const tokens: string[] = [];
  for (const part of cleaned.split(' ')) {
    if (!part) continue;
    if (part.length < 2) continue;
    if (STOPWORDS.has(part)) continue;
    tokens.push(part);

    const stemmed = stemNepali(part);
    if (stemmed !== part && stemmed.length >= 2 && !STOPWORDS.has(stemmed)) {
      tokens.push(stemmed);
    }
  }
  return tokens;
}

function expandQueryTokens(rawTokens: readonly string[]): {
  allTerms: Set<string>;
  expandedOnly: Set<string>;
} {
  const allTerms = new Set<string>(rawTokens);
  const expandedOnly = new Set<string>();

  for (const tok of rawTokens) {
    const mapped = lookupBrand(tok);
    if (mapped) {
      for (const t of tokenizeBase(`${mapped.genericName} ${mapped.ingredients.join(' ')}`)) {
        if (!allTerms.has(t)) {
          allTerms.add(t);
          expandedOnly.add(t);
        }
      }
    }
  }

  for (const [triggers, extras] of CONCEPT_SYNONYMS) {
    const hit = triggers.some((tr) =>
      allTerms.has(tr) || rawTokens.some((tok) => tok === tr || (tr.length >= 4 && tok.startsWith(tr))),
    );
    if (hit) {
      for (const ex of extras) {
        if (!allTerms.has(ex)) {
          allTerms.add(ex);
          expandedOnly.add(ex);
        }
      }
    }
  }

  return { allTerms, expandedOnly };
}

function buildIndexedDoc(
  id: string,
  sourceType: RagSourceType,
  sourceLabel: string,
  title: string,
  snippet: string,
  extraText: string,
  tags: string[],
  meta?: RagChunk['meta'],
): IndexedDoc {
  const titleTokens = new Set<string>(tokenizeBase(title));
  const tokens = tokenizeBase(`${title} ${snippet} ${extraText} ${tags.join(' ')}`);
  const tf = new Map<string, number>();
  for (const tok of tokens) {
    tf.set(tok, (tf.get(tok) ?? 0) + 1);
  }
  return {
    id,
    sourceType,
    sourceLabel,
    title,
    snippet,
    tags,
    tokens,
    titleTokens,
    tf,
    meta,
  };
}

function indexAllDocuments(context: RagContextInput): IndexedDoc[] {
  const docs: IndexedDoc[] = [];
  const isNe = context.lang === 'ne';
  const myRecordLabel = isNe ? 'मेरो रेकर्ड' : 'My Record';
  const catalogLabel = isNe ? `नेपाल औषधि सूची (${NEPAL_CATALOG_VERSION})` : `Nepal Catalog (${NEPAL_CATALOG_VERSION})`;
  const guideLabel = isNe ? `स्वास्थ्य गाइड (${HEALTH_KNOWLEDGE_VERSION})` : `Health Guide (${HEALTH_KNOWLEDGE_VERSION})`;

  // 1. User's own medicines
  for (const med of context.medicines) {
    const hr = getHighRiskEntry(med.genericName);
    const displayBrand = med.brand ? `${med.brand} (${med.genericName})` : med.genericName;
    const title = isNe
      ? `मेरो औषधि: ${displayBrand} ${med.strength}`
      : `My Medicine: ${displayBrand} ${med.strength}`;
    const scheduleStr =
      med.schedule.days === 'daily'
        ? isNe ? `दैनिक ${med.schedule.times.join(', ')}` : `Daily at ${med.schedule.times.join(', ')}`
        : isNe ? `साप्ताहिक (${med.schedule.days.join(', ')}) ${med.schedule.times.join(', ')}` : `Weekly (${med.schedule.days.join(', ')}) at ${med.schedule.times.join(', ')}`;
    const companyStr = med.company ?? (isNe ? 'उल्लेख छैन' : 'Not recorded');
    const riskStr = hr
      ? isNe
        ? ` · उच्च जोखिम: ${hr.riskNoteNe}`
        : ` · High-risk: ${hr.riskNoteEn}`
      : '';
    const snippet = isNe
      ? `${med.dose} · ${scheduleStr} · कम्पनी: ${companyStr} · प्रकार: ${med.releaseType}${riskStr}`
      : `${med.dose} · ${scheduleStr} · Company: ${companyStr} · Release: ${med.releaseType}${riskStr}`;

    docs.push(
      buildIndexedDoc(
        `rec-med-${med.id}`,
        'my_record',
        myRecordLabel,
        title,
        snippet,
        `${med.genericName} ${med.brand ?? ''} ${med.company ?? ''} ${med.ingredients.join(' ')} ${med.purpose ?? ''} my medicine company dose`,
        ['my_medicine', med.genericName, ...(med.brand ? [med.brand] : []), ...med.ingredients],
        {
          genericName: med.genericName,
          brand: med.brand,
          company: med.company,
          isHighRisk: hr !== null,
          weeklyOnlyWarning: Boolean(hr?.weeklyOnlyWarning),
          sourceLabel: myRecordLabel,
        },
      ),
    );
  }

  // 2. User's allergies
  if (context.allergies.length > 0) {
    const subs = context.allergies.map((a) => a.substance);
    const title = isNe
      ? `मेरो एलर्जी रेकर्ड (${subs.join(', ')})`
      : `My Allergy Record (${subs.join(', ')})`;
    const details = context.allergies
      .map((a) => (a.note ? `${a.substance} (${a.note})` : a.substance))
      .join(', ');
    const snippet = isNe
      ? `दर्ता गरिएका एलर्जीहरू: ${details}। नयाँ औषधि खानुअघि समूह र मुख्य तत्त्व मिलाउनुहोस्।`
      : `Recorded allergies: ${details}. Always cross-check generic ingredients and drug classes before taking a new medicine.`;

    docs.push(
      buildIndexedDoc(
        'rec-allergies',
        'my_record',
        myRecordLabel,
        title,
        snippet,
        `allergy allergies allergic एलर्जी ${subs.join(' ')} ${details}`,
        ['allergy', ...subs.map((s) => normalizeText(s))],
        { sourceLabel: myRecordLabel },
      ),
    );
  }

  // 3. Recent saved visits (up to 5)
  const savedVisits = context.visits.filter((v) => v.status === 'saved').slice(0, 5);
  for (const visit of savedVisits) {
    const title = isNe
      ? `डाक्टर भेट: ${visit.doctorName ?? 'बचत गरिएको भेट'}`
      : `Saved Visit: ${visit.doctorName ?? 'Clinic Visit'}`;
    const snippet = [
      visit.plainSummary,
      visit.followUp ? `${isNe ? 'फलोअप' : 'Follow-up'}: ${visit.followUp}` : null,
      visit.warningSigns.length > 0 ? `${isNe ? 'ध्यान दिनुपर्ने' : 'Warnings'}: ${visit.warningSigns.slice(0, 2).join('; ')}` : null,
    ]
      .filter(Boolean)
      .join(' · ') || visit.transcript.slice(0, 180);

    docs.push(
      buildIndexedDoc(
        `rec-visit-${visit.id}`,
        'my_record',
        myRecordLabel,
        title,
        snippet,
        `${visit.doctorName ?? ''} ${visit.transcript}`,
        ['visit', 'doctor'],
        { sourceLabel: myRecordLabel },
      ),
    );
  }

  // 4. Recent pack checks (up to 5)
  for (const pc of context.packChecks.slice(0, 5)) {
    const title = isNe
      ? `प्याक जाँच: ${pc.medicineName} (${pc.result})`
      : `Pack Check: ${pc.medicineName} (${pc.result})`;
    const snippet = isNe
      ? `नतिजा: ${pc.result} · कम्पनी: ${pc.pack.company ?? 'अज्ञात'} · एलर्जी जाँच: ${pc.allergyCheck}`
      : `Result: ${pc.result} · Pack company: ${pc.pack.company ?? 'unknown'} · Allergy check: ${pc.allergyCheck}`;

    docs.push(
      buildIndexedDoc(
        `rec-pack-${pc.id}`,
        'my_record',
        myRecordLabel,
        title,
        snippet,
        `${pc.medicineName} ${pc.pack.genericName ?? ''} ${pc.pack.brand ?? ''} ${pc.pack.company ?? ''} pack check company`,
        ['pack_check', pc.result],
        {
          genericName: pc.pack.genericName ?? undefined,
          brand: pc.pack.brand,
          company: pc.pack.company,
          isHighRisk: pc.isHighRisk,
          sourceLabel: myRecordLabel,
        },
      ),
    );
  }

  // 5. Nepal medicine catalog (78 entries)
  for (const entry of NEPAL_MEDICINE_CATALOG) {
    const title = `${entry.brand} (${entry.genericName}) — ${entry.company}`;
    const purpose = isNe ? entry.purposeNe : entry.purposeEn;
    const weeklyNote = entry.weeklyOnlyWarning
      ? isNe ? ' · चेतावनी: हप्तामा एक पटक मात्र' : ' · Warning: weekly-only medicine'
      : '';
    const snippet = `${purpose} · ${entry.strengths.join(', ')} · ${entry.releaseTypes.join('/')} ${entry.form}${weeklyNote}`;

    docs.push(
      buildIndexedDoc(
        `cat-${normalizeText(entry.brand).replace(/\s+/g, '-')}`,
        'nepal_catalog',
        catalogLabel,
        title,
        snippet,
        `${entry.brand} ${entry.genericName} ${entry.ingredients.join(' ')} ${entry.company} ${entry.purposeEn} ${entry.purposeNe}`,
        [entry.brand, entry.genericName, entry.company, ...entry.ingredients],
        {
          genericName: entry.genericName,
          brand: entry.brand,
          company: entry.company,
          isHighRisk: entry.isHighRisk,
          weeklyOnlyWarning: entry.weeklyOnlyWarning,
          sourceLabel: catalogLabel,
        },
      ),
    );
  }

  // 6. Bilingual health knowledge articles (22 curated articles)
  for (const article of HEALTH_KNOWLEDGE_ARTICLES) {
    const title = isNe ? article.titleNe : article.titleEn;
    const summary = isNe ? article.summaryNe : article.summaryEn;
    const bullets = isNe ? article.bulletsNe : article.bulletsEn;
    const snippet = `${summary} ${bullets.slice(0, 2).join(' ')}`;

    docs.push(
      buildIndexedDoc(
        `guide-${article.id}`,
        'health_guide',
        guideLabel,
        title,
        snippet,
        `${article.topic} ${article.titleEn} ${article.titleNe} ${article.summaryEn} ${article.summaryNe} ${article.bulletsEn.join(' ')} ${article.bulletsNe.join(' ')}`,
        article.tags,
        {
          sourceLabel: article.sourceLabel,
          articleId: article.id,
        },
      ),
    );
  }

  return docs;
}

const K1 = 1.5;
const B = 0.75;
const HIGH_CONFIDENCE_SCORE = 4.0;
const MEDIUM_CONFIDENCE_SCORE = 1.8;

export function retrieveRagContext(
  query: string,
  context: RagContextInput,
  topK = 4,
): RagRetrievalResult {
  const rawTokens = tokenizeBase(query);
  if (rawTokens.length === 0 || topK <= 0) {
    return { chunks: [], confidence: 'none', topScore: 0, retrievedFrom: [] };
  }

  const { allTerms, expandedOnly } = expandQueryTokens(rawTokens);
  const docs = indexAllDocuments(context);
  const N = docs.length;
  if (N === 0) {
    return { chunks: [], confidence: 'none', topScore: 0, retrievedFrom: [] };
  }

  const avgdl = docs.reduce((sum, d) => sum + d.tokens.length, 0) / N || 1;
  const df = new Map<string, number>();
  for (const term of allTerms) {
    let count = 0;
    for (const doc of docs) {
      if (doc.tf.has(term)) count += 1;
    }
    if (count > 0) df.set(term, count);
  }

  const uniqueRawTokens = Array.from(new Set(rawTokens));
  const rawTokenCount = uniqueRawTokens.length || 1;
  const normalizedQuery = normalizeText(query);
  const scored: Array<{ doc: IndexedDoc; score: number }> = [];

  for (const doc of docs) {
    let bm25 = 0;
    let rawHitCount = 0;
    let titleHitCount = 0;
    let expandedHitCount = 0;
    const dl = doc.tokens.length || 1;

    for (const term of allTerms) {
      const freq = doc.tf.get(term);
      if (!freq) continue;
      const docFreq = df.get(term) ?? 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const termWeight = expandedOnly.has(term) ? 0.68 : 1.0;
      const denom = freq + K1 * (1 - B + B * (dl / avgdl));
      bm25 += termWeight * idf * ((freq * (K1 + 1)) / denom);

      if (expandedOnly.has(term)) expandedHitCount += 1;
      else rawHitCount += 1;
      if (doc.titleTokens.has(term)) titleHitCount += 1;
    }

    if (bm25 <= 0) continue;

    // Require a real domain anchor (tag/title/concept hit, or >=50% multi-word query coverage)
    // so incidental body words like "weather" or "sort"/"list" never trigger hallucinated citations.
    const tagHit = doc.tags.some((t) => {
      const nt = normalizeText(t);
      return nt.length >= 3 && (normalizedQuery.includes(nt) || rawTokens.includes(nt));
    });

    if (rawHitCount === 0 && !tagHit) {
      continue;
    }

    const strongAnchor =
      tagHit ||
      titleHitCount > 0 ||
      expandedHitCount > 0 ||
      (rawHitCount >= 2 && rawHitCount / rawTokenCount >= 0.5);

    if (!strongAnchor) {
      continue;
    }

    let finalScore = bm25;
    if (titleHitCount > 0) finalScore += Math.min(2.2, titleHitCount * 0.9);
    if (tagHit) finalScore += 1.4;

    // Boost user's own personal records when directly relevant
    if (doc.sourceType === 'my_record') {
      finalScore *= 1.42;
      if (
        (doc.meta?.brand && normalizedQuery.includes(normalizeText(doc.meta.brand))) ||
        (doc.meta?.genericName && normalizedQuery.includes(normalizeText(doc.meta.genericName)))
      ) {
        finalScore += 2.0;
      }
      if (
        doc.id === 'rec-allergies' &&
        (normalizedQuery.includes('allergy') || normalizedQuery.includes('एलर्जी') || normalizedQuery.includes('penicillin') || normalizedQuery.includes('पेनिसिलिन'))
      ) {
        finalScore += 2.4;
      }
    }

    scored.push({ doc, score: Math.round(finalScore * 100) / 100 });
  }

  scored.sort((a, b) => b.score - a.score);
  const topScore = scored[0]?.score ?? 0;

  if (topScore < MEDIUM_CONFIDENCE_SCORE) {
    return { chunks: [], confidence: 'none', topScore, retrievedFrom: [] };
  }

  const confidence: 'high' | 'medium' = topScore >= HIGH_CONFIDENCE_SCORE ? 'high' : 'medium';
  const picked = scored
    .filter((item) => item.score >= Math.max(MEDIUM_CONFIDENCE_SCORE * 0.72, topScore * 0.35))
    .slice(0, topK);

  const chunks: RagChunk[] = picked.map(({ doc, score }) => ({
    id: doc.id,
    sourceType: doc.sourceType,
    title: doc.title,
    snippet: doc.snippet,
    score,
    tags: doc.tags,
    meta: doc.meta,
  }));

  const retrievedFrom = Array.from(new Set(picked.map((p) => p.doc.sourceLabel)));

  return {
    chunks,
    confidence,
    topScore,
    retrievedFrom,
  };
}

/**
 * Returns 4 short, personalized bilingual RAG prompt chips based on the user's active meds & allergies.
 */
export function getSuggestedRagQuestions(
  medicines: readonly Medicine[],
  allergies: readonly Allergy[],
  lang: Language,
): string[] {
  const isNe = lang === 'ne';
  const questions: string[] = [];
  const active = medicines.filter((m) => m.status === 'active');

  const hasWeekly = active.some((m) => getHighRiskEntry(m.genericName)?.weeklyOnlyWarning);
  const hasHighRisk = active.some((m) => getHighRiskEntry(m.genericName) !== null);
  const hasParacetamol = active.some((m) => normalizeText(m.genericName).includes('paracetamol'));
  const firstAllergy = allergies[0]?.substance;

  if (hasWeekly) {
    questions.push(
      isNe ? 'मेथोट्रेक्सेट हप्तामा एक पटक मात्र किन?' : 'Why is methotrexate weekly only?',
    );
  }
  if (firstAllergy) {
    questions.push(
      isNe
        ? `मेरो ${firstAllergy} एलर्जीसँग कुन औषधि सावधानी चाहिन्छ?`
        : `Which medicines conflict with my ${firstAllergy} allergy?`,
    );
  }
  if (hasHighRisk) {
    questions.push(
      isNe ? 'फार्मेसीले कम्पनी फेर्दा किन जाँच्ने?' : 'Why does changing company matter?',
    );
  }
  if (hasParacetamol) {
    questions.push(
      isNe ? 'पारासिटामोल दोहोरिनबाट कसरी जोगिने?' : 'How do I avoid duplicate paracetamol?',
    );
  }

  const fallbacks = isNe
    ? [
        'SR/CR चक्की किन फोर्नु हुँदैन?',
        'मेरो औषधि कहिले र कसरी खाने?',
        'एन्टिबायोटिक पूरा कोर्स किन खाने?',
        'ओस र गर्मीमा औषधि कसरी राख्ने?',
      ]
    : [
        'Can I crush SR or CR tablets?',
        'Why does changing company matter?',
        'How should I read a medicine strip?',
        'How do I store medicines in heat?',
      ];

  for (const q of fallbacks) {
    if (questions.length >= 4) break;
    if (!questions.includes(q)) questions.push(q);
  }

  return questions.slice(0, 4);
}
