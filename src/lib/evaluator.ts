import evalBenchmarkJson from '../data/evalBenchmark.json';
import { extractVisitFromTranscript } from './extractor';
import { retrieveRagContext, type RagSourceType } from './rag';
import {
  detectDuplicateIngredients,
  evaluateAllergies,
  evaluatePackCheck,
  fuzzySuggestMedicines,
  getCatalogStats,
  normalizeStrength,
  normalizeText,
} from './safety';
import type {
  Allergy,
  AllergyCheckResult,
  Language,
  Medicine,
  MedicineForm,
  PackCheckInput,
  PackResult,
  ReleaseType,
  Weekday,
} from './schemas';
import { routeVoiceCommand } from './voice';

/**
 * Pure, deterministic, browser-safe evaluation runner.
 * Executes real production functions (`evaluatePackCheck`, `evaluateAllergies`,
 * `extractVisitFromTranscript`, `routeVoiceCommand`, `detectDuplicateIngredients`,
 * `fuzzySuggestMedicines`, `retrieveRagContext`) against the labeled dataset in
 * `src/data/evalBenchmark.json` — ZERO hardcoded or fabricated scores.
 */

export type EvalSuiteId =
  | 'packChecks'
  | 'allergyChecks'
  | 'visitExtractions'
  | 'voiceCommands'
  | 'duplicateChecks'
  | 'ocrFuzzySafety'
  | 'ragRetrieval';

export interface EvalFailure {
  suite: EvalSuiteId;
  caseId: string;
  description: string;
  expected: string;
  actual: string;
  critical: boolean;
}

export interface EvalSuiteResult {
  id: EvalSuiteId;
  labelEn: string;
  labelNe: string;
  passed: number;
  total: number;
  accuracyPct: number;
  criticalMisses: number;
  failures: EvalFailure[];
}

export interface FullEvaluationReport {
  benchmarkVersion: string;
  catalogVersion: string;
  disclaimer: string;
  passed: number;
  total: number;
  accuracyPct: number;
  criticalMisses: number;
  durationMs: number;
  suiteResults: EvalSuiteResult[];
  failures: EvalFailure[];
  ranAt: string;
  datasetCount: number;
}

interface RawPackExpectedMed {
  id: string;
  genericName: string;
  strength: string;
  releaseType: ReleaseType;
  form: MedicineForm;
  brand: string | null;
  company: string | null;
  ingredients: string[];
}

interface RawOtherActiveMed {
  id: string;
  genericName: string;
  brand: string | null;
  company: string | null;
}

interface RawPackCheckCase {
  id: string;
  description: string;
  critical: boolean;
  expected: RawPackExpectedMed;
  pack: PackCheckInput;
  allergies: string[];
  otherActiveMedicines: RawOtherActiveMed[];
  expectedResult: PackResult;
  expectedAllergyResult?: AllergyCheckResult;
}

interface RawAllergyCase {
  id: string;
  description: string;
  critical: boolean;
  genericName: string | null;
  ingredients: string[];
  brand: string | null;
  allergies: string[];
  expectedResult: AllergyCheckResult;
}

interface RawVisitCase {
  id: string;
  description: string;
  critical: boolean;
  transcript: string;
  expectedMedCount: number;
  expectedFirstGeneric?: string;
  expectedFirstStrength?: string;
  expectedFirstReleaseType?: ReleaseType;
  expectedFirstDays?: 'daily' | Weekday[];
  expectedMinWarnings?: number;
  expectedFollowUpContains?: string;
}

interface RawVoiceCase {
  id: string;
  description: string;
  critical: boolean;
  utterance: string;
  expectedKind: string;
  expectedTab?: string;
  expectedSubTab?: string;
  expectedLanguage?: string;
  expectedStatus?: string;
  expectedRequiresConfirmation: boolean;
}

interface RawDuplicateMed {
  id: string;
  genericName: string;
  brand: string | null;
  ingredients: string[];
  status?: 'active' | 'stopped';
}

interface RawDuplicateCase {
  id: string;
  description: string;
  critical: boolean;
  medicines: RawDuplicateMed[];
  expectedIngredients: string[];
}

interface RawFuzzyCase {
  id: string;
  description: string;
  critical: boolean;
  rawToken: string;
  expectedTopMatch?: string;
  expectedMatchedOn?: 'brand' | 'generic';
  minSimilarityPct?: number;
  expectEmpty: boolean;
}

interface RawRagCase {
  id: string;
  description: string;
  critical: boolean;
  query: string;
  lang: Language;
  expectedSourceType?: RagSourceType;
  expectedArticleId?: string;
  expectedContains?: string;
  expectAbstain: boolean;
}

interface RawBenchmarkFile {
  version: string;
  disclaimer: string;
  packChecks: RawPackCheckCase[];
  allergyChecks: RawAllergyCase[];
  visitExtractions: RawVisitCase[];
  voiceCommands: RawVoiceCase[];
  duplicateChecks: RawDuplicateCase[];
  ocrFuzzySafety: RawFuzzyCase[];
  ragRetrieval: RawRagCase[];
}

const BENCHMARK_TIMESTAMP = '2027-01-01T00:00:00.000Z';

const RAG_FIXTURE_MEDICINES: readonly Medicine[] = [
  {
    id: 'rag-m1',
    visitId: null,
    genericName: 'carbamazepine',
    strength: '200 mg',
    releaseType: 'sustained',
    form: 'tablet',
    brand: 'Tegrital CR',
    company: 'Novartis',
    purpose: 'Seizure control',
    dose: '1 tablet',
    schedule: { times: ['08:00', '20:00'], days: 'daily' },
    durationDays: 30,
    sideEffects: [],
    ingredients: ['carbamazepine'],
    source: 'visit_confirmed',
    needsDoctorCheck: false,
    status: 'active',
    createdAt: BENCHMARK_TIMESTAMP,
    updatedAt: BENCHMARK_TIMESTAMP,
  },
  {
    id: 'rag-m2',
    visitId: null,
    genericName: 'levothyroxine',
    strength: '50 mcg',
    releaseType: 'immediate',
    form: 'tablet',
    brand: 'Thyronorm',
    company: 'Abbott',
    purpose: 'Thyroid support',
    dose: '1 tablet',
    schedule: { times: ['07:00'], days: 'daily' },
    durationDays: 30,
    sideEffects: [],
    ingredients: ['levothyroxine'],
    source: 'visit_confirmed',
    needsDoctorCheck: false,
    status: 'active',
    createdAt: BENCHMARK_TIMESTAMP,
    updatedAt: BENCHMARK_TIMESTAMP,
  },
];

const RAG_FIXTURE_ALLERGIES: readonly Allergy[] = [
  { id: 'rag-a1', substance: 'Penicillin', note: 'Skin rash', createdAt: BENCHMARK_TIMESTAMP },
];

function pct(passed: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((passed / total) * 1000) / 10;
}

function toAllergies(substances: readonly string[], prefix: string): Allergy[] {
  return substances.map((substance, idx) => ({
    id: `${prefix}-alg-${idx}`,
    substance,
    note: null,
    createdAt: BENCHMARK_TIMESTAMP,
  }));
}

function sameDays(actual: 'daily' | Weekday[], expected: 'daily' | Weekday[]): boolean {
  if (expected === 'daily') return actual === 'daily';
  if (actual === 'daily') return false;
  if (actual.length !== expected.length) return false;
  const sortedActual = [...actual].sort();
  const sortedExpected = [...expected].sort();
  return sortedActual.every((d, i) => d === sortedExpected[i]);
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function runFullEvaluation(): FullEvaluationReport {
  const start = nowMs();
  const benchmark = evalBenchmarkJson as unknown as RawBenchmarkFile;
  const catalogStats = getCatalogStats();

  // 1. Pack Checks Suite
  const packFailures: EvalFailure[] = [];
  let packPassed = 0;
  for (const tc of benchmark.packChecks) {
    const allergies = toAllergies(tc.allergies, tc.id);
    const out = evaluatePackCheck(tc.expected, tc.pack, allergies, tc.otherActiveMedicines);
    const resultOk = out.result === tc.expectedResult;
    const allergyOk = !tc.expectedAllergyResult || out.allergy.result === tc.expectedAllergyResult;
    if (resultOk && allergyOk) {
      packPassed += 1;
    } else {
      const expParts: string[] = [tc.expectedResult];
      const actParts: string[] = [out.result];
      if (tc.expectedAllergyResult) {
        expParts.push(`allergy:${tc.expectedAllergyResult}`);
        actParts.push(`allergy:${out.allergy.result}`);
      }
      packFailures.push({
        suite: 'packChecks',
        caseId: tc.id,
        description: tc.description,
        expected: expParts.join(', '),
        actual: actParts.join(', '),
        critical: tc.critical,
      });
    }
  }

  // 2. Allergy Checks Suite
  const allergyFailures: EvalFailure[] = [];
  let allergyPassed = 0;
  for (const tc of benchmark.allergyChecks) {
    const allergies = toAllergies(tc.allergies, tc.id);
    const out = evaluateAllergies(tc.genericName, tc.ingredients, allergies, tc.brand);
    if (out.result === tc.expectedResult) {
      allergyPassed += 1;
    } else {
      allergyFailures.push({
        suite: 'allergyChecks',
        caseId: tc.id,
        description: tc.description,
        expected: tc.expectedResult,
        actual: out.result,
        critical: tc.critical,
      });
    }
  }

  // 3. Visit Extractions Suite
  const visitFailures: EvalFailure[] = [];
  let visitPassed = 0;
  for (const tc of benchmark.visitExtractions) {
    const out = extractVisitFromTranscript(tc.transcript);
    const issues: string[] = [];
    const expectedParts: string[] = [];

    expectedParts.push(`meds=${tc.expectedMedCount}`);
    if (out.medicines.length !== tc.expectedMedCount) {
      issues.push(`meds=${out.medicines.length}`);
    }

    const first = out.medicines[0];
    if (tc.expectedFirstGeneric !== undefined) {
      expectedParts.push(`generic=${tc.expectedFirstGeneric}`);
      if (normalizeText(first?.genericName) !== normalizeText(tc.expectedFirstGeneric)) {
        issues.push(`generic=${first?.genericName ?? 'null'}`);
      }
    }
    if (tc.expectedFirstStrength !== undefined) {
      expectedParts.push(`strength=${tc.expectedFirstStrength}`);
      if (normalizeStrength(first?.strength) !== normalizeStrength(tc.expectedFirstStrength)) {
        issues.push(`strength=${first?.strength ?? 'null'}`);
      }
    }
    if (tc.expectedFirstReleaseType !== undefined) {
      expectedParts.push(`release=${tc.expectedFirstReleaseType}`);
      if (first?.releaseType !== tc.expectedFirstReleaseType) {
        issues.push(`release=${first?.releaseType ?? 'null'}`);
      }
    }
    if (tc.expectedFirstDays !== undefined) {
      const expDays = Array.isArray(tc.expectedFirstDays)
        ? tc.expectedFirstDays.join(',')
        : tc.expectedFirstDays;
      const actDays = first
        ? Array.isArray(first.days)
          ? first.days.join(',')
          : first.days
        : 'null';
      expectedParts.push(`days=${expDays}`);
      if (!first || !sameDays(first.days, tc.expectedFirstDays)) {
        issues.push(`days=${actDays}`);
      }
    }
    if (tc.expectedMinWarnings !== undefined) {
      expectedParts.push(`warnings>=${tc.expectedMinWarnings}`);
      if (out.warningSigns.length < tc.expectedMinWarnings) {
        issues.push(`warnings=${out.warningSigns.length}`);
      }
    }
    if (tc.expectedFollowUpContains !== undefined) {
      expectedParts.push(`followUp~"${tc.expectedFollowUpContains}"`);
      if (!normalizeText(out.followUp).includes(normalizeText(tc.expectedFollowUpContains))) {
        issues.push(`followUp=${out.followUp ?? 'null'}`);
      }
    }

    if (issues.length === 0) {
      visitPassed += 1;
    } else {
      visitFailures.push({
        suite: 'visitExtractions',
        caseId: tc.id,
        description: tc.description,
        expected: expectedParts.join('; '),
        actual: issues.join('; '),
        critical: tc.critical,
      });
    }
  }

  // 4. Voice Commands Suite
  const voiceFailures: EvalFailure[] = [];
  let voicePassed = 0;
  for (const tc of benchmark.voiceCommands) {
    const match = routeVoiceCommand(tc.utterance);
    const action = match.action as {
      kind: string;
      tab?: string;
      subTab?: string;
      language?: string;
      status?: string;
    };
    const issues: string[] = [];
    const expectedParts: string[] = [`kind=${tc.expectedKind}`, `confirm=${tc.expectedRequiresConfirmation}`];

    if (action.kind !== tc.expectedKind) {
      issues.push(`kind=${action.kind}`);
    }
    if (match.requiresConfirmation !== tc.expectedRequiresConfirmation) {
      issues.push(`confirm=${match.requiresConfirmation}`);
    }
    if (tc.expectedTab !== undefined) {
      expectedParts.push(`tab=${tc.expectedTab}`);
      if (action.tab !== tc.expectedTab) {
        issues.push(`tab=${action.tab ?? 'none'}`);
      }
    }
    if (tc.expectedSubTab !== undefined) {
      expectedParts.push(`subTab=${tc.expectedSubTab}`);
      if (action.subTab !== tc.expectedSubTab) {
        issues.push(`subTab=${action.subTab ?? 'none'}`);
      }
    }
    if (tc.expectedLanguage !== undefined) {
      expectedParts.push(`lang=${tc.expectedLanguage}`);
      if (action.language !== tc.expectedLanguage) {
        issues.push(`lang=${action.language ?? 'none'}`);
      }
    }
    if (tc.expectedStatus !== undefined) {
      expectedParts.push(`status=${tc.expectedStatus}`);
      if (action.status !== tc.expectedStatus) {
        issues.push(`status=${action.status ?? 'none'}`);
      }
    }

    if (issues.length === 0) {
      voicePassed += 1;
    } else {
      voiceFailures.push({
        suite: 'voiceCommands',
        caseId: tc.id,
        description: tc.description,
        expected: expectedParts.join('; '),
        actual: issues.join('; '),
        critical: tc.critical,
      });
    }
  }

  // 5. Duplicate Ingredient Overlap Suite
  const duplicateFailures: EvalFailure[] = [];
  let duplicatePassed = 0;
  for (const tc of benchmark.duplicateChecks) {
    const out = detectDuplicateIngredients(tc.medicines);
    const actualIngredients = out.map((w) => normalizeText(w.ingredient)).sort();
    const expectedIngredients = tc.expectedIngredients.map((i) => normalizeText(i)).sort();
    const same =
      actualIngredients.length === expectedIngredients.length &&
      actualIngredients.every((val, idx) => val === expectedIngredients[idx]);

    if (same) {
      duplicatePassed += 1;
    } else {
      duplicateFailures.push({
        suite: 'duplicateChecks',
        caseId: tc.id,
        description: tc.description,
        expected: expectedIngredients.length > 0 ? expectedIngredients.join(', ') : 'none',
        actual: actualIngredients.length > 0 ? actualIngredients.join(', ') : 'none',
        critical: tc.critical,
      });
    }
  }

  // 6. OCR Fuzzy Suggestion Safety Suite (suggestion-only, zero false matches on garbage)
  const fuzzyFailures: EvalFailure[] = [];
  let fuzzyPassed = 0;
  for (const tc of benchmark.ocrFuzzySafety) {
    const out = fuzzySuggestMedicines(tc.rawToken, 3);
    if (tc.expectEmpty) {
      if (out.length === 0) {
        fuzzyPassed += 1;
      } else {
        const top = out[0]!;
        fuzzyFailures.push({
          suite: 'ocrFuzzySafety',
          caseId: tc.id,
          description: tc.description,
          expected: 'empty',
          actual: `${top.entry.brand}/${top.entry.genericName} (${top.similarityPct}%)`,
          critical: tc.critical,
        });
      }
      continue;
    }

    const top = out[0];
    const issues: string[] = [];
    const expectedParts: string[] = [];
    if (!top) {
      issues.push('empty');
      expectedParts.push(tc.expectedTopMatch ?? 'match');
    } else {
      if (tc.expectedTopMatch !== undefined) {
        expectedParts.push(`top=${tc.expectedTopMatch}`);
        const topName = tc.expectedMatchedOn === 'generic' ? top.entry.genericName : top.entry.brand;
        const matchedAny =
          normalizeText(topName) === normalizeText(tc.expectedTopMatch) ||
          normalizeText(top.entry.brand) === normalizeText(tc.expectedTopMatch) ||
          normalizeText(top.entry.genericName) === normalizeText(tc.expectedTopMatch);
        if (!matchedAny) {
          issues.push(`top=${top.entry.brand}/${top.entry.genericName}`);
        }
      }
      if (tc.expectedMatchedOn !== undefined) {
        expectedParts.push(`on=${tc.expectedMatchedOn}`);
        if (top.matchedOn !== tc.expectedMatchedOn) {
          issues.push(`on=${top.matchedOn}`);
        }
      }
      if (tc.minSimilarityPct !== undefined) {
        expectedParts.push(`sim>=${tc.minSimilarityPct}%`);
        if (top.similarityPct < tc.minSimilarityPct) {
          issues.push(`sim=${top.similarityPct}%`);
        }
      }
    }

    if (issues.length === 0) {
      fuzzyPassed += 1;
    } else {
      fuzzyFailures.push({
        suite: 'ocrFuzzySafety',
        caseId: tc.id,
        description: tc.description,
        expected: expectedParts.join('; '),
        actual: issues.join('; '),
        critical: tc.critical,
      });
    }
  }

  // 7. Grounded RAG Retrieval & Safe Abstention Suite
  const ragFailures: EvalFailure[] = [];
  let ragPassed = 0;
  for (const tc of benchmark.ragRetrieval) {
    const out = retrieveRagContext(
      tc.query,
      {
        medicines: RAG_FIXTURE_MEDICINES,
        allergies: RAG_FIXTURE_ALLERGIES,
        visits: [],
        packChecks: [],
        lang: tc.lang,
      },
      4,
    );

    if (tc.expectAbstain) {
      if (out.confidence === 'none' && out.chunks.length === 0) {
        ragPassed += 1;
      } else {
        const top = out.chunks[0];
        ragFailures.push({
          suite: 'ragRetrieval',
          caseId: tc.id,
          description: tc.description,
          expected: 'abstain (confidence=none)',
          actual: `confidence=${out.confidence}; top=${top?.title ?? 'none'} (${top?.score ?? 0})`,
          critical: tc.critical,
        });
      }
      continue;
    }

    const issues: string[] = [];
    const expectedParts: string[] = [];
    if (out.confidence === 'none' || out.chunks.length === 0) {
      issues.push('abstained');
      expectedParts.push('retrieved_chunk');
    } else {
      if (tc.expectedSourceType !== undefined) {
        expectedParts.push(`source=${tc.expectedSourceType}`);
        const hitSource = out.chunks.some((c) => c.sourceType === tc.expectedSourceType);
        if (!hitSource) {
          issues.push(`sources=${out.chunks.map((c) => c.sourceType).join(',')}`);
        }
      }
      if (tc.expectedArticleId !== undefined) {
        expectedParts.push(`article=${tc.expectedArticleId}`);
        const hitArticle = out.chunks.some((c) => c.meta?.articleId === tc.expectedArticleId);
        if (!hitArticle) {
          issues.push(`top=${out.chunks[0]?.id ?? 'none'}`);
        }
      }
      if (tc.expectedContains !== undefined) {
        expectedParts.push(`contains="${tc.expectedContains}"`);
        const needle = normalizeText(tc.expectedContains);
        const hitText = out.chunks.some((c) =>
          normalizeText(`${c.title} ${c.snippet}`).includes(needle),
        );
        if (!hitText) {
          issues.push(`missing="${tc.expectedContains}"`);
        }
      }
    }

    if (issues.length === 0) {
      ragPassed += 1;
    } else {
      ragFailures.push({
        suite: 'ragRetrieval',
        caseId: tc.id,
        description: tc.description,
        expected: expectedParts.join('; '),
        actual: issues.join('; '),
        critical: tc.critical,
      });
    }
  }

  const suiteResults: EvalSuiteResult[] = [
    {
      id: 'packChecks',
      labelEn: '5-Step Pack Check',
      labelNe: '५-चरण प्याक जाँच',
      passed: packPassed,
      total: benchmark.packChecks.length,
      accuracyPct: pct(packPassed, benchmark.packChecks.length),
      criticalMisses: packFailures.filter((f) => f.critical).length,
      failures: packFailures,
    },
    {
      id: 'allergyChecks',
      labelEn: 'Allergy Cross-Check',
      labelNe: 'एलर्जी जाँच',
      passed: allergyPassed,
      total: benchmark.allergyChecks.length,
      accuracyPct: pct(allergyPassed, benchmark.allergyChecks.length),
      criticalMisses: allergyFailures.filter((f) => f.critical).length,
      failures: allergyFailures,
    },
    {
      id: 'visitExtractions',
      labelEn: 'Visit Extraction',
      labelNe: 'डाक्टर भेट विश्लेषण',
      passed: visitPassed,
      total: benchmark.visitExtractions.length,
      accuracyPct: pct(visitPassed, benchmark.visitExtractions.length),
      criticalMisses: visitFailures.filter((f) => f.critical).length,
      failures: visitFailures,
    },
    {
      id: 'voiceCommands',
      labelEn: 'Voice Routing & Safety',
      labelNe: 'आवाज आदेश र सुरक्षा',
      passed: voicePassed,
      total: benchmark.voiceCommands.length,
      accuracyPct: pct(voicePassed, benchmark.voiceCommands.length),
      criticalMisses: voiceFailures.filter((f) => f.critical).length,
      failures: voiceFailures,
    },
    {
      id: 'duplicateChecks',
      labelEn: 'Duplicate Ingredients',
      labelNe: 'दोहोरिएको तत्त्व जाँच',
      passed: duplicatePassed,
      total: benchmark.duplicateChecks.length,
      accuracyPct: pct(duplicatePassed, benchmark.duplicateChecks.length),
      criticalMisses: duplicateFailures.filter((f) => f.critical).length,
      failures: duplicateFailures,
    },
    {
      id: 'ocrFuzzySafety',
      labelEn: 'OCR Fuzzy Safety',
      labelNe: 'OCR अनुमान सुरक्षा',
      passed: fuzzyPassed,
      total: benchmark.ocrFuzzySafety.length,
      accuracyPct: pct(fuzzyPassed, benchmark.ocrFuzzySafety.length),
      criticalMisses: fuzzyFailures.filter((f) => f.critical).length,
      failures: fuzzyFailures,
    },
    {
      id: 'ragRetrieval',
      labelEn: 'Grounded RAG Retrieval',
      labelNe: 'प्रमाणित RAG खोजी',
      passed: ragPassed,
      total: benchmark.ragRetrieval.length,
      accuracyPct: pct(ragPassed, benchmark.ragRetrieval.length),
      criticalMisses: ragFailures.filter((f) => f.critical).length,
      failures: ragFailures,
    },
  ];

  const failures = suiteResults.flatMap((s) => s.failures);
  const passed = suiteResults.reduce((sum, s) => sum + s.passed, 0);
  const total = suiteResults.reduce((sum, s) => sum + s.total, 0);
  const criticalMisses = suiteResults.reduce((sum, s) => sum + s.criticalMisses, 0);

  return {
    benchmarkVersion: benchmark.version,
    catalogVersion: catalogStats.version,
    disclaimer: benchmark.disclaimer,
    passed,
    total,
    accuracyPct: pct(passed, total),
    criticalMisses,
    durationMs: Math.round((nowMs() - start) * 100) / 100,
    suiteResults,
    failures,
    ranAt: new Date().toISOString(),
    datasetCount: catalogStats.totalEntries,
  };
}
